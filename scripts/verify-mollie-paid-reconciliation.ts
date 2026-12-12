import assert from "node:assert/strict"
import Module, { createRequire } from "node:module"
import { after, test } from "node:test"

const requireForTest = createRequire(import.meta.url)
const userId = "client-fixture"
const pending = {
  id: "paiement-a-reprendre", molliePaymentId: "tr_Fixture", amount: 125,
  metadata: JSON.stringify({ type: "echeance_carte", echeanceId: "decennale:2", sepaSubscriptionId: "sepa-actuel" }),
}

function stub(id: string, exports: object) {
  const resolved = requireForTest.resolve(id)
  const original = requireForTest.cache[resolved]
  requireForTest.cache[resolved] = Object.assign(new Module(resolved), { exports, loaded: true })
  after(() => {
    if (original) requireForTest.cache[resolved] = original
    else delete requireForTest.cache[resolved]
  })
}

let candidates: { id: string; metadata: string }[] = []
let effects = 0
let receipts = 0
const filterPaid = ({ where }: { where: { userId: string; metadata: { contains: string } } }) => {
  assert.equal(where.userId, userId)
  return candidates.filter(({ metadata }) => metadata.includes(where.metadata.contains))
}
stub("@mollie/api-client", { createMollieClient: () => ({}) })
stub("../lib/gestion-card-link.ts", { readRemoteCardLink: async () => ({ kind: "paid" }) })
stub("../lib/mollie-sepa.ts", {})
stub("../lib/client-echeance-service.ts", { applyEcheancePaidEffects: async () => { effects++ } })
stub("../lib/echeance-receipt.ts", { sendEcheancePaidReceipt: async () => { receipts++ } })
stub("../lib/prisma.ts", { prisma: {
  user: { findUnique: async () => ({ email: "client@example.test" }) },
  sepaSubscription: { findUnique: async () => null },
  payment: {
    findFirst: async (query: Parameters<typeof filterPaid>[0]) => filterPaid(query)[0] ?? null,
    findMany: async (query: Parameters<typeof filterPaid>[0] & { where: { status: string } }) =>
      query.where.status === "pending" ? [pending] : filterPaid(query),
    updateMany: async () => ({ count: 1 }),
  },
} })
const previous = process.env.MOLLIE_API_KEY
process.env.MOLLIE_API_KEY = "test_fixture"
after(() => {
  if (previous === undefined) delete process.env.MOLLIE_API_KEY
  else process.env.MOLLIE_API_KEY = previous
})
const { reconcilePaidMolliePayments } = requireForTest("../lib/mollie-paid-reconciliation.ts") as typeof import("../lib/mollie-paid-reconciliation")

test("une référence préfixe, un mémo ou un ancien échéancier ne prouvent pas le règlement de l’échéance", async () => {
  candidates = [
    { id: "autre-echeance", metadata: JSON.stringify({ echeanceId: "decennale:20", sepaSubscriptionId: "sepa-actuel" }) },
    { id: "ancien-contrat", metadata: JSON.stringify({ echeanceId: "decennale:2", sepaSubscriptionId: "sepa-ancien" }) },
    { id: "mention", metadata: JSON.stringify({ label: "Ancienne relance decennale:2", sepaSubscriptionId: "sepa-actuel" }) },
  ]
  effects = receipts = 0
  assert.equal(await reconcilePaidMolliePayments(userId), 1)
  assert.equal(effects, 1)
  assert.equal(receipts, 1)
})

test("un pointage pour la même dette et le même échéancier n’applique pas deux fois les effets", async () => {
  candidates = [{ id: "meme-echeance", metadata: JSON.stringify({
    type: "virement_externe", echeanceId: "decennale:2", sepaSubscriptionId: "sepa-actuel",
  }) }]
  effects = receipts = 0
  assert.equal(await reconcilePaidMolliePayments(userId), 1)
  assert.equal(effects, 0)
  assert.equal(receipts, 0)
})
