import { expect } from "@playwright/test"

export async function makeReadOnlyContext(browser) {
  const context = await browser.newContext({ serviceWorkers: "block" })
  await context.route("**/*", (route) =>
    ["GET", "HEAD", "OPTIONS"].includes(route.request().method()) ? route.continue() : route.abort())
  return context
}

/**
 * Vérifie le DOM utilisable, sans saisie, clic ni soumission.
 * La vérification HTTP de la page et de son type se fait séparément.
 */
export async function checkPublicForm(page, url, timeout = 8_000) {
  const { pathname, origin } = new URL(url)
  let response
  try {
    response = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 15_000 })
  } catch {
    throw new Error("navigateur : chargement du document impossible")
  }
  if (!response?.ok()) throw new Error(`navigateur : HTTP ${response?.status() ?? "sans réponse"}`)
  const finalUrl = new URL(page.url())
  if (finalUrl.origin !== origin || finalUrl.pathname !== pathname) {
    throw new Error(`navigateur : page inattendue après redirection (${finalUrl.pathname})`)
  }

  const main = page.getByRole("main")
  const form = main.locator("form")
  // Hors du runner Playwright, le rapport d’incident a besoin de son propre libellé.
  const check = async (locator, message, assertion) => {
    try {
      await assertion(expect(locator))
    } catch (cause) {
      throw new Error(message, { cause })
    }
  }
  const checkVisible = (locator, message) => check(locator, message, (value) => value.toBeVisible({ timeout }))
  const checkEnabled = (locator, message) => check(locator, message, (value) => value.toBeEnabled({ timeout }))

  if (pathname === "/devis-dommage-ouvrage") {
    const loading = main.getByText(/^Chargement(?:…|\.{3})$/).filter({ visible: true })
    try {
      await checkVisible(form, "DO : formulaire de devis absent")
    } catch (error) {
      if (await loading.count()) throw new Error("DO : formulaire bloqué sur « Chargement… »")
      throw error
    }
    await check(loading, "DO : l’écran « Chargement… » reste affiché", (value) => value.toHaveCount(0, { timeout }))
    const firstField = form.getByRole("combobox", { name: /Qualité du maître d[’']ouvrage/i })
    await checkVisible(firstField, "DO : premier champ « Qualité du maître d’ouvrage » absent")
    await check(firstField, "DO : le premier champ n’est pas obligatoire", (value) => value.toHaveJSProperty("required", true, { timeout }))
    await checkEnabled(firstField, "DO : premier champ désactivé")
    const next = form.getByRole("button", { name: /^Suivant(?:\s*→)?$/ })
    await checkVisible(next, "DO : bouton « Suivant » absent")
    await checkEnabled(next, "DO : bouton « Suivant » désactivé")
    return
  }
  if (pathname === "/contact") {
    await checkVisible(form, "Contact : formulaire absent")
    const email = form.getByRole("textbox", { name: /^E-?mail\s*\*?$/i })
    await checkVisible(email, "Contact : champ e-mail absent")
    await check(email, "Contact : le champ e-mail doit avoir le type email", (value) => value.toHaveAttribute("type", "email", { timeout }))
    await checkEnabled(email, "Contact : champ e-mail désactivé")
    const message = form.getByRole("textbox", { name: /^Message\s*\*?$/i })
    await checkVisible(message, "Contact : champ message absent")
    await checkEnabled(message, "Contact : champ message désactivé")
    const submit = form.getByRole("button", { name: "Envoyer", exact: true })
    await checkVisible(submit, "Contact : bouton « Envoyer » absent")
    await check(submit, "Contact : « Envoyer » n’est pas un bouton de soumission", (value) => value.toHaveJSProperty("type", "submit", { timeout }))
    await checkEnabled(submit, "Contact : bouton « Envoyer » désactivé")
    const assistance = main.getByRole("region", { name: "Assistance client" }).getByRole("link", { name: /WhatsApp/i })
    await checkVisible(assistance, "Contact : lien WhatsApp d’assistance absent")
    await check(assistance, "Contact : destination du lien WhatsApp incorrecte", (value) => value.toHaveAttribute("href", "/api/whatsapp/assistance", { timeout }))
    return
  }
  throw new Error(`navigateur : contrôle de formulaire non défini pour ${pathname}`)
}
