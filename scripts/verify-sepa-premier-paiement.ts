import assert from "node:assert/strict"
import type { MollieClient } from "@mollie/api-client"
import type { Prisma } from "@/lib/prisma-client"

async function main() {
  type Calendar = Prisma.SepaSubscriptionGetPayload<object>
  type NewCalendar = Omit<Calendar, "id" | "createdAt" | "updatedAt">
  const firstPaidAt = new Date("2026-09-10T12:15:00Z")
  const oldSetupAt = new Date("2026-09-11T08:00:00Z")
  let state: Calendar | null = null
  let failWrite = false
  let transactions = Promise.resolve()
  let doesHoldLock = false
  let activatedManually = false
  const tx = {
    $executeRaw: async (sql: TemplateStringsArray) => {
      assert.match(sql.join("?"), /pg_advisory_xact_lock/)
      doesHoldLock = true
    },
    insuranceContractManualActivation: {
      findFirst: async () => activatedManually ? { id: "activation" } : null,
    },
    sepaSubscription: {
      findUnique: async () => {
        assert.ok(doesHoldLock)
        return state
      },
      create: async ({ data }: { data: NewCalendar }) => {
        if (failWrite) throw Error("Échec d'écriture simulé")
        state = { ...data, id: "sub1", createdAt: oldSetupAt, updatedAt: oldSetupAt }
      },
      updateMany: async ({ where, data }: { where: Prisma.SepaSubscriptionWhereInput; data: Partial<Calendar> }) => {
        if (!state || state.id !== where.id || state.updatedAt !== where.updatedAt || state.sepaPendingPaymentId !== null) {
          return { count: 0 }
        }
        state = { ...state, ...data }
        return { count: 1 }
      },
    },
  }
  Object.assign(globalThis, {
    prisma: {
      $transaction(fn: (client: typeof tx) => Promise<unknown>) {
        const work = transactions.then(async () => {
          const before = state
          doesHoldLock = false
          try {
            return await fn(tx)
          } catch (error) {
            state = before
            throw error
          }
        })
        transactions = work.then(() => undefined, () => undefined)
        return work
      },
    },
  })

  const { setupSepaSubscriptionAfterT1Card } = await import("@/lib/mollie-sepa")
  const customers = new Set<string>()
  const mandates = new Set<string>()
  let customerCalls = 0
  let mandateCalls = 0
  const mollie = {
    customers: {
      create: async ({ idempotencyKey }: { idempotencyKey: string }) => {
        assert.match(idempotencyKey, /^sepa-opening-customer-tr_/)
        customerCalls++
        customers.add(idempotencyKey)
        return { id: idempotencyKey }
      },
    },
    customerMandates: {
      create: async ({ idempotencyKey, signatureDate }: { idempotencyKey: string; signatureDate: string }) => {
        assert.match(idempotencyKey, /^sepa-opening-mandate-tr_/)
        assert.equal(signatureDate, idempotencyKey.endsWith("first") ? "2026-09-10" : "2026-11-05")
        mandateCalls++
        mandates.add(idempotencyKey)
        return { id: idempotencyKey, status: "valid" }
      },
    },
  } as unknown as MollieClient
  const params = {
    userId: "user1", email: "test@example.com", raisonSociale: "Client de test",
    contractNumber: "DEC-2026-001",
    iban: "FR1420041010050500013M02606", titulaireCompte: "Client de test", primeAnnuelle: 900,
    paymentId: "tr_first", paidAt: firstPaidAt, periodicite: "mensuel",
  }
  const snapshot = () => {
    assert.ok(state)
    return state
  }

  activatedManually = true
  assert.deepEqual(await setupSepaSubscriptionAfterT1Card(mollie, params), { ok: true })
  assert.equal(state, null)
  assert.equal(mandateCalls, 0)
  assert.equal(customerCalls, 0)
  activatedManually = false

  failWrite = true
  const failed = await setupSepaSubscriptionAfterT1Card(mollie, params)
  assert.ok(!failed.ok && failed.retryable)
  assert.equal(state, null)

  failWrite = false
  const retries = await Promise.all([
    setupSepaSubscriptionAfterT1Card(mollie, params),
    setupSepaSubscriptionAfterT1Card(mollie, params),
  ])
  assert.ok(retries.every(({ ok }) => ok))
  assert.equal(snapshot().firstTrimesterPaidAt?.toISOString(), firstPaidAt.toISOString())
  assert.equal(snapshot().nextSepaDue?.toISOString(), "2026-10-10T12:15:00.000Z")
  assert.equal(customerCalls, 2, "échec d'écriture puis reprise ; le doublon concurrent ne contacte pas Mollie")
  assert.equal(mandateCalls, 2)
  assert.equal(customers.size, 1, "les deux tentatives réutilisent le même client Mollie")
  assert.equal(mandates.size, 1, "les deux tentatives réutilisent le même mandat Mollie")

  const progressed = {
    ...snapshot(), trimestresSepaPayes: 2, sepaPendingPaymentId: "tr_debit",
    nextSepaDue: new Date("2026-12-10T12:15:00Z"),
  }
  for (const firstTrimesterPaidAt of [firstPaidAt, oldSetupAt]) {
    const calendar = { ...progressed, firstTrimesterPaidAt }
    state = calendar
    assert.deepEqual(await setupSepaSubscriptionAfterT1Card(mollie, params), { ok: true })
    assert.equal(state, calendar, "le rejeu préserve aussi un échéancier créé avant le correctif")
    assert.equal(mandateCalls, 2)
  }

  const nextContract = { ...params, paymentId: "tr_renewal", paidAt: new Date("2026-11-05T12:00:00Z") }
  const busy = await setupSepaSubscriptionAfterT1Card(mollie, nextContract)
  assert.ok(!busy.ok && busy.retryable)
  assert.equal(mandateCalls, 2)
  assert.equal(snapshot().sepaPendingPaymentId, "tr_debit")
  state = { ...snapshot(), sepaPendingPaymentId: null }
  assert.deepEqual(await setupSepaSubscriptionAfterT1Card(mollie, nextContract), { ok: true })
  assert.equal(mandates.size, 2)
  assert.equal(snapshot().trimestresSepaPayes, 0)
  assert.equal(snapshot().nextSepaDue?.toISOString(), "2026-12-05T12:00:00.000Z")
  const renewed = snapshot()
  assert.deepEqual(await setupSepaSubscriptionAfterT1Card(mollie, params), { ok: true })
  assert.equal(state, renewed, "une ancienne notification ne remplace jamais le mandat d'un nouveau contrat")
  assert.equal(mandateCalls, 3)
}

main().then(() => console.log("Rejeu du premier paiement SEPA : OK")).catch((error) => {
  console.error(error)
  process.exitCode = 1
})
