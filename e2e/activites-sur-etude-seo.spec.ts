import { expect, test } from "@playwright/test"

const activites = [
  { slug: "deratisation", label: "Dératisation", titre: "Assurance dératisation : étude décennale", id: "deratisation", contenu: /rats et les souris/i },
  { slug: "desinsectisation", label: "Désinsectisation", titre: "Assurance désinsectisation : étude décennale", id: "desinsectisation", contenu: /punaises de lit, cafards/i },
  { slug: "traitement-des-bois", label: "Traitement des bois", titre: "Assurance décennale : traitement des bois et termites", id: "traitement-bois", contenu: /traitement préventif ou curatif des bois/i },
]

test.use({ javaScriptEnabled: false })

test("les trois fiches sont accessibles sans JavaScript depuis le catalogue et le sitemap", async ({ page, request }) => {
  const index = await request.get("/sitemap.xml")
  expect(index.ok()).toBe(true)
  expect(await index.text()).toContain("/sitemap-static.xml</loc>")
  const sitemap = await request.get("/sitemap-static.xml")
  expect(sitemap.ok()).toBe(true)
  const xml = await sitemap.text()

  for (const { slug, label, titre, id, contenu } of activites) {
    const path = `/assurance-decennale/${slug}`
    await page.goto("/assurance-decennale/activites")
    const link = page.locator("#activites-sur-etude").getByRole("link", { name: label, exact: true })
    await expect(link).toHaveAttribute("href", path)
    const response = await page.goto(path)
    expect(response?.status()).toBe(200)
    expect((await response?.headerValue("x-robots-tag")) ?? "").not.toMatch(/noindex/i)
    await expect(page.getByRole("heading", { name: titre, level: 1 })).toBeVisible()
    expect(await page.title()).toContain(titre)
    await expect(page.getByText(contenu).first()).toBeVisible()
    await expect(page.getByText(/estimation est de 2,3\s*%/)).toBeVisible()
    await expect(page.getByRole("link", { name: "Demander une étude personnalisée" })).toHaveAttribute("href", `/etude/domaine?activite=${id}`)
    const canonical = page.locator('head link[rel="canonical"]')
    await expect(canonical).toHaveCount(1)
    const url = new URL((await canonical.getAttribute("href"))!)
    expect(url.pathname + url.search).toBe(path)
    expect(xml).toContain(`<loc>${url.href}</loc>`)
    for (const robots of await page.locator('head meta[name="robots"], head meta[name="googlebot"]').all()) {
      expect(await robots.getAttribute("content")).not.toMatch(/noindex/i)
    }
  }
})
