import { expect, test, type Page } from "@playwright/test"

async function openQuestionnaire(page: Page, path: string) {
  await page.goto(path)
  const cookies = page.getByRole("button", { name: "Accepter", exact: true })
  if (await cookies.count()) await cookies.first().click()
  await page.getByRole("button", { name: "Ouvrir le questionnaire guidé" }).click()
  return page.getByRole("region", { name: "Assistant IA du questionnaire" })
}

test("décennale : explication sans les réponses et report seulement après confirmation", async ({ page }) => {
  await page.route("**/api/questionnaire/explication", async (route) => {
    expect(route.request().postDataJSON()).toEqual({ product: "decennale", questionId: "chiffreAffaires" })
    await route.fulfill({ json: { explanation: "Utilisez votre chiffre d’affaires annuel.", source: "ia" } })
  })
  const wizard = await openQuestionnaire(page, "/devis")
  const next = wizard.getByRole("button", { name: "Valider la réponse" })
  await wizard.getByLabel("Quel est votre chiffre d’affaires annuel ?").fill("20000")
  await next.click()
  await expect(wizard.getByRole("alert")).toBeVisible()
  await wizard.getByLabel("Quel est votre chiffre d’affaires annuel ?").fill("80000")
  await wizard.getByRole("button", { name: "Expliquer cette question" }).click()
  await expect(wizard.getByRole("status")).toContainText("Explication IA")
  await next.click()
  await wizard.getByPlaceholder("Rechercher une activité").fill("plomberie sanitaire")
  await wizard.getByRole("checkbox", { name: "Plomberie sanitaire", exact: true }).check()
  await next.click()
  await wizard.getByLabel("Combien de sinistres avez-vous eus ces cinq dernières années ?").fill("1")
  await next.click()
  await wizard.getByRole("button", { name: "Passer cette question" }).click()
  await expect(wizard.getByRole("heading", { name: "Vérifiez vos réponses" })).toBeVisible()
  const form = page.locator("form")
  await expect(form.locator("#devis-chiffre-affaires")).toHaveValue("")
  await wizard.getByRole("button", { name: "Reporter dans le formulaire" }).click()
  await expect(form.locator("#devis-chiffre-affaires")).toHaveValue("80000")
  await expect(form.locator("#devis-sinistres")).toHaveValue("1")
  await expect(form.getByText("Informations sinistres requises")).toBeVisible()
  await expect(form.getByText("Plomberie sanitaire", { exact: true })).toBeVisible()
  await expect(page).toHaveURL(/\/devis$/)
})

test("DO : aide de secours, abandon sans modification puis préremplissage du brouillon", async ({ page }) => {
  await page.route("**/api/questionnaire/explication", (route) => route.abort())
  const wizard = await openQuestionnaire(page, "/devis-dommage-ouvrage")
  const next = wizard.getByRole("button", { name: "Valider la réponse" })
  await page.getByPlaceholder("Ex: SCI Dupont").fill("Société déjà saisie")
  await wizard.getByRole("combobox").selectOption("mandataire")
  const report = page.waitForRequest("**/api/incidents-client")
  await wizard.getByRole("button", { name: "Expliquer cette question" }).click()
  await expect(wizard.getByRole("status")).toContainText("Aide du formulaire")
  await expect(wizard.getByRole("alert")).toContainText("Vous pouvez continuer")
  const incident = await report
  expect(incident.postDataJSON()).toEqual({ kind: "explication-devis", reference: expect.any(String) })
  expect(await incident.headerValue("referer")).toBeNull()
  expect(await incident.headerValue("cookie")).toBeNull()
  await wizard.getByRole("button", { name: "Fermer et utiliser le formulaire" }).click()
  await expect(page.locator("#do-qualite")).toHaveValue("particulier_habitation")
  await wizard.getByRole("button", { name: "Ouvrir le questionnaire guidé" }).click()
  await wizard.getByRole("combobox").selectOption("mandataire")
  await next.click()
  await wizard.getByRole("combobox").selectOption("immeuble_logements")
  await next.click()
  await wizard.getByLabel("Quelle est la surface de la construction (m²) ?").fill("140")
  await next.click()
  await wizard.getByLabel("Quelle est la superficie totale de l’ouvrage (m²) ?").fill("160")
  await next.click()
  await wizard.getByLabel("Quel est le coût des travaux et des VRD (€) ?").fill("250000")
  await next.click()
  await wizard.getByRole("button", { name: "Reporter dans le formulaire" }).click()
  await expect(page.locator("#do-qualite")).toHaveValue("mandataire")
  await expect(page.getByPlaceholder("Ex: SCI Dupont")).toHaveValue("Société déjà saisie")
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("optimum-devis-do-brouillon") || "{}").data)).toMatchObject({
    typeOuvrage: "immeuble_logements", surfaceConstruction: 140, superficieOuvrage: 160, coutTravauxVrd: 250000,
  })
  await expect(page).toHaveURL(/\/devis-dommage-ouvrage$/)
})

test("l’API rejette les questions inconnues et les réponses envoyées par erreur", async ({ request }) => {
  for (const data of [
    { product: "do", questionId: "sinistres" },
    { product: "decennale", questionId: "sinistres", answer: "1" },
  ]) {
    const response = await request.post("/api/questionnaire/explication", { data })
    expect(response.status()).toBe(400)
  }
})

test("les rapports d’incident n’acceptent que des codes techniques prédéfinis", async ({ request }) => {
  const incident = { kind: "signature-document", reference: "de9fdc3c-889a-4550-9eaa-68e9bd7a200b", status: 503 }
  const endpoint = "/api/incidents-client"
  expect((await request.post(endpoint, { data: incident })).status()).toBe(204)
  expect((await request.post(endpoint, { data: { ...incident, email: "prospect@example.test" } })).status()).toBe(400)
  expect((await request.post(endpoint, { data: { ...incident, reference: "not-an-id" } })).status()).toBe(400)
  expect((await request.post(endpoint, { data: { ...incident, kind: "toString" } })).status()).toBe(400)
  expect((await request.post(endpoint, { data: incident, headers: { "Sec-Fetch-Site": "cross-site" } })).status()).toBe(403)
})
