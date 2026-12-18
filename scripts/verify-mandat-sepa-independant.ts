import assert from "node:assert/strict"
import Module, { createRequire } from "node:module"
import { NextRequest } from "next/server"
import type { Prisma } from "@/lib/prisma-client"
import { STANDALONE_SEPA_CONSENT_VERSION } from "@/lib/standalone-sepa-consent"

const requireForTest = createRequire(import.meta.url)
function stub(id: string, exports: object) {
  const resolved = requireForTest.resolve(id)
  requireForTest.cache[resolved] = Object.assign(new Module(resolved), { exports, loaded: true })
}

async function main() {
  const activationId = "activation1234567890"
  const ownerId = "client-fixture"
  const iban = "FR1420041010050500013M02606"
  let actor: string | null = null
  let customerCalls = 0
  let mandateCalls = 0
  let audit: { details: string } | null = null
  const tx = {
    $executeRaw: async (sql: TemplateStringsArray) => assert.match(sql.join("?"), /pg_advisory_xact_lock/),
    insuranceContractManualActivation: {
      findFirst: async ({ where }: { where: Prisma.InsuranceContractManualActivationWhereInput }) =>
        where.id === activationId && where.OR?.some((part) =>
          (part.document as Prisma.DocumentNullableRelationFilter | undefined)?.is?.userId === ownerId)
          ? { id: activationId }
          : null,
    },
    user: { findUnique: async () => ({ email: "fixture@example.test" }) },
    adminActivityLog: {
      findFirst: async () => audit,
      create: async ({ data }: { data: { details: string } }) => { audit = data },
    },
  }
  stub("next-auth", { getServerSession: async () => actor ? { user: { id: actor } } : null })
  stub("../lib/auth.ts", { authOptions: {} })
  stub("../lib/prisma.ts", { prisma: { $transaction: (fn: (value: typeof tx) => unknown) => fn(tx) } })
  stub("@mollie/api-client", {
    MandateMethod: { directdebit: "directdebit" },
    MandateStatus: { valid: "valid", pending: "pending" },
    createMollieClient: () => ({
      customers: {
        create: async ({ metadata }: { metadata: { purpose: string } }) => {
          customerCalls++
          assert.equal(metadata.purpose, "standalone_sepa_mandate")
          return { id: "cst_standalone" }
        },
      },
      customerMandates: {
        create: async (params: { customerId: string; consumerAccount: string; method: string; mandateReference: string }) => {
          mandateCalls++
          assert.equal(params.customerId, "cst_standalone")
          assert.equal(params.consumerAccount, iban)
          assert.equal(params.method, "directdebit")
          assert.match(params.mandateReference, /^OA-[a-f0-9]{32}$/)
          return { id: "mdt_standalone", status: "pending" }
        },
      },
    }),
  })
  process.env.MOLLIE_API_KEY = "test_fixture"
  const { POST } = await import("../app/api/client/sepa-mandat/independant/route")
  const submit = (override: object = {}) => POST(new NextRequest("https://example.test/api/client/sepa-mandat/independant", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      activationId, iban, titulaireCompte: "Client de test", accepteMandat: true,
      version: STANDALONE_SEPA_CONSENT_VERSION, ...override,
    }),
  }))

  assert.equal((await submit()).status, 401)
  actor = "autre-client"
  assert.equal((await submit()).status, 404)
  actor = ownerId
  assert.equal((await submit({ accepteMandat: false })).status, 400)
  assert.equal((await submit({ version: "périmée" })).status, 400)
  assert.equal(customerCalls, 0)
  assert.equal((await submit()).status, 200)
  assert.equal((await submit()).status, 200)
  assert.equal(customerCalls, 1)
  assert.equal(mandateCalls, 1)
  // Aucun delegate de contrat, paiement, signature ou calendrier dans le faux client.
  const details = JSON.stringify(audit)
  assert.match(details, /mdt_standalone/)
  assert.ok(!details.includes(iban), "La preuve locale ne contient pas l'IBAN.")
  console.log("Mandat SEPA indépendant : consentement, isolation et rejeu OK")
}

main().catch((error) => { console.error(error); process.exitCode = 1 })
