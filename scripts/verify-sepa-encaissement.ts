import assert from "node:assert/strict"
import type { MollieClient } from "@mollie/api-client"
import type { Prisma } from "@/lib/prisma-client"
import type { RemoteSepaPayment } from "@/lib/mollie-sepa"

async function main() {
  const firstPaidAt = new Date("2026-10-10T00:00:00Z")
  const nextDue = new Date("2026-11-10T00:00:00Z")
  const paidAt = "2026-11-13T00:00:00.000Z"
  const user = { email: "test@example.com", raisonSociale: "Client de test" }
  const subscription = {
    id: "subscription1",
    userId: "user1",
    user,
    status: "active",
    periodicite: "mensuel",
    firstTrimesterPaidAt: firstPaidAt,
    trimestresSepaPayes: 0,
    nextSepaDue: nextDue,
    sepaPendingPaymentId: "tr_first",
    mollieMandateId: "md_test",
    lastError: null,
  }
  let state = { ...subscription }
  let writeFails = false
  type StoredPayment = { status: string; metadata: string; paidAt: Date; amount: number }
  const rows = new Map<string, StoredPayment>()
  const sentTo: string[] = []
  let txQueue = Promise.resolve()
  let activatedManually = false
  function matches(where: Prisma.SepaSubscriptionWhereInput): boolean {
    return (!where.id || state.id === where.id) &&
      (!where.userId || state.userId === where.userId) &&
      (!where.status || state.status !== "cancelled") &&
      state.sepaPendingPaymentId === where.sepaPendingPaymentId &&
      (where.trimestresSepaPayes === undefined || state.trimestresSepaPayes === where.trimestresSepaPayes) &&
      (where.nextSepaDue === undefined || state.nextSepaDue === where.nextSepaDue)
  }
  const tx = {
    $executeRaw: async (sql: TemplateStringsArray) => assert.match(sql.join("?"), /pg_advisory_xact_lock/),
    insuranceContractManualActivation: {
      findFirst: async () => activatedManually ? { id: "activation" } : null,
    },
    sepaSubscription: {
      findFirst: async ({ where }: { where: Prisma.SepaSubscriptionWhereInput }) =>
        matches(where) ? { ...state } : null,
      updateMany: async ({ where, data }: { where: Prisma.SepaSubscriptionWhereInput; data: Partial<typeof state> }) => {
        if (!matches(where)) return { count: 0 }
        state = { ...state, ...data }
        return { count: 1 }
      },
    },
    payment: {
      findMany: async () => [],
      findUnique: async ({ where }: { where: { molliePaymentId: string } }) => {
        const row = rows.get(where.molliePaymentId)
        return row ? { ...row, userId: subscription.userId } : null
      },
      upsert: async ({ where, create }: {
        where: { molliePaymentId: string }
        create: StoredPayment
      }) => {
        if (writeFails) throw new Error("Échec d'écriture du paiement")
        rows.set(where.molliePaymentId, create)
      },
    },
  }
  Object.assign(globalThis, {
    prisma: {
      ...tx,
      $transaction: (fn: (t: typeof tx) => Promise<unknown>) => {
        const work = txQueue.then(async () => {
          const before = state
          try {
            return await fn(tx)
          } catch (error) {
            state = before
            throw error
          }
        })
        txQueue = work.then(() => undefined, () => undefined)
        return work
      },
    },
  })

  const { onSepaTrimestreFailed, onSepaTrimestrePaid, recordCollectedSepaDebit } = await import("@/lib/mollie-sepa")
  const { readPendingChargeLock } = await import("@/lib/gestion-card-link")
  const realFetch = globalThis.fetch
  const resendKey = process.env.RESEND_API_KEY
  process.env.RESEND_API_KEY = "re_fake_test"
  globalThis.fetch = async (url, init) => {
    assert.equal(url, "https://api.resend.com/emails")
    const body = JSON.parse(String(init?.body)) as { to: string; subject: string }
    assert.match(body.subject, /Prélèvement SEPA/)
    sentTo.push(body.to)
    return new Response(null, { status: 200 })
  }

  try {
    const debit: RemoteSepaPayment = {
      id: "tr_first",
      method: "directdebit",
      status: "paid",
      metadata: { type: "sepa_trimestre", userId: "user1", sepaSubscriptionId: "subscription1", sepaInstallmentNumber: "1" },
      amount: { value: "75.00", currency: "EUR" },
      paidAt,
    }
    let remote: RemoteSepaPayment | null = null
    const mollie = { payments: { get: async () => {
      if (!remote) throw new Error("Mollie indisponible")
      return remote
    } } } as unknown as MollieClient
    assert.equal((await readPendingChargeLock(mollie, debit.id)).kind, "skip")
    remote = { ...debit, status: "pending" }
    assert.equal((await readPendingChargeLock(mollie, debit.id)).kind, "skip")
    assert.equal(await recordCollectedSepaDebit(remote), false)
    remote = { ...debit, method: "creditcard" }
    const card = await readPendingChargeLock(mollie, debit.id)
    assert.equal(card.kind, "mark-paid")
    assert.equal(card.payment?.method, "creditcard")
    assert.equal(await recordCollectedSepaDebit(remote), false)
    assert.equal(await recordCollectedSepaDebit(debit, "otherUser"), false)
    assert.equal(await recordCollectedSepaDebit({ ...debit, id: "tr_old" }), false)
    assert.equal(await recordCollectedSepaDebit({ ...debit, amount: { value: "0", currency: "EUR" } }), false)
    assert.equal(rows.size, 0)
    assert.equal(state.sepaPendingPaymentId, debit.id)
    assert.equal(state.nextSepaDue, nextDue)

    writeFails = true
    await assert.rejects(recordCollectedSepaDebit(debit), /Échec d'écriture/)
    assert.equal(state.sepaPendingPaymentId, debit.id)
    assert.equal(state.nextSepaDue, nextDue)
    assert.equal(sentTo.length, 0)

    writeFails = false
    remote = debit
    const collected = await readPendingChargeLock(mollie, debit.id)
    assert.equal(collected.kind, "mark-paid")
    assert.ok(collected.payment)
    const results = await Promise.all([
      recordCollectedSepaDebit(collected.payment, "user1"),
      recordCollectedSepaDebit(debit),
    ])
    assert.equal(results.filter(Boolean).length, 1)
    assert.equal(state.trimestresSepaPayes, 1)
    assert.equal(state.nextSepaDue?.toISOString(), "2026-12-10T00:00:00.000Z")
    assert.equal(state.sepaPendingPaymentId, null)
    assert.equal(rows.size, 1)
    const row = rows.get(debit.id)
    assert.equal(row?.status, "paid")
    assert.equal(row.amount, 75)
    assert.equal(row.paidAt.toISOString(), paidAt)
    assert.equal(JSON.parse(row.metadata).installmentNumber, "2")
    assert.equal(sentTo.filter((email) => email === user.email).length, 1)

    state = { ...state, sepaPendingPaymentId: "tr_next" }
    await onSepaTrimestreFailed(state.id, debit.id, "notification ancienne")
    assert.equal(state.sepaPendingPaymentId, "tr_next")
    assert.equal(state.lastError, null)
    await onSepaTrimestreFailed(state.id, "tr_next", "Débit refusé")
    assert.equal(state.lastError, "Débit refusé")
    assert.equal(state.sepaPendingPaymentId, null)
    assert.equal(state.trimestresSepaPayes, 1)

    state = { ...subscription, periodicite: "trimestriel", sepaPendingPaymentId: "pl_legacy" }
    const cardSnapshot = { ...state, mollieCustomerId: "cst_test", primeAnnuelle: 900, createdAt: firstPaidAt, updatedAt: firstPaidAt }
    await Promise.all([onSepaTrimestrePaid(cardSnapshot), onSepaTrimestrePaid(cardSnapshot)])
    assert.equal(state.sepaPendingPaymentId, null)
    assert.equal(state.trimestresSepaPayes, 1)
    assert.equal(state.nextSepaDue?.toISOString(), "2027-02-10T00:00:00.000Z")
    assert.equal(rows.size, 1, "la relance carte ne devient pas un prélèvement SEPA")

    activatedManually = true
    state = { ...subscription, status: "pending_mandate", mollieMandateId: "", sepaPendingPaymentId: "tr_manual" }
    const confirmedDebit = { ...debit, id: "tr_manual" }
    assert.equal(await recordCollectedSepaDebit(confirmedDebit), true)
    assert.equal(await recordCollectedSepaDebit(confirmedDebit), false)
    assert.equal(state.nextSepaDue, nextDue)
    assert.equal(state.status, "pending_mandate")
    assert.equal(state.trimestresSepaPayes, 0)
    assert.equal(state.sepaPendingPaymentId, null)
    assert.equal(rows.get(confirmedDebit.id)?.paidAt.toISOString(), paidAt)
    assert.equal(sentTo.filter((email) => email === user.email).length, 2)
  } finally {
    globalThis.fetch = realFetch
    if (resendKey === undefined) delete process.env.RESEND_API_KEY
    else process.env.RESEND_API_KEY = resendKey
  }
}

main().then(() => console.log("Encaissement SEPA : OK")).catch((error) => {
  console.error(error)
  process.exitCode = 1
})
