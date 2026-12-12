import assert from "node:assert/strict"
import { createRequire } from "node:module"
import type { ClientEcheance } from "@/lib/client-echeances"
import type { GestionClientSepa, SepaCalendar } from "@/lib/gestion-client-sepa"

const requireModule = createRequire(__filename)

function mockModule(name: string, exports: object) {
  const filename = requireModule.resolve(name)
  requireModule.cache[filename] = { id: filename, filename, loaded: true, exports } as NodeModule
}

const userId = "client-sepa"
const customerUrl = "https://api.mollie.com/v2/customers/cst_Test123"
const privateIban = "FR1420041010050500013M02606" // Exemple public utilisé uniquement dans ce test.
const dueAt = new Date("2099-12-01T10:00:00Z")
const paidAt = new Date("2025-11-01T10:00:00Z")
const nominal = {
  id: "local-subscription",
  createdAt: paidAt,
  updatedAt: paidAt,
  status: "active",
  mollieCustomerId: "cst_Test123",
  mollieMandateId: "mdt_Test123",
  periodicite: "mensuel",
  primeAnnuelle: 1200,
  firstTrimesterPaidAt: paidAt,
  trimestresSepaPayes: 0,
  nextSepaDue: dueAt,
  lastError: null,
  sepaPendingPaymentId: null,
} satisfies SepaCalendar & { updatedAt: Date }

const nextRow = {
  id: "decennale:2",
  kind: "decennale",
  label: "Échéance 2",
  amount: 100,
  dueDate: dueAt.toISOString(),
  paid: false,
  paidAt: null,
  installmentNumber: 2,
  sepaSubscriptionId: nominal.id,
  avenantFeeId: null,
  attestationId: null,
  cardLinkStatus: "none",
  checkoutUrl: null,
  cardLinkSentAt: null,
  sepaFailure: null,
  clientNotifiedAt: null,
} satisfies ClientEcheance

const transactionMetadata = {
  type: "sepa_trimestre",
  userId,
  sepaSubscriptionId: nominal.id,
  installmentNumber: "2",
  iban: privateIban,
}
const debit = {
  molliePaymentId: "tr_Test123",
  paidAt,
  amount: 100,
  metadata: JSON.stringify(transactionMetadata),
}

async function main() {
  let subscription: (SepaCalendar & { updatedAt: Date }) | null = nominal
  let isAdmin = false
  let clientExists = true
  let dbReads = 0
  let rows: ClientEcheance[] = [nextRow]
  let openPayments: { metadata: string }[] = []
  let payments = [debit]
  let newerContract = false
  let wrongOwner = false
  let wrongMethod = false
  let wrongCustomerLink = false
  let missing = false
  let partial = false
  let remoteFailure = false
  let replaceWhileReading = false
  let mode = "live"
  const requests: string[] = []

  const prisma = {
    user: {
      findUnique: async ({ where }: { where: { id: string } }) => {
        assert.equal(where.id, userId)
        dbReads++
        return clientExists ? { sepaSubscription: subscription } : null
      },
    },
    sepaSubscription: {
      findUnique: async ({ where }: { where: { userId: string } }) => {
        assert.equal(where.userId, userId)
        return subscription
      },
    },
    payment: {
      findMany: async (query: { where: { userId: string; status: unknown }; orderBy?: object; take?: number }) => {
        assert.equal(query.where.userId, userId)
        if (typeof query.where.status !== "string") {
          assert.deepEqual(query.where.status, { in: ["pending", "open", "authorized"] })
          return openPayments
        }
        assert.equal(query.where.status, "paid")
        assert.deepEqual(query.orderBy, [{ paidAt: "desc" }, { id: "desc" }])
        assert.equal(query.take, 50)
        return payments
      },
    },
    $transaction: async (read: (db: unknown) => Promise<unknown>, options: object) => {
      assert.deepEqual(options, { isolationLevel: "RepeatableRead" })
      return read(prisma)
    },
  }
  mockModule("server-only", {})
  mockModule("next-auth", { getServerSession: async () => ({ user: { id: "staff" } }) })
  mockModule("@/lib/auth", { authOptions: {} })
  mockModule("@/lib/admin", { isAdmin: () => isAdmin })
  mockModule("@/lib/prisma", { prisma })
  mockModule("@/lib/client-echeance-service", {
    loadClientEcheances: async (id: string, db: unknown) => {
      assert.equal(id, userId)
      assert.equal(db, prisma)
      return rows
    },
  })
  mockModule("@/lib/client-dossier-excerpt", {
    loadContratExcerpts: async () => [{
      numero: "CTR-001", status: "valide", data: '{"insuranceProduct":"decennale"}',
      createdAt: newerContract ? dueAt : new Date("2025-10-01T10:00:00Z"),
    }],
  })

  const savedFetch = globalThis.fetch
  const savedKey = process.env.MOLLIE_API_KEY
  process.env.MOLLIE_API_KEY = "live_mock"
  globalThis.fetch = async (input, init) => {
    const url = String(input)
    assert.equal(init?.method, "GET")
    assert.equal(init?.redirect, "error")
    assert.equal(init?.cache, "no-store")
    assert.equal(new Headers(init?.headers).get("authorization"), `Bearer ${mode}_mock`)
    assert.ok(init?.signal)
    requests.push(url)
    if (url === customerUrl) {
      if (remoteFailure) throw new Error(privateIban)
      return Response.json({
        resource: "customer", mode, id: "cst_Test123", metadata: { userId: wrongOwner ? "autre" : userId },
      })
    }

    const mandate = {
      id: nominal.mollieMandateId,
      resource: "mandate",
      mode,
      method: wrongMethod ? "creditcard" : "directdebit",
      status: "valid",
      signatureDate: "2025-11-01",
      mandateReference: privateIban,
      details: { consumerAccount: privateIban, consumerName: "Donnée privée", consumerBic: "BIC-DE-TEST" },
      _links: { customer: { href: wrongCustomerLink ? `${customerUrl}2` : customerUrl } },
    }
    if (url === `${customerUrl}/mandates?limit=20`) {
      if (replaceWhileReading) subscription = { ...nominal, mollieMandateId: "mdt_Changed" }
      return Response.json({
        _embedded: { mandates: [
          ...(!missing && !partial ? [mandate] : []),
          { ...mandate, id: "mdt_Older", method: "directdebit", status: "invalid", signatureDate: "2025-02-31" },
          { ...mandate, id: "mdt_Card", method: "creditcard" },
        ] },
        _links: { next: partial ? { href: "https://unrelated.example.invalid/page" } : null },
      })
    }
    if (url === `${customerUrl}/mandates/${nominal.mollieMandateId}`) {
      return missing ? Response.json({ detail: privateIban }, { status: 404 }) : Response.json(mandate)
    }
    throw new Error(`URL inattendue : ${url}`)
  }

  try {
    const route = requireModule("@/app/api/gestion/clients/[id]/mandats-sepa/route") as typeof import("@/app/api/gestion/clients/[id]/mandats-sepa/route")
    assert.equal("POST" in route, false)
    const read = async (query = "") => {
      const request = new Request(`https://gestion.example.invalid/api/gestion/clients/${userId}/mandats-sepa${query}`)
      const response = await route.GET(request, { params: Promise.resolve({ id: userId }) })
      assert.equal(response.headers.get("cache-control"), "private, no-store")
      return response
    }
    const verified = "?verifier=mollie"
    const data = async (query = verified): Promise<GestionClientSepa> => {
      const response = await read(query)
      assert.equal(response.status, 200)
      const text = await response.text()
      assert.doesNotMatch(text, /FR1420041010050500013M02606|Donnée privée|BIC-DE-TEST|Authorization|_links|metadata|api\.mollie\.com/)
      return JSON.parse(text)
    }

    assert.equal((await read(verified)).status, 403)
    assert.equal(dbReads, 0)
    assert.equal(requests.length, 0)
    isAdmin = true
    clientExists = false
    assert.equal((await read(verified)).status, 404)
    assert.equal(requests.length, 0)
    clientExists = true
    subscription = null
    assert.equal((await data()).mollie.state, "not-linked")
    assert.equal(requests.length, 0)
    subscription = nominal
    assert.equal((await data("")).mollie.state, "not-requested")
    assert.equal(requests.length, 0)
    delete process.env.MOLLIE_API_KEY
    assert.equal((await data()).mollie.state, "not-configured")
    assert.equal(requests.length, 0)
    process.env.MOLLIE_API_KEY = "live_mock"

    wrongOwner = true
    assert.equal((await data()).mollie.state, "unavailable")
    assert.deepEqual(requests.splice(0), [customerUrl])
    wrongOwner = false
    wrongCustomerLink = true
    assert.equal((await data()).mollie.state, "unavailable")
    wrongCustomerLink = false

    const valid = await data(`${verified}&customerId=cst_Injected&mandateId=mdt_Injected`)
    assert.deepEqual(valid.nextDebit, { state: "scheduled", dueAt: dueAt.toISOString(), amount: 100 })
    assert.deepEqual(valid.lastDebit, {
      state: "recorded", debit: { reference: debit.molliePaymentId, paidAt: paidAt.toISOString(), amount: debit.amount },
    })
    assert.equal(valid.mollie.state, "verified")
    assert.deepEqual(valid.mollie.mandates, [
      { reference: nominal.mollieMandateId, status: "valid", signatureDate: "2025-11-01" },
      { reference: "mdt_Older", status: "invalid", signatureDate: null },
    ])
    assert.ok(requests.every((url) => url.startsWith(customerUrl)))

    const inconclusive = [
      { ...debit, molliePaymentId: "virement_manual" },
      { ...debit, paidAt: dueAt },
      { ...debit, metadata: JSON.stringify({ ...transactionMetadata, userId: "autre" }) },
      { ...debit, metadata: JSON.stringify({ ...transactionMetadata, type: "echeance_carte" }) },
      { ...debit, metadata: JSON.stringify({ type: "sepa_trimestre" }) },
    ]
    payments = [...inconclusive, debit]
    assert.deepEqual((await data("")).lastDebit, valid.lastDebit)
    payments = inconclusive
    assert.equal((await data()).lastDebit.state, "unverified")
    payments = []
    assert.equal((await data()).lastDebit.state, "none", "Un mandat valide ne prouve aucun encaissement")

    openPayments = [{ metadata: '{"type":"echeance_carte","echeanceId":"decennale:2"}' }]
    assert.equal((await data()).nextDebit.state, "uncertain")
    openPayments = []
    for (const changed of [{ paid: true }, { pointageAnnule: true }, { unverifiedCardPointage: true }, { cardLinkStatus: "expired" as const }]) {
      rows = [{ ...nextRow, ...changed }]
      assert.equal((await data()).nextDebit.state, "uncertain")
    }
    rows = [nextRow]
    newerContract = true
    assert.equal((await data()).nextDebit.state, "uncertain")
    newerContract = false
    subscription = { ...nominal, nextSepaDue: paidAt }
    assert.equal((await data()).nextDebit.state, "uncertain")
    subscription = { ...nominal, nextSepaDue: null }
    assert.equal((await data()).nextDebit.state, "no-date")
    subscription = { ...nominal, sepaPendingPaymentId: "tr_MethodUnknown" }
    assert.equal((await data()).nextDebit.state, "payment-locked")
    subscription = { ...nominal, lastError: privateIban }
    assert.equal((await data()).nextDebit.state, "incident")
    subscription = { ...nominal, status: "cancelled" }
    assert.equal((await data()).nextDebit.state, "stopped")
    subscription = { ...nominal, periodicite: "trimestriel" }
    rows = [{ ...nextRow, amount: 300 }]
    assert.deepEqual((await data()).nextDebit, { state: "scheduled", dueAt: dueAt.toISOString(), amount: 300 })
    subscription = nominal
    rows = [nextRow]

    missing = true
    const notFound = await data()
    assert.equal(notFound.nextDebit.state, "mandate-not-usable")
    assert.equal(notFound.mollie.state === "verified" && notFound.mollie.current, "missing")
    missing = false
    wrongMethod = true
    assert.equal((await data()).nextDebit.state, "mandate-not-usable")
    wrongMethod = false
    partial = true
    const firstPage = (await data()).mollie
    assert.equal(firstPage.state === "verified" && firstPage.partial, true)
    assert.equal(firstPage.state === "verified" && firstPage.current, "valid")
    assert.ok(requests.every((url) => url.startsWith(customerUrl)), "La pagination ne suit pas le lien reçu")
    partial = false
    remoteFailure = true
    assert.equal((await data()).mollie.state, "unavailable")
    remoteFailure = false
    replaceWhileReading = true
    const changed = await data()
    assert.equal(changed.mollie.state, "unavailable")
    assert.equal(changed.currentReference, "mdt_Changed")
    replaceWhileReading = false
    subscription = nominal
    mode = "test"
    process.env.MOLLIE_API_KEY = "test_mock"
    assert.equal((await data()).nextDebit.state, "test-mode")
  } finally {
    globalThis.fetch = savedFetch
    if (savedKey === undefined) delete process.env.MOLLIE_API_KEY
    else process.env.MOLLIE_API_KEY = savedKey
  }
}

main().then(() => console.log("Suivi SEPA Gestion : tests mockés OK.")).catch((error) => {
  console.error(error)
  process.exitCode = 1
})
