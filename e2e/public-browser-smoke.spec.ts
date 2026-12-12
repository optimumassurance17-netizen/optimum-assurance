import { expect, test } from "@playwright/test"

const publicJourneys = [
  { path: "/devis", heading: /devis/i },
  { path: "/devis-dommage-ouvrage", heading: /dommage.ouvrage|devis/i },
  { path: "/devis-rc-fabriquant", heading: /fabricant|fabriquant|devis/i },
  { path: "/devis/rcpro", heading: /responsabilité|rc pro|devis/i },
  { path: "/assurance-titre", heading: /assurance titre/i },
]

for (const { path, heading } of publicJourneys) {
  test(`accès au parcours public ${path}, sans débordement horizontal`, async ({ page }) => {
    const response = await page.goto(path)
    expect(response?.ok()).toBe(true)
    await expect(page.getByRole("heading", { level: 1 }).first()).toHaveText(heading)
    await expect.poll(() => page.evaluate(() => {
      const { scrollWidth, clientWidth } = document.documentElement
      return scrollWidth - clientWidth
    })).toBe(0)
  })
}
