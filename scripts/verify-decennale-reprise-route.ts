import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { test } from "node:test"
import { closeContractExcerpt } from "@/lib/decennale-contract-data"
import { QUOTE_VALIDITY_MS } from "@/lib/quote-validity"

const requireModule = createRequire(__filename)

function mockModule(name: string, exports: object) {
  const filename = requireModule.resolve(name)
  requireModule.cache[filename] = { id: filename, filename, loaded: true, exports } as NodeModule
}

const userId = "client-de-test"
const user = { id: userId, email: "client@example.invalid", raisonSociale: "Entreprise fictive" }
const date = new Date(Date.now() - 24 * 60 * 60 * 1000)
const old = new Date(Date.now() - QUOTE_VALIDITY_MS - 60_000)
const terms = { raisonSociale: user.raisonSociale, primeAnnuelle: 1200, activites: ["Maçonnerie"] }
const unsigned = JSON.stringify({ ...terms, insuranceProduct: "decennale" })
const signed = JSON.stringify({
  ...terms,
  localSignedPdfBase64: "PDF-de-test",
  localSignatureAudit: { documentHash: "a".repeat(64), signedAt: old.toISOString() },
})
const contract = { id: "doc-test", userId, numero: "CTR-TEST", status: "valide", data: closeContractExcerpt(unsigned), createdAt: date }
const pending = (signatureRequestId: string, contractData: object, createdAt = date) => ({
  id: signatureRequestId, userId, signatureRequestId, contractNumero: contract.numero,
  createdAt, contractData: JSON.stringify(contractData),
})

type Scenario = {
  pendingRows?: ReturnType<typeof pending>[]
  storedContract?: typeof contract
  additionalContracts?: (typeof contract)[]
  fullData?: string
  paid?: boolean
  hasDoJourney?: boolean
  manualActivation?: boolean
}

let scenario: Scenario

mockModule("next-auth", { getServerSession: async () => ({ user }) })
mockModule("@/lib/auth", { authOptions: {} })
mockModule("server-only", {})
mockModule("@/lib/client-dossier-excerpt", {
  loadContratExcerpts: async () => [
    ...(scenario.additionalContracts ?? []),
    ...(scenario.storedContract ? [scenario.storedContract] : []),
  ],
  loadPendingSignatureExcerpts: async (owner: string, { since }: { since: Date }) => {
    assert.equal(owner, userId)
    return (scenario.pendingRows ?? [])
      .filter((row) => row.createdAt > since)
      .map((row) => ({ ...row, contractData: closeContractExcerpt(row.contractData) }))
  },
  loadSignedContratPaymentData: async (owner: string, numero: string) => {
    assert.equal(owner, userId)
    assert.equal(numero, contract.numero)
    return scenario.storedContract?.status === "valide" && scenario.fullData
      ? { id: contract.id, numero, data: scenario.fullData }
      : null
  },
})
mockModule("@/lib/prisma", {
  prisma: {
    pendingSignature: {
      findUnique: async ({ where }: { where: { signatureRequestId: string } }) =>
        scenario.pendingRows?.find((row) => row.signatureRequestId === where.signatureRequestId) ?? null,
    },
    payment: {
      findMany: async () => scenario.paid
        ? [{ createdAt: date, metadata: JSON.stringify({ type: "decennale_premier_trimestre", contractNumero: contract.numero }) }]
        : [],
    },
    sepaSubscription: { findUnique: async () => null },
    user: { findUnique: async () => user },
    insuranceContract: { findFirst: async () => scenario.hasDoJourney ? { id: "do-test" } : null },
    insuranceContractManualActivation: {
      findFirst: async () => scenario.manualActivation ? { id: "activation-recette" } : null,
    },
    devisDraft: { findFirst: async () => null },
  },
})

const { GET } = requireModule("@/app/api/client/decennale-reprise/route") as typeof import("@/app/api/client/decennale-reprise/route")
const { GET: getPaymentSession } = requireModule("@/app/api/client/decennale-paiement-session/route") as typeof import("@/app/api/client/decennale-paiement-session/route")

async function getReprise(input: Scenario) {
  scenario = input
  const response = await GET()
  assert.equal(response.status, 200)
  return response.json()
}

async function paymentSession() {
  const response = await getPaymentSession()
  assert.equal(response.status, 200)
  return response.json()
}

test("la reprise n'ouvre aucune signature DO, RC ou PDF personnalisé", async () => {
  for (const [index, product] of [
    { insuranceProduct: "do", doQuoteFlow: true },
    { productType: "rc_fabriquant" },
    { customUploadedDevisFlow: true },
  ].entries()) {
    const result = await getReprise({ pendingRows: [pending(`autre-${index}`, product)], hasDoJourney: true })
    assert.equal(result.href, "/espace-client?suite=do")
  }
})

test("la reprise choisit une signature décennale disponible parmi les autres produits", async () => {
  const result = await getReprise({
    pendingRows: [
      pending("do", { doQuoteFlow: true }),
      pending("decennale-inutilisable", { insuranceProduct: "decennale" }),
      pending("decennale-disponible", { ...terms, signatureProvider: "local", fallbackPdfBase64: "a".repeat(90) }),
    ],
  })
  assert.equal(result.href, "/sign/decennale-disponible?next=%2Fmandat-sepa")
})

test("un contrat sans signature vérifiable n'ouvre pas le mandat, même si sa demande a expiré", async () => {
  for (const pendingRows of [
    [],
    [pending("decennale-inutilisable", { insuranceProduct: "decennale" })],
    [pending("decennale-expiree", { ...terms, dateEffet: "01/12/2026", dateEcheance: "31/12/2026" }, old)],
  ]) {
    const result = await getReprise({ pendingRows, storedContract: contract, fullData: unsigned })
    assert.equal(result.href, "/espace-client")
    assert.equal(result.reason, "signature_indisponible")
    assert.deepEqual(await paymentSession(), { available: false, reason: "signature_indisponible" })
  }
})

test("un contrat signé ancien, sans marqueur produit et avec audit après le PDF, reste reprenable", async () => {
  const result = await getReprise({
    storedContract: { ...contract, data: closeContractExcerpt(signed), createdAt: old },
    fullData: signed,
    pendingRows: [pending("ancienne-signature", { ...terms, dateEffet: "01/12/2026", dateEcheance: "31/12/2026" }, old)],
  })
  assert.equal(result.href, "/mandat-sepa")
  assert.equal((await paymentSession()).available, true)
})

test("un PDF sans audit, un audit invalide ou un contrat résilié ne permet pas le premier paiement", async () => {
  for (const [status, fullData] of [
    ["valide", JSON.stringify({ ...terms, localSignedPdfBase64: "ancien-PDF-signe" })],
    ["valide", signed.replace("a".repeat(64), "audit-incomplet")],
    ["resilie", signed],
  ]) {
    const result = await getReprise({ storedContract: { ...contract, status, createdAt: old }, fullData })
    assert.equal(result.reason, "signature_indisponible")
    assert.equal((await paymentSession()).available, false)
  }
})

test("un ancien dossier déjà payé reste consultable même sans audit local", async () => {
  const result = await getReprise({ storedContract: contract, fullData: unsigned, paid: true })
  assert.equal(result.href, "/espace-client")
  assert.equal(result.reason, "deja_paye")
  assert.deepEqual(await paymentSession(), { available: false, reason: "deja_paye" })
})

test("un contrat activé manuellement ne revient ni au mandat obligatoire ni au premier paiement", async () => {
  const result = await getReprise({ storedContract: contract, fullData: signed, manualActivation: true })
  assert.deepEqual(result, { step: "espace", href: "/espace-client", reason: "contrat_active_en_gestion" })
  assert.deepEqual(await paymentSession(), { available: false, reason: "contrat_active_en_gestion" })
})

test("un renouvellement futur ne détourne pas le mandat du contrat courant", async () => {
  const future = new Date(Date.now() + 7 * 86400_000).toISOString().slice(0, 10)
  const result = await getReprise({
    storedContract: contract,
    fullData: signed,
    additionalContracts: [{ ...contract, id: "doc-futur", numero: "CTR-FUTUR", data: JSON.stringify({ ...terms, dateEffetIso: future }) }],
  })
  assert.equal(result.href, "/mandat-sepa")
  assert.equal((await paymentSession()).contratNumero, contract.numero)
})

test("deux contrats courants bloquent la reprise et le paiement même avec une signature disponible", async () => {
  const result = await getReprise({
    storedContract: contract,
    fullData: signed,
    pendingRows: [pending("signature-disponible", { ...terms, signatureProvider: "local", fallbackPdfBase64: "a".repeat(90) })],
    additionalContracts: [{ ...contract, id: "doublon", numero: "CTR-DOUBLON" }],
  })
  assert.deepEqual(result, { step: "espace", href: "/espace-client", reason: "contrats_a_verifier" })
  assert.deepEqual(await paymentSession(), { available: false, reason: "contrats_a_verifier" })
})
