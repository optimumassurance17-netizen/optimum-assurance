import { expect, test, type Locator, type Page } from "@playwright/test"

const MOCK_ADMIN_SESSION = {
  user: {
    id: "admin_e2e",
    email: "admin@example.com",
    name: "Admin Optimum",
  },
  expires: "2099-01-01T00:00:00.000Z",
}

type DashboardActionFixture = {
  id: string
  kind: string
  priority: string
  title: string
  description: string
  href: string
  ageHours: number
  focusQuery?: string
  remediation?: { kind: "dda"; toEmail: string; clientLabel: string; produitLabel: string; ctaPath: string }
}

function buildDashboard() {
  const dashboardActions: DashboardActionFixture[] = [
    {
      id: "ctr-contract_do_1",
      kind: "approved_unpaid_contract",
      priority: "high",
      title: "Activation en attente",
      description: "DO-2026-001 (do) — le premier paiement n'est pas fait — 30h",
      href: "/gestion/clients/client_do_1#assurances-client",
      ageHours: 30,
    },
    {
      id: "lead-dec-lead_dec_1",
      kind: "decennale_lead_followup",
      priority: "medium",
      title: "Lead devis décennale à relancer",
      description: "lead-sans-compte@example.com — 30h",
      href: "#leads-decennale",
      ageHours: 30,
    },
  ]
  return {
    users: [
      {
        id: "client_do_1",
        email: "client-do@example.com",
        raisonSociale: "Client DO",
        siret: "12345678901234",
        createdAt: "2026-06-09T08:00:00.000Z",
      },
    ],
    documents: [
      {
        id: "att_1",
        userId: "client_do_1",
        type: "attestation",
        numero: "ATT-100",
        status: "valide",
        data: "{}",
        createdAt: "2026-06-09T08:00:00.000Z",
        user: { email: "client-do@example.com", raisonSociale: "Client DO" },
      },
      {
        id: "ctr_doc_1",
        userId: "client_do_1",
        type: "contrat",
        numero: "CTR-100",
        status: "valide",
        data: "{}",
        createdAt: "2026-06-09T08:00:00.000Z",
        user: { email: "client-do@example.com", raisonSociale: "Client DO" },
      },
    ],
    payments: [],
    avenantFees: [],
    devisDoLeads: [],
    devisRcFabriquantLeads: [],
    devisAssuranceTitreLeads: [],
    devisEtudeLeads: [],
    resiliationLogs: [],
    resiliationRequests: [],
    adminActivityLogs: [],
    devisLeads: [
      {
        id: "lead_dec_1",
        email: "lead-sans-compte@example.com",
        raisonSociale: "Lead Sans Compte",
        siret: "98765432109876",
        primeAnnuelle: 1200,
        rappelSentAt: null,
        createdAt: "2026-06-09T08:00:00.000Z",
        slaHours: 12,
      },
    ],
    devisDrafts: [],
    pendingSignatures: [],
    sepaSubscriptions: [],
    insuranceContractsCount: 1,
    insuranceContracts: [
      {
        id: "contract_do_1",
        contractNumber: "DO-2026-001",
        productType: "do",
        exclusionsJson: null,
        clientName: "Client DO",
        siret: "12345678901234",
        userId: "client_do_1",
        premium: 2400,
        status: "approved",
        paidAt: null,
        validUntil: null,
        createdAt: "2026-06-09T08:00:00.000Z",
        user: { id: "client_do_1", email: "client-do@example.com", raisonSociale: "Client DO" },
        lifecyclePayments: [],
      },
    ],
    dashboardActions,
    dashboardActionsSummary: {
      total: 2,
      high: 1,
      medium: 1,
      overdue72h: 0,
      dismissedToday: 0,
    },
  }
}

function buildClient() {
  return {
    user: {
      id: "client_1",
      email: "client@example.com",
      raisonSociale: "Client Fiche",
      siret: "12345678901234",
      adresse: "10 rue du Test",
      codePostal: "75002",
      ville: "Paris",
      telephone: "0600000000",
      createdAt: "2026-06-09T08:00:00.000Z",
      doInitialQuestionnaireJson: null,
      doEtudeQuestionnaireJson: null,
      titleInitialQuestionnaireJson: null,
      titleEtudeQuestionnaireJson: null,
    },
    documents: [],
    payments: [],
    avenantFees: [],
    notes: [],
    sinistres: [],
    userDocuments: [],
    userDocumentReviews: {},
    devisAutonomy: null,
    activity: [],
    dda: { consents: [], events: [] },
    canGenerateDecennaleAttestation: true,
    echeances: [],
    insuranceContracts: [] as {
      id: string
      contractNumber: string
      productType: string
      status: string
      premium: number
      paidAt: string | null
      hasCertificate: boolean
      clientName: string
    }[],
  }
}

async function mockAdmin(page: Page) {
  await page.route("**/api/auth/session", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(MOCK_ADMIN_SESSION),
    })
  })
}

async function expectInsideViewport(locator: Locator) {
  const box = await locator.boundingBox()
  const viewport = locator.page().viewportSize()
  expect(box, "le bouton doit être visible").not.toBeNull()
  expect(viewport).not.toBeNull()
  expect(box!.x).toBeGreaterThanOrEqual(-1)
  expect(box!.y).toBeGreaterThanOrEqual(-1)
  expect(box!.x + box!.width).toBeLessThanOrEqual(viewport!.width + 1)
}

test.describe("Gestion — boutons d'action", () => {
  test("La fusion peut conserver une fiche plus récente porteuse du dossier", async ({ page }) => {
    await mockAdmin(page)
    await page.route("**/api/gestion/dashboard", (route) => route.fulfill({ json: buildDashboard() }))
    const members = [
      { id: "ancien", raisonSociale: "Fiche initiale", email: "doublon@example.test", createdAt: "2026-01-01" },
      { id: "mandat", raisonSociale: "Fiche porteuse du mandat", email: "DOUBLON@example.test", createdAt: "2026-06-01" },
    ]
    let merged = false
    await page.route("**/api/gestion/clients/duplicates", async (route) => {
      if (route.request().method() === "POST") {
        expect(route.request().postDataJSON()).toEqual({ keepId: "mandat", mergeIds: ["ancien"] })
        merged = true
        await route.fulfill({ json: { ok: true, keepId: "mandat", mergedIds: ["ancien"] } })
      } else {
        await route.fulfill({ json: { groups: merged ? [] : [
          { id: "email:doublon@example.test", kind: "email", key: "doublon@example.test", keepId: "ancien", members },
        ] } })
      }
    })
    await page.goto("/gestion")
    await page.getByLabel("Fiche à conserver").selectOption("mandat")
    page.once("dialog", (dialog) => dialog.accept())
    await page.getByRole("button", { name: "Fusionner vers la fiche choisie" }).click()
    await expect(page.getByText("Comptes réunis dans DOUBLON@example.test.")).toBeVisible()
  })

  test("Marquer traité n’annonce le succès qu’après confirmation de la prise en compte", async ({ page }) => {
    await mockAdmin(page)
    const dashboard = buildDashboard()
    const action = dashboard.dashboardActions[0]
    let attempts = 0
    await page.route("**/api/gestion/dashboard", (route) => attempts === 3
      ? route.fulfill({ status: 503, json: { error: "Tableau indisponible" } })
      : route.fulfill({ json: dashboard }))
    await page.route("**/api/gestion/actions-du-jour/dismiss", (route) => {
      expect(route.request().postDataJSON()).toEqual({ actionId: action.id })
      if (++attempts === 1) return route.fulfill({ json: { ok: true } })
      if (attempts === 2) return route.fulfill({ status: 500, json: { error: "Enregistrement impossible." } })
      if (attempts === 3) return route.fulfill({ json: { ok: true, dismissed: true } })
      dashboard.dashboardActions = dashboard.dashboardActions.filter(({ id }) => id !== action.id)
      return route.fulfill({ json: { ok: true, alreadyDismissed: true } })
    })
    await page.goto("/gestion")
    const link = page.locator("#actions-du-jour").getByRole("link", { name: /Activation en attente/ })
    await expect(link).toBeVisible()
    const button = link.locator("..").getByRole("button", { name: "Marquer traité" })
    await button.click()
    await expect(page.getByText("L’enregistrement de cette action n’a pas été confirmé.", { exact: true })).toBeVisible()
    await expect(link).toBeVisible()
    await button.click()
    await expect(page.getByText("Enregistrement impossible.", { exact: true })).toBeVisible()
    await expect(link).toBeVisible()
    await button.click()
    await expect(page.getByText("Action enregistrée, mais le tableau n’a pas pu être actualisé.", { exact: true })).toBeVisible()
    await expect(link).toBeVisible()
    await button.click()
    await expect(page.getByText("Action marquée comme traitée.", { exact: true })).toBeVisible()
    await expect(link).toHaveCount(0)
  })

  test("Affiche l’état réel de la relance DDA et refuse de confirmer une réponse incomplète", async ({ page }) => {
    await mockAdmin(page)
    const dashboard = buildDashboard()
    const action = {
      id: "dda-contract-fictif",
      kind: "dda_proof_missing",
      priority: "high",
      title: "DDA incomplète",
      description: "Contrat fictif",
      href: "/gestion/clients/client_do_1#assurances-client",
      ageHours: 80,
      remediation: { kind: "dda" as const, toEmail: "dda@example.invalid", clientLabel: "Client fictif", produitLabel: "DO", ctaPath: "/espace-client" },
    }
    dashboard.dashboardActions.push(action)
    await page.route("**/api/gestion/dashboard", (route) => route.fulfill({ json: dashboard }))
    const replies = [
      { ok: true },
      { ok: true, emailSent: false, warning: "La relance n’est pas partie." },
      { ok: true, sent: true, emailSent: true },
      { ok: true, alreadySent: true },
    ]
    const batchReplies = [
      { ok: true },
      { ok: false, summary: { total: 1, sent: 0, alreadySent: 0, failed: 1 } },
    ]
    await page.route("**/api/gestion/actions-du-jour/remediate", (route) => {
      const payload = route.request().postDataJSON()
      const item = { actionId: action.id, remediation: action.remediation }
      if (Array.isArray(payload.items)) {
        expect(payload).toEqual({ items: [item] })
        return route.fulfill({ json: batchReplies.shift() })
      }
      expect(payload).toEqual(item)
      return route.fulfill({ json: replies.shift() })
    })
    await page.goto("/gestion")
    const button = page.getByRole("button", { name: "Remédier auto DDA" })
    for (const message of [
      "L’envoi de la relance DDA n’a pas été confirmé.",
      "La relance n’est pas partie.",
      "Relance DDA envoyée automatiquement.",
      "Relance DDA déjà envoyée aujourd'hui.",
    ]) {
      await button.click()
      await expect(page.getByText(message, { exact: true })).toBeVisible()
    }
    expect(replies).toHaveLength(0)
    const batch = page.getByRole("button", { name: "Remédier tout DDA prioritaire (1)" })
    for (const message of [
      "Le résultat des relances DDA n’a pas été confirmé.",
      "Remédiation DDA en lot : 0 envoyée(s), 0 déjà envoyée(s), 1 en échec.",
    ]) {
      await batch.click()
      await expect(page.getByText(message, { exact: true })).toBeVisible()
    }
    expect(batchReplies).toHaveLength(0)
  })

  test("Le tableau de bord déclenche chaque action principale", async ({ page }) => {
    test.setTimeout(60_000)
    await page.setViewportSize({ width: 1280, height: 900 })
    await mockAdmin(page)

    const calls: string[] = []
    let dashboardGets = 0
    await page.route("**/api/gestion/dashboard", async (route) => {
      if (route.request().method() === "GET") dashboardGets += 1
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(buildDashboard()),
      })
    })
    await page.route("**/api/gestion/users/create-from-lead", async (route) => {
      calls.push(`lead:${route.request().postData()}`)
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          id: "user_lead_1",
          email: "lead-sans-compte@example.com",
          raisonSociale: "Lead Sans Compte",
          accessMode: "created",
          emailSent: true,
        }),
      })
    })
    await page.route("**/api/gestion/clients/client_do_1/send-client-access", async (route) => {
      calls.push("access:client_do_1")
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ok: true, sentTo: "client-do@example.com", emailSent: true }),
      })
    })
    await page.route("**/api/gestion/insurance-contracts/contract_do_1/send-quote", async (route) => {
      calls.push("quote")
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ok: true, sentTo: "client-do@example.com", emailSent: true }),
      })
    })
    await page.route("**/api/gestion/insurance-contracts/contract_do_1/request-documents", async (route) => {
      calls.push("documents")
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ok: true, sentTo: "client-do@example.com", emailSent: true }),
      })
    })
    await page.route("**/api/gestion/insurance-contracts/contract_do_1/request-payment", async (route) => {
      calls.push("payment")
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ok: true, sentTo: "client-do@example.com", emailSent: true, amount: 2400 }),
      })
    })
    await page.route("**/api/gestion/insurance-contracts/contract_do_1/validate-do-payment", async (route) => {
      calls.push("validate-do-payment")
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          ok: true,
          contractNumber: "DO-2026-001",
          amount: 2400,
          alreadyPaid: false,
          emailSent: true,
        }),
      })
    })
    await page.route("**/api/gestion/documents/att_1/status", async (route) => {
      calls.push(`status:${route.request().postData()}`)
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ok: true, emailSent: true }),
      })
    })

    await page.goto("/gestion")
    await expect(page.getByRole("heading", { name: "Gestion CRM" })).toBeVisible()
    await expect(page.getByRole("heading", { name: "Actions du jour (automatique)" })).toBeVisible()
    const actions = page.locator("#actions-du-jour")
    await expect(actions.getByRole("link", { name: /Activation en attente/ })).toHaveAttribute(
      "href",
      "/gestion/clients/client_do_1#assurances-client"
    )
    await expect(actions.getByText("Ouvre la fiche client")).toBeVisible()
    await actions.getByRole("link", { name: /Lead devis décennale/ }).click()
    await expect(page.locator("#leads-decennale")).toBeInViewport()
    await page.evaluate(() => window.scrollTo(0, 0))
    await expect.poll(async () => page.evaluate(() => window.scrollY)).toBe(0)
    await expect(page.getByRole("heading", { name: /Devis PDF personnalisé/ })).toHaveCount(0)
    await expect(page.getByRole("heading", { name: "Créer un avenant" })).toHaveCount(0)

    const exports = page.getByRole("toolbar", { name: "Exports du tableau de bord" })
    for (const name of ["Export paiements", "Export clients"]) {
      await expectInsideViewport(exports.getByRole("button", { name }))
    }

    const downloadPromise = page.waitForEvent("download")
    await exports.getByRole("button", { name: "Export clients" }).click()
    const download = await downloadPromise
    expect(download.suggestedFilename()).toContain("export-clients")

    const getsBeforeRefresh = dashboardGets
    await page.getByRole("button", { name: "Rafraîchir les données" }).click()
    await expect.poll(() => dashboardGets).toBeGreaterThan(getsBeforeRefresh)

    await page.getByRole("navigation", { name: "Accès rapide sections gestion" }).getByRole("link", { name: "Clients" }).click()
    await expect(page.locator("#clients")).toBeInViewport()

    await page.locator("#clients").getByRole("button", { name: "Créer / renvoyer accès client" }).click()
    await expect(page.getByText("Accès client envoyé à client-do@example.com")).toBeVisible()

    await page.locator("#clients").getByRole("button", { name: "Demander un document" }).click()
    await expect(page.locator("#clients").getByRole("button", { name: "Envoyer la demande" })).toBeVisible()
    await page.locator("#clients").getByRole("button", { name: "Annuler" }).click()
    await expect(page.locator("#clients").getByRole("button", { name: "Envoyer la demande" })).toHaveCount(0)

    await page.locator("#leads-decennale").getByRole("button", { name: "Créer le compte" }).click()
    await expect(page.getByText("Compte créé pour lead-sans-compte@example.com")).toBeVisible()
    expect(calls.some((call) => call.includes('"leadType":"decennale"'))).toBe(true)

    const contracts = page.locator("#contrats-plateforme")
    await contracts.getByRole("button", { name: "Envoyer devis DO" }).click()
    await expect(page.getByText("Devis DO envoyé à client-do@example.com.")).toBeVisible()
    await contracts.getByRole("button", { name: "Demander documents DO" }).click()
    await expect(page.getByText("Demande documents DO envoyée à client-do@example.com.")).toBeVisible()
    await contracts.getByRole("button", { name: "Demander paiement Mollie" }).click()
    await expect(page.getByText(/Demande de paiement envoyée à client-do@example.com/)).toBeVisible()
    page.once("dialog", (dialog) => {
      expect(dialog.message()).toContain("DO-2026-001")
      expect(dialog.message()).toMatch(/2[\s\u00a0\u202f]?400/)
      expect(dialog.message()).toContain("attestation")
      return dialog.accept()
    })
    await contracts.getByRole("button", { name: "Valider le paiement" }).click()
    await expect(page.getByText("Paiement dommage ouvrage validé. L'attestation est disponible.")).toBeVisible()

    await page.locator("#attestations").getByRole("button", { name: "Suspendre" }).click()
    await expect(page.getByText("Statut mis à jour")).toBeVisible()
    expect(calls.some((call) => call.includes('"status":"suspendu"'))).toBe(true)

    await page.locator("#contrats").getByRole("button", { name: "Modifier" }).click()
    const editDialog = page.getByRole("dialog", { name: /Modifier le contrat/ })
    await expect(editDialog).toBeVisible()
    await editDialog.getByRole("button", { name: "Annuler" }).click()
    await expect(editDialog).toHaveCount(0)

    await page.locator("#contrats").getByRole("button", { name: "Autoriser annulation" }).click()
    const cancelDialog = page.getByRole("dialog", { name: "Autoriser l'annulation" })
    await expect(cancelDialog).toBeVisible()
    await cancelDialog.getByRole("button", { name: "Annuler" }).click()
    await expect(cancelDialog).toHaveCount(0)

    expect(calls).toEqual(
      expect.arrayContaining(["access:client_do_1", "quote", "documents", "payment", "validate-do-payment"])
    )

    await page.route("**/api/gestion/clients/client_do_1", async (route) => {
      if (route.request().method() !== "GET") {
        await route.fallback()
        return
      }
      const body = buildClient()
      body.user.id = "client_do_1"
      body.user.email = "client-do@example.com"
      body.user.raisonSociale = "Client DO"
      body.insuranceContracts = [
        {
          id: "contract_do_1",
          contractNumber: "DO-2026-001",
          productType: "do",
          status: "approved",
          premium: 2400,
          paidAt: null,
          hasCertificate: false,
          clientName: "Client DO",
        },
      ]
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(body),
      })
    })
    await page.locator("#actions-du-jour").getByRole("link", { name: /Activation en attente/ }).click()
    await expect(page).toHaveURL(/\/gestion\/clients\/client_do_1#assurances-client/)
    await expect(page.locator("#assurances-client")).toBeInViewport()
    await expect(page.locator("#assurances-client").getByRole("link", { name: "PDF devis + CP" })).toBeVisible()
    await expect(page.getByRole("heading", { name: "Fiche client" })).toBeVisible()
    await expect(page.getByText("Client DO", { exact: true })).toBeVisible()
    await page.getByRole("button", { name: "Modifier les coordonnées" }).click()
    await expect(
      page.locator("label", { hasText: /^Raison sociale$/ }).locator("xpath=following-sibling::input")
    ).toHaveValue("Client DO")
  })

  test("Une action de lead ouvre la ligne et masque les autres", async ({ page }) => {
    await mockAdmin(page)
    const dashboard = buildDashboard()
    dashboard.devisLeads.push({
      id: "lead_dec_2",
      email: "autre-lead@example.com",
      raisonSociale: "Autre Lead",
      siret: "11111111111111",
      primeAnnuelle: 800,
      rappelSentAt: null,
      createdAt: "2026-06-08T08:00:00.000Z",
      slaHours: 40,
    })
    dashboard.dashboardActions = [
      {
        id: "lead-dec-lead_dec_2",
        kind: "decennale_lead_followup",
        priority: "medium",
        title: "Lead devis décennale à relancer",
        description: "autre-lead@example.com — 40h",
        href: "#lead-decennale-lead_dec_2",
        focusQuery: "autre-lead@example.com",
        ageHours: 40,
      },
    ]
    await page.route("**/api/gestion/dashboard", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(dashboard),
      })
    })

    await page.goto("/gestion")
    await page.locator("#actions-du-jour").getByRole("link", { name: /Lead devis décennale/ }).click()
    await expect(page.locator("#lead-decennale-lead_dec_2")).toBeInViewport()
    await expect(page.locator("#leads-decennale")).toContainText("Autre Lead")
    await expect(page.locator("#leads-decennale")).not.toContainText("Lead Sans Compte")
  })

  test("Sur mobile, la gestion s'ouvre sur le travail du jour", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await mockAdmin(page)
    await page.route("**/api/gestion/dashboard", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(buildDashboard()),
      })
    })

    await page.goto("/gestion")
    const openTools = page.getByRole("button", { name: "Graphiques et créations" })
    await openTools.scrollIntoViewIfNeeded()
    await expectInsideViewport(openTools)
    await expect(page.getByRole("heading", { name: "Actions du jour (automatique)" })).toBeVisible()
    await expect(page.getByRole("heading", { name: /Devis PDF personnalisé/ })).toHaveCount(0)
    await expect(page.getByRole("heading", { name: "Créer un avenant" })).toHaveCount(0)

    await openTools.click()
    await expect(page.getByRole("heading", { name: /Devis PDF personnalisé/ })).toBeVisible()
    await page.getByRole("navigation", { name: "Accès rapide sections gestion" }).getByRole("link", { name: "Avenant" }).click()
    await expect(page.locator("#creer-avenant")).toBeInViewport()

    await page.getByRole("button", { name: "Revenir au travail du jour" }).click()
    await expect(page.getByRole("heading", { name: /Devis PDF personnalisé/ })).toHaveCount(0)
    await expect(page.locator("#actions-du-jour")).toBeVisible()
  })

  test("La fiche client déclenche chaque action de la barre", async ({ page }) => {
    test.setTimeout(60_000)
    await page.setViewportSize({ width: 390, height: 900 })
    await mockAdmin(page)

    const calls: string[] = []
    await page.route("**/api/gestion/clients/client_1", async (route) => {
      if (route.request().method() === "PATCH") {
        calls.push(`patch:${route.request().postData()}`)
        const { adresse } = route.request().postDataJSON() as { adresse?: string }
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ user: { ...buildClient().user, adresse } }),
        })
        return
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(buildClient()),
      })
    })
    await page.route("**/api/gestion/clients/client_1/send-client-access", async (route) => {
      calls.push("access")
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ok: true, sentTo: "client@example.com", emailSent: true }),
      })
    })
    await page.route("**/api/gestion/clients/client_1/attestation-decennale", async (route) => {
      calls.push("attestation")
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          ok: true,
          emailSent: true,
          document: {
            id: "att_new",
            type: "attestation",
            numero: "ATT-NEW",
            status: "valide",
            createdAt: "2026-10-12T10:00:00.000Z",
          },
        }),
      })
    })
    await page.route("**/api/gestion/clients/send-email", async (route) => {
      calls.push(`email:${route.request().postData()}`)
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ok: true, sentTo: "client@example.com", emailSent: true }),
      })
    })

    await page.goto("/gestion/clients/client_1")
    await expect(page.getByRole("heading", { name: "Autorisation de modification du devis" })).toHaveCount(0)
    await expect(page.getByRole("heading", { name: "Signature du contrat" })).toBeVisible()
    const toolbar = page.getByRole("toolbar", { name: "Actions de la fiche client" })
    await expect(toolbar).toBeVisible()
    const names = [
      "Créer / renvoyer accès client",
      "Sinistre",
      "Générer attestation décennale",
      "Demander un document",
      "Demander relevé sinistralité",
      "Envoyer un email",
    ]
    for (const name of names) {
      const button = toolbar.getByRole("button", { name })
      await expect(button).toBeVisible()
      await expectInsideViewport(button)
    }

    await toolbar.getByRole("button", { name: "Créer / renvoyer accès client" }).click()
    await expect(page.getByText("Accès espace client envoyé à client@example.com")).toBeVisible()

    await toolbar.getByRole("button", { name: "Sinistre" }).click()
    const sinistreDialog = page.getByRole("dialog", { name: "Lier un sinistre à un relevé de sinistralité" })
    await expect(sinistreDialog).toBeVisible()
    await sinistreDialog.getByRole("button", { name: "Annuler" }).click()
    await expect(sinistreDialog).toHaveCount(0)

    await toolbar.getByRole("button", { name: "Générer attestation décennale" }).click()
    await expect(page.getByText(/Attestation ATT-NEW générée/)).toBeVisible()

    await toolbar.getByRole("button", { name: "Demander un document" }).click()
    await expect(page.getByRole("heading", { name: "Demander un document" })).toBeInViewport()

    await toolbar.getByRole("button", { name: "Demander relevé sinistralité" }).click()
    await expect(page.getByText("Modèle: Demande relevé de sinistralité")).toBeVisible()
    await page.getByRole("button", { name: "Annuler" }).click()

    await toolbar.getByRole("button", { name: "Envoyer un email" }).click()
    await page.getByPlaceholder("Objet de l'email").fill("Relance dossier")
    await page.getByPlaceholder("Votre message...").fill("Merci de revenir vers nous.")
    await page.getByRole("button", { name: "Envoyer", exact: true }).click()
    await expect(page.getByText("Email envoyé à client@example.com")).toBeVisible()

    await page.getByRole("button", { name: "Modifier les coordonnées" }).click()
    await page.locator("label", { hasText: /^Adresse$/ }).locator("xpath=following-sibling::input").fill("12 rue de Recette")
    await page.getByRole("button", { name: "Enregistrer la fiche" }).click()
    await expect(page.getByText("Fiche enregistrée")).toBeVisible()

    await page.getByRole("button", { name: "Questionnaires et conformité" }).click()
    await expect(page.getByRole("heading", { name: "Autorisation de modification du devis" })).toBeVisible()
    await page.getByRole("link", { name: "Supprimer" }).click()
    await expect(page.getByRole("heading", { name: "Zone sensible" })).toBeInViewport()

    expect(calls).toContain("access")
    expect(calls).toContain("attestation")
    expect(calls.some((call) => call.includes("Relance dossier"))).toBe(true)
    expect(calls.some((call) => call.startsWith("patch:") && call.includes("12 rue de Recette"))).toBe(true)
  })

  test("La recherche retrouve la SCI et propose de valider le paiement", async ({ page }) => {
    await mockAdmin(page)
    await page.route("**/api/gestion/dashboard", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(buildDashboard()),
      })
    })
    await page.route("**/api/gestion/clients/search?q=gokse", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          results: [],
          devisDoLeads: [],
          contracts: [
            {
              id: "contract_gokse",
              contractNumber: "DO-2026-077",
              productType: "do",
              clientName: "SCI Gokse",
              status: "approved",
              premium: 3200,
              paidAt: null,
              hasCertificate: false,
              userId: "client_gokse",
            },
          ],
        }),
      })
    })

    await page.goto("/gestion")
    // Le chargement affiche un autre champ de même libellé, remplacé à l’arrivée du tableau.
    // Le scénario suivant couvre séparément la recherche avant la fin du chargement.
    await expect(page.getByRole("toolbar", { name: "Exports du tableau de bord" })).toBeVisible()
    const search = page.getByLabel("Recherche fiche client")
    await search.fill("gokse")
    await expect(search).toHaveValue("gokse")
    const result = page.getByRole("listitem").filter({ hasText: "SCI Gokse" })
    await expect(result).toBeVisible()
    await expect(result.getByRole("link", { name: "Ouvrir la fiche" })).toHaveAttribute(
      "href",
      "/gestion/clients/client_gokse#assurances-client"
    )
    await expect(result.getByRole("button", { name: "Valider le paiement" })).toBeVisible()
  })

  test("La recherche fiche reste disponible pendant le chargement du tableau", async ({ page }) => {
    test.setTimeout(60_000)
    await mockAdmin(page)
    let releaseDashboard = () => {}
    const dashboardGate = new Promise<void>((resolve) => {
      releaseDashboard = resolve
    })
    await page.route("**/api/gestion/dashboard", async (route) => {
      await dashboardGate
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(buildDashboard()),
      })
    })
    await page.route("**/api/gestion/clients/search?**", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          results: [
            {
              id: "client_gokse",
              email: "sci@example.com",
              raisonSociale: "SCI Gokse",
              siret: null,
            },
          ],
          devisDoLeads: [],
          contracts: [],
        }),
      })
    })

    try {
      await page.goto("/gestion")
      await expect(page.getByRole("heading", { name: "Gestion CRM" })).toBeVisible()
      await expect(page.getByRole("status")).toHaveText("Chargement du travail du jour…")
      await expect(page.getByRole("button", { name: "Export clients" })).toHaveCount(0)
      const search = page.getByLabel("Recherche fiche client")
      await search.fill("gokse")
      await expect(page.getByRole("link", { name: /SCI Gokse/ })).toBeVisible()

      releaseDashboard()
      await expect(page.getByRole("heading", { name: "Actions du jour (automatique)" })).toBeVisible()
      await expect(search).toHaveValue("gokse")
      await expect(page.getByRole("link", { name: /SCI Gokse/ })).toBeVisible()
      await expect(page.getByLabel("Recherche fiche client")).toHaveCount(1)
      await expect(page.getByRole("status")).toHaveCount(0)
    } finally {
      releaseDashboard()
    }
  })

  test("La rectification reste ouverte pendant le chargement", async ({ page }) => {
    test.setTimeout(60_000)
    await mockAdmin(page)
    let releaseInitial = () => {}
    let releaseRefresh = () => {}
    const initialGate = new Promise<void>((resolve) => {
      releaseInitial = resolve
    })
    const refreshGate = new Promise<void>((resolve) => {
      releaseRefresh = resolve
    })
    let phase: "initial" | "refresh" = "initial"
    let refreshStarted = false
    await page.route("**/api/gestion/dashboard", async (route) => {
      if (phase === "refresh") refreshStarted = true
      await (phase === "initial" ? initialGate : refreshGate)
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          users: [],
          insuranceContracts: [
            {
              id: "contract_do_1",
              contractNumber: "DO-2026-001",
              productType: "do",
              clientName: "Client DO",
              userId: "client_do_1",
              premium: 2400,
              status: "approved",
              paidAt: null,
              createdAt: "2026-06-09T08:00:00.000Z",
              user: { id: "client_do_1", email: "client-do@example.com", raisonSociale: "Client DO" },
            },
          ],
          payments: [],
          pendingSignatures: [],
        }),
      })
    })

    try {
      await page.goto("/gestion/rectification")
      await expect(page.getByRole("heading", { name: "Gestion — Rectification 100%" })).toBeVisible()
      await expect(page.getByRole("link", { name: "← Retour dashboard" })).toBeVisible()
      await expect(page.getByRole("status")).toHaveText("Chargement des contrats, paiements et signatures…")
      await expect(page.getByRole("heading", { name: "Rectification contrats plateforme" })).toHaveCount(0)
      const search = page.getByLabel("Recherche transverse (client, contrat, paiement, signature)")
      await search.fill("DO-2026")

      releaseInitial()
      await expect(page.getByText("DO-2026-001")).toBeVisible()
      await expect(search).toHaveValue("DO-2026")
      await expect(page.getByRole("status")).toHaveCount(0)

      phase = "refresh"
      await page.getByRole("button", { name: "Rafraîchir" }).click()
      await expect.poll(() => refreshStarted).toBe(true)
      await expect(page.getByText("DO-2026-001")).toBeVisible()
      releaseRefresh()
      await expect(page.getByText("Données actualisées.")).toBeVisible()
      await expect(page.getByText("DO-2026-001")).toBeVisible()
    } finally {
      releaseInitial()
      releaseRefresh()
    }
  })

  test("Les listes du tableau montrent d'abord les dossiers récents", async ({ page }) => {
    await mockAdmin(page)
    const dashboard = buildDashboard()
    dashboard.users = Array.from({ length: 30 }, (_, index) => ({
      id: `client_${index + 1}`,
      email: `client-${String(index + 1).padStart(2, "0")}@example.com`,
      raisonSociale: `Client ${index + 1}`,
      siret: "",
      createdAt: "2026-06-09T08:00:00.000Z",
    }))
    await page.route("**/api/gestion/dashboard", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(dashboard),
      })
    })

    await page.goto("/gestion")
    await expect(page.getByRole("heading", { name: "Actions du jour (automatique)" })).toBeVisible()
    await page.getByRole("navigation", { name: "Accès rapide sections gestion" }).getByRole("link", { name: "Clients" }).click()
    const clients = page.locator("#clients")
    await expect(clients).toBeInViewport()
    await expect(clients.getByText("25 sur 30 clients. La recherche du tableau retrouve les autres.")).toBeVisible()
    await expect(clients.getByRole("link", { name: "Fiche client →" })).toHaveCount(25)
    await expect(clients.getByText("client-01@example.com")).toBeVisible()
    await expect(clients.getByText("client-30@example.com")).toHaveCount(0)

    await page
      .getByPlaceholder("Rechercher (email, raison sociale, SIRET, n° contrat, signature, RC Fabriquant, devis DO)...")
      .fill("client-30@")
    await expect(clients.getByText("client-30@example.com")).toBeVisible()
    await expect(clients.getByRole("link", { name: "Fiche client →" })).toHaveCount(1)
  })

  test("Un compte client se crée depuis la gestion et reste choisi pour le devis", async ({ page }) => {
    await mockAdmin(page)
    await page.route("**/api/gestion/dashboard", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(buildDashboard()),
      })
    })
    let payload: Record<string, unknown> | null = null
    await page.route("**/api/gestion/clients/create", async (route) => {
      payload = route.request().postDataJSON() as Record<string, unknown>
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          id: "client_new_1",
          email: "nouveau@example.com",
          raisonSociale: "Nouveau Client",
          siret: "55208131700034",
          accessMode: "created",
          emailSent: true,
        }),
      })
    })

    await page.goto("/gestion")
    await expect(page.getByRole("heading", { name: "Nouveau client" })).toHaveCount(0)
    await expect(page.getByRole("link", { name: "Nouveau client" })).toBeVisible()
    await page.getByRole("button", { name: "Graphiques et créations" }).click()

    const form = page.locator("#nouveau-client")
    await expect(form.getByRole("heading", { name: "Nouveau client" })).toBeVisible()
    await expect(form.getByText("pas un administrateur")).toBeVisible()
    await form.getByLabel("Email").fill("nouveau@example.com")
    await form.getByLabel("Raison sociale").fill("Nouveau Client")
    await form.getByLabel("SIRET").fill("55208131700034")
    await form.getByLabel("Téléphone").fill("0612345678")
    await form.getByRole("button", { name: "Créer le compte client" }).click()

    await expect(form.getByRole("status")).toContainText("Compte client créé pour nouveau@example.com")
    await expect(form.getByRole("status")).toContainText("pas un administrateur")
    expect(payload).toMatchObject({
      email: "nouveau@example.com",
      raisonSociale: "Nouveau Client",
      siret: "55208131700034",
      telephone: "0612345678",
    })
    expect(payload).not.toHaveProperty("role")
    await expect(page.locator("#devis-decennale-manuel select").first()).toHaveValue("client_new_1")
    await expect(page.locator("#devis-do-manuel select[required]")).toHaveValue("client_new_1")
    await expect(page.locator("#avenant-client")).toHaveValue("client_new_1")
    await expect(page.locator("#devis-do-manuel input[type='tel']")).toHaveValue("0612345678")
    await expect(page.locator("#devis-pdf-personnalise select").first()).toHaveValue("client_new_1")
  })

  test("Un email déjà connu ne change pas le mot de passe et reste choisi pour le devis", async ({ page }) => {
    await mockAdmin(page)
    await page.route("**/api/gestion/dashboard", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(buildDashboard()),
      })
    })
    await page.route("**/api/gestion/clients/create", async (route) => {
      await route.fulfill({
        status: 409,
        contentType: "application/json",
        body: JSON.stringify({
          existing: true,
          id: "client_do_1",
          email: "client-do@example.com",
          raisonSociale: "Client DO",
          error:
            "Un compte client existe déjà pour cet email. Le mot de passe n'a pas été changé. Choisissez ce client dans le devis.",
        }),
      })
    })

    await page.goto("/gestion")
    await page.getByRole("button", { name: "Graphiques et créations" }).click()
    const form = page.locator("#nouveau-client")
    await form.getByLabel("Email").fill("client-do@example.com")
    await form.getByLabel("Raison sociale").fill("Client DO")
    await form.getByRole("button", { name: "Créer le compte client" }).click()

    await expect(form.getByRole("status")).toContainText("mot de passe n'a pas été changé")
    await expect(page.locator("#devis-decennale-manuel select").first()).toHaveValue("client_do_1")
    await expect(page.locator("#devis-do-manuel select[required]")).toHaveValue("client_do_1")
    await expect(page.locator("#avenant-client")).toHaveValue("client_do_1")
  })

  test("La recherche du tableau laisse choisir le client et un contrat ancien", async ({ page }) => {
    await mockAdmin(page)
    const dashboard = buildDashboard()
    dashboard.users.push({
      id: "client_ancien",
      email: "ancien@example.com",
      raisonSociale: "Ancien Client",
      siret: "55208131700034",
      createdAt: "2024-01-01T08:00:00.000Z",
    })
    await page.route("**/api/gestion/dashboard", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(dashboard),
      })
    })
    await page.route("**/api/gestion/clients/client_ancien", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          documents: [{ id: "ctr_ancien", type: "contrat", numero: "CTR-ANCIEN" }],
        }),
      })
    })

    await page.goto("/gestion")
    await page
      .getByPlaceholder("Rechercher (email, raison sociale, SIRET, n° contrat, signature, RC Fabriquant, devis DO)...")
      .fill("ZZ-SANS-CLIENT")
    await page.getByRole("button", { name: "Graphiques et créations" }).click()

    const avenant = page.locator("#creer-avenant")
    await expect(avenant.locator("#avenant-client")).toContainText("ancien@example.com")
    await expect(avenant.locator("#avenant-client")).toContainText("client-do@example.com")
    await expect(page.locator("#devis-do-client")).toContainText("ancien@example.com")
    await expect(page.locator("#devis-do-client")).toContainText("client-do@example.com")

    await avenant.locator("#avenant-client-filtre").fill("ancien")
    await expect(avenant.locator("#avenant-client")).toContainText("ancien@example.com")
    await expect(avenant.locator("#avenant-client")).not.toContainText("client-do@example.com")

    await avenant.locator("#avenant-client").selectOption("client_ancien")
    await expect(avenant.locator("#avenant-contrat")).toContainText("CTR-ANCIEN")
    await expect(avenant.getByText("Aucun contrat sur cette fiche.")).toHaveCount(0)
  })

  test("Créer le compte d'une demande DO ouvre le devis déjà rempli", async ({ page }) => {
    await mockAdmin(page)
    const dashboard = buildDashboard() as Omit<ReturnType<typeof buildDashboard>, "devisDoLeads"> & {
      devisDoLeads: Array<{
        id: string
        email: string
        coutTotal: number
        createdAt: string
        raisonSociale: string
        data: string
      }>
    }
    dashboard.devisDoLeads = [
      {
        id: "lead_do_bureau",
        email: "bureau@example.com",
        coutTotal: 250000,
        createdAt: "2026-11-01T08:00:00.000Z",
        raisonSociale: "Bureau Seine",
        data: JSON.stringify({
          raisonSociale: "Bureau Seine",
          typeOuvrage: "immeuble_bureaux",
          adresseConstruction: "8 quai de la Seine",
          codePostalConstruction: "75019",
          villeConstruction: "Paris",
          telephone: "0611111111",
          destinationConstruction: "location",
        }),
      },
    ]
    await page.route("**/api/gestion/dashboard", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(dashboard),
      })
    })
    await page.route("**/api/gestion/users/create-from-lead", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          id: "user_do_bureau",
          email: "bureau@example.com",
          raisonSociale: "Bureau Seine",
          accessMode: "created",
          emailSent: true,
        }),
      })
    })

    await page.goto("/gestion")
    const row = page.locator("#demande-do-lead_do_bureau")
    await expect(row.getByRole("button", { name: "Préparer le devis" })).toBeDisabled()
    await row.getByRole("button", { name: "Créer le compte" }).click()

    await expect(page.getByText("Compte créé pour bureau@example.com")).toBeVisible()
    const form = page.locator("#devis-do-manuel")
    await expect(form).toBeVisible()
    await expect(form.locator("#devis-do-client")).toHaveValue("user_do_bureau")
    await expect(form.locator("#devis-do-type")).toHaveValue("Immeuble de bureaux")
    await expect(form.getByPlaceholder("Adresse complète du chantier")).toHaveValue(/8 quai de la Seine/)
    await expect(page.locator("#demande-do-lead_do_bureau")).toBeVisible()
    await expect(page).toHaveURL(/#devis-do-manuel$/)
  })

  test("Le lien d'une demande DO avec fiche ouvre la ligne", async ({ page }) => {
    await mockAdmin(page)
    const dashboard = buildDashboard() as Omit<ReturnType<typeof buildDashboard>, "devisDoLeads"> & {
      devisDoLeads: Array<{
        id: string
        email: string
        coutTotal: number
        createdAt: string
        raisonSociale: string
        data: string
        hasDevis?: boolean
      }>
    }
    dashboard.users.push({
      id: "user_do_bureau",
      email: "bureau@example.com",
      raisonSociale: "Bureau Seine",
      siret: "55208131700034",
      createdAt: "2026-11-01T08:00:00.000Z",
    })
    dashboard.devisDoLeads = [
      {
        id: "lead_do_bureau",
        email: "bureau@example.com",
        coutTotal: 250000,
        createdAt: "2026-11-01T08:00:00.000Z",
        raisonSociale: "Bureau Seine",
        hasDevis: false,
        data: JSON.stringify({
          raisonSociale: "Bureau Seine",
          typeOuvrage: "immeuble_bureaux",
          adresseConstruction: "8 quai de la Seine",
          codePostalConstruction: "75019",
          villeConstruction: "Paris",
        }),
      },
      {
        id: "lead_do_devisok",
        email: "devis-ok@example.com",
        coutTotal: 180000,
        createdAt: "2026-10-01T08:00:00.000Z",
        raisonSociale: "Atelier Déjà Devis",
        hasDevis: true,
        data: JSON.stringify({ raisonSociale: "Atelier Déjà Devis" }),
      },
    ]
    await page.route("**/api/gestion/dashboard", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(dashboard),
      })
    })

    await page.goto("/gestion")
    const quoted = page.locator("#demande-do-lead_do_devisok")
    await expect(quoted).toBeVisible()
    await expect(quoted.getByText("Devis émis")).toBeVisible()
    await expect(page.locator("#demande-do-lead_do_bureau").getByText("Devis émis")).toHaveCount(0)

    await page.goto("/gestion#demande-do-lead_do_bureau")
    const row = page.locator("#demande-do-lead_do_bureau")
    await expect(row).toBeVisible()
    await expect(row).toContainText("Compte existant")
    await expect(row.getByRole("button", { name: "Préparer le devis" })).toBeEnabled()
    await row.getByRole("button", { name: "Préparer le devis" }).click()
    await expect(page.locator("#devis-do-manuel #devis-do-client")).toHaveValue("user_do_bureau")
    await expect(page.locator("#devis-do-type")).toHaveValue("Immeuble de bureaux")
    await expect(page.locator("#devis-do-manuel").getByPlaceholder("Adresse complète du chantier")).toHaveValue(
      /8 quai de la Seine/
    )
  })
})
