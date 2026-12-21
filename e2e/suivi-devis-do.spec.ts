import { randomUUID } from "node:crypto"
import { expect, test } from "@playwright/test"
import { classifyDoQuoteChannel, type DoQuoteFunnelReport } from "../lib/do-quote-funnel"
import { PrismaClient } from "../lib/prisma-client"

const formPath = "/devis-dommage-ouvrage"
const trackPath = "/api/conversion/track"
const reportPath = "/api/gestion/suivi-devis-do"

test("les marqueurs Google Ads priment, les liens SEO internes ne sont pas des visites organiques", () => {
  const classify = (query: string, referrer = "") => classifyDoQuoteChannel(new URL(`https://optimum.example/${query}`), referrer)
  expect(classify("?gbraid=fixture", "https://www.google.fr/")).toBe("google_ads")
  expect(classify("?utm_source=Google&utm_medium=cpc")).toBe("google_ads")
  expect(classify("?utm_source=seo&utm_medium=do-profile-page", "https://www.google.fr/")).toBe("organic")
  expect(classify("?utm_source=seo&utm_medium=do-profile-page", "https://optimum.example/")).toBe("other")
  expect(classify("?utm_source=bing&utm_medium=cpc", "https://www.bing.com/")).toBe("other")
  expect(classify("", "https://google.fr.example.invalid/")).toBe("other")
})

test("les étapes suivent l’accord, gardent la source du premier clic et réutilisent le parcours au rechargement", async ({ page }) => {
  const measurements: { event: string; journey: { id: string; channel: string }; step: number }[] = []
  await page.route(`**${trackPath}`, async (route) => {
    measurements.push(route.request().postDataJSON())
    return route.fulfill({ json: { ok: true } })
  })

  await page.goto("/dommage-ouvrage?gclid=marqueur-fictif-qui-ne-doit-pas-etre-transmis")
  await page.getByRole("button", { name: "Accepter", exact: true }).click()
  await page.getByRole("link", { name: "Demander un devis dommages-ouvrage", exact: true }).first().click()
  await expect(page).toHaveURL(/\/devis-dommage-ouvrage\?/)
  await expect.poll(() => measurements.length).toBe(1)
  const first = measurements[0]
  expect(first).toEqual({ event: "do_quote_step", journey: { id: expect.any(String), channel: "google_ads" }, step: 1 })

  const form = page.locator("form")
  await page.getByPlaceholder("Ex: SCI Dupont").fill("Projet fictif de recette")
  await form.locator('input[type="text"]').nth(1).fill("10 rue de Paris")
  await form.locator('input[type="text"]').nth(2).fill("75001")
  await form.locator('input[type="text"]').nth(3).fill("Paris")
  await form.locator('input[type="tel"]').fill("0601020304")
  await form.locator('input[type="email"]').fill("prospect@example.invalid")
  await page.getByRole("button", { name: "Suivant →" }).click()
  await expect.poll(() => measurements.at(-1)).toEqual({ ...first, step: 2 })
  await page.reload()
  await expect.poll(() => measurements.length).toBe(3)
  expect(measurements[2]).toEqual({ ...first, step: 2 })

  await page.goto("/confidentialite")
  await page.getByRole("link", { name: "Modifier mes choix de confidentialité" }).click()
  await page.getByRole("button", { name: "Refuser", exact: true }).click()
  await page.goto(formPath)
  await expect(page.getByText("Étape 2 sur 5", { exact: true })).toBeVisible()
  await expect(page.getByRole("button", { name: "Suivant →" })).toBeEnabled()
  expect(measurements).toHaveLength(3)
  expect(await page.evaluate(() => sessionStorage.getItem("optimum-do-journey"))).toBeNull()
})

test("seule une nouvelle demande réellement enregistrée compte dans Gestion", async ({ page, request }) => {
  const db = new PrismaClient()
  const journey = { id: randomUUID(), channel: "organic" }
  const retryJourney = { ...journey, id: randomUUID() }
  const email = `${journey.id}@example.invalid`
  const quote = { email, data: { email, adresseConstruction: "10 rue de Test" }, quoteJourney: journey }
  try {
    expect((await request.get(reportPath)).status()).toBe(403)
    const { csrfToken } = await (await page.request.get("/api/auth/csrf")).json()
    await page.request.post("/api/auth/callback/credentials", {
      form: { csrfToken, email: process.env.E2E_ADMIN_EMAIL!, password: process.env.E2E_ADMIN_PASSWORD!, json: "true" },
    })
    expect((await (await page.request.get("/api/auth/session")).json()).user?.email).toBe(process.env.E2E_ADMIN_EMAIL)

    const baseline: DoQuoteFunnelReport = await (await page.request.get(reportPath)).json()
    expect(Array.isArray(baseline.channels.organic.steps)).toBe(true)
    const postStep = (step: number | string) => request.post(trackPath, {
      data: { event: "do_quote_step", step, journey, metadata: { email, value: "non conservée" } },
    })
    expect((await postStep("recorded")).status()).toBe(400)
    expect((await request.post(trackPath, { data: { event: "do_devis_completed", journey } })).status()).toBe(400)
    for (const step of [1, 3, 5, 5]) expect((await postStep(step)).ok()).toBe(true)
    expect((await request.post("/api/devis-dommage-ouvrage", { data: { quoteJourney: journey } })).status()).toBe(400)
    let report: DoQuoteFunnelReport = await (await page.request.get(reportPath)).json()
    expect(report.channels.organic.steps).toEqual(baseline.channels.organic.steps.map((count) => count + 1))
    expect(report.channels.organic.converted).toBe(baseline.channels.organic.converted)

    const saved = await request.post("/api/devis-dommage-ouvrage", { data: quote })
    expect(saved.ok()).toBe(true)
    expect(await saved.json()).toMatchObject({ ok: true })
    const replay = await request.post("/api/devis-dommage-ouvrage", { data: { ...quote, quoteJourney: retryJourney } })
    expect(await replay.json()).toMatchObject({ ok: true, duplicate: true })
    expect(await db.devisDommageOuvrageLead.count({ where: { email } })).toBe(1)
    const logs = await db.adminActivityLog.findMany({ where: { targetId: { in: [journey.id, retryJourney.id] } } })
    expect(logs.map((row) => row.action).sort()).toEqual([
      "conversion_do_quote_recorded", "conversion_do_quote_step_1", "conversion_do_quote_step_3", "conversion_do_quote_step_5",
    ])
    expect(logs.every((row) => row.details === '{"channel":"organic"}')).toBe(true)

    report = await (await page.request.get(reportPath)).json()
    expect(report.received).toBeGreaterThanOrEqual(baseline.received + 1)
    expect(report.channels.organic.converted).toBe(baseline.channels.organic.converted + 1)
    await page.goto("/gestion")
    const shortcuts = page.getByRole("navigation", { name: "Accès rapide sections gestion" })
    await expect(shortcuts.getByRole("link", { name: "Devis DO" })).toHaveCount(1)
    await shortcuts.getByRole("link", { name: "Parcours dommages-ouvrage", exact: true }).click()
    await expect(page).toHaveURL(/#suivi-devis-do$/)
    const section = page.locator("#suivi-devis-do")
    await expect(section.getByRole("row", { name: /Recherche naturelle détectée/ })).toBeVisible()
    await expect(section.getByRole("row", { name: /Recherche naturelle détectée/ }).getByRole("cell").last())
      .toHaveText(String(report.channels.organic.converted))
  } finally {
    await db.adminActivityLog.deleteMany({ where: { targetId: { in: [journey.id, retryJourney.id] } } })
    await db.devisDommageOuvrageLead.deleteMany({ where: { email } })
    await db.$disconnect()
  }
})
