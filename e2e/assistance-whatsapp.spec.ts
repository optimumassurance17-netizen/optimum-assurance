import { expect, test } from "@playwright/test"

test("Le contact réserve l’assistance client aux messages WhatsApp", async ({ page }) => {
  await page.goto("/contact")
  const assistance = page.getByRole("region", { name: "Assistance client" })
  await expect(assistance).toContainText("uniquement par message WhatsApp. Merci de ne pas appeler.")
  await expect(assistance.getByRole("link", { name: "Écrire à l’assistance sur WhatsApp" }))
    .toHaveAttribute("href", "/api/whatsapp/assistance")
  await expect(assistance.getByRole("link")).toHaveCount(1)
  await expect(page.getByRole("heading", { name: "Autres demandes" })).toBeVisible()
  await expect(page.getByRole("button", { name: "Envoyer", exact: true })).toBeVisible()
})

test("Si le chatbot ne répond pas, il propose uniquement l’assistance WhatsApp", async ({ page }) => {
  await page.route("**/api/chat", (route) => route.abort())
  await page.goto("/contact")
  const cookies = page.getByRole("button", { name: "Accepter", exact: true })
  if (await cookies.count()) await cookies.first().click()
  await page.getByRole("button", { name: "Ouvrir l'assistant" }).click()
  const chat = page.getByRole("dialog", { name: "Chat assistant Optimum Assurance" })
  await chat.getByPlaceholder("Posez votre question...").fill("J’ai besoin d’aide pour mon dossier.")
  await chat.getByRole("button", { name: "Envoyer", exact: true }).click()
  await expect(chat.getByText("Une erreur est survenue. Écrivez à l’assistance sur WhatsApp, sans appeler.")).toBeVisible()
  await expect(chat.getByRole("link", { name: "Écrire à l’assistance sur WhatsApp" }))
    .toHaveAttribute("href", "/api/whatsapp/assistance")
  await expect(chat.locator('a[href^="mailto:"], a[href^="tel:"]')).toHaveCount(0)
})

test("Le lien ouvre une conversation au numéro configuré avec le seul code de suivi", async ({ request }) => {
  const endpoint = "/api/whatsapp/assistance"
  const reference = "de9fdc3c-889a-4550-9eaa-68e9bd7a200b"
  const options = { maxRedirects: 0 }
  const general = await request.get(endpoint, options)
  expect(general.status()).toBe(302)
  const supportUrl = new URL(general.headers().location)
  expect(supportUrl.origin).toBe("https://wa.me")
  expect(supportUrl.pathname).toMatch(/^\/\d{8,15}$/)
  expect(supportUrl.searchParams.get("text")).toBe("Bonjour, j’ai besoin d’aide avec mon dossier.")

  const result = await request.get(`${endpoint}?reference=${reference}&phone=33123456789&text=ignore`, options)
  expect(result.status()).toBe(302)
  expect(result.headers()["referrer-policy"]).toBe("no-referrer")
  const incidentUrl = new URL(result.headers().location)
  expect(incidentUrl.origin).toBe(supportUrl.origin)
  expect(incidentUrl.pathname).toBe(supportUrl.pathname)
  expect(incidentUrl.searchParams.get("text")).toBe(`Bonjour, j’ai besoin d’aide. Mon code de suivi est ${reference}.`)

  const invalid = await request.get(`${endpoint}?reference=prospect%40example.test`, options)
  expect(invalid.headers().location).toBe(general.headers().location)
})
