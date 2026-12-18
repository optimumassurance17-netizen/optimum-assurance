import assert from "node:assert/strict"
import Module, { createRequire } from "node:module"
import { test } from "node:test"

const requireForTest = createRequire(import.meta.url)
function stub(id: string, exports: object) {
  const resolved = requireForTest.resolve(id)
  requireForTest.cache[resolved] = Object.assign(new Module(resolved), { exports, loaded: true })
}

test("la relance de mandat est réservée à Gestion, ciblée, journalisée et dédupliquée", async () => {
  const activationId = "activation1234567890"
  let admin = false
  let matching = false
  let recorded = false
  let providerAccepts = false
  const deliveries: { to: string; text: string; idempotencyKey: string }[] = []
  const audits: { adminEmail: string; targetId: string; details: string }[] = []
  const tx = {
    $executeRaw: async () => 1,
    insuranceContractManualActivation: {
      findFirst: async () => matching ? { id: activationId, contract: { contractNumber: "POL-FICTIVE" } } : null,
    },
    user: { findUnique: async () => ({ email: "assure@example.test" }) },
    adminActivityLog: {
      findFirst: async ({ where }: { where: { action: string } }) =>
        where.action === "manual_activation_standalone_sepa_mandate"
          ? recorded : audits.some(({ details }) => JSON.parse(details).sent === true),
      create: async ({ data }: { data: typeof audits[number] }) => { audits.push(data) },
    },
  }
  stub("next-auth", { getServerSession: async () => ({ user: { id: "agent-gestion", email: "gestion@example.test" } }) })
  stub("../lib/auth.ts", { authOptions: {} })
  stub("../lib/admin.ts", { isAdmin: () => admin })
  stub("../lib/prisma.ts", { prisma: { $transaction: (fn: (value: typeof tx) => unknown) => fn(tx) } })
  stub("../lib/email.ts", { sendEmail: async (input: typeof deliveries[number]) => {
    deliveries.push(input)
    return providerAccepts
  } })
  const { POST } = await import("../app/api/gestion/clients/[id]/contrats/[contractId]/relance-mandat-sepa/route")
  const send = () => POST(new Request("https://example.test/relance", {
    method: "POST", headers: { "content-type": "application/json" }, body: "{}",
  }), { params: Promise.resolve({ id: "assure-cible", contractId: "contrat-cible" }) })
  assert.equal((await send()).status, 403)
  admin = true
  assert.equal((await send()).status, 404)
  assert.equal(deliveries.length, 0)
  matching = true
  assert.equal((await send()).status, 502)
  assert.equal(JSON.parse(audits[0].details).sent, false)
  providerAccepts = true
  assert.deepEqual(await (await send()).json(), { sent: true, alreadySent: false })
  assert.deepEqual(await (await send()).json(), { sent: true, alreadySent: true })
  assert.equal(deliveries.length, 2)
  assert.equal(deliveries[0].idempotencyKey, deliveries[1].idempotencyKey)
  assert.equal(deliveries[1].to, "assure@example.test")
  assert.ok(deliveries[1].text.includes(`/mandat-sepa/independant?contrat=${activationId}`))
  assert.equal(audits[1].adminEmail, "gestion@example.test")
  assert.equal(audits[1].targetId, "assure-cible")
  recorded = true
  assert.equal((await send()).status, 409)
})
