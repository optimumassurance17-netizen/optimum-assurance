import { expect, test } from "@playwright/test"

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("optimum-cookies-consent", "1"))
  await page.route("**/api/auth/register", (route) => route.abort())
})

test("les nouvelles activités sont proposées sur étude sans modifier la liste tarifée", async ({ page }) => {
  await page.goto("/devis")

  await page.getByLabel("Catégorie", { exact: true }).selectOption({ label: "Toutes les catégories" })
  const activitesTarifees = page.getByLabel("Activités à assurer")
  await expect(activitesTarifees.locator("option").filter({ hasText: /dératisation|désinsectisation|traitement des bois/i })).toHaveCount(0)
  await expect(activitesTarifees.locator('option[value="Traitement bois"]')).toHaveCount(1)
  await expect(activitesTarifees.locator("option").filter({ hasText: /Traitement termites et injection/ })).toHaveCount(1)

  await expect(page.getByRole("link", { name: "Dératisation", exact: true })).toHaveAttribute("href", "/etude/domaine?activite=deratisation")
  await expect(page.getByRole("link", { name: "Traitement des bois", exact: true })).toHaveAttribute("href", "/etude/domaine?activite=traitement-bois")
  await expect(page.getByText(/tarif indicatif est de 2,3\s*% du chiffre d'affaires annuel/)).toBeVisible()
  await page.getByRole("link", { name: "Désinsectisation", exact: true }).click()
  await expect(page.getByRole("checkbox", { name: /désinsectisation/i })).toBeChecked()
  await expect(page.getByRole("checkbox", { name: /dératisation/i })).not.toBeChecked()
})

test("la demande d’étude transmet plusieurs activités et méthodes sans exiger de texte libre", async ({ page }) => {
  await page.route("**/api/etude", (route) => route.fulfill({ json: { ok: true } }))
  await page.goto("/etude/domaine?activite=traitement-bois")
  await expect(page.getByRole("checkbox", { name: /traitement des bois/i })).toBeChecked()
  await expect(page.getByText(/renseignez votre chiffre d’affaires/i)).toBeVisible()
  const ca = page.getByLabel(/chiffre d'affaires annuel estimé/i)
  await ca.fill("100 000")
  const estimation = page.getByText(/^Estimation annuelle :/)
  await expect(estimation).toHaveText(/2\s300,00\s€/)

  await page.getByRole("checkbox", { name: /dératisation/i }).check()
  await page.getByRole("checkbox", { name: /désinsectisation/i }).check()
  await page.getByRole("checkbox", { name: "Pulvérisation chimique", exact: true }).check()
  await page.getByRole("checkbox", { name: "Vapeur", exact: true }).check()
  await page.getByRole("checkbox", { name: "Cryogénie", exact: true }).check()
  await expect(estimation).toHaveText(/2\s300,00\s€/)
  await ca.fill("120 050")
  await expect(estimation).toHaveText(/2\s761,15\s€/)
  await page.getByLabel(/Email professionnel/).fill("prospect-fictif@example.com")

  const request = page.waitForRequest((req) => new URL(req.url()).pathname === "/api/etude" && req.method() === "POST")
  await page.getByRole("button", { name: "Envoyer ma demande d'étude" }).click()
  expect((await request).postDataJSON()).toMatchObject({
    email: "prospect-fictif@example.com",
    data: {
      type: "domaine_non_liste",
      chiffreAffairesApprox: 120050,
      descriptionActivite: "Activités déclarées : Dératisation, Désinsectisation, Traitement des bois.\nMéthodes utilisées : Pulvérisation chimique, Vapeur, Cryogénie.",
    },
  })
  await expect(page.getByRole("heading", { name: "Demande enregistrée" })).toBeVisible()
})

test("une autre activité reste déclarable en texte libre", async ({ page }) => {
  await page.route("**/api/etude", (route) => route.fulfill({ json: { ok: true } }))
  await page.goto("/etude/domaine?activite=inconnue")

  await expect(page.getByRole("checkbox", { name: /dératisation|désinsectisation|traitement des bois/i, checked: true })).toHaveCount(0)
  await page.getByLabel(/chiffre d'affaires annuel estimé/i).fill("100 000")
  await expect(page.getByText(/^Estimation annuelle :/)).toHaveCount(0)
  await page.getByLabel(/Email professionnel/).fill("autre-prospect@example.com")
  const submit = page.getByRole("button", { name: /envoyer ma demande/i })
  await submit.click()
  await expect(page.getByText(/décrivez votre activité ou domaine en au moins 20 caractères/i)).toBeVisible()

  const description = "Restauration de menuiseries anciennes en atelier."
  await page.getByLabel(/Décrivez votre activité/).fill(description)
  const request = page.waitForRequest((req) => new URL(req.url()).pathname === "/api/etude" && req.method() === "POST")
  await submit.click()
  expect((await request).postDataJSON().data.descriptionActivite).toBe(description)
  await expect(page.getByRole("heading", { name: "Demande enregistrée" })).toBeVisible()
})
