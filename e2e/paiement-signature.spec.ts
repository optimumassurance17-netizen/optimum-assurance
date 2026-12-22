import { test, expect } from "@playwright/test"

const AUTHENTICATED_SESSION = {
  user: {
    id: "user_e2e",
    email: "prospect@example.com",
    name: "Prospect Optimum",
  },
  expires: "2099-01-01T00:00:00.000Z",
}

const DECENNALE_SOUSCRIPTION = {
  siret: "73282932000074",
  chiffreAffaires: 80000,
  sinistres: 0,
  jamaisAssure: false,
  activites: ["Plomberie sanitaire"],
  tarif: {
    primeAnnuelle: 1200,
    primeMensuelle: 100,
    primeTrimestrielle: 300,
    franchise: 1000,
    plafond: 160000,
    details: {
      base: 1200,
      majorationSinistres: 0,
      majorationNouveau: 0,
      majorationActivites: 0,
    },
  },
  raisonSociale: "SARL Test Optimum",
  adresse: "10 rue de Paris",
  codePostal: "75001",
  ville: "Paris",
  email: "prospect@example.com",
  telephone: "0601020304",
  representantLegal: "Jean Test",
  civilite: "M",
  insuranceProduct: "decennale",
} as const

async function dismissCookieBanner(page: import("@playwright/test").Page) {
  const acceptBtn = page.getByRole("button", { name: "Accepter" })
  try {
    await acceptBtn.click({ timeout: 2000 })
  } catch {
    // Bandeau absent ou déjà accepté
  }
}

async function mockAuthenticatedSession(page: import("@playwright/test").Page) {
  await page.route("**/api/auth/session", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(AUTHENTICATED_SESSION),
    })
  })
}

test.describe("Tunnel signature et paiement", () => {
  test("Décennale : signature -> mandat SEPA -> paiement -> confirmation", async ({ page }) => {
    await mockAuthenticatedSession(page)
    let signatureRequests = 0
    let paymentRequests = 0

    await page.route("**/api/devoir-conseil/log", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ok: true }),
      })
    })

    await page.route("**/api/sign/create-request", async (route) => {
      if (++signatureRequests === 1) {
        await route.fulfill({ status: 502, body: "Échec technique privé" })
        return
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          signatureRequestId: "sig_test_123",
          contractNumero: "CTR-TEST-001",
          contractData: { numero: "CTR-TEST-001" },
          signatureLink: "/signature/callback?success=1",
        }),
      })
    })

    await page.route("**/api/mollie/create-payment", async (route) => {
      if (++paymentRequests === 1) {
        await route.fulfill({ status: 503, json: { error: "Échec technique privé" } })
        return
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          id: "pl_test123",
          checkoutUrl: "/confirmation?payment_id=pl_test123",
        }),
      })
    })

    await page.route("**/api/mollie/payment-status**", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          status: "paid",
          amount: 360,
          paymentId: "tr_test123",
          metadata: { type: "decennale_premier_trimestre" },
        }),
      })
    })

    await page.route("**/api/payments/record", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ok: true }),
      })
    })

    await page.route("**/api/documents/create", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ok: true }),
      })
    })

    await page.route("**/api/email/confirmation-souscription", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ok: true }),
      })
    })

    await page.addInitScript((payload) => {
      window.sessionStorage.setItem("optimum-souscription", JSON.stringify(payload))
    }, DECENNALE_SOUSCRIPTION)

    await page.goto("/signature")
    await dismissCookieBanner(page)

    await expect(page.getByRole("heading", { name: "Signature numérique" })).toBeVisible()

    await expect(page.getByRole("complementary", { name: "Avant de signer" }))
      .toContainText("vaut acceptation des conditions du document signé")
    await expect(page.getByText(/Ce bouton ouvre la page de signature sans signer le contrat/)).toBeVisible()
    const signButton = page.getByRole("button", { name: "Ouvrir la page de signature" })
    await expect(signButton).toBeDisabled()

    await page.locator("#devoir-conseil-signature").check()
    await expect(signButton).toBeEnabled()

    const signatureIncident = page.waitForRequest("**/api/incidents-client")
    await signButton.click()
    await expect(page.getByRole("alert").filter({ hasText: "L’ouverture de la signature" })).toContainText("Vérifiez d’abord")
    expect((await signatureIncident).postDataJSON()).toEqual({ kind: "signature", status: 502, reference: expect.any(String) })
    await expect(page.getByText("Échec technique privé")).toHaveCount(0)
    expect(signatureRequests).toBe(1)
    await signButton.click()

    await expect(page).toHaveURL(/\/signature\/callback\?success=1/)
    await expect(page.getByRole("heading", { name: "Signature enregistrée" })).toBeVisible()

    await page.getByRole("link", { name: "Mandat SEPA (déjà connecté)" }).click()

    await expect(page).toHaveURL(/\/mandat-sepa$/)
    await expect(page.getByRole("heading", { name: "IBAN et mandat SEPA" })).toBeVisible()

    await page.getByPlaceholder("FR76 1234 5678 9012 3456 7890 123").fill("FR7630006000011234567890189")
    await page.getByPlaceholder("Nom du titulaire ou raison sociale").fill("Jean Test")
    await page.locator("#sepa-mandat").check()

    await page.getByRole("button", { name: "Signer le mandat et continuer vers le paiement" }).click()

    await expect(page).toHaveURL(/\/paiement$/)
    await expect(page.getByRole("heading", { name: "Paiement" })).toBeVisible()
    await expect(page.getByText("Paiement sécurisé par Mollie")).toBeVisible()

    const payButton = page.getByRole("button", { name: "Payer le 1er mois par carte" })
    const paymentIncident = page.waitForRequest("**/api/incidents-client")
    await payButton.click()
    await expect(page.getByRole("alert").filter({ hasText: "L’ouverture du paiement" })).toContainText("ne payez pas une seconde fois")
    expect((await paymentIncident).postDataJSON()).toEqual({ kind: "paiement", status: 503, reference: expect.any(String) })
    await expect(page).toHaveURL(/\/paiement$/)
    expect(paymentRequests).toBe(1)
    await payButton.click()

    await expect(page).toHaveURL(/\/confirmation\?payment_id=pl_test123/)
    await expect(page.getByRole("heading", { name: "Paiement confirmé" })).toBeVisible()
    await expect(page.getByText(/Mollie confirme votre premier règlement par carte/)).toBeVisible()
    await expect(page.getByText(/dès qu’elle est disponible/)).toBeVisible()
    await expect(page.getByRole("link", { name: "Accéder à mon espace client" })).toBeVisible()
  })

  test("Décennale : la confirmation sans brouillon n’essaie pas de créer les documents", async ({ page }) => {
    const writings: string[] = []
    await page.route("**/api/mollie/payment-status**", async (route) => {
      await route.fulfill({ json: {
        id: "pl_test123", paymentId: "tr_test123", status: "paid",
        metadata: { type: "decennale_premier_trimestre" },
      } })
    })
    for (const endpoint of ["/api/documents/create", "/api/payments/record"]) {
      await page.route(`**${endpoint}`, async (route) => {
        writings.push(endpoint)
        await route.fulfill({ status: 409, json: { error: "Finalisation serveur" } })
      })
    }
    await page.goto("/confirmation?payment_id=pl_test123")
    await expect(page.getByRole("heading", { name: "Paiement confirmé" })).toBeVisible()
    await expect(page.getByText(/Suivez la mise en place du SEPA/)).toBeVisible()
    expect(writings).toEqual([])
  })

  for (const scenario of ["réseau interrompu", "statut absent"] as const) {
    test(`La vérification du paiement ne confond pas ${scenario} et refus`, async ({ page }) => {
      await page.route("**/api/mollie/payment-status**", async (route) => {
        if (scenario === "réseau interrompu") await route.abort()
        else await route.fulfill({ json: {} })
      })
      const report = page.waitForRequest("**/api/incidents-client")
      await page.goto("/confirmation?payment_id=pl_test123")
      await expect(page.getByRole("heading", { name: "Paiement à vérifier" })).toBeVisible()
      await expect(page.getByRole("alert").filter({ hasText: "Cela ne signifie pas qu’il a échoué" })).toBeVisible()
      await expect(page.getByRole("link", { name: "Réessayer le paiement" })).toHaveCount(0)
      const incident = await report
      expect(incident.postDataJSON()).toEqual({
        kind: "verification-paiement",
        reference: expect.any(String),
        ...(scenario === "statut absent" ? { status: 200 } : {}),
      })
      expect(await incident.headerValue("referer")).toBeNull()
    })
  }

  test("Un échec de paiement confirmé par Mollie reste affiché comme tel", async ({ page }) => {
    await page.route("**/api/mollie/payment-status**", (route) => route.fulfill({ json: { status: "failed" } }))
    await page.goto("/confirmation?payment_id=pl_test123")
    await expect(page.getByRole("heading", { name: "Paiement échoué" })).toBeVisible()
    await expect(page.getByRole("link", { name: "Réessayer le paiement" })).toBeVisible()
  })

  test("DO : confirmation de paiement contrat plateforme", async ({ page }) => {
    await page.route("**/api/mollie/payment-status**", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          status: "paid",
          metadata: { type: "insurance_contract" },
        }),
      })
    })

    await page.addInitScript(() => {
      window.sessionStorage.setItem("mollie_payment_id", "pay_do_contract_123")
      window.sessionStorage.setItem("mollie_payment_type", "insurance_contract")
    })

    await page.goto("/confirmation")
    await dismissCookieBanner(page)

    await expect(page.getByRole("heading", { name: "Paiement enregistré" })).toBeVisible()
    await expect(page.getByText(/contrat plateforme/i)).toBeVisible()
    await expect(page.getByRole("link", { name: "Accéder à mon espace client" })).toBeVisible()
  })
})
