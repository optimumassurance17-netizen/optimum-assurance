import { expect, test } from "@playwright/test"
import type { GestionPaymentReview } from "@/lib/gestion-payment-review"

const incident = {
  id: "sepa:client-test:2",
  kind: "sepa",
  client: "Atelier démo",
  item: "Échéance 2",
  amount: 100.08,
  at: "2026-10-04T10:00:00Z",
  reference: null,
  href: "/gestion/clients/review-client#echeance-decennale-2",
} as const

for (const populated of [true, false]) {
  test(`La revue des paiements ${populated ? "ouvre l’échéance sans action" : "affiche un état vide sans conclure au paiement"}`, async ({ page, baseURL }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    const mutations: string[] = []
    const review: GestionPaymentReview = { count: populated ? 1 : 0, rows: populated ? [incident] : [], scanLimited: true }
    await page.route("**/*", async (route) => {
      const request = route.request()
      const url = new URL(request.url())
      if (url.pathname.startsWith("/api/") && !["GET", "HEAD"].includes(request.method())) {
        mutations.push(`${request.method()} ${url.pathname}`)
        return route.abort()
      }
      if (url.origin !== new URL(baseURL!).origin) return route.abort()
      if (url.pathname === "/api/auth/session") {
        return route.fulfill({ json: { user: { id: "admin_test", email: "admin@example.invalid" }, expires: "2099-01-01T00:00:00Z" } })
      }
      if (url.pathname === "/api/gestion/dashboard") {
        return route.fulfill({
          json: { users: [], documents: [], payments: [], avenantFees: [], devisDoLeads: [], devisLeads: [], paymentReview: review },
        })
      }
      if (url.pathname === "/api/gestion/clients/review-client") {
        return route.fulfill({
          json: {
            user: { id: "review-client", email: "review@example.invalid", raisonSociale: "Atelier démo" },
            documents: [], payments: [], avenantFees: [],
            echeances: [{
              id: "decennale:2", label: "Échéance 2", kind: "decennale", amount: 100.08,
              dueDate: "2026-10-04T10:00:00Z", paid: false, sepaFailure: "Échec du prélèvement SEPA",
            }],
          },
        })
      }
      if (url.pathname.startsWith("/api/")) return route.abort()
      return route.continue()
    })

    await page.goto("/gestion")
    await page.getByRole("link", { name: /Paiements à vérifier/ }).click()
    const section = page.getByRole("region", { name: "Paiements à vérifier" })
    await expect(section.getByRole("heading")).toBeInViewport()
    await expect(section).toContainText("Analyse partielle")
    if (populated) {
      await expect(section).toContainText("Incident SEPA")
      await expect(section).toContainText("100,08")
      await section.getByRole("link", { name: "Ouvrir la fiche de Atelier démo — Échéance 2" }).click()
      await expect(page).toHaveURL(/\/gestion\/clients\/review-client#echeance-decennale-2$/)
      const row = page.locator("#echeance-decennale-2")
      await expect(row).toBeInViewport()
      await expect(row).toContainText("Échec du prélèvement SEPA")
    } else {
      await expect(section).toContainText("Aucun écart détecté dans les données analysées.")
      await expect(section.getByRole("link")).toHaveCount(0)
    }
    expect(mutations).toEqual([])
  })
}
