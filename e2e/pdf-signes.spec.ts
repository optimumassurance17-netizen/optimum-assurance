import { createHash, randomUUID } from "node:crypto"
import { readFile } from "node:fs/promises"
import { expect, test, type APIRequestContext } from "@playwright/test"
import bcrypt from "bcryptjs"
import { PDFDocument } from "pdf-lib"
import { applySignatureToPdf } from "../lib/esign/apply-signature-to-pdf"
import { LOCAL_DOCUMENT_KEY_PREFIX, LOCAL_SIGNED_DOCUMENT_TYPE, LOCAL_SIGNED_PDF_KEY } from "../lib/esign/local-signature-fallback"
import { PrismaClient } from "../lib/prisma-client"

const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="

function isLocal(url: string | undefined) {
  try { return ["localhost", "127.0.0.1", "[::1]"].includes(new URL(url ?? "").hostname) }
  catch { return false }
}

async function login(api: APIRequestContext, email: string, password: string) {
  const csrf = await api.get("/api/auth/csrf")
  expect(csrf.ok()).toBe(true)
  const { csrfToken } = await csrf.json()
  await api.post("/api/auth/callback/credentials", {
    form: { csrfToken, email, password, json: "true" },
  })
  expect((await (await api.get("/api/auth/session")).json()).user?.email).toBe(email)
}

test("le devis DO signé reste imprimable et télécharge la véritable archive", async ({ page, playwright, baseURL }) => {
  test.skip(!isLocal(baseURL) || !isLocal(process.env.DATABASE_URL), "Nécessite le serveur et PostgreSQL de test locaux")
  const prisma = new PrismaClient()
  const id = randomUUID()
  const email = `pdf-signe-${id}@example.test`
  const otherEmail = `autre-pdf-${id}@example.test`
  const password = randomUUID()
  const contractNumber = `DO-PDF-${id.slice(0, 8)}`
  const otherApi = await playwright.request.newContext({ baseURL })

  try {
    const passwordHash = await bcrypt.hash(password, 10)
    const [user] = await Promise.all([
      prisma.user.create({ data: { email, passwordHash } }),
      prisma.user.create({ data: { email: otherEmail, passwordHash } }),
    ])
    const contract = await prisma.insuranceContract.create({
      data: {
        userId: user.id, contractNumber, productType: "do", status: "approved",
        clientName: "Entreprise fictive", address: "17 rue du Test, 75011 Paris",
        projectName: "Opération fictive", projectAddress: "48 avenue des Travaux, 44000 Nantes",
        premium: 2400, activitiesJson: JSON.stringify(["Coût prévisionnel de l'opération : 420 000 EUR"]),
      },
    })
    const original = await PDFDocument.create()
    original.addPage([600, 810]).drawText("Montant du contrat : 2400 EUR", { x: 48, y: 76 })
    const signed = Buffer.from(await applySignatureToPdf(await original.save(), png, email, "2026-01-15T12:00:00Z"))
    const archive = await prisma.document.create({
      data: {
        userId: user.id, type: LOCAL_SIGNED_DOCUMENT_TYPE, numero: `${contractNumber}-SIGNED`,
        data: JSON.stringify({ insuranceContractId: contract.id, [LOCAL_SIGNED_PDF_KEY]: signed.toString("base64") }),
      },
    })
    await prisma.insuranceContract.update({
      where: { id: contract.id }, data: { signedQuoteStorageKey: `${LOCAL_DOCUMENT_KEY_PREFIX}${archive.id}` },
    })
    await login(page.request, email, password)
    await login(otherApi, otherEmail, password)
    const quote = `/api/contracts/${contract.id}/pdf/quote`
    const direct = `/api/documents/${archive.id}/pdf`
    expect((await otherApi.get(quote)).status()).toBe(403)
    expect((await otherApi.get(direct)).status()).toBe(404)
    for (const [url, disposition] of [[quote, "inline"], [direct, "attachment"], [`${direct}?inline=1`, "inline"]]) {
      const response = await page.request.get(url)
      expect(response.status()).toBe(200)
      expect(response.headers()["content-type"]).toBe("application/pdf")
      expect(response.headers()["cache-control"]).toContain("no-store")
      expect(response.headers()["content-disposition"]).toMatch(new RegExp(`^${disposition};.+\\.pdf"`))
      expect((await response.body()).equals(signed)).toBe(true)
    }

    await page.goto("/espace-client")
    const downloadLink = page.getByRole("link", { name: "Télécharger le devis signé", exact: true })
    await expect(downloadLink).toHaveAttribute("href", `${quote}?download=1`)
    const [download] = await Promise.all([page.waitForEvent("download"), downloadLink.click()])
    expect(download.suggestedFilename()).toBe(`${contractNumber}-devis-signe.pdf`)
    expect((await readFile(await download.path())).equals(signed)).toBe(true)

    const documentHash = createHash("sha256").update(signed).digest("hex")
    const originalBytes = Buffer.from(await original.save())
    const archiveData = {
      insuranceContractId: contract.id, documentHash,
      [LOCAL_SIGNED_PDF_KEY]: originalBytes.toString("base64"),
    }
    await prisma.document.update({ where: { id: archive.id }, data: { data: JSON.stringify(archiveData) } })
    for (const url of [quote, direct]) {
      const response = await page.request.get(url)
      expect(response.status(), url).toBe(422)
      expect(response.headers()["content-type"]).toContain("application/json")
      expect((await response.text())).not.toContain(documentHash)
    }

    const historicalContract = await prisma.document.create({
      data: {
        userId: user.id, numero: `${contractNumber}-HIST`, type: "contrat",
        data: JSON.stringify({
          activites: ["Maçonnerie"], localSignatureAudit: { documentHash },
          decennaleSignatureRequestId: randomUUID(),
        }),
      },
    })
    const exportUrl = "/api/documents/export-all-pdf?assurance=decennale"
    const response = await page.request.get(`/api/documents/${historicalContract.id}/pdf`)
    expect(response.status(), "un contrat signé sans archive ne doit pas être régénéré").toBe(422)
    expect((await page.request.get(exportUrl)).status(), "l’export ne doit pas non plus régénérer ce contrat").toBe(422)

    await prisma.document.update({
      where: { id: historicalContract.id },
      data: { data: JSON.stringify({
        localSignatureAudit: { documentHash },
        [LOCAL_SIGNED_PDF_KEY]: signed.toString("base64"),
      }) },
    })
    const exportPdf = await page.request.get(exportUrl)
    expect(exportPdf.ok()).toBe(true)
    expect(exportPdf.headers()["cache-control"]).toContain("no-store")
    // Pour un document unique, le téléchargement groupé livre les octets intacts.
    expect((await exportPdf.body()).equals(signed)).toBe(true)

    await prisma.document.create({
      data: { userId: user.id, numero: `${contractNumber}-DEVIS`, type: "devis", data: "{}" },
    })
    const mixedExport = await page.request.get(exportUrl)
    expect(mixedExport.ok()).toBe(true)
    const mixed = await PDFDocument.load(await mixedExport.body())
    expect(mixed.getPage(0).getSize()).toEqual({ width: 600, height: 810 })
    await prisma.document.delete({ where: { id: historicalContract.id } })
    const unsignedExport = await page.request.get(exportUrl)
    expect(unsignedExport.ok()).toBe(true)
    expect(mixed.getPageCount()).toBe(
      (await PDFDocument.load(signed)).getPageCount() + (await PDFDocument.load(await unsignedExport.body())).getPageCount(),
    )
  } finally {
    await otherApi.dispose()
    await prisma.insuranceContract.deleteMany({ where: { contractNumber } })
    await prisma.user.deleteMany({ where: { email: { in: [email, otherEmail] } } })
    await prisma.$disconnect()
  }
})
