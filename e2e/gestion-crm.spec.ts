import { randomUUID } from "node:crypto"
import { hash } from "bcryptjs"
import { expect, test, type APIRequestContext } from "@playwright/test"
import { PrismaClient } from "../lib/prisma-client"

const endpoint = (product: string) => `/api/gestion/crm/${product}`
const age = (days: number) => new Date(Date.now() - days * 86_400_000)

async function login(request: APIRequestContext, email: string, password: string) {
  const { csrfToken } = await (await request.get("/api/auth/csrf")).json()
  await request.post("/api/auth/callback/credentials", {
    form: { csrfToken, email, password, json: "true" },
  })
  expect((await (await request.get("/api/auth/session")).json()).user?.email).toBe(email)
}

test("CRM : permissions, chantiers séparés, entreprise SIREN, pagination et export fidèle", async ({ page, playwright, baseURL }) => {
  const db = new PrismaClient()
  const separate = await playwright.request.newContext({ baseURL })
  const adminEmail = process.env.E2E_ADMIN_EMAIL!
  const adminPassword = process.env.E2E_ADMIN_PASSWORD!
  const ref = `CRM-${randomUUID()}`
  const email = `${ref.toLowerCase()}@example.invalid`
  const password = randomUUID()
  const organization = `=Entreprise ${ref}`
  const siren = String(100_000_000 + Math.floor(Math.random() * 899_999_999))
  const siretA = `${siren}00011`
  const siretB = `${siren}00029`
  const user = await db.user.create({ data: { email, passwordHash: await hash(password, 4), raisonSociale: organization, siret: siretA } })
  const other = await db.user.create({ data: { email: `autre-${email}`, passwordHash: "inutilisable", raisonSociale: organization, siret: siretB } })
  const savedTargets: string[] = []

  try {
    expect((await separate.get(endpoint("decennale"))).status()).toBe(403)
    await login(separate, email, password)
    expect((await separate.get(`${endpoint("do")}?format=csv`)).status()).toBe(403)
    await login(page.request, adminEmail, adminPassword)
    expect((await page.request.get(endpoint("faux-produit"))).status()).toBe(404)
    expect((await page.request.get(endpoint("rc_pro"))).status()).toBe(503)
    await page.goto("/gestion/crm/gfa")
    await expect(page.getByText("Aucun registre GFA autonome", { exact: false })).toBeVisible()

    await db.document.createMany({ data: [
      { userId: user.id, numero: `${ref}-ancien`, type: "devis", data: "{}", status: "remplace", createdAt: age(75) },
      { userId: user.id, numero: `${ref}-expire`, type: "devis", data: "{}", status: "valide", createdAt: age(75) },
      { userId: other.id, numero: `${ref}-autre-siret`, type: "contrat", status: "valide", createdAt: age(10),
        data: JSON.stringify({ dateEffet: age(9).toISOString().slice(0, 10), dateEcheanceIso: age(-90).toISOString().slice(0, 10),
          decennaleSignatureRequestId: randomUUID(), sourceDevisNumero: `${ref}-pagination-1` }) },
      { userId: user.id, numero: `${ref}-signe-non-regle`, type: "contrat", status: "valide", createdAt: age(10),
        data: JSON.stringify({ dateEffet: age(9).toISOString().slice(0, 10), dateEcheanceIso: age(-90).toISOString().slice(0, 10),
          decennaleSignatureRequestId: randomUUID(), sourceDevisNumero: `${ref}-pagination-0` }) },
      { userId: other.id, numero: `${ref}-contrat-echu`, type: "contrat", status: "valide", createdAt: age(400),
        data: JSON.stringify({ dateEffet: age(399).toISOString().slice(0, 10), dateEcheance: age(30).toISOString().slice(0, 10),
          decennaleSignatureRequestId: randomUUID() }) },
      { userId: user.id, numero: `${ref}-historique-brise`, type: "devis", data: "{", status: "valide" },
      ...Array.from({ length: 26 }, (_, n) => ({
        userId: user.id, numero: `${ref}-pagination-${n}`, type: "devis", data: JSON.stringify({ montantTTC: n + 100 }),
      })),
    ] })
    await db.payment.createMany({ data: ["autre-siret", "contrat-echu"].map((suffix) => ({
      userId: other.id, molliePaymentId: `${ref}-premiere-cotisation-${suffix}`, amount: 150, status: "paid", paidAt: age(8),
      metadata: JSON.stringify({ type: "decennale_premier_trimestre", contractNumero: `${ref}-${suffix}` }),
    })) })
    const [chantierA, chantierB] = await Promise.all([
      db.devisDommageOuvrageLead.create({ data: { userId: user.id, email, coutTotal: 260000, estimationNumber: `${ref}-estimation`,
        data: JSON.stringify({ adresseConstruction: `${ref} rue A`, garanties: ["trc"] }), etudeJson: "{}" } }),
      db.devisDommageOuvrageLead.create({ data: { userId: user.id, email, coutTotal: 180000,
        data: JSON.stringify({ adresseConstruction: `${ref} rue B`, garanties: ["do"] }) } }),
    ])
    savedTargets.push(chantierA.id, chantierB.id)
    const contract = await db.insuranceContract.create({ data: {
      userId: user.id, productType: "do", contractNumber: `${ref}-DO-A`, clientName: organization, doProjectId: chantierA.id,
      address: "Adresse administrative", projectAddress: `${ref} rue A`, premium: 1800, status: "approved",
    } })
    await db.contractLifecyclePayment.create({ data: {
      contractId: contract.id, molliePaymentId: `${ref}-fictif`, amount: 1800, status: "pending",
    } })
    await db.pendingSignature.create({ data: {
      userId: user.id, signatureRequestId: randomUUID(), contractNumero: contract.contractNumber,
      contractData: JSON.stringify({ doQuoteFlow: true, insuranceContractId: contract.id }),
    } })
    await db.devisRcFabriquantLead.create({ data: { email, data: JSON.stringify({ raisonSociale: organization }), statut: "en_cours" } })
    const rcContract = await db.insuranceContract.create({ data: {
      userId: user.id, productType: "rc_fabriquant", contractNumber: `${ref}-RC-encaissé`, clientName: organization,
      address: "Adresse administrative", premium: 1800, status: "active",
    } })
    await db.contractLifecyclePayment.createMany({ data: [
      { contractId: rcContract.id, molliePaymentId: `${ref}-RC-1`, amount: 1800, status: "failed" },
      { contractId: rcContract.id, molliePaymentId: `${ref}-RC-2`, amount: 1800, status: "paid", paidAt: age(1) },
    ] })
    await db.devisAssuranceTitreLead.create({ data: { email, data: JSON.stringify({ raisonSociale: organization }) } })

    async function read(product: string, query: Record<string, string> = {}) {
      const api = await page.request.get(`${endpoint(product)}?${new URLSearchParams({ q: ref, ...query })}`)
      expect(api.status()).toBe(200)
      expect(api.headers()["cache-control"]).toContain("no-store")
      return api.json()
    }

    const doResult = await read("do")
    expect(doResult.counts).toMatchObject({ tous: 2, signatures: 1, paiements: 1, incomplets: 1 })
    expect(doResult.rows.map(({ id }: { id: string }) => id).sort()).toEqual([chantierA.id, chantierB.id].sort())
    expect(doResult.rows.find((row: { id: string }) => row.id === chantierB.id)).toMatchObject({
      payment: null, signature: null, worksAmount: 180000,
    })
    expect((await read("trc")).rows).toMatchObject([{ id: chantierA.id }])
    expect((await read("rc_fabriquant", { vue: "etude" })).rows).toHaveLength(1)
    expect((await read("rc_fabriquant", { vue: "echecs" })).rows)
      .toMatchObject([{ id: rcContract.id, payment: "encaissement et échec (interne)" }])
    expect((await read("rc_fabriquant", { vue: "aujourd_hui" })).rows).toMatchObject([{ id: rcContract.id }])
    expect((await read("assurance_titre", { vue: "nouvelles" })).rows).toHaveLength(1)
    expect((await read("autres")).rows).toMatchObject([{ quoteNumber: `${ref}-historique-brise` }])

    const first = await read("decennale", { siren })
    const second = await read("decennale", { siren, page: "2" })
    expect(first.counts).toMatchObject({ tous: 31, expires: 1, archives: 1, actifs: 1, signes: 3 })
    expect(first.rows).toHaveLength(25)
    expect(second.rows).toHaveLength(6)
    expect(new Set([...first.rows, ...second.rows].map(({ id }) => id)).size).toBe(31)
    expect((await read("decennale", { siren, q: "", vue: "actifs" })).rows).toMatchObject([{ contractNumber: `${ref}-autre-siret` }])
    expect((await read("decennale", { q: `${ref}-pagination-0` })).rows).toMatchObject([{ signature: "signée" }])
    expect((await read("decennale", { q: `${ref}-pagination-0`, vue: "a_relancer" })).rows).toHaveLength(0)
    expect((await read("decennale", { q: `${ref}-pagination-1`, vue: "a_relancer" })).rows)
      .toContainEqual(expect.objectContaining({ quoteNumber: `${ref}-pagination-1`, signature: null }))
    expect((await read("decennale", { siren, min: "124", max: "125", tri: "montant" })).rows)
      .toMatchObject([{ amount: 125 }, { amount: 124 }])

    const csv = await page.request.get(`${endpoint("do")}?${new URLSearchParams({ q: ref, vue: "paiements", format: "csv" })}`)
    expect(csv.ok()).toBe(true)
    expect(csv.headers()["content-type"]).toContain("text/csv")
    const contents = await csv.text()
    expect(contents).toContain(`"'${organization}"`)
    expect(contents).toContain(chantierA.id)
    expect(contents).not.toContain(chantierB.id)
    const changes = {
      targets: [["chantier", chantierA.id, 0], ["chantier", chantierB.id, 0]],
      priority: "urgente", assignee: adminEmail, dueOn: age(1).toISOString().slice(0, 10),
    }
    expect((await separate.patch("/api/gestion/crm/suivi", { data: changes })).status()).toBe(403)
    const concurrent = await Promise.all(Array.from({ length: 2 }, () => page.request.patch("/api/gestion/crm/suivi", { data: changes })))
    expect(concurrent.map((r) => r.status()).sort()).toEqual([200, 409])
    expect(await (await page.request.get(`${endpoint("do")}?${new URLSearchParams({ q: ref, priorite: "urgente", gestionnaire: adminEmail })}`)).json())
      .toMatchObject({ counts: { tous: 2, aujourd_hui: 2 } })
    expect((await read("trc")).rows).toMatchObject([{ id: chantierA.id, priority: "urgente", revision: 1 }])
    expect(await db.adminActivityLog.count({ where: { action: "crm_suivi_updated", targetId: { in: savedTargets } } })).toBe(2)
    expect((await page.request.patch("/api/gestion/crm/suivi", { data: {
      targets: [["chantier", chantierA.id, 1], ["chantier", chantierB.id, 0]], priority: "haute",
    } })).status()).toBe(409)
    expect((await read("do", { priorite: "urgente" })).rows).toHaveLength(2)
    expect(await db.insuranceContract.findUnique({ where: { id: contract.id }, select: { status: true, paidAt: true } }))
      .toEqual({ status: "approved", paidAt: null })

    await page.goto(`/gestion/crm/do?q=${ref}`)
    await expect(page.getByRole("heading", { name: "Dommages-ouvrage", exact: true })).toBeVisible()
    await page.getByRole("link", { name: "Signatures en attente 1" }).click()
    await expect(page.getByRole("heading", { name: "Signatures en attente" })).toBeVisible()
    await expect(page.getByText(`${ref} rue B`)).toHaveCount(0)
    await page.getByText("Suivi des dossiers sélectionnés", { exact: true }).click()
    await page.getByRole("checkbox", { name: `Sélectionner ${ref} rue A` }).check()
    await page.getByLabel("Priorité à appliquer").selectOption("haute")
    await page.getByRole("button", { name: "Appliquer au suivi" }).click()
    await expect(page.getByText("1 dossier(s) mis à jour.")).toBeVisible()
    await expect(page.getByText("Priorité : Haute")).toBeVisible()
    await page.getByText("Actions / accès", { exact: true }).click()
    await expect(page.getByRole("link", { name: "Ouvrir la fiche client" })).toHaveAttribute("href", `/gestion/clients/${user.id}`)
    await page.getByText("Mes vues enregistrées", { exact: true }).click()
    await page.getByLabel("Nom de la vue").fill("Signatures chantier")
    await page.getByRole("button", { name: "Enregistrer la vue" }).click()
    await expect(page.getByRole("link", { name: "Signatures chantier" })).toHaveAttribute("href", "/gestion/crm/do?vue=signatures")
    await page.getByRole("button", { name: "Retirer la vue Signatures chantier" }).click()
    await expect(page.getByRole("link", { name: "Signatures chantier" })).toHaveCount(0)
    for (const width of [1440, 768, 390]) {
      await page.setViewportSize({ width, height: 900 })
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    }
    await page.getByRole("link", { name: "Assurance décennale", exact: true }).click()
    await expect(page.getByRole("heading", { name: "Assurance décennale", exact: true })).toBeVisible()
    await page.getByLabel("Recherche").fill(ref)
    await page.getByRole("button", { name: "Filtrer", exact: true }).click()
    await expect(page.getByRole("link", { name: "Suivante" })).toBeVisible()
    await page.getByRole("link", { name: `Entreprise ${siren}` }).first().click()
    await expect(page.getByText(`Entreprise · SIREN ${siren}`)).toBeVisible()

    const projectEndpoint = `/api/gestion/clients/${user.id}/do-projects`
    const request = {
      submissionKey: randomUUID(), address: `${ref} rue C`, postcode: "17000", city: "La Rochelle",
      type: "maison_individuelle", cost: 160000,
    }
    expect((await separate.post(projectEndpoint, { data: request })).status()).toBe(403)
    expect((await page.request.post(projectEndpoint, {
      data: JSON.stringify(request), headers: { "Content-Type": "text/plain" },
    })).status()).toBe(415)
    const replies = await Promise.all(Array.from({ length: 2 }, () => page.request.post(projectEndpoint, { data: request })))
    expect(replies.map((reply) => reply.status()).sort()).toEqual([200, 201])
    const saved = await Promise.all(replies.map((reply) => reply.json()))
    expect(saved[0].projectId).toBe(saved[1].projectId)
    expect((await page.request.post(projectEndpoint, { data: { ...request, address: `${ref} autre adresse` } })).status()).toBe(409)
    expect(await db.devisDommageOuvrageLead.findUnique({ where: { id: chantierB.id } })).toEqual(chantierB)

    await page.goto(`/gestion/clients/${user.id}`)
    await page.getByText("Nouvelle demande dommages-ouvrage", { exact: true }).click()
    await page.getByLabel("Adresse du nouveau chantier").fill(`${ref} rue D`)
    await page.getByLabel("Code postal du chantier").fill("17000")
    await page.getByLabel("Ville du chantier").fill("La Rochelle")
    await page.getByLabel("Nature des travaux").selectOption("maison_individuelle")
    await page.getByLabel("Montant des travaux (€)").fill("190000")
    await page.getByRole("button", { name: "Créer la demande", exact: true }).click()
    await page.getByRole("link", { name: "Voir le chantier dans le CRM" }).click()
    await expect(page.getByText(`${ref} rue D, 17000 La Rochelle`)).toBeVisible()
    const clientProjects = await (await separate.get("/api/client/do-projects")).json()
    expect(clientProjects.projects).toHaveLength(4)
    expect(clientProjects.projects).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: saved[0].projectId, contractId: null, canContinueOnline: false }),
    ]))
    expect(await db.adminActivityLog.count({ where: { targetId: user.id, action: "crm_do_request_created" } })).toBe(2)
  } finally {
    await separate.dispose()
    await db.crmDossierFollowup.deleteMany({ where: { source: "chantier", dossierId: { in: savedTargets } } })
    await db.adminActivityLog.deleteMany({ where: { action: "crm_suivi_updated", targetId: { in: savedTargets } } })
    await db.adminActivityLog.deleteMany({ where: { action: "crm_do_request_created", targetId: user.id } })
    await db.pendingSignature.deleteMany({ where: { userId: user.id } })
    await db.insuranceContract.deleteMany({ where: { userId: user.id } })
    await db.devisDommageOuvrageLead.deleteMany({ where: { userId: user.id } })
    await db.devisRcFabriquantLead.deleteMany({ where: { email } })
    await db.devisAssuranceTitreLead.deleteMany({ where: { email } })
    await db.user.deleteMany({ where: { id: { in: [user.id, other.id] } } })
    await db.$disconnect()
  }
})
