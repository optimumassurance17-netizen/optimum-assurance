import assert from "node:assert/strict"
import { createRequire, Module } from "node:module"
import { NextRequest } from "next/server"

const require = createRequire(import.meta.url)
function stub(specifier: string, exports: object) {
  const filename = require.resolve(specifier)
  require.cache[filename] = Object.assign(new Module(filename), { filename, loaded: true, exports })
}

async function main() {
  let userId: string | null = "owner-fictif"
  const now = new Date()
  let document = {
    id: "document-fictif", numero: "DO-TEST", type: "devis_do", createdAt: now,
    data: JSON.stringify({ primeAnnuelle: 900 }),
    user: { email: "assure@example.invalid" },
  }
  let attempts = 0
  process.env.MOLLIE_API_KEY = "test_fictif_non_utilisable"
  stub("next-auth", { getServerSession: async () => userId && { user: { id: userId } } })
  stub("../lib/auth", { authOptions: {} })
  stub("../lib/client-dossier-excerpt", {
    loadDocumentExcerptById: async (_id: string, owner: string) => owner === "owner-fictif" ? document : null,
  })
  stub("../lib/dda-compliance", {
    normalizeDdaProduct: () => "dommage-ouvrage",
    assertRecentDdaConsent: async () => ({ ok: true, log: { page: "paiement_do" }, logId: "dda-fictif" }),
    buildDdaNeedsSummary: () => "",
    buildDdaSuitabilityStatement: () => "",
  })
  stub("../lib/prisma", { prisma: { adminActivityLog: { create: async () => {} } } })
  stub("../lib/mollie-public-base-url", { getMolliePublicBaseUrl: () => "https://example.invalid" })
  stub("@mollie/api-client", {
    createMollieClient: () => ({
      payments: { create: async () => { attempts++; return { id: "tr_synthetic" } } },
    }),
    PaymentMethod: { banktransfer: "banktransfer" }, Locale: { fr_FR: "fr_FR" },
  })
  const { POST } = await import("../app/api/documents/[id]/create-payment/route")
  const post = () => POST(new NextRequest("http://localhost/api/documents/document-fictif/create-payment", {
    method: "POST",
  }), { params: Promise.resolve({ id: "document-fictif" }) })

  const calls = await Promise.all([post(), post()])
  assert.deepEqual(calls.map((result) => result.status), [409, 409])
  assert.equal((await calls[0].json()).code, "DO_PAYMENT_REQUIRES_SIGNED_DOSSIER")
  assert.equal(attempts, 0)
  document = { ...document, createdAt: new Date("2024-01-01T00:00:00Z") }
  assert.equal((await post()).status, 410)
  userId = "autre-fictif"
  assert.equal((await post()).status, 404)
  userId = null
  assert.equal((await post()).status, 401)
  assert.equal(attempts, 0)
  console.log("Devis DO historique : aucun virement créé, expiration et propriété préservées.")
}

void main().catch((error: unknown) => {
  console.error(error)
  process.exitCode = 1
})
