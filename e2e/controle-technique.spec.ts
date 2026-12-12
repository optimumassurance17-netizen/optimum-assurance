import { expect, test } from "@playwright/test"

test("le contrôle technique ne divulgue pas ses agrégats sans session", async ({ request }) => {
  const response = await request.get("/gestion/controle-technique", { maxRedirects: 0 })
  expect([302, 307]).toContain(response.status())
  expect(response.headers().location).toContain("/connexion")
  expect(await response.text()).not.toContain("Webhooks Mollie à vérifier")
})
