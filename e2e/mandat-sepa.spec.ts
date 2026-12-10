import { test, expect } from "@playwright/test"

const AUTHENTICATED_SESSION = {
  user: {
    id: "user_e2e",
    email: "prospect@example.com",
    name: "Prospect Optimum",
  },
  expires: "2099-01-01T00:00:00.000Z",
}

const SIGNATURE_PAYLOAD = {
  siret: "73282932000074",
  chiffreAffaires: 80000,
  sinistres: 0,
  jamaisAssure: false,
  activites: ["Plomberie sanitaire"],
  tarif: {
    primeAnnuelle: 1480,
    primeMensuelle: 123.33,
    primeTrimestrielle: 370,
    franchise: 1000,
    plafond: 160000,
    details: { base: 1480, majorationSinistres: 0, majorationNouveau: 0, majorationActivites: 0 },
  },
  raisonSociale: "Renovarya",
  adresse: "10 rue de Paris",
  codePostal: "75001",
  ville: "Paris",
  email: "prospect@example.com",
  telephone: "0601020304",
  representantLegal: "Jean Martin",
  civilite: "M",
  insuranceProduct: "decennale",
  signedContractNumero: "CTR-1",
}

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
  await page.route("**/api/auth/csrf", async (route) => {
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ csrfToken: "test" }) })
  })
}

test.describe("Mandat SEPA décennale", () => {
  test("un contrat signé ouvre le formulaire sans le brouillon du navigateur", async ({ page }) => {
    await mockAuthenticatedSession(page)
    await page.route("**/api/client/decennale-paiement-session", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ available: true, signaturePayload: SIGNATURE_PAYLOAD }),
      })
    })

    await page.goto("/mandat-sepa")
    await dismissCookieBanner(page)

    await expect(page.getByRole("heading", { name: "IBAN et mandat SEPA" })).toBeVisible()
    await expect(page.getByText("Renovarya")).toBeVisible()
    await expect(page.locator("dd").filter({ hasText: /1.?480/ })).toBeVisible()

    await page.getByLabel("IBAN *", { exact: true }).fill("be68\u202f5390-0754\u00a07034")
    await page.getByPlaceholder("Nom du titulaire ou raison sociale").fill("Jean Martin")
    const sign = page.getByRole("button", { name: "Signer le mandat et continuer vers le paiement" })
    await sign.click()
    await expect(page.getByRole("alert").filter({ hasText: "Vous devez accepter le mandat SEPA" })).toBeVisible()
    await page.locator("#sepa-mandat").check()
    await sign.click()

    await expect(page).toHaveURL(/\/paiement$/)
    await expect(page.getByRole("heading", { name: "Paiement" })).toBeVisible()
    await expect(page.getByText("Plomberie sanitaire")).toBeVisible()
    await expect(page.getByText("BE68 5390 0754 7034", { exact: true })).toBeVisible()

    await page.getByRole("link", { name: "Modifier les coordonnées bancaires" }).click()
    await expect(page.locator("#sepa-mandat")).not.toBeChecked()
    await expect(page.getByLabel("IBAN *", { exact: true })).toHaveValue("BE68539007547034")
    await page.getByLabel("IBAN *", { exact: true }).fill("de89 3704-0044 0532 0130 01")
    await page.locator("#sepa-mandat").check()
    await sign.click()
    await expect(page.getByRole("alert").filter({ hasText: "Clé IBAN incorrecte" })).toBeVisible()
    await page.getByLabel("IBAN *", { exact: true }).fill("de89 3704-0044 0532 0130 00")
    await sign.click()
    await expect(page).toHaveURL(/\/paiement$/)
    await expect(page.getByText("DE89 3704 0044 0532 0130 00", { exact: true })).toBeVisible()
  })

  test("la reprise d'un contrat trimestriel conserve le montant et la périodicité signés", async ({ page }) => {
    await mockAuthenticatedSession(page)
    await page.route("**/api/client/decennale-paiement-session", (route) =>
      route.fulfill({ json: {
        available: true,
        signaturePayload: {
          ...SIGNATURE_PAYLOAD,
          signedContractData: { periodicitePrelevement: "trimestriel" },
        },
      } })
    )
    await page.route("**/api/mollie/create-payment", (route) =>
      route.fulfill({ json: { id: "pl_repriseTest", checkoutUrl: "/confirmation?payment_id=pl_repriseTest" } })
    )
    await page.route("**/api/mollie/payment-status**", (route) =>
      route.fulfill({ json: { status: "pending" } })
    )

    await page.goto("/mandat-sepa")
    await dismissCookieBanner(page)
    await expect(page.getByRole("heading", { name: "Paiement trimestriel" })).toBeVisible()
    await expect(page.getByText("1er montant à régler par carte : 430 €")).toBeVisible()
    await page.getByPlaceholder("FR76 1234 5678 9012 3456 7890 123").fill("FR7630006000011234567890189")
    await page.locator("#sepa-mandat").check()
    await page.getByRole("button", { name: "Signer le mandat et continuer vers le paiement" }).click()

    await expect(page.getByText("430 €", { exact: true })).toBeVisible()
    const [submission] = await Promise.all([
      page.waitForRequest((request) => request.url().endsWith("/api/mollie/create-payment") && request.method() === "POST"),
      page.getByRole("button", { name: "Payer le 1er trimestre par carte" }).click(),
    ])
    expect(submission.postDataJSON()).toMatchObject({
      amount: 430,
      method: "creditcard",
      metadata: { contractNumero: SIGNATURE_PAYLOAD.signedContractNumero, periodicite: "trimestriel", accepteMandat: true },
    })
    await expect(page).toHaveURL(/\/confirmation\?payment_id=pl_repriseTest/)
  })

  test("un mandat d’un autre contrat ne peut pas servir au paiement", async ({ page }) => {
    await mockAuthenticatedSession(page)
    await page.addInitScript((payload) => {
      sessionStorage.setItem("optimum-signature", JSON.stringify(payload))
      sessionStorage.setItem("optimum-mandat-sepa", JSON.stringify({
        iban: "BE68539007547034", titulaireCompte: "Ancien titulaire", accepteMandat: true, contractNumero: "ANCIEN",
      }))
    }, SIGNATURE_PAYLOAD)

    await page.goto("/paiement")
    await dismissCookieBanner(page)
    await expect(page).toHaveURL(/\/mandat-sepa$/)
    await expect(page.getByLabel("IBAN *", { exact: true })).toHaveValue("")
    await expect(page.locator("#sepa-mandat")).not.toBeChecked()
  })

  test("une reprise impossible reste sur la page et affiche l'erreur", async ({ page }) => {
    await mockAuthenticatedSession(page)
    await page.route("**/api/client/decennale-paiement-session", async (route) => {
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ error: "Erreur serveur" }),
      })
    })
    await page.route("**/api/client/decennale-reprise", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ step: "mandat", href: "/mandat-sepa", reason: "mandat_a_completer" }),
      })
    })

    await page.goto("/mandat-sepa")
    await dismissCookieBanner(page)

    await expect(page.getByText("Le mandat SEPA n'a pas pu être ouvert. Réessayez.")).toBeVisible()
    await expect(page).toHaveURL(/\/mandat-sepa$/)
    await expect(page.getByRole("button", { name: "Réessayer" })).toBeVisible()
  })
})
