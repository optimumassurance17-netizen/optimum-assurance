import { expect, test, type BrowserContext } from "@playwright/test"
import { checkPublicForm, makeReadOnlyContext } from "../scripts/prod-watchdog-forms.mjs"

const doPath = "/devis-dommage-ouvrage"
const draftKey = "optimum-devis-do-brouillon"

for (const path of [doPath, "/contact"]) {
  test(`le contrôle Watchdog accepte la page saine ${path}`, async ({ browser, baseURL }) => {
    const context: BrowserContext = await makeReadOnlyContext(browser)
    try {
      await checkPublicForm(await context.newPage(), new URL(path, baseURL).href)
    } finally {
      await context.close()
    }
  })
}

for (const scenario of [
  {
    name: "DO bloqué en chargement",
    path: doPath,
    html: "<h1>Dommage ouvrage — Devis en ligne</h1><p>Chargement…</p>",
    error: "DO : formulaire bloqué sur « Chargement… »",
  },
  {
    name: "DO sans formulaire",
    path: doPath,
    html: "<h1>Dommage ouvrage — Devis en ligne</h1>",
    error: "DO : formulaire de devis absent",
  },
  {
    name: "Contact sans formulaire",
    path: "/contact",
    html: "<h1>Contact et assistance Optimum Assurance</h1>",
    error: "Contact : formulaire absent",
  },
  {
    name: "Contact sans lien WhatsApp",
    path: "/contact",
    html: `<h1>Contact et assistance Optimum Assurance</h1>
      <form><label>Email * <input type="email" required></label>
      <label>Message * <textarea required></textarea></label>
      <button type="submit">Envoyer</button></form>`,
    error: "Contact : lien WhatsApp d’assistance absent",
  },
]) {
  test(`le contrôle Watchdog rejette la page HTTP 200 : ${scenario.name}`, async ({ page, baseURL }) => {
    const url = new URL(scenario.path, baseURL).href
    await page.route(url, (route) =>
      route.fulfill({ contentType: "text/html; charset=utf-8", body: `<main>${scenario.html}</main>` }))

    await expect(checkPublicForm(page, url, 500)).rejects.toThrow(scenario.error)
  })
}

test("DO : sauvegarde et reprise d’un brouillon fictif sur la preview locale, sans soumission", async ({ browser, baseURL }) => {
  const url = new URL(doPath, baseURL)
  const context: BrowserContext = await makeReadOnlyContext(browser)
  try {
    await context.route("**/*", (route) =>
      new URL(route.request().url()).origin === url.origin ? route.fallback() : route.abort())
    const page = await context.newPage()
    await checkPublicForm(page, url.href)
    const qualite = page.getByRole("combobox", { name: /Qualité du maître d[’']ouvrage/i })
    const nom = page.getByPlaceholder("Ex: SCI Dupont")
    const fictif = "SCI Fictive Recette Watchdog"
    await qualite.selectOption("promoteur")
    await nom.fill(fictif)
    await expect.poll(() => page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? "{}").data, draftKey))
      .toMatchObject({ qualiteMaitreOuvrage: "promoteur", raisonSociale: fictif })

    await page.reload()
    await expect(qualite).toHaveValue("promoteur")
    await expect(nom).toHaveValue(fictif)
    await expect(page.getByText("Brouillon auto-sauvegardé", { exact: false })).toBeVisible()
  } finally {
    await context.close()
  }
})
