import { existsSync } from "node:fs"
import { resolve } from "node:path"
import { config as loadEnv } from "dotenv"
import { defineConfig, devices } from "@playwright/test"
import { browserTestEnv } from "./scripts/test-environment.mjs"

// Un paramètre de recette fourni au lancement prime sur la configuration locale.
loadEnv({ path: [resolve(process.cwd(), ".env.local"), resolve(process.cwd(), ".env")] })
const envE2ePath = resolve(process.cwd(), ".env.e2e")
if (existsSync(envE2ePath)) {
  const credentials = loadEnv({ path: envE2ePath, processEnv: {} }).parsed ?? {}
  for (const key of ["E2E_ADMIN_EMAIL", "E2E_ADMIN_PASSWORD"]) {
    if (credentials[key]) process.env[key] ??= credentials[key]
  }
}

/** GitHub Actions : après `npm run build`, lancer l’app avec `next start` (voir workflow CI). */
const useProductionServer = process.env.PLAYWRIGHT_USE_BUILD_SERVER === "1"
const resolvedBaseUrl = process.env.PLAYWRIGHT_BASE_URL || (useProductionServer ? "http://127.0.0.1:3000" : "http://localhost:3000")
const browserMatrix = process.env.PLAYWRIGHT_BROWSER_MATRIX === "1"
const edgeSmoke = process.env.PLAYWRIGHT_EDGE_SMOKE === "1"
const publicSmoke = "**/public-browser-smoke.spec.ts"

// Le serveur de test ne peut pas hériter d’une destination ni de secrets de production.
Object.assign(process.env, browserTestEnv(process.env, resolvedBaseUrl), {
  NEXTAUTH_SECRET: "playwright-e2e-secret-32-chars-min",
  CRON_SECRET: "playwright-e2e-cron-secret",
})

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: process.env.CI ? "line" : "html",
  use: {
    baseURL: resolvedBaseUrl,
    trace: "on-first-retry",
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    ...(browserMatrix ? [
      { name: "android-chromium", use: { ...devices["Pixel 7"] }, testMatch: publicSmoke },
      { name: "iphone-webkit", use: { ...devices["iPhone 13"] }, testMatch: publicSmoke },
      { name: "tablette-webkit", use: { ...devices["iPad (gen 7)"] }, testMatch: publicSmoke },
      { name: "firefox", use: { ...devices["Desktop Firefox"] }, testMatch: publicSmoke },
    ] : []),
    ...(edgeSmoke ? [
      { name: "edge", use: { ...devices["Desktop Edge"], channel: "msedge" }, testMatch: publicSmoke },
    ] : []),
  ],
  webServer: useProductionServer
    ? {
        command: "npm run start",
        url: resolvedBaseUrl,
        reuseExistingServer: false,
        timeout: 180_000,
      }
    : {
        command: "npm run dev",
        url: resolvedBaseUrl,
        reuseExistingServer: false,
        timeout: 120_000,
      },
})
