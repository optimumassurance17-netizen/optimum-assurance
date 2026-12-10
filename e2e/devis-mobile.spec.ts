import { expect, test, type Page } from "@playwright/test"

async function expectNoHorizontalOverflow(page: Page) {
  await expect.poll(() => page.evaluate(() => {
    const root = document.documentElement
    return root.scrollWidth - root.clientWidth
  })).toBe(0)
}

for (const width of [320, 390]) {
  test.describe(`Devis sur mobile (${width} px)`, () => {
    test.use({ viewport: { width, height: 900 }, isMobile: true, hasTouch: true })

    test("les étapes du devis décennale restent dans l’écran", async ({ page }) => {
      await page.goto("/devis")
      await expect(page.getByText("Étape 1 sur 6", { exact: true })).toBeVisible()
      await expect(page.locator('[aria-current="step"]')).toContainText("Devis")
      await expect(page.getByText("Paiement", { exact: true })).toBeInViewport()
      await expectNoHorizontalOverflow(page)
    })

    test("les étapes de la souscription dommages-ouvrage restent dans l’écran", async ({ page }) => {
      await page.addInitScript(() => {
        sessionStorage.setItem("optimum-do-souscription", JSON.stringify({
          productType: "do",
          email: "prospect@example.com",
          raisonSociale: "SCI Test",
          projectName: "Chantier de test",
          projectAddress: "1 rue de Paris",
          premium: 3000,
        }))
      })
      await page.goto("/souscription-dommage-ouvrage")
      await expect(page.getByText("Étape 3 sur 4", { exact: true })).toBeVisible()
      await expect(page.locator('[aria-current="step"]')).toContainText("Souscription")
      await expect(page.getByText("Virement", { exact: true })).toBeInViewport()
      await expectNoHorizontalOverflow(page)
    })

    test("le champ SIRET et le bouton Remplir du devis RC fabricant tiennent dans l’écran", async ({ page }) => {
      await page.goto("/devis-rc-fabriquant")
      for (const control of [page.getByLabel(/^SIRET/), page.getByRole("button", { name: "Remplir", exact: true })]) {
        await expect(control).toBeVisible()
        await expect.poll(() => control.evaluate((element) => {
          const { left, right } = element.getBoundingClientRect()
          return left >= 0 && right <= document.documentElement.clientWidth
        })).toBe(true)
      }
      await expectNoHorizontalOverflow(page)
    })
  })
}
