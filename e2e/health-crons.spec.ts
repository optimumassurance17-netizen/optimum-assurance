import { expect, test } from "@playwright/test"
import vercelConfig from "../vercel.json"

test("la sonde de santé reflète tous les crons du déploiement sans les déclencher", async ({ request }) => {
  const response = await request.get("/api/health")
  expect(response.status()).toBe(200)
  const health = await response.json()
  expect(health.crons.routes).toEqual(vercelConfig.crons.map(({ path }) => path))
  expect(health.crons.count).toBe(vercelConfig.crons.length)
  expect(health.titleQuestionnaireColumns).toBe("ok")
})
