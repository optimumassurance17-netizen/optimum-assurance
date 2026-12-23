import { randomUUID } from "node:crypto"
import { expect, test, type APIRequestContext } from "@playwright/test"
import bcrypt from "bcryptjs"
import { PDFDocument } from "pdf-lib"
import { PrismaClient } from "../lib/prisma-client"

const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="

async function login(request: APIRequestContext, email: string, password: string) {
  const { csrfToken } = await (await request.get("/api/auth/csrf")).json()
  await request.post("/api/auth/callback/credentials", { form: { csrfToken, email, password, json: "true" } })
  expect((await (await request.get("/api/auth/session")).json()).user?.email).toBe(email)
}

test("Gestion envoie et relance la signature d’un contrat existant et le titulaire récupère son PDF", async ({ page, playwright, browser, baseURL }) => {
  test.setTimeout(90_000)
  const db = new PrismaClient()
  const ref = randomUUID()
  const password = randomUUID()
  const user = await db.user.create({
    data: { email: `${ref}@example.test`, passwordHash: await bcrypt.hash(password, 10), raisonSociale: "Entreprise de recette" },
  })
  const thirdParty = await db.user.create({
    data: { email: `autre-${ref}@example.test`, passwordHash: user.passwordHash },
  })
  const client = await playwright.request.newContext({ baseURL })
  const recovery = await browser.newContext({ baseURL })
  const fiche = `/gestion/clients/${user.id}`
  const gestion = `/api/gestion/clients/${user.id}`
  try {
    const contract = await db.insuranceContract.create({ data: {
      userId: user.id, contractNumber: `CTR-${ref}`, clientName: user.raisonSociale!, address: "15 rue de la Recette, 75001 Paris",
      productType: "decennale", status: "approved", insurerValidatedAt: new Date(), premium: 1250,
      activitiesJson: JSON.stringify(["Maçonnerie"]),
    } })
    const open = `${gestion}/contrats/${contract.id}/signature`
    await login(client, user.email, password)
    expect((await client.post(open, { data: { confirmed: true } })).status()).toBe(403)
    await login(page.request, process.env.E2E_ADMIN_EMAIL!, process.env.E2E_ADMIN_PASSWORD!)
    expect((await page.request.post(open, { data: { confirmed: false } })).status()).toBe(400)
    expect((await page.request.post(open.replace(user.id, randomUUID()), { data: { confirmed: true } })).status()).toBe(404)
    expect((await (await page.request.get(gestion)).json()).signature.signed).toBe(false)

    await page.goto(`${fiche}#assurances-client`)
    page.once("dialog", dialog => dialog.accept())
    await page.getByRole("button", { name: "Envoyer le contrat à signer" }).click()
    const linkInput = page.getByRole("textbox", { name: "Lien sécurisé de signature" })
    await expect(linkInput).toBeVisible()
    const link = new URL(await linkInput.inputValue())
    const requestId = link.pathname.split("/").at(-1)!
    expect(link.searchParams.get("next")).toBe("/espace-client")
    const repeat = await page.request.post(open, { data: { confirmed: true } })
    expect(await repeat.json()).toMatchObject({ signatureLink: link.href, alreadyOpen: true })
    expect(await db.pendingSignature.count({ where: { userId: user.id } })).toBe(1)
    const relance = await page.request.post(`${gestion}/relance-signature`, { data: { signatureRequestId: requestId } })
    expect(await relance.json()).toMatchObject({ emailSent: false, signatureLink: link.href })
    expect(await (await client.get("/api/client/pending-signatures")).json()).toMatchObject({
      items: [expect.objectContaining({ signatureRequestId: requestId, signatureLink: `${link.pathname}${link.search}` })],
    })

    await page.goto(`${link.pathname}?next=/mandat-sepa`)
    await expect(page.getByText(/vous pourrez télécharger le document signé/i)).toBeVisible()
    await expect(page.getByText(/le parcours continue vers le mandat/i)).toHaveCount(0)
    const originalPdf = await client.get(`/api/sign/local-pdf/${requestId}`)
    expect(originalPdf.headers()["content-type"]).toBe("application/pdf")
    expect((await PDFDocument.load(await originalPdf.body())).getPageCount()).toBeGreaterThan(1)

    const signing = { documentId: requestId, signature: png, email: user.email, agreed: true }
    expect((await client.post("/api/sign", { data: { ...signing, email: "autre@example.test" } })).status()).toBe(403)
    await db.insuranceContract.update({ where: { id: contract.id }, data: { premium: 1350 } })
    expect((await client.post("/api/sign", { data: signing })).status()).toBe(409)
    expect((await page.request.post(`${gestion}/relance-signature`, { data: { signatureRequestId: requestId } })).status()).toBe(409)
    const reopen = await (await page.request.post(open, { data: { confirmed: true } })).json()
    const newRequestId = new URL(reopen.signatureLink).pathname.split("/").at(-1)!
    expect(newRequestId).not.toBe(requestId)
    expect(await db.pendingSignature.count({ where: { userId: user.id } })).toBe(1)
    expect((await client.get(`/api/sign/local-pdf/${requestId}`)).status()).toBe(404)
    const receipt = await recovery.newPage()
    await receipt.addInitScript(() => localStorage.setItem("optimum-cookies-consent", "1"))
    const completedPath = `/sign/${newRequestId}`
    await receipt.goto(completedPath)
    const notice = receipt.getByRole("complementary", { name: "Avant de signer" })
    await expect(notice).toContainText("une fois son enregistrement confirmé")
    await expect(notice).toContainText("ni la prise d’effet des garanties")
    const sign = receipt.getByRole("button", { name: "Confirmer et signer le document" })
    const agreement = receipt.getByRole("checkbox", { name: /Je confirme avoir pris connaissance du document/ })
    await expect(sign).toBeDisabled()
    await expect(agreement).toHaveAccessibleDescription(/vaut acceptation des conditions du document signé/)
    expect(await db.pendingSignature.count({ where: { userId: user.id } })).toBe(1)
    expect((await recovery.request.post("/api/sign", { data: { ...signing, documentId: newRequestId, agreed: false } })).status()).toBe(400)
    await receipt.getByRole("textbox", { name: /E-mail/ }).fill(user.email)
    await agreement.check()
    await sign.click()
    await expect(receipt.getByRole("alert").filter({ hasText: "Veuillez apposer votre signature." })).toBeVisible()

    const canvas = receipt.locator("canvas")
    await canvas.scrollIntoViewIfNeeded()
    const bounds = await canvas.boundingBox()
    if (!bounds) throw new Error("Le cadre de signature n’est pas visible.")
    await receipt.mouse.move(bounds.x + 20, bounds.y + 60)
    await receipt.mouse.down()
    await receipt.mouse.move(bounds.x + 90, bounds.y + 35, { steps: 10 })
    await receipt.mouse.move(bounds.x + 130, bounds.y + 70, { steps: 10 })
    await receipt.mouse.up()
    await agreement.uncheck()
    await expect(sign).toBeDisabled()
    expect(await db.pendingSignature.count({ where: { userId: user.id } })).toBe(1)
    await agreement.check()
    const completion = receipt.waitForResponse((response) =>
      new URL(response.url()).pathname === "/api/sign" && response.request().method() === "POST")
    await sign.click()
    const completed = await completion
    expect(completed.status(), await completed.text()).toBe(200)
    await expect(receipt.getByRole("heading", { name: "Document signé" })).toBeVisible()
    await expect(notice).toHaveCount(0)
    const signed = await completed.json()
    expect(signed.signedDocumentUrl).toContain(`/api/contracts/${contract.id}/pdf/quote`)
    const guestDownload = await recovery.request.get(signed.signedDocumentUrl, { maxRedirects: 0 })
    const loginUrl = new URL(guestDownload.headers().location, baseURL)
    expect(guestDownload.status()).toBe(307)
    expect(guestDownload.headers().location).toMatch(/^\/connexion\?/)
    expect(loginUrl.pathname).toBe("/connexion")
    expect(loginUrl.searchParams.get("from")).toBe("contrat-signe")
    expect(loginUrl.searchParams.get("callbackUrl")).toBe(signed.signedDocumentUrl)

    expect((await receipt.goto(`/sign/${requestId}`))?.status()).toBe(404)
    expect((await receipt.goto(completedPath))?.status()).toBe(200)
    await expect(receipt.getByRole("heading", { name: "Contrat déjà signé" })).toBeVisible()
    await expect(receipt.getByRole("link", { name: "Se connecter avec le compte client titulaire" })).toBeVisible()
    await expect(receipt.getByRole("link", { name: "Télécharger le PDF signé" })).toHaveCount(0)
    expect(await receipt.content()).not.toContain(contract.id)

    await login(recovery.request, thirdParty.email, password)
    await receipt.reload()
    await expect(receipt.getByRole("link", { name: "Télécharger le PDF signé" })).toHaveCount(0)
    const plainPdfUrl = `/api/contracts/${contract.id}/pdf/quote?download=1`
    expect((await recovery.request.get(plainPdfUrl)).status()).toBe(403)
    await receipt.goto(signed.signedDocumentUrl)
    await expect(receipt).toHaveURL(loginUrl.href)
    await expect(receipt.getByText(/connectez-vous avec le compte client titulaire/)).toBeVisible()
    await receipt.getByLabel("Email", { exact: true }).fill(user.email)
    await receipt.getByLabel("Mot de passe", { exact: true }).fill(password)
    const downloaded = receipt.waitForEvent("download")
    await receipt.getByRole("button", { name: "Se connecter" }).click()
    expect((await downloaded).suggestedFilename()).toContain("contrat-signe.pdf")
    await expect.poll(async () => (await (await recovery.request.get("/api/auth/session")).json()).user?.email).toBe(user.email)
    const ownerReceipt = await receipt.goto(completedPath)
    expect(ownerReceipt?.headers()["cache-control"]).toContain("no-store")
    await expect(receipt.getByRole("link", { name: "Télécharger le PDF signé" })).toHaveAttribute("href", signed.signedDocumentUrl)

    const pdf = await client.get(signed.signedDocumentUrl)
    expect(pdf.headers()["content-type"]).toBe("application/pdf")
    expect(pdf.headers()["content-disposition"]).toContain("contrat-signe.pdf")
    expect((await PDFDocument.load(await pdf.body())).getPageCount()).toBeGreaterThan(1)
    expect((await client.post("/api/sign", { data: { ...signing, documentId: newRequestId } })).status()).toBe(404)
    expect((await page.request.post(open, { data: { confirmed: true } })).status()).toBe(409)
    expect(await db.insuranceContract.findMany({ where: { userId: user.id } })).toMatchObject([{
      id: contract.id, contractNumber: contract.contractNumber, status: "approved", premium: 1350,
      validFrom: null, paidAt: null, signedQuoteStorageKey: expect.stringMatching(/^local-document:/),
    }])
    expect(await db.document.count({ where: { userId: user.id, type: "signature_locale" } })).toBe(1)
    expect(await db.document.count({ where: { userId: user.id, type: "contrat" } })).toBe(0)
    expect(await db.pendingSignature.count({ where: { userId: user.id } })).toBe(0)
    expect(await db.sepaSubscription.findUnique({ where: { userId: user.id } })).toBeNull()
    expect(await db.contractLifecyclePayment.count({ where: { contractId: contract.id } })).toBe(0)
    expect(await (await page.request.get(gestion)).json()).toMatchObject({
      signature: { signed: true },
      insuranceContracts: [expect.objectContaining({ id: contract.id, manualActivationAvailability: "eligible" })],
    })
  } finally {
    await recovery.close()
    await client.dispose()
    await db.adminActivityLog.deleteMany({ where: { targetType: "user", targetId: { in: [user.id, thirdParty.id] } } })
    await db.pendingSignature.deleteMany({ where: { userId: user.id } })
    await db.insuranceContract.deleteMany({ where: { userId: user.id } })
    await db.user.deleteMany({ where: { id: { in: [user.id, thirdParty.id] } } })
    await db.$disconnect()
  }
})
