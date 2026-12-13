import { randomUUID } from "node:crypto"
import { expect, test } from "@playwright/test"
import { PrismaClient } from "../lib/prisma-client"

test("fiche client : reprendre un remplacement réservé après rechargement et relancer sans recréer", async ({ page }) => {
  const db = new PrismaClient()
  const email = `demande-${randomUUID()}@example.invalid`
  const user = await db.user.create({ data: { email, passwordHash: "inutilisable", raisonSociale: "Entreprise de recette" } })
  const api = `/api/gestion/clients/${user.id}/demandes-paiement`
  try {
    expect((await page.request.get(api)).status()).toBe(403)
    const { csrfToken } = await (await page.request.get("/api/auth/csrf")).json()
    await page.request.post("/api/auth/callback/credentials", {
      form: { csrfToken, email: process.env.E2E_ADMIN_EMAIL!, password: process.env.E2E_ADMIN_PASSWORD!, json: "true" },
    })
    expect((await (await page.request.get("/api/auth/session")).json()).user?.email).toBe(process.env.E2E_ADMIN_EMAIL)
    await db.insuranceContract.create({
      data: {
        userId: user.id, contractNumber: `RC-${randomUUID()}`, productType: "rc_fabriquant",
        clientName: "Entreprise de recette", address: "Adresse administrative", premium: 1800, status: "active", paidAt: new Date(),
      },
    })
    expect(await (await page.request.get(api)).json()).toMatchObject({ rows: [], page: 1 })

    // L’interface est exercée avec des réponses de recette ; aucun service externe n'est appelé.
    const date = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10)
    const old = {
      id: randomUUID(), amountCents: 7200, reason: "Ancienne demande", email,
      methods: ["creditcard", "paybybank"], expiresOn: date, createdAt: new Date().toISOString(),
      status: "pending", molliePaymentId: null, paidAt: null, processing: false, replacesId: null,
      preparation: "ready", canShare: true, canCancel: true, canReplace: true, canVerify: true,
      canResume: false, canResend: true, emails: [],
    }
    const row = {
      id: randomUUID(), amountCents: 7250, reason: "Règlement indépendant", email,
      methods: ["creditcard", "paybybank"], expiresOn: date, createdAt: new Date().toISOString(),
      status: "pending", molliePaymentId: null as string | null, paidAt: null as string | null, processing: false,
      replacesId: old.id, preparation: "unconfirmed", canResume: true, canVerify: false, canResend: false,
      canShare: false, canCancel: false, canReplace: false,
      emails: [] as { id: string; kind: string; email: string; status: string; createdAt: string; sentAt: string | null }[],
    }
    let created = false
    let resumes = 0
    await page.route(`**${api}**`, async (route) => {
      const request = route.request()
      if (new URL(request.url()).searchParams.has("methods")) {
        return route.fulfill({ json: { methods: row.methods } })
      }
      if (request.method() === "GET") return route.fulfill({ json: { rows: created ? [row, old] : [old], page: 1, totalPages: 1 } })
      const body = request.postDataJSON()
      if (body.action === "create") {
        expect(created).toBe(false)
        expect(body).toMatchObject({ amount: "72.50", reason: row.reason, email, methods: row.methods, expiresOn: date, replacesId: old.id })
        expect(body.submissionKey).toMatch(/^[a-f0-9-]{36}$/)
        created = true
        Object.assign(old, { status: "canceled", canShare: false, canResend: false, canCancel: false, canReplace: false })
        return route.fulfill({ status: 503, json: { requestId: row.id, error: "Création Mollie non confirmée. Retrouvez la réservation dans l’historique pour vérifier le lien." } })
      }
      if (body.action === "resume") {
        expect(body).toEqual({ action: "resume", requestId: row.id })
        resumes++
        Object.assign(row, { preparation: "ready", canResume: false, canShare: true, canVerify: true, canResend: true, canCancel: true, canReplace: true })
        row.emails.push({ id: randomUUID(), kind: "initial", email, status: "failed", createdAt: new Date().toISOString(), sentAt: null })
        return route.fulfill({ json: { id: row.id, checkoutUrl: "https://checkout.example.invalid/fixture", emailSent: false } })
      }
      if (body.action === "resend") {
        expect(body.requestId).toBe(row.id)
        expect(body.email).toBe("comptabilite@example.invalid")
        row.email = body.email
        row.emails.push({ id: randomUUID(), kind: "reminder", email: row.email, status: "sent", createdAt: new Date().toISOString(), sentAt: new Date().toISOString() })
        return route.fulfill({ json: { emailSent: true, status: "pending" } })
      }
      expect(body.action).toBe("verify")
      Object.assign(row, { status: "paid", paidAt: new Date().toISOString(), molliePaymentId: "tr_fixture", canShare: false, canResend: false, canCancel: false, canReplace: false })
      return route.fulfill({ json: { status: "paid" } })
    })
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(`/gestion/clients/${user.id}`)
    await page.getByRole("tab", { name: "Paiements", exact: true }).click()
    const panel = page.getByRole("region", { name: "Demandes de paiement manuelles" })
    await panel.getByRole("button", { name: "Remplacer la demande", exact: true }).click()
    await panel.getByLabel("Montant (€)").fill("72,50")
    await panel.getByLabel("Motif", { exact: true }).fill(row.reason)
    await expect(panel.getByLabel("E-mail du destinataire")).toHaveValue(email)
    await panel.getByLabel("Date d’expiration", { exact: false }).fill(date)
    await panel.getByRole("checkbox", { name: "Carte bancaire" }).check()
    await panel.getByRole("checkbox", { name: /Pay by Bank/ }).check()
    await panel.getByRole("button", { name: "Remplacer et envoyer le nouveau lien" }).click()
    await expect(panel.getByText("Création Mollie non confirmée.", { exact: false })).toBeVisible()
    await page.reload()
    await page.getByRole("tab", { name: "Paiements", exact: true }).click()
    const replacement = panel.getByRole("listitem").filter({ hasText: row.reason })
    await expect(replacement.getByText("Lien à confirmer", { exact: true })).toBeVisible()
    await expect(panel.getByText("Annulée", { exact: true })).toBeVisible()
    await expect(replacement.getByRole("button", { name: "Renvoyer le lien" })).toHaveCount(0)
    await expect(replacement.getByRole("button", { name: "Annuler la demande" })).toHaveCount(0)
    await expect(replacement.getByRole("button", { name: "Remplacer la demande" })).toHaveCount(0)
    await replacement.getByRole("button", { name: "Reprendre la préparation" }).click()
    await expect(replacement.getByText("Lien prêt. L’envoi initial n’est pas confirmé", { exact: false })).toBeVisible()
    await expect(replacement.getByLabel("Lien de paiement", { exact: true })).toHaveValue("https://checkout.example.invalid/fixture")
    await replacement.getByRole("button", { name: "Renvoyer le lien" }).click()
    await replacement.getByLabel("Destinataire de la relance").fill("comptabilite@example.invalid")
    await replacement.getByRole("button", { name: "Envoyer la relance" }).click()
    await expect(replacement.getByText("Relance envoyée à comptabilite@example.invalid.")).toBeVisible()
    expect(resumes).toBe(1)
    await replacement.getByRole("button", { name: "Vérifier auprès de Mollie" }).click()
    await expect(replacement.getByText("Payée", { exact: true })).toBeVisible()
    await expect(replacement.getByRole("button", { name: "Annuler la demande" })).toHaveCount(0)
    await replacement.getByText("Détails et historique des e-mails (2)").click()
    await expect(replacement.getByText("Référence Mollie : tr_fixture")).toBeVisible()
  } finally {
    await db.insuranceContract.deleteMany({ where: { userId: user.id } })
    await db.user.delete({ where: { id: user.id } })
    await db.$disconnect()
  }
})
