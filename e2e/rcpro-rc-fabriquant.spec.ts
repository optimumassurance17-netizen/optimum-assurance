import { expect, test } from "@playwright/test"

const AUTHENTICATED_SESSION = {
  user: {
    id: "user_rcpro_test",
    email: "prospect.rcpro@example.com",
    name: "Prospect RC Pro",
  },
  expires: "2099-01-01T00:00:00.000Z",
}

const RC_PRO_FORM_DRAFT = {
  activity: "Conseil en informatique",
  revenue: 120000,
  employees: 3,
  riskLevel: 4,
  options: [],
} as const

async function dismissCookieBanner(page: import("@playwright/test").Page) {
  const acceptButton = page.getByRole("button", { name: "Accepter" })
  try {
    await acceptButton.click({ timeout: 2000 })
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

async function fillRcProFormUntilSummary(page: import("@playwright/test").Page) {
  await page.getByPlaceholder("Ex: Conseil en informatique").fill(RC_PRO_FORM_DRAFT.activity)
  await page.getByRole("spinbutton").nth(0).fill(String(RC_PRO_FORM_DRAFT.revenue))
  await page.getByRole("spinbutton").nth(1).fill(String(RC_PRO_FORM_DRAFT.employees))
  await page.getByRole("button", { name: "Continuer" }).click()
  await page.locator('input[type="range"]').evaluate((element, value) => {
    const input = element as HTMLInputElement
    input.value = String(value)
    input.dispatchEvent(new Event("input", { bubbles: true }))
    input.dispatchEvent(new Event("change", { bubbles: true }))
  }, RC_PRO_FORM_DRAFT.riskLevel)
  await page.getByRole("button", { name: "Continuer" }).click()
  await expect(page.getByRole("heading", { name: "Récapitulatif RC Pro" })).toBeVisible()
}

test.describe("RC Pro et RC fabriquant", () => {
  test("RC Pro : redirige vers la connexion avant l'enregistrement du devis", async ({ page }) => {
    await page.route("**/api/auth/register", async (route) => {
      const body = route.request().postDataJSON() as { automatic?: boolean; email?: string }
      expect(body.automatic).toBe(true)
      expect(body.email).toBe("prospect.rcpro@example.com")
      await route.fulfill({
        status: 400,
        contentType: "application/json",
        body: JSON.stringify({ error: "Un compte existe déjà avec cet email" }),
      })
    })
    await page.goto("/devis/rcpro")
    await dismissCookieBanner(page)
    await fillRcProFormUntilSummary(page)

    await expect(page.getByText("Le compte est créé automatiquement, puis le devis est enregistré.")).toBeVisible()
    await page.getByLabel("Email pour ouvrir l'espace client").fill("prospect.rcpro@example.com")

    await page.getByRole("button", { name: "Créer le compte et enregistrer le devis" }).click()

    await expect(page).toHaveURL(/\/connexion\?callbackUrl=%2Fdevis%2Frcpro%3Fresume%3D1/)
    const savedDraft = await page.evaluate(() => window.sessionStorage.getItem("optimum-rcpro-resume"))
    expect(savedDraft).toContain("Conseil en informatique")
  })

  test("RC Pro : reprend le devis après connexion et affiche le bon devoir de conseil", async ({ page }) => {
    await mockAuthenticatedSession(page)
    await page.route("**/api/rcpro/calculate", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ price: 987.65 }),
      })
    })
    await page.route("**/api/rcpro/create-quote", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          quote: {
            id: "rcpro_quote_123",
            price: 987.65,
          },
        }),
      })
    })
    await page.addInitScript((draft) => {
      window.sessionStorage.setItem("optimum-rcpro-resume", JSON.stringify(draft))
    }, {
      form: RC_PRO_FORM_DRAFT,
      step: 3,
      autoSubmit: true,
    })

    const devoirConseilPayload: { body: { page?: string; produit?: string } | null } = { body: null }
    await page.route("**/api/devoir-conseil/log", async (route) => {
      devoirConseilPayload.body = route.request().postDataJSON() as { page?: string; produit?: string }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ok: true, clientEmailSent: false }),
      })
    })

    await page.goto("/devis/rcpro?resume=1")
    await dismissCookieBanner(page)

    await expect(page).toHaveURL(/\/devis\/rcpro\/result\?id=rcpro_quote_123&price=987\.65/)
    await expect(page.getByRole("heading", { name: "Devis RC Pro — Résultat" })).toBeVisible()
    await expect(page.getByText(/assurance RC Pro/i)).toBeVisible()
    await expect(page.getByText(/niveau de risque et options/i)).toBeVisible()
    await expect(
      page.getByRole("region", { name: "Devoir de conseil" }).getByRole("link", { name: "CGV" })
    ).toBeVisible()
    await page.locator("#devoir-conseil-rcpro").check()
    await expect(page.getByText("Confirmation enregistrée.")).toBeVisible()
    expect(devoirConseilPayload.body?.page).toBe("rc_pro_result")
    expect(devoirConseilPayload.body?.produit).toBe("rc-pro")
  })

  test("RC fabriquant : parcours complet jusqu'à la confirmation", async ({ page }) => {
    await page.route("**/api/siret**", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          raisonSociale: "RC Battery SAS",
          dateCreationSociete: "2018-01-15",
        }),
      })
    })
    await page.route("**/api/auth/register", async (route) => {
      const body = route.request().postDataJSON() as { automatic?: boolean; email?: string }
      expect(body.automatic).toBe(true)
      expect(body.email).toBe("contact@rc-battery.example")
      await route.fulfill({
        status: 400,
        contentType: "application/json",
        body: JSON.stringify({ error: "Un compte existe déjà avec cet email" }),
      })
    })
    await page.route("**/api/devis-rc-fabriquant", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ok: true }),
      })
    })

    await page.goto("/devis-rc-fabriquant")
    await dismissCookieBanner(page)

    await page.getByLabel(/E-mail professionnel/i).fill("contact@rc-battery.example")
    await page.getByLabel(/^SIRET/i).fill("73282932000074")
    await expect(page.getByLabel(/Raison sociale/i)).toHaveValue("RC Battery SAS")
    await page.getByLabel(/Téléphone/i).fill("0601020304")
    await page.getByLabel(/Activité \/ produits fabriqués/i).fill("Fabrication de batteries lithium pour équipements industriels.")
    await page.getByRole("button", { name: "Continuer" }).click()

    await page.getByLabel(/Type de produit/i).selectOption({ label: "Batterie" })
    await page.getByLabel(/Zone de distribution/i).selectOption({ label: "Europe" })
    await page.getByLabel(/Produits certifiés CE/i).check()
    await page.getByLabel(/Tests thermiques \/ sécurité effectués/i).check()
    await page.getByRole("button", { name: "Continuer" }).click()

    await page.getByLabel(/CA annuel total estimé/i).fill("450000")
    await page.getByLabel(/CA export/i).fill("120000")
    await page.getByLabel(/Effectifs/i).fill("10-20")
    await page.getByRole("button", { name: "Continuer" }).click()

    await page.getByLabel(/Sinistres sur 5 ans/i).fill("0")
    await page.getByLabel(/J’accepte que mes données soient utilisées/i).check()
    await page.getByRole("button", { name: "Envoyer ma demande" }).click()

    await expect(page.getByText("Demande envoyée")).toBeVisible()
    await expect(page.getByText(/Nous avons bien reçu votre demande de devis RC Fabriquant/i)).toBeVisible()
    await expect(page.getByText("Un compte existe déjà avec cet email")).toBeVisible({ timeout: 15000 })
    await expect(page.getByText("contact@rc-battery.example")).toBeVisible()
  })
})
