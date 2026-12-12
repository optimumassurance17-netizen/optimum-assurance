import { expect, test } from "@playwright/test"

const paths = [
  "/", "/assurance-decennale", "/devis", "/devis-assurance-decennale-en-ligne", "/devis/rcpro",
  "/dommage-ouvrage", "/devis-dommage-ouvrage", "/devis-rc-fabriquant", "/assurance-titre",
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
