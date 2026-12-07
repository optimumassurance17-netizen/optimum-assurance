import { expect, test } from "@playwright/test"

test("Gestion affiche le montant SEPA selon la périodicité et ouvre la fiche d'un mandat absent", async ({ page, baseURL }) => {
  const nextSepaDue = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString()
  const subscription = (id: string, raisonSociale: string) => ({
    id,
    userId: id,
    user: { id, email: `${id}@example.invalid`, raisonSociale },
    status: "active",
    mollieMandateId: `mdt_${id}`,
    primeAnnuelle: 1201,
    nextSepaDue,
    updatedAt: new Date().toISOString(),
  })

  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url())
    if (url.origin !== new URL(baseURL!).origin) return route.abort()
    if (url.pathname === "/api/auth/session") {
      return route.fulfill({
        json: { user: { id: "admin_test", email: "admin@example.invalid" }, expires: "2099-01-01T00:00:00Z" },
      })
    }
    if (url.pathname === "/api/gestion/dashboard") {
      return route.fulfill({
        json: {
          users: [],
          documents: [],
          payments: [],
          avenantFees: [],
          devisDoLeads: [],
          devisLeads: [],
          sepaSubscriptions: [
            { ...subscription("monthly", "Client mensuel"), periodicite: "mensuel" },
            { ...subscription("quarterly", "Client trimestriel"), periodicite: "trimestriel" },
            subscription("legacy", "Client ancien"),
            { ...subscription("undated", "Client sans date"), nextSepaDue: null, status: "pending_mandate", mollieMandateId: null },
          ],
          dashboardActions: [{
            id: "dec-sepa-42",
            kind: "decennale_sepa_mandate_missing",
            priority: "medium",
            title: "Mandat SEPA décennale non enregistré",
            description: "Client test — CTR-42 : premier paiement confirmé.",
            href: "/gestion/clients/client_test#echeances-client",
            ageHours: 2,
          }],
          dashboardActionsSummary: { total: 1, high: 0, medium: 1, overdue72h: 0, dismissedToday: 0 },
        },
      })
    }
    if (url.pathname.startsWith("/api/")) return route.abort()
    return route.continue()
  })

  await page.goto("/gestion")
  await expect(page.getByRole("link", { name: /Mandat SEPA décennale non enregistré/ })).toHaveAttribute(
    "href",
    "/gestion/clients/client_test#echeances-client"
  )

  await page.getByRole("link", { name: "Comptabilité & impayés V2" }).click()
  const comptabilite = page.locator("#comptabilite-v2")
  await expect(comptabilite.getByText("Client mensuel", { exact: true }).locator("..")).toContainText("100,08 €")
  await expect(comptabilite.getByText("Client trimestriel", { exact: true }).locator("..")).toContainText("300,25 €")
  await expect(comptabilite.getByText("Client ancien", { exact: true }).locator("..")).toContainText("300,25 €")
  await expect(comptabilite.getByText("Client sans date", { exact: true }).locator("..")).toContainText("échéance non datée")
  await expect(comptabilite.getByText(/Échéances 7j/)).toContainText(/7j : 3 · 30j : 3 \(700,58 €\)/)
})
