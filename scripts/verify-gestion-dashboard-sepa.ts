import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { Prisma } from "@/lib/prisma-client"

const requireModule = createRequire(__filename)

function mockModule(name: string, exports: object) {
  const filename = requireModule.resolve(name)
  requireModule.cache[filename] = { id: filename, filename, loaded: true, exports } as NodeModule
}

const paidAt = new Date("2026-10-04T10:00:00Z")
const contractCreatedAt = new Date("2026-10-03T10:00:00Z")
const empty = async () => []
const user = (id: string) => ({ email: `${id}@example.invalid`, raisonSociale: id })
const contract = (userId: string, numero = `CTR-${userId}`, status = "valide") => ({
  id: numero,
  numero,
  userId,
  status,
  createdAt: contractCreatedAt,
  type: "contrat",
  data: '{"insuranceProduct":"decennale"}',
  user: user(userId),
})
const openingMetadata = (numero: string) => ({
  type: "decennale_premier_trimestre",
  premierPaiementCarte: "true",
  contractNumero: numero,
  iban: "iban-de-test",
})
const payment = (userId: string, overrides: Record<string, unknown> = {}) => ({
  id: `payment-${userId}`,
  userId,
  molliePaymentId: `tr_${userId}`,
  status: "paid",
  amount: 160,
  paidAt,
  createdAt: contractCreatedAt,
  user: user(userId),
  metadata: JSON.stringify(openingMetadata(`CTR-${userId}`)),
  ...overrides,
})
const documents = [
  ...["opening", "missing", "ready", "waiting", "cancelled", "manual", "pending", "legacy", "past", "notrace", "early"]
    .map((id) => contract(id)),
  { ...contract("past", "CTR-replaced"), createdAt: new Date("2026-10-02T10:00:00Z") },
  contract("terminated", "CTR-terminated", "resilie"),
]
const payments = [
  payment("opening"),
  payment("opening", { id: "opening-copy", molliePaymentId: "pl_opening" }),
  payment("missing"),
  payment("ready"),
  payment("waiting"),
  payment("cancelled"),
  payment("manual", { molliePaymentId: "virement_manual" }),
  payment("pending", { status: "pending", paidAt: null }),
  payment("legacy", { metadata: JSON.stringify(openingMetadata("")) }),
  payment("past", { metadata: JSON.stringify(openingMetadata("CTR-replaced")) }),
  payment("notrace", { metadata: JSON.stringify({ ...openingMetadata("CTR-notrace"), iban: "" }) }),
  payment("terminated"),
  payment("early", { paidAt: new Date("2026-10-02T10:00:00Z") }),
]
const monthly = {
  id: "monthly",
  userId: "monthly",
  primeAnnuelle: 1200,
  periodicite: "mensuel",
  status: "active",
  mollieCustomerId: "cst_monthly",
  mollieMandateId: "mdt_monthly",
  trimestresSepaPayes: 0,
  firstTrimesterPaidAt: paidAt,
  nextSepaDue: paidAt,
  lastError: null,
  sepaPendingPaymentId: null,
  updatedAt: paidAt,
}

const latestLogAt = Date.now()
const activityLogs = [
  ...Array.from({ length: 101 }, (_, index) => ({
    id: `conversion-${index}`, adminEmail: "conversion@system", action: "conversion_devis_started",
    targetType: "visitor", targetId: `visitor-${index}`, details: '{"product":"decennale"}',
    createdAt: new Date(latestLogAt - index * 1000),
  })),
  {
    id: "action-gestion", adminEmail: "admin@example.invalid", action: "document_create",
    targetType: "user", targetId: "client-test", details: null, createdAt: new Date(latestLogAt - 102_000),
  },
]

async function main() {
  let legacySchema = false
  let mandateLookupUnavailable = false
  let contractLookupUnavailable = false
  const subscriptionReads: boolean[] = []

  mockModule("next-auth", { getServerSession: async () => ({ user: { id: "test-admin" } }) })
  mockModule("@/lib/auth", { authOptions: {} })
  mockModule("@/lib/admin", { isAdmin: () => true })
  mockModule("@/lib/client-dossier-excerpt", {
    loadDocumentExcerpts: async () => documents,
    loadRecentPendingSignatureExcerpts: empty,
  })
  mockModule("@/lib/client-echeance-service", { loadEcheancesASuivre: empty })
  mockModule("@/lib/decennale-contract-replacement", { collapseDecennaleContractDuplicates: async () => {} })
  mockModule("@/lib/parcours-decennale-lookup", { indicesParcoursDecennale: async () => new Map() })
  mockModule("@/lib/prisma", {
    prisma: {
      user: { findMany: empty },
      payment: { findMany: async () => payments },
      avenantFee: { findMany: empty },
      devisDommageOuvrageLead: { findMany: empty },
      devisRcFabriquantLead: { findMany: empty },
      devisAssuranceTitreLead: { findMany: empty },
      devisEtudeLead: { findMany: empty },
      devisLead: { findMany: empty },
      devisDraft: { findMany: empty },
      resiliationLog: { findMany: empty },
      resiliationRequest: { findMany: empty },
      adminActivityLog: {
        findMany: async ({ where, take }: Prisma.AdminActivityLogFindManyArgs) => {
          if (typeof where?.action === "string" || (where?.action && "in" in where.action)) return []
          const action = where?.action
          const excluded = action?.not
          const includePrefix = action?.startsWith
          const excludePrefix = typeof excluded === "object" ? excluded.startsWith : undefined
          return activityLogs.filter((log) =>
            (typeof includePrefix !== "string" || log.action.startsWith(includePrefix)) &&
            (typeof excludePrefix !== "string" || !log.action.startsWith(excludePrefix))
          ).slice(0, take)
        },
      },
      devoirConseilLog: { findMany: empty },
      insuranceContract: {
        count: async () => 1,
        findMany: async () => {
          if (contractLookupUnavailable) {
            throw new Prisma.PrismaClientKnownRequestError("Table contrats absente", { code: "P2021", clientVersion: "test" })
          }
          return [{
            id: "ctr_paid", userId: "dossier", user: user("dossier"), clientName: "Dossier",
            productType: "do", contractNumber: "CTR-PAID", status: "active", paidAt, createdAt: paidAt,
            storedDocuments: [],
            lifecyclePayments: [{ id: "payment_received", status: "paid", paidAt, amount: 375, molliePaymentId: "tr_received" }],
          }]
        },
      },
      document: { count: async () => 0, findMany: empty },
      sepaSubscription: {
        findMany: async (query: Prisma.SepaSubscriptionFindManyArgs) => {
          if (query.where) {
            assert.deepEqual(query.where.userId, { in: ["opening", "missing", "ready", "waiting", "cancelled"] })
            assert.equal(query.take, undefined, "la vérification des mandats ne doit pas être plafonnée")
            if (mandateLookupUnavailable) {
              throw new Prisma.PrismaClientKnownRequestError("Table SEPA absente", { code: "P2021", clientVersion: "test" })
            }
            return [
              { userId: "missing", mollieMandateId: null, status: "pending_mandate" },
              { userId: "ready", mollieMandateId: "mdt_ready", status: "active" },
              { userId: "waiting", mollieMandateId: "mdt_waiting", status: "pending_mandate" },
              { userId: "cancelled", mollieMandateId: null, status: "cancelled" },
            ]
          }
          subscriptionReads.push(Boolean(query.select?.periodicite))
          if (query.select?.periodicite) {
            if (legacySchema) {
              throw new Prisma.PrismaClientKnownRequestError("Colonne periodicite absente", { code: "P2022", clientVersion: "test" })
            }
            return [monthly, { ...monthly, id: "quarterly", periodicite: "trimestriel", lastError: "reason-visible-in-client-only" }]
          }
          const { periodicite, ...legacy } = monthly
          assert.equal(periodicite, "mensuel")
          return [legacy]
        },
      },
    },
  })

  const { GET } = requireModule("@/app/api/gestion/dashboard/route") as typeof import("@/app/api/gestion/dashboard/route")
  const response = await GET()
  assert.equal(response.status, 200)
  const dashboard = await response.json()
  assert.deepEqual(dashboard.sepaSubscriptions.map((row: typeof monthly) => row.periodicite), ["mensuel", "trimestriel"])
  assert.deepEqual(dashboard.dashboardActions.filter(({ kind }: { kind: string }) => kind === "decennale_sepa_mandate_missing")
    .map(({ kind, href }: { kind: string; href: string }) => ({ kind, href })), [
    { kind: "decennale_sepa_mandate_missing", href: "/gestion/clients/opening#echeances-client" },
    { kind: "decennale_sepa_mandate_missing", href: "/gestion/clients/missing#echeances-client" },
  ])
  assert.doesNotMatch(JSON.stringify(dashboard.dashboardActions), /iban-de-test/)
  assert.deepEqual(dashboard.paymentReview.rows.map(({ kind, href }: { kind: string; href: string }) => ({ kind, href })), [
    { kind: "attestation", href: "/gestion/clients/dossier#assurance-client-ctr_paid" },
    { kind: "sepa", href: "/gestion/clients/monthly#echeance-decennale-2" },
  ])
  assert.equal(dashboard.paymentReview.scanLimited, false)
  assert.doesNotMatch(JSON.stringify(dashboard.paymentReview), /reason-visible-in-client-only/)
  assert.doesNotMatch(JSON.stringify(dashboard.insuranceContracts), /tr_received/)
  assert.deepEqual(dashboard.adminActivityLogs.map((log: { id: string }) => log.id), ["action-gestion"])
  assert.equal(dashboard.conversionFunnel.counts.devis_started, 101)

  legacySchema = true
  const legacyResponse = await GET()
  assert.equal(legacyResponse.status, 200)
  assert.equal((await legacyResponse.json()).sepaSubscriptions[0].periodicite, "trimestriel")
  assert.deepEqual(subscriptionReads, [true, true, false])

  mandateLookupUnavailable = true
  contractLookupUnavailable = true
  const unavailableResponse = await GET()
  assert.equal(unavailableResponse.status, 200)
  const unavailableDashboard = await unavailableResponse.json()
  assert.deepEqual(unavailableDashboard.dashboardActions, [])
  assert.equal(unavailableDashboard.paymentReview.scanLimited, true)
  console.log("Gestion SEPA et journal admin : mandats vérifiés, action de gestion conservée malgré 101 événements de conversion.")
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
