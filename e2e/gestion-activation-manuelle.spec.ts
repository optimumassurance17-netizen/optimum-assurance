import { createHash, randomUUID } from "node:crypto"
import { expect, test } from "@playwright/test"
import { hash } from "bcryptjs"
import { PDFDocument } from "pdf-lib"
import { calendarDateInParis } from "../lib/decennale-reprise-passe"
import { PrismaClient } from "../lib/prisma-client"

test("Gestion distingue la prise d’effet, le règlement et le mandat du contrat ciblé", async ({ page }) => {
  test.setTimeout(60_000)
  const db = new PrismaClient()
  const ref = randomUUID()
  const client = await db.user.create({
    data: { email: `${ref}@example.invalid`, raisonSociale: "Entreprise de recette", passwordHash: "inutilisable" },
  })
  const base = `/api/gestion/clients/${client.id}`
  const effectiveDate = "2040-06-15"
  const start = new Date("2040-06-14T22:00:00.000Z")
  const reason = "Prise d’effet confirmée, paiement à traiter séparément"
  const insurerApprovalReference = "ACCORD-ASSUREUR-2040"
  const contractNumber = `DEC-${ref.slice(0, 8)}`
  const draftNumber = `DO-${ref.slice(0, 8)}`
  const archivedNumber = `ARCH-${ref.slice(0, 8)}`
  const unsignedNumber = `NS-${ref.slice(0, 8)}`
  let standaloneLogId: string | undefined
  let contractId: string | undefined
  try {
    const contracts = {
      userId: client.id, clientName: "Entreprise de recette", address: "Rue de test", premium: 1500,
    }
    const contract = await db.insuranceContract.create({
      data: {
        ...contracts, contractNumber, productType: "decennale", status: "approved",
        insurerValidatedAt: new Date(), validFrom: start,
        siret: `${Math.floor(100_000_000 + Math.random() * 900_000_000)}00014`,
      },
    })
    contractId = contract.id
    const pdf = await PDFDocument.create()
    pdf.addPage().drawText("Contrat de recette signé")
    const bytes = Buffer.from(await pdf.save())
    const signed = await db.document.create({ data: {
      userId: client.id, type: "signature_locale", numero: `${contractNumber}-SIG`,
      data: JSON.stringify({
        context: { contractNumber }, localSignedPdfBase64: bytes.toString("base64"),
        localSignatureAudit: { documentHash: createHash("sha256").update(bytes).digest("hex"), signedAt: new Date().toISOString() },
      }),
    } })
    await db.insuranceContract.update({ where: { id: contract.id }, data: { signedQuoteStorageKey: `local-document:${signed.id}` } })
    await db.insuranceContract.create({
      data: { ...contracts, contractNumber: draftNumber, productType: "do", status: "draft" },
    })
    await db.insuranceContract.create({
      data: { ...contracts, contractNumber: unsignedNumber, productType: "decennale", status: "approved", insurerValidatedAt: new Date() },
    })
    await db.document.create({ data: { userId: client.id, type: "devis", numero: `DEV-${ref}`, data: "{}" } })
    await db.document.create({ data: { userId: client.id, type: "contrat", numero: archivedNumber, data: "{}" } })
    const { csrfToken } = await (await page.request.get("/api/auth/csrf")).json()
    await page.request.post("/api/auth/callback/credentials", {
      form: { csrfToken, email: process.env.E2E_ADMIN_EMAIL!, password: process.env.E2E_ADMIN_PASSWORD!, json: "true" },
    })
    expect((await (await page.request.get("/api/auth/session")).json()).user?.email).toBe(process.env.E2E_ADMIN_EMAIL)

    await page.route(`**${base}/demandes-paiement**`, (route) =>
      route.fulfill({ json: { rows: [], page: 1, totalPages: 1 } }))
    let reminders = 0
    await page.route(`**${base}/contrats/*/relance-mandat-sepa`, (route) => {
      expect(route.request().method()).toBe("POST")
      expect(new URL(route.request().url()).pathname).toBe(`${base}/contrats/${contract.id}/relance-mandat-sepa`)
      reminders++
      return route.fulfill({ json: { sent: true } })
    })
    const activationUrl = `${base}/contrats/${contract.id}/activation-manuelle`

    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(`/gestion/clients/${client.id}`)
    await page.getByRole("link", { name: "Activation manuelle des contrats", exact: true }).click({ timeout: 20_000 })
    await expect(page.getByRole("tab", { name: "Contrats", exact: true })).toHaveAttribute("aria-selected", "true", { timeout: 20_000 })
    const row = page.getByRole("row").filter({ hasText: contractNumber })
    await expect(row.getByText("Aucun encaissement confirmé sur ce contrat")).toBeVisible()
    await expect(row.getByText("Aucun échéancier SEPA enregistré", { exact: false })).toBeVisible()
    const activateLabel = "Activer le contrat sans mandat SEPA"
    await expect(page.getByRole("row").filter({ hasText: draftNumber }).getByRole("button", { name: activateLabel })).toHaveCount(0)
    const archive = page.getByRole("row").filter({ hasText: archivedNumber })
    await expect(archive).toBeVisible()
    await expect(archive.getByRole("button", { name: activateLabel })).toHaveCount(0)
    await expect(page.getByText(/pas sur les demandes ou les devis/)).toBeVisible()
    const unsigned = page.getByRole("row").filter({ hasText: unsignedNumber })
    const blockedButton = unsigned.getByRole("button", { name: activateLabel })
    await expect(blockedButton).toBeVisible()
    await expect(blockedButton).toBeDisabled()
    await expect(blockedButton).toHaveAccessibleDescription("La signature du contrat n’est pas archivée. Le mandat SEPA n’est pas le blocage.")
    await unsigned.getByRole("link", { name: "Voir le suivi des signatures" }).click()
    await expect(page.locator("#signature-contrat")).toBeVisible()
    await page.getByRole("link", { name: "Activation manuelle des contrats", exact: true }).click()
    await row.getByRole("link", { name: "Suivre le mandat SEPA" }).click()
    await expect(page.getByRole("tab", { name: "RIB et mandats SEPA" })).toHaveAttribute("aria-selected", "true")
    await page.getByRole("tab", { name: "Contrats", exact: true }).click()
    await row.getByRole("button", { name: activateLabel }).click()

    const dialog = page.getByRole("dialog", { name: `Activation manuelle — ${contractNumber}` })
    const confirm = dialog.getByRole("button", { name: "Confirmer l’activation" })
    await expect(dialog.getByLabel("Date de prise d’effet", { exact: true })).toHaveValue(effectiveDate)
    await dialog.getByLabel("Mode de règlement").selectOption("pending")
    await dialog.getByLabel("Motif de l’activation").fill(reason)
    const reference = dialog.getByLabel("Référence de l’accord assureur ou de la prise d’effet")
    await expect(confirm).toBeDisabled()
    await dialog.getByRole("checkbox", { name: /Je confirme avoir vérifié/ }).check()
    await expect(confirm).toBeDisabled()
    await reference.fill(insurerApprovalReference)
    const saved = page.waitForResponse((response) =>
      new URL(response.url()).pathname === activationUrl && response.request().method() === "POST")
    await confirm.click()
    const response = await saved
    expect(await response.json()).toMatchObject({ activation: { insurerApprovalReference } })
    expect(response.ok()).toBe(true)
    await expect(dialog).toBeHidden()
    await expect(row.getByText(/À effet au 15 juin 2040/)).toBeVisible()
    await expect(row.getByText("Aucun encaissement confirmé sur ce contrat")).toBeVisible()
    await expect(row.getByRole("link", { name: "Facture" })).toHaveCount(0)
    await expect(row.getByRole("link", { name: "Attestation" })).toHaveCount(0)
    expect(await (await page.request.get(base)).json()).toMatchObject({
      insuranceContracts: expect.arrayContaining([expect.objectContaining({
        id: contract.id, paidAt: null, manualActivation: expect.objectContaining({
          id: expect.any(String), effectiveDate: start.toISOString(), coverageUntil: expect.any(String),
          createdAt: expect.any(String), paymentMode: "pending", reason, insurerApprovalReference,
          standaloneMandateRecordedAt: null,
        }),
      })]),
    })
    await page.reload()
    await expect(row.getByText(`Référence de l’accord : ${insurerApprovalReference}`)).toBeVisible()
    await expect(row.getByRole("button", { name: activateLabel })).toHaveCount(0)
    await expect(row.getByText("Aucune signature enregistrée pour ce mandat.")).toBeVisible()
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"])
    await row.getByRole("button", { name: "Copier le lien client de signature du mandat" }).click()
    await expect(row.getByText("Lien copié.", { exact: false })).toBeVisible()
    const stored = await db.insuranceContractManualActivation.findUniqueOrThrow({ where: { contractId: contract.id } })
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(new URL(`/mandat-sepa/independant?contrat=${stored.id}`, page.url()).href)
    const remindButton = row.getByRole("button", { name: "Relancer la signature du mandat SEPA" })
    expect(reminders).toBe(0)
    await remindButton.click()
    await expect(row.getByText("Relance du mandat SEPA envoyée.")).toBeVisible()
    await expect(remindButton).toBeDisabled()
    expect(reminders).toBe(1)

    standaloneLogId = (await db.adminActivityLog.create({ data: {
      action: "manual_activation_standalone_sepa_mandate",
      targetType: "insurance_contract_manual_activation",
      targetId: stored.id,
      adminEmail: client.email,
    } })).id
    await page.reload()
    await expect(row.getByText(/Signature enregistrée le .*, sans prélèvement programmé/)).toBeVisible()
    await expect(row.getByRole("button", { name: "Copier le lien client de signature du mandat" })).toHaveCount(0)
    await expect(remindButton).toHaveCount(0)

    await page.getByRole("link", { name: "Demandes de règlement", exact: true }).click()
    await expect(page.getByRole("tab", { name: "Demandes de règlement", exact: true })).toHaveAttribute("aria-selected", "true")
    await expect(page.getByRole("region", { name: "Demandes de paiement manuelles" })).toBeVisible()
    await expect(row).toBeHidden()
    expect(await db.sepaSubscription.findUnique({ where: { userId: client.id } })).toBeNull()
    expect(await db.contractLifecyclePayment.count({ where: { contractId: contract.id } })).toBe(0)
  } finally {
    if (standaloneLogId) await db.adminActivityLog.delete({ where: { id: standaloneLogId } })
    if (contractId) await db.adminActivityLog.deleteMany({
      where: { targetType: "insurance_contract", targetId: contractId, action: "manual_activation_without_sepa" },
    })
    await db.insuranceContract.deleteMany({ where: { userId: client.id } })
    await db.user.delete({ where: { id: client.id } })
    await db.$disconnect()
  }
})

test("la décennale signée dans la GED s’active dans Gestion et reste accessible après reconnexion", async ({ page, playwright, baseURL }) => {
  const db = new PrismaClient()
  const password = randomUUID()
  const api = await playwright.request.newContext({ baseURL })
  const siret = `${Math.floor(100_000_000 + Math.random() * 900_000_000)}00014`
  const client = await db.user.create({
    data: { email: `${randomUUID()}@example.invalid`, raisonSociale: "Entreprise de recette", passwordHash: await hash(password, 4), siret },
  })
  const login = async (target: typeof api, email: string, value: string) => {
    const { csrfToken } = await (await target.get("/api/auth/csrf")).json()
    await target.post("/api/auth/callback/credentials", { form: { csrfToken, email, password: value, json: "true" } })
    expect((await (await target.get("/api/auth/session")).json()).user?.email).toBe(email)
  }
  try {
    const date = calendarDateInParis()
    const pdf = await PDFDocument.create()
    pdf.addPage().drawText("Exemplaire signé — chantier de recette")
    const bytes = Buffer.from(await pdf.save())
    const contract = await db.document.create({ data: {
      userId: client.id, type: "contrat", numero: `CTR-RECETTE-${randomUUID()}`, data: JSON.stringify({
        insuranceProduct: "decennale", raisonSociale: client.raisonSociale, siret,
        adresse: "5 rue du Test", codePostal: "75001", ville: "Paris", activites: ["Maçonnerie"],
        primeAnnuelle: 1200, dateEffetIso: date, localSignedPdfBase64: bytes.toString("base64"),
        localSignatureAudit: { documentHash: createHash("sha256").update(bytes).digest("hex"), signedAt: new Date().toISOString() },
      }),
    } })
    const endpoint = `/api/gestion/clients/${client.id}/contrats/${contract.id}/activation-manuelle`
    await login(api, client.email, password)
    expect((await api.post(endpoint, { data: {} })).status()).toBe(403)
    await login(page.request, process.env.E2E_ADMIN_EMAIL!, process.env.E2E_ADMIN_PASSWORD!)
    await page.goto(`/gestion/clients/${client.id}#fiche-contrats`)
    const card = page.getByRole("article").filter({ hasText: contract.numero })
    await card.getByRole("button", { name: "Activer le contrat sans mandat SEPA" }).click()
    const dialog = page.getByRole("dialog", { name: `Activation manuelle — ${contract.numero}` })
    await dialog.getByLabel("Mode de règlement").selectOption("bank_transfer")
    await dialog.getByLabel("Motif de l’activation").fill("Accord pour règlement par virement")
    await dialog.getByLabel(/Référence de l’accord assureur/).fill("ACCORD-GED-001")
    await dialog.getByRole("checkbox").check()
    const saved = page.waitForResponse((response) =>
      new URL(response.url()).pathname === endpoint && response.request().method() === "POST")
    await dialog.getByRole("button", { name: "Confirmer l’activation" }).click()
    expect((await saved).ok()).toBe(true)
    await expect(card.getByText("Aucun encaissement confirmé sur ce contrat")).toBeVisible()
    const activation = await db.insuranceContractManualActivation.findUniqueOrThrow({
      where: { documentId: contract.id }, include: { certificateDocument: true },
    })
    await expect(card.getByRole("link", { name: "Télécharger l’attestation" })).toBeVisible()
    await page.reload()
    await expect(card.getByText("Référence de l’accord : ACCORD-GED-001")).toBeVisible()
    const { csrfToken } = await (await api.get("/api/auth/csrf")).json()
    await api.post("/api/auth/signout", { form: { csrfToken, json: "true" } })
    await login(api, client.email, password)
    const certificate = activation.certificateDocument!
    expect(await api.get(`/api/documents/${certificate.id}/pdf`)).toBeOK()
    expect(await api.get(`/api/documents/${contract.id}/pdf`)).toBeOK()
    expect(await (await api.get(`/api/documents/${contract.id}`)).json()).toMatchObject({ manualOpening: true })
    expect((await api.get(`/api/documents/${contract.id}/echeancier`)).status()).toBe(404)
    expect(await (await api.get(`/v/${certificate.verificationToken}`)).text()).toContain("Attestation valide")
    expect(await (await api.get("/api/documents/list")).json()).toContainEqual(
      expect.objectContaining({ id: certificate.id, type: "attestation" }),
    )
    const renewals = await page.request.get(`/api/gestion/renouvellements-attestations?client=${client.id}`)
    expect(renewals).toBeOK()
    expect(await renewals.json()).toMatchObject({
      rows: [expect.objectContaining({
        id: certificate.id,
        blocked: "Attestation délivrée sur accord spécifique de l’assureur : renouvellement à vérifier.",
      })],
    })
    expect(await (await api.get("/api/client/autonomy-status")).json()).toMatchObject({
      manualDecennaleCoverage: { inForce: true }, firstDecennalePaymentDone: false, sepaMandateRequired: false,
    })
    expect(await db.sepaSubscription.findUnique({ where: { userId: client.id } })).toBeNull()
    expect(await db.payment.count({ where: { userId: client.id } })).toBe(0)
  } finally {
    await api.dispose()
    await db.user.delete({ where: { id: client.id } })
    await db.$disconnect()
  }
})
