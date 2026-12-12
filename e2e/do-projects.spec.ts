import { expect, test } from "@playwright/test"

test("Dommages-ouvrage : une nouvelle demande reste disponible sans reprendre l'ancien chantier", async ({ page }) => {
  const profile = {
    raisonSociale: "Camille Test", email: "camille@example.test", adresse: "14 rue du Client",
    codePostal: "17000", ville: "La Rochelle", telephone: "0600000000",
  }
  await page.addInitScript(() => {
    localStorage.setItem("optimum-devis-do-brouillon", JSON.stringify({
      step: 3,
      data: { adresseConstruction: "Ancien chantier", typeOuvrage: "maison_individuelle", coutTravauxVrd: 90_000 },
    }))
  })
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname
    const fixtures: Record<string, unknown> = {
      "/api/auth/session": { user: { id: "client-do", email: profile.email, name: profile.raisonSociale }, expires: "2099-01-01" },
      "/api/client/profile": profile,
      "/api/client/do-questionnaire": { hasInitial: true, useEspaceClientOnly: true },
      "/api/client/do-projects": { projects: [
        { id: "chantier-a", title: "Permis A", address: "11 rue du Test", contractId: "contrat-a", estimationNumber: null, canContinueOnline: false },
        { id: "chantier-b", title: "Permis B", address: "12 rue du Test", contractId: null, estimationNumber: null, canContinueOnline: true },
      ] },
      "/api/client/insurance-contracts": { contracts: [{
        id: "contrat-a", contractNumber: "OPT-DO-2026-0010", productType: "do", clientName: profile.raisonSociale,
        status: "approved", premium: 3000, doProjectId: "chantier-a", quoteSigned: true, createdAt: "2026-11-12",
      }, {
        id: "contrat-ancien", contractNumber: "OPT-DO-2026-0001", productType: "do", clientName: profile.raisonSociale,
        status: "active", premium: 2700, projectName: "Permis historique", projectAddress: "10 rue du Test",
        quoteSigned: true, createdAt: "2026-10-12",
      }] },
      "/api/documents/list": [],
      "/api/client/payments": [],
      "/api/documents/uploaded/list": [],
    }
    if (path in fixtures) return route.fulfill({ json: fixtures[path] })
    return route.fulfill({ status: 404, json: {} })
  })

  await page.goto("/espace-client")
  const doSection = page.locator("#dossiers-do")
  const chantierA = doSection.getByRole("listitem").filter({ hasText: "Permis A" })
  const chantierB = doSection.getByRole("listitem").filter({ hasText: "Permis B" })
  await expect(chantierA).toContainText("11 rue du Test")
  await expect(chantierA.getByRole("button", { name: "Payer par virement unique" })).toBeVisible()
  await expect(chantierB).toContainText("12 rue du Test")
  await expect(chantierB).toContainText("Demande reçue")
  await expect(doSection.getByRole("listitem").filter({ hasText: "Permis historique" })).toContainText("10 rue du Test")
  await expect(chantierB.getByRole("link", { name: "Continuer la souscription" })).toHaveAttribute("href", /projet=chantier-b$/)
  await expect(chantierA.getByRole("link", { name: "Pièces du chantier" })).toHaveAttribute("href", /projet=chantier-a#pieces-do$/)

  await doSection.getByRole("link", { name: "Nouvelle demande" }).click()
  await expect(page.getByLabel("Email *", { exact: true })).toHaveValue(profile.email)
  await expect(page.locator(`input[value="${profile.raisonSociale}"]`)).toBeVisible()
  await page.getByRole("button", { name: "Suivant" }).click()
  await expect(page.getByLabel("Adresse précise de construction *")).toHaveValue("")
  const operation = page.locator("div.rounded-2xl").filter({
    has: page.getByRole("heading", { name: /2\. Caractéristiques de l['’]opération/ }),
  }).last()
  await page.getByLabel("Adresse précise de construction *").fill("99 rue du Nouveau Chantier")
  const text = operation.getByRole("textbox")
  await text.nth(1).fill("17000")
  await text.nth(2).fill("La Rochelle")
  await operation.locator('input[type="number"]').first().fill("100")
  await page.getByRole("button", { name: "Suivant" }).click()
  await expect(page.getByLabel(/Type d['’]ouvrage/)).toHaveValue("")
  await expect(page.getByLabel("a) Travaux y compris VRD privatifs")).toHaveValue("")
  const prior = await page.evaluate(() => JSON.parse(localStorage.getItem("optimum-devis-do-brouillon") ?? "{}"))
  expect(prior.data.adresseConstruction).toBe("Ancien chantier")
})
