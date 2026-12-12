import { expect, test } from "@playwright/test"

test("L’assistant guide un client DO sur mobile avec le bon mode de paiement", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 })
  await page.goto("/devis-dommage-ouvrage")
  const cookies = page.getByRole("button", { name: "Accepter", exact: true })
  if (await cookies.count()) await cookies.first().click()
  const launcher = page.getByRole("button", { name: "Ouvrir l'assistant" })
  await launcher.click()
  const chat = page.getByRole("dialog", { name: "Chat assistant Optimum Assurance" })
  await expect(chat).toBeInViewport({ ratio: 1 })
  await chat.getByRole("button", { name: "Comment se passe le paiement ?" }).click()
  await expect(chat.getByText("Guide Optimum")).toBeVisible()
  await expect(chat.getByText(/virement unique/)).toBeVisible()
  await expect(chat.getByText(/prélèvement SEPA/)).toHaveCount(0)
  await expect(chat.getByRole("link", { name: /ouvrir mon espace client/i })).toHaveAttribute("href", "/espace-client")
  await chat.getByRole("textbox", { name: "Votre question" }).press("Escape")
  await expect(chat).toBeHidden()
  await expect(launcher).toBeFocused()
})

test("L’interface distingue une orientation IA et ne rend que les liens connus", async ({ page }) => {
  await page.route("**/api/chat", (route) => route.fulfill({
    json: { reply: "Remplissez la demande d’étude dédiée.", source: "ia", links: ["titre", "https://example.test"], product: null },
  }))
  await page.goto("/contact")
  const cookies = page.getByRole("button", { name: "Accepter", exact: true })
  if (await cookies.count()) await cookies.first().click()
  await page.getByRole("button", { name: "Ouvrir l'assistant" }).click()
  const chat = page.getByRole("dialog")
  const input = chat.getByRole("textbox", { name: "Votre question" })
  await input.fill("Je veux protéger une acquisition immobilière")
  await input.press("Enter")
  await expect(chat.getByText("Orientation par l’IA")).toBeVisible()
  await expect(chat.getByRole("link", { name: /assurance titre/i })).toHaveAttribute("href", "/assurance-titre")
  await expect(chat.locator('a[href^="https://example.test"]')).toHaveCount(0)
})

test("L’API refuse les questions invalides et ne confirme pas un paiement personnel", async ({ request }) => {
  for (const data of [{}, { message: ["Bonjour"] }, { message: "x".repeat(501) }]) {
    expect((await request.post("/api/chat", { data })).status()).toBe(400)
  }
  const result = await request.post("/api/chat", {
    data: { message: "J’ai déjà payé, dois-je recommencer ?", product: "decennale" },
  })
  expect(result.ok()).toBeTruthy()
  expect(result.headers()["cache-control"]).toContain("no-store")
  expect(await result.json()).toMatchObject({
    reply: expect.stringMatching(/ne recommencez pas avant vérification/i),
    source: "guide",
    links: ["client"],
  })
})
