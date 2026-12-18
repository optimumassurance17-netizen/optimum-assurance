import { randomUUID } from "node:crypto"
import { expect, test, type APIRequestContext } from "@playwright/test"
import bcrypt from "bcryptjs"
import { annualCertificatePeriod, nextCertificateYear } from "../lib/annual-certificate-period"
import { calendarDateInParis } from "../lib/decennale-reprise-passe"
import { PrismaClient } from "../lib/prisma-client"
import { testDatabaseUrl } from "../scripts/test-environment.mjs"

const endpoint = "/api/gestion/renouvellements-attestations"

async function login(request: APIRequestContext, email: string, password: string) {
  const { csrfToken } = await (await request.get("/api/auth/csrf")).json()
  await request.post("/api/auth/callback/credentials", { form: { csrfToken, email, password, json: "true" } })
  expect((await (await request.get("/api/auth/session")).json()).user?.email).toBe(email)
}

test("les renouvellements ne sont ni interrogeables ni modifiables sans accès Gestion", async ({ request }) => {
  expect((await request.get(endpoint)).status()).toBe(403)
  expect((await request.post(endpoint, { data: { action: "batch" } })).status()).toBe(403)
})

test("Chaque fiche donne accès au renouvellement ; Gestion génère individuellement et par lot", async ({ page, playwright, baseURL }) => {
  test.setTimeout(110_000)
  const adminEmail = process.env.E2E_ADMIN_EMAIL
  const adminPassword = process.env.E2E_ADMIN_PASSWORD
  test.skip(!adminEmail || !adminPassword, "Compte Gestion de recette non configuré")
  const prisma = new PrismaClient({ datasourceUrl: testDatabaseUrl(process.env.DATABASE_URL).href })
  const now = new Date()
  const inDecember = calendarDateInParis(now).slice(5, 7) === "12"
  const next = nextCertificateYear(now)
  const period = annualCertificatePeriod(inDecember ? next : next - 1)
  const shortcutYear = next === 2027 || next === 2028 ? 2027 : next
  const shortcutLabel = shortcutYear === 2027 ? "Générer l’attestation 2027" : "Générer l’attestation de l’année suivante"
  const paidAt = new Date(`${period.year - 1}-12-01T00:00:00Z`)
  const userIds: string[] = []
  const customer = await playwright.request.newContext({ baseURL })

  async function seed(name: string, status = "valide") {
    const uid = randomUUID()
    const password = randomUUID()
    const siret = `${String(1_000_000_000 + Math.floor(Math.random() * 1_000_000_000))}0018`
    const user = await prisma.user.create({ data: {
      email: `${uid}@example.test`, passwordHash: await bcrypt.hash(password, 10), raisonSociale: name, siret,
    } })
    userIds.push(user.id)
    const data = {
      insuranceProduct: "decennale", activites: ["Maçonnerie"], raisonSociale: name, siret,
      adresse: "5 rue Fictive", ville: "Lyon", codePostal: "69001", primeAnnuelle: 1200, franchise: 1000, plafond: 3000000,
      dateEffet: `${period.year - 1}-12-01`, dateEcheance: `${period.year - 1}-12-31`, periodicitePrelevement: "mensuel",
    }
    const contract = await prisma.document.create({ data: {
      userId: user.id, numero: `CTR-${uid}`, type: "contrat", createdAt: paidAt, data: JSON.stringify(data), status,
    } })
    const attestation = await prisma.document.create({ data: {
      userId: user.id, numero: `ATT-${uid}`, type: "attestation", createdAt: paidAt,
      data: JSON.stringify({ ...data, sourceContractId: contract.id, contractNumero: contract.numero }),
    } })
    await prisma.payment.createMany({ data: Array.from({ length: 14 }, (_, index) => {
      const number = index + 1
      return {
        userId: user.id, molliePaymentId: `virement_${uid}_${number}`, amount: 100, status: "paid", paidAt, createdAt: paidAt,
        metadata: JSON.stringify({
          type: "virement_externe", echeanceId: `decennale:${number}`, installmentNumber: String(number),
          contractNumero: contract.numero, virementReference: `RECETTE-BANQUE-${number}`,
        }),
      }
    }) })
    return { user, password, attestation, contract }
  }
  const responsePath = (id: string) => `/api/documents/renouvellements/${id}`
  try {
    const first = await seed("Client annuel fictif A")
    const second = await seed("Client annuel fictif B")
    const third = await seed("Client annuel fictif C")
    const blocked = await seed("Client annuel fictif suspendu", "suspendu")
    const withoutAttestation = await prisma.user.create({ data: {
      email: `${randomUUID()}@example.test`, passwordHash: "fixture", raisonSociale: "Client fictif sans attestation",
    } })
    userIds.push(withoutAttestation.id)
    await login(page.request, adminEmail!, adminPassword!)
    await page.addInitScript(() => localStorage.setItem("optimum-cookies-consent", "1"))
    await page.goto(`/gestion/clients/${withoutAttestation.id}`)
    await page.getByRole("link", { name: shortcutLabel, exact: true }).click()
    await expect(page.getByLabel("Année")).toHaveValue(String(shortcutYear))
    await expect(page.getByText("Génération impossible : aucune attestation décennale générale d’origine à renouveler pour cette sélection.")).toBeVisible()

    await page.goto(`/gestion/clients/${first.user.id}`)
    const shortcut = page.getByRole("link", { name: shortcutLabel, exact: true })
    if (shortcutYear === 2027) {
      await expect(shortcut).toHaveAttribute("href", `/gestion/renouvellements-attestations?client=${first.user.id}&year=2027`)
    }
    await shortcut.click()
    await expect(page.getByRole("heading", { name: "Renouvellement annuel des attestations" })).toBeVisible()
    await expect(page.getByLabel("Année")).toHaveValue(String(shortcutYear))
    await expect(page.getByLabel("Début de validité")).toHaveValue(`${shortcutYear}-01-01`)
    await expect(page.getByLabel("Fin de validité")).toHaveValue(`${shortcutYear}-12-31`)
    if (shortcutYear !== period.year) await page.getByLabel("Année").selectOption(String(period.year))
    await page.getByRole("button", { name: "Prévisualiser le PDF" }).click()
    const generate = page.getByRole("button", { name: `Générer l’attestation ${period.year}`, exact: true })
    await expect(generate).toHaveCount(0)
    await expect(page.getByTitle("Aperçu de l’attestation annuelle")).toBeVisible({ timeout: 20_000 })
    await page.getByRole("button", { name: "Fermer l’aperçu" }).click()
    await page.getByRole("button", { name: "Enregistrer la confirmation assureur" }).click()
    await page.getByLabel(/référence de l’accord de l’assureur/i).fill("Accord fictif A — maintien des garanties")
    await page.getByRole("button", { name: "Confirmer", exact: true }).click()
    await expect(page.getByText("Confirmation assureur enregistrée.")).toBeVisible()
    await generate.click()
    await expect(page.getByText("Attestation générée et archivée.")).toBeVisible()
    for (const candidate of [second, third]) {
      const confirmation = await page.request.post(endpoint, { data: {
        action: "confirm", documentId: candidate.attestation.id, period, evidence: "Accord fictif — maintien des garanties",
      } })
      expect(await confirmation.json()).toMatchObject({ ok: true })
    }
    const batch = await page.request.post(endpoint, { data: {
      action: "batch", ids: [first.attestation.id, second.attestation.id, third.attestation.id, blocked.attestation.id, first.attestation.id],
      period, publish: true, send: false,
    } })
    const result = await batch.json()
    expect(result).toMatchObject({ generated: 2, existing: 1, sent: 0, blocked: 1, errors: 0 })
    expect(result.rows).toHaveLength(4)
    const batchSend = await page.request.post(endpoint, { data: {
      action: "batch", ids: [first.attestation.id, second.attestation.id], period, publish: true, send: true,
    } })
    const sendResult = await batchSend.json()
    // La recette navigateur n’a pas de clé Resend : le lot doit signaler les échecs sans recréer de PDF.
    expect(sendResult).toMatchObject({ generated: 0, existing: 2, sent: 0, blocked: 0, errors: 2 })
    expect(sendResult.rows.map((row: { message: string }) => row.message)).toEqual([
      expect.stringContaining("Envoi non confirmé par Resend"), expect.stringContaining("Envoi non confirmé par Resend"),
    ])

    await login(customer, first.user.email, first.password)
    expect((await customer.get(endpoint)).status()).toBe(403)
    const own = result.rows.find((row: { documentId: string }) => row.documentId === first.attestation.id).versionId
    const other = result.rows.find((row: { documentId: string }) => row.documentId === second.attestation.id).versionId
    expect((await customer.get(responsePath(other))).status()).toBe(404)
    expect((await customer.get(responsePath(own))).headers()["content-type"]).toBe("application/pdf")
    const documents = await (await customer.get("/api/documents/list")).json()
    expect(documents).toContainEqual(expect.objectContaining({ type: "attestation_annuelle", href: responsePath(own) }))
    const { verificationToken, reference } = await prisma.decennaleAnnualVersion.findUniqueOrThrow({ where: { id: own } })
    expect(await (await customer.get(`/v/${verificationToken}`)).text()).toContain(reference)
    const termination = await prisma.resiliationRequest.create({ data: {
      userId: first.user.id, documentId: first.contract.id, status: "approved",
    } })
    expect(await (await customer.get(`/v/${verificationToken}`)).text()).toContain("Attestation non valide")
    await prisma.resiliationRequest.delete({ where: { id: termination.id } })
    await prisma.document.update({ where: { id: first.contract.id }, data: { status: "resilie" } })
    expect((await customer.get(responsePath(own))).status()).toBe(404)
    expect(await (await customer.get(`/v/${verificationToken}`)).text()).toContain("Attestation non valide")
  } finally {
    await customer.dispose()
    await prisma.decennaleAnnualVersion.deleteMany({ where: { edition: { document: { userId: { in: userIds } } } } })
    await prisma.adminActivityLog.deleteMany({ where: { targetId: { in: userIds } } })
    await prisma.user.deleteMany({ where: { id: { in: userIds } } })
    await prisma.$disconnect()
  }
})
