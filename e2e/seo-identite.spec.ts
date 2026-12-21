import { expect, test } from "@playwright/test"
import { calculerTarifDommageOuvrage } from "../lib/tarification-dommage-ouvrage"

const doPriceGuide = "/guides/prix-assurance-dommages-ouvrage"
const doProfiles = ["auto-construction", "particulier", "constructeur-promoteur", "clos-et-couvert"]
  .map((slug) => `/dommage-ouvrage/${slug}`)

const paths = [
  "/", "/assurance-decennale", "/devis", "/devis-assurance-decennale-en-ligne", "/devis/rcpro",
  "/dommage-ouvrage", "/devis-dommage-ouvrage", "/devis-rc-fabriquant", "/assurance-titre",
  ...doProfiles, doPriceGuide,
  "/assurance-decennale/plombier", "/assurance-decennale/electricien", "/assurance-decennale/macon",
  "/assurance-decennale/couvreur", "/assurance-decennale/photovoltaique", "/verification-attestation", "/contact",
]

test("icônes Optimum stables, lisibles et accessibles à Googlebot-Image", async ({ request, page }) => {
  await page.goto("/")
  const ico = page.locator('head link[rel="icon"][href="/favicon.ico"]')
  await expect(ico).toHaveCount(1)
  await expect(page.locator('head link[rel="apple-touch-icon"]')).toHaveAttribute("href", "/apple-touch-icon.png")
  await expect(page.locator('head link[rel="manifest"]')).toHaveAttribute("href", "/manifest.webmanifest")
  const manifest = await (await request.get("/manifest.webmanifest")).json()
  expect(manifest.icons.map(({ purpose }: { purpose: string }) => purpose).sort()).toEqual(["any", "any", "maskable", "maskable"])

  const requester = { headers: { "User-Agent": "Googlebot-Image/1.0" } }
  const response = await request.get("/favicon.ico", requester)
  expect(response.ok()).toBe(true)
  expect(response.headers()["content-type"]).toMatch(/image\/.*icon/)
  const bytes = await response.body()
  expect(bytes.readUInt16LE(2)).toBe(1)
  expect(Array.from({ length: bytes.readUInt16LE(4) }, (_, i) => bytes[6 + i * 16])).toEqual([16, 32, 48, 96])
  const frame = bytes.readUInt32LE(6 + 2 * 16 + 12)
  const size = bytes.readUInt32LE(6 + 2 * 16 + 8)
  const png48 = await request.get("/icon-48.png", requester)
  expect(bytes.subarray(frame, frame + size)).toEqual(await png48.body())

  for (const [path, dimension] of [
    ["/icon-32.png", 32], ["/icon-48.png", 48], ["/icon-96.png", 96], ["/icon-192.png", 192],
    ["/icon-512.png", 512], ["/apple-touch-icon.png", 180], ["/icon-maskable-192.png", 192], ["/icon-maskable-512.png", 512],
  ] as const) {
    const png = await request.get(path, requester)
    expect(png.ok(), path).toBe(true)
    expect(png.headers()["content-type"]).toMatch(/^image\/png/)
    const data = await png.body()
    expect([data.readUInt32BE(16), data.readUInt32BE(20)], path).toEqual([dimension, dimension])
  }
  expect((await request.get("/vercel.svg")).status()).toBe(404)
  expect((await request.get("/next.svg")).status()).toBe(404)
})

test("les pages prioritaires répondent, ont une métadonnée unique et figurent dans le sitemap", async ({ request, page }) => {
  const index = await request.get("/sitemap.xml")
  expect(index.ok()).toBe(true)
  expect(index.headers()["content-type"]).toContain("xml")
  expect(await index.text()).toMatch(/<sitemapindex[\s\S]+sitemap-static\.xml[\s\S]+sitemap-programmatic\.xml[\s\S]+<\/sitemapindex>/)
  const xml = await (await request.get("/sitemap-static.xml")).text()
  expect(xml).not.toContain("<lastmod>")
  const xmlUrls = await page.evaluate((source) => {
    const doc = new DOMParser().parseFromString(source, "application/xml")
    if (doc.querySelector("parsererror") || doc.documentElement.localName !== "urlset") return []
    return Array.from(doc.getElementsByTagNameNS("*", "loc"), (el) => el.textContent)
  }, xml)
  const titles = new Set<string>()
  const descriptions = new Set<string>()

  for (const path of paths) {
    const response = await page.goto(path, { waitUntil: "domcontentloaded" })
    expect(response?.status(), path).toBe(200)
    const title = await page.title()
    expect(title, path).toContain("Optimum Assurance")
    expect(titles.has(title), title).toBe(false)
    titles.add(title)
    const description = await page.locator('head meta[name="description"]').getAttribute("content")
    expect(description?.trim().length, path).toBeGreaterThan(45)
    expect(descriptions.has(description!), path).toBe(false)
    descriptions.add(description!)
    const canonical = await page.locator('head link[rel="canonical"]').getAttribute("href")
    expect(new URL(canonical!).pathname, path).toBe(path)
    expect(xmlUrls.some((url) => new URL(url!).href === new URL(canonical!).href), path).toBe(true)
    const robots = await page.locator('head meta[name="robots"]').getAttribute("content")
    expect(robots, path).not.toContain("noindex")
    await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible()
  }
  expect(xmlUrls).toHaveLength(new Set(xmlUrls).size)
  expect(xmlUrls.some((url) => /^\/(?:espace-client|v|verify|gestion)(\/|$)/.test(new URL(url!).pathname))).toBe(false)
})

test("DO : le guide prix est lisible sans JavaScript et reflète le tarif indicatif", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, javaScriptEnabled: false, viewport: { width: 390, height: 844 } })
  try {
    const page = await context.newPage()
    await page.goto(`${doPriceGuide}?utm_source=recette`)
    await expect(page.locator('head link[rel="canonical"]')).toHaveAttribute("href", new RegExp(`${doPriceGuide}$`))
    await expect(page.getByRole("heading", { name: "Combien coûte une assurance dommages-ouvrage ?" })).toBeVisible()
    const table = page.getByRole("table", { name: /hors options.*sous réserve d’étude/ })
    const euros = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR", minimumFractionDigits: 0 })
    for (const cost of [80_000, 120_000, 200_000, 350_000, 600_000]) {
      const estimate = calculerTarifDommageOuvrage(cost)
      expect(estimate).not.toBeNull()
      const row = table.getByRole("row").filter({ has: page.getByRole("rowheader", { name: euros.format(cost) }) })
      await expect(row.getByRole("cell", { name: euros.format(estimate!.primeAnnuelle) })).toBeVisible()
    }
    const quote = page.getByRole("link", { name: "Demander un devis dommages-ouvrage", exact: true }).first()
    const quoteUrl = new URL((await quote.getAttribute("href"))!, baseURL)
    expect(quoteUrl.pathname).toBe("/devis-dommage-ouvrage")
    expect(quoteUrl.searchParams.get("entry_path")).toBe(doPriceGuide)
    await expect(page.locator('article a[href="/guides/dossier-dommage-ouvrage"]').first()).toBeVisible()
    const jsonLd = await page.locator("#jsonld-guide-prix-assurance-dommages-ouvrage").textContent()
    expect(JSON.parse(jsonLd!)["@graph"]).toEqual(expect.arrayContaining([
      expect.objectContaining({ "@type": "Article", headline: "Combien coûte une assurance dommages-ouvrage ?" }),
    ]))
  } finally {
    await context.close()
  }
})

test("DO : les pages de conseil mènent au devis et le formulaire est visible tôt sur mobile", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  for (const path of ["/dommage-ouvrage", ...doProfiles]) {
    await page.goto(path)
    const quote = page.getByRole("link", { name: "Demander un devis dommages-ouvrage", exact: true }).first()
    await expect(quote).toBeInViewport()
    await expect(quote).toHaveAttribute("href", /^\/devis-dommage-ouvrage\?/)
    await expect(page.getByRole("link", { name: "Voir des exemples de prix" })).toHaveAttribute("href", doPriceGuide)
  }
  await page.goto("/devis-dommage-ouvrage?utm_source=recette")
  await expect(page.locator('head link[rel="canonical"]')).toHaveAttribute("href", /\/devis-dommage-ouvrage$/)
  const form = page.locator("#formulaire")
  await expect(form.getByText("Étape 1 sur 5", { exact: true })).toBeInViewport()
  await expect(form.getByRole("combobox", { name: /Qualité du maître d[’']ouvrage/i })).toBeVisible()
  await expect(form.getByRole("button", { name: /Suivant/ })).toBeEnabled()
  await expect(page.getByRole("link", { name: "Exemples de prix en dommages-ouvrage" })).toHaveAttribute("href", doPriceGuide)
})

test("le graphe de la marque est cohérent et le maillage n’expose aucun dossier", async ({ page, request }) => {
  await page.goto("/")
  const graph = JSON.parse((await page.locator("#jsonld-home").textContent())!)["@graph"] as Array<Record<string, unknown>>
  expect(graph.filter((node) => node["@type"] === "InsuranceAgency")).toHaveLength(1)
  const agency = graph.find((node) => node["@type"] === "InsuranceAgency")!
  expect(agency).toMatchObject({ name: "Optimum Assurance", logo: { "@type": "ImageObject", width: 512, height: 512 } })
  expect(graph.find((node) => node["@type"] === "WebSite")?.publisher).toEqual({ "@id": agency["@id"] })
  expect(graph.find((node) => node["@type"] === "ItemList")?.itemListElement).toEqual(expect.arrayContaining([
    expect.objectContaining({ url: `${new URL(agency.url as string).origin}/assurance-decennale` }),
    expect.objectContaining({ url: `${new URL(agency.url as string).origin}/dommage-ouvrage` }),
  ]))
  const legalPaths = ["/espace-client", "/verification-attestation", "/devis/rcpro", "/devis-rc-fabriquant", "/contact", "/dommage-ouvrage#tous-risques-chantier", "/assurance-decennale/photovoltaique"]
  for (const path of legalPaths) {
    await expect(page.locator(`footer a[href="${path}"]`).first()).toBeVisible()
  }
  expect(await page.locator('footer a[href^="/v/"], footer a[href^="/verify/"]').count()).toBe(0)
  await page.goto("/dommage-ouvrage#tous-risques-chantier")
  await expect(page.locator("#tous-risques-chantier")).toContainText("La TRC est une option")
  const product = JSON.parse((await page.locator("#jsonld-do-hub").textContent())!)["@graph"] as Array<Record<string, unknown>>
  expect(product.find((node) => node["@type"] === "Service")?.provider).toEqual({ "@id": agency["@id"] })
  expect(product.find((node) => node["@type"] === "BreadcrumbList")?.itemListElement).toEqual([
    expect.objectContaining({ "@type": "ListItem", position: 1 }),
    expect.objectContaining({ "@type": "ListItem", position: 2 }),
  ])
  await page.goto("/avis")
  expect(await page.locator('script[type="application/ld+json"]').allTextContents()).not.toContainEqual(expect.stringMatching(/AggregateRating|ratingValue/))
  const privateResponse = await request.get("/espace-client")
  expect(await privateResponse.text()).toMatch(/<meta name="robots" content="noindex/)
  await page.goto("/espace-client")
  await expect(page).toHaveURL(/\/connexion\?callbackUrl=/)
})

test("la canonique ignore les paramètres de campagne et les Previews restent non indexables", async ({ request, page }) => {
  const response = await page.goto("/assurance-decennale?utm_source=recette")
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", /\/assurance-decennale$/)
  if (process.env.VERCEL_ENV === "preview") {
    expect(response?.headers()["x-robots-tag"]).toBe("noindex, nofollow")
  }
  const redirects = { maxRedirects: 0, headers: { Host: "optimum-assurance.fr" } }
  const naked = await request.get("/assurance-decennale?utm_source=recette", redirects)
  expect(naked.status()).toBe(308)
  expect(naked.headers().location).toBe("https://www.optimum-assurance.fr/assurance-decennale?utm_source=recette")
  expect((await request.get("/assurance-decennale", {
    maxRedirects: 0, headers: { Host: "www.optimum-assurance.fr" },
  })).status()).toBe(200)
  expect((await request.get("/assurance-decennale/route-inexistante-recette")).status()).toBe(404)
})

test("les liens de navigation et de pied de page pointent vers des routes accessibles", async ({ request, page }) => {
  await page.goto("/")
  const links = await page.locator('header a[href^="/"], footer a[href^="/"]').evaluateAll((anchors) => {
    const destinations = anchors
      .map((anchor) => new URL((anchor as HTMLAnchorElement).href))
      .filter((url) => url.origin === location.origin && !url.pathname.startsWith("/api/"))
    return [...new Set(destinations.map((url) => url.pathname))]
  })
  expect(links.length).toBeGreaterThan(15)
  for (let offset = 0; offset < links.length; offset += 6) {
    await Promise.all(links.slice(offset, offset + 6).map(async (path) => {
      expect((await request.get(path)).status(), path).toBe(200)
    }))
  }
})
