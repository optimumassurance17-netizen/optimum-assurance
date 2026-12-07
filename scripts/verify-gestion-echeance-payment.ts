import assert from "node:assert/strict"
import Module, { createRequire } from "node:module"
import { after, beforeEach, test } from "node:test"
import { NextRequest } from "next/server"
import type { ClientEcheance } from "../lib/client-echeances"

const requireForTest = createRequire(import.meta.url)
const userId = "client-fixture"
const checkoutUrl = "https://checkout.example.test/echeance"
const row: ClientEcheance = {
  id: "decennale:2", kind: "decennale", label: "Échéance 2", amount: 125,
  dueDate: "2026-12-01", paid: false, paidAt: null, installmentNumber: 2,
  sepaSubscriptionId: "sepa-fixture", avenantFeeId: null, attestationId: null,
  cardLinkStatus: "none", cardLinkSentAt: null, checkoutUrl: null, sepaFailure: null, clientNotifiedAt: null,
}
let authenticated = true
let paid = false
let pendingDebit: string | null = null
let emailSucceeds = true
let emails = 0
let creations = 0
type StoredPayment = { id: string; molliePaymentId: string; metadata: string; amount: number }
let open: StoredPayment | null = null
let legacy: (StoredPayment & { status: string }) | null = null
let remoteStatus = "expired"
let remoteUser = userId
let remoteValue = "125.00"
let remoteMissing = false
let remoteChildren: string[] = []
let remoteLinkArchived = true
let sepaLockKind = "debit-open"
let pointageLocked = false
let transactionInProgress = false

const legacyMetadata = { type: "echeance_carte", userId, echeanceId: row.id, sepaSubscriptionId: row.sepaSubscriptionId! }
function setLegacy(status: string, molliePaymentId = "tr_Legacy") {
  legacy = {
    id: "legacy-fixture", molliePaymentId, status, amount: 125,
    metadata: JSON.stringify({ ...legacyMetadata, linkRef: "a1b2c3d4" }),
  }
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

stub("next-auth", { getServerSession: async () => authenticated ? { user: { email: "gestion@example.test" } } : null })
stub("../lib/auth.ts", { authOptions: {} })
stub("../lib/admin.ts", { isAdmin: () => true })
stub("@mollie/api-client", {
  createMollieClient: () => ({
    payments: {
      get: async (id: string) => {
        if (remoteMissing) throw Object.assign(new Error("Mollie indisponible"), { statusCode: 404 })
        return {
          id, status: remoteStatus, amount: { currency: "EUR", value: remoteValue },
          metadata: { ...legacyMetadata, userId: remoteUser },
          _links: { checkout: { href: checkoutUrl } },
        }
      },
    },
    paymentLinks: {
      get: async (id: string) => ({
        id, amount: { currency: "EUR", value: remoteValue }, description: "ref a1b2c3d4 — Échéance",
        archived: remoteLinkArchived, getPaymentUrl: () => checkoutUrl,
        getPayments: () => ({
          find: async (predicate: (payment: { status: string }) => boolean) => {
            if (remoteMissing) throw new Error("Liste indisponible")
            return remoteChildren.map((status) => ({ status })).find(predicate)
          },
        }),
      }),
    },
  }),
})
stub("../lib/email.ts", {
  EMAIL_TEMPLATES: { paiementEcheanceCarte: () => ({ subject: "Lien", text: "Lien" }) },
  emailNotSentBody: () => ({ ok: false, emailSent: false, warning: "Email non envoyé." }),
  sendEmail: async () => {
    assert.equal(transactionInProgress, false, "le lien doit être validé en base avant d'être envoyé")
    emails++
    return emailSucceeds
  },
})
stub("../lib/admin-activity.ts", { logAdminActivity: async () => {} })
stub("../lib/echeance-receipt.ts", {
  sendEcheancePaidReceipt: async () => { emails++; return emailSucceeds },
})
stub("../lib/client-echeance-service.ts", {
  applyEcheancePaidEffects: async () => {},
  loadClientEcheances: async (id: string) => {
    assert.equal(id, userId)
    if (paid) return [{ ...row, paid: true }]
    if (legacy?.status === "valide" || (legacy?.status === "paid" && !JSON.parse(legacy.metadata).molliePointageVerifieAt)) {
      return [{ ...row, paid: true, unverifiedCardPointage: true }]
    }
    if (legacy?.status === "paid") return [{ ...row, paid: true }]
    return open ? [{ ...row, cardLinkStatus: "open", checkoutUrl }] : [row]
  },
})
const cardMocks = {
  createStoredCardPayment: async (input: { amount: number; metadata: Record<string, string>; userId: string }) => {
    assert.equal(input.userId, userId)
    assert.equal(input.amount, row.amount)
    assert.equal(input.metadata.echeanceId, row.id)
    creations++
    open = {
      id: "payment-fixture", molliePaymentId: "pl_Fixture", amount: input.amount,
      metadata: JSON.stringify({ ...input.metadata, checkoutUrl }),
    }
    return { kind: "ready", checkoutUrl, paymentId: open.molliePaymentId }
  },
  readRemoteCardLink: async (...args: Parameters<typeof actualReader>) =>
    args[3] ? actualReader(...args) : { kind: "card-open", checkoutUrl },
  readRemotePaymentLock: async () => ({ kind: sepaLockKind }),
  retireRemoteCardLink: async () => {},
}
const transactionDb = {
    user: { findUnique: async () => ({ id: userId, email: "client@example.test", raisonSociale: "Client fictif" }) },
    sepaSubscription: {
      findUnique: async () => ({ firstTrimesterPaidAt: new Date(), trimestresSepaPayes: 0, sepaPendingPaymentId: pendingDebit }),
      updateMany: async ({ where, data }: { where: { sepaPendingPaymentId: string }; data: { sepaPendingPaymentId: string } }) => {
        assert.equal(where.sepaPendingPaymentId, pendingDebit)
        pendingDebit = data.sepaPendingPaymentId
        return { count: 1 }
      },
    },
    payment: {
      findMany: async ({ where }: { where: { status: unknown } }) => where.status === "pending"
        ? [open, legacy?.status === "pending" ? legacy : null].filter(Boolean)
        : legacy ? [legacy] : [],
      findUnique: async ({ where }: { where: { molliePaymentId: string } }) =>
        [open, legacy].find((payment) => payment?.molliePaymentId === where.molliePaymentId),
      updateMany: async ({ where, data }: {
        where: { id?: string; userId: string; status: string; metadata?: string; molliePaymentId?: string }
        data: { status?: string; metadata?: string }
      }) => {
        if (legacy && (where.id === legacy.id || where.molliePaymentId === legacy.molliePaymentId)) {
          assert.equal(where.status, legacy.status)
          assert.equal(where.metadata, legacy.metadata)
          Object.assign(legacy, data)
          return { count: 1 }
        }
        if (data.metadata) {
          assert.equal(where.userId, userId)
          assert.equal(where.status, "pending")
          assert.equal(where.metadata, open?.metadata)
          if (open) open.metadata = data.metadata
        } else {
          open = null
        }
        return { count: 1 }
      },
      create: async ({ data }: { data: { status: string; molliePaymentId: string; metadata: string } }) => {
        assert.equal(data.status, "paid")
        assert.match(data.molliePaymentId, /^virement_/)
        assert.equal(JSON.parse(data.metadata).virementReference, "VIR 07/12")
        paid = true
      },
    },
}
stub("../lib/prisma.ts", {
  prisma: {
    ...transactionDb,
    $transaction: async (fn: (tx: object) => unknown) => {
      transactionInProgress = true
      try {
        return await fn({ ...transactionDb, $queryRaw: async () => [{ locked: !pointageLocked }] })
      } finally {
        transactionInProgress = false
      }
    },
  },
})

const { readRemoteCardLink: actualReader } = requireForTest("../lib/gestion-card-link.ts") as typeof import("../lib/gestion-card-link")
stub("../lib/gestion-card-link.ts", cardMocks)
const { POST } = requireForTest("../app/api/gestion/clients/[id]/echeances/route.ts") as typeof import("../app/api/gestion/clients/[id]/echeances/route")
function point(action: string, extra = {}) {
  return POST(new NextRequest(`http://localhost/api/gestion/clients/${userId}/echeances`, {
    method: "POST",
    body: JSON.stringify({ action, echeanceId: row.id, ...extra }),
  }), { params: Promise.resolve({ id: userId }) })
}

const originalApiKey = process.env.MOLLIE_API_KEY
beforeEach(() => {
  process.env.MOLLIE_API_KEY = "test_simule"
  authenticated = emailSucceeds = true
  paid = false
  open = pendingDebit = null
  legacy = null
  remoteStatus = "expired"
  remoteUser = userId
  remoteValue = "125.00"
  remoteMissing = pointageLocked = false
  remoteLinkArchived = true
  remoteChildren = []
  sepaLockKind = "debit-open"
  emails = creations = 0
})
after(() => {
  if (originalApiKey === undefined) delete process.env.MOLLIE_API_KEY
  else process.env.MOLLIE_API_KEY = originalApiKey
})

test("crée seulement le lien, le réutilise et marque le courriel uniquement après envoi", async () => {
  assert.equal((await (await point("lien")).json()).checkoutUrl, checkoutUrl)
  assert.equal(creations, 1)
  assert.equal(emails, 0)
  assert.equal(JSON.parse(open!.metadata).cardLinkEmailSent, "false")
  assert.equal((await (await point("lien")).json()).reused, true)
  assert.equal(emails, 0)

  emailSucceeds = false
  const failed = await (await point("carte")).json()
  assert.equal(failed.checkoutUrl, checkoutUrl)
  assert.equal(failed.emailSent, false)
  assert.equal(JSON.parse(open!.metadata).cardLinkEmailSent, "false")
  emailSucceeds = true
  const sent = await (await point("carte")).json()
  assert.equal(sent.reused, true)
  assert.equal(sent.emailSent, true)
  assert.ok(JSON.parse(open!.metadata).cardLinkSentAt)
  assert.equal(creations, 1)
  assert.equal(emails, 2)
})

test("un lien d’échéance repris depuis la relance est réutilisé sans recréer de lien", async () => {
  open = {
    id: "payment-deja-ouvert", molliePaymentId: "tr_Link", amount: 125,
    metadata: JSON.stringify({ type: "echeance_carte", cardLinkEcheanceId: row.id, checkoutUrl }),
  }
  const result = await (await point("lien")).json()
  assert.equal(result.checkoutUrl, checkoutUrl)
  assert.equal(result.reused, true)
  assert.equal(creations, 0)
})

test("ne crée rien si l’échéance est réglée, non autorisée ou déjà en prélèvement", async () => {
  authenticated = false
  assert.equal((await point("lien")).status, 403)
  authenticated = true
  pendingDebit = "tr_Prelevement"
  assert.equal((await point("lien")).status, 409)
  paid = true
  assert.equal((await (await point("lien")).json()).alreadyPaid, true)
  assert.equal(creations, 0)
  assert.equal(emails, 0)
})

test("le virement reçu est pointé localement et le lien ouvert est retiré", async () => {
  await point("lien")
  assert.equal((await point("virement")).status, 400)
  assert.equal((await point("virement", { virementReference: "VIR 07/12" })).status, 200)
  assert.equal(open, null)
  assert.equal(paid, true)
  assert.equal(creations, 1)
  assert.equal(emails, 1)
})

test("revérifie un faux pointage avant d'envoyer un seul lien et conserve l'échec dans l'historique", async () => {
  setLegacy("valide")
  assert.equal((await point("carte")).status, 409)
  assert.equal((await point("regler")).status, 409)
  assert.equal((await point("relancer")).status, 200)
  assert.equal(legacy?.status, "failed")
  assert.equal(creations, 1)
  assert.equal(emails, 1)
  assert.equal((await (await point("relancer")).json()).reused, true)
  assert.equal(creations, 1)
})

test("un pointage payé confirmé par Mollie reste réglé sans e-mail ni nouveau lien", async () => {
  setLegacy("paid")
  remoteStatus = "paid"
  assert.equal((await (await point("relancer")).json()).alreadyPaid, true)
  assert.ok(JSON.parse(legacy!.metadata).molliePointageVerifieAt)
  assert.equal(legacy?.status, "paid")
  assert.equal(creations, 0)
  assert.equal(emails, 0)
})

test("un ancien lien toujours ouvert est réutilisé sans recréer de lien", async () => {
  setLegacy("paid")
  remoteStatus = "open"
  const result = await (await point("relancer")).json()
  assert.equal(result.checkoutUrl, checkoutUrl)
  assert.equal(result.reused, true)
  assert.equal(legacy?.status, "pending")
  assert.equal(creations, 0)
  assert.equal(emails, 1)
})

test("aucun envoi si l'état, le propriétaire ou le montant du paiement est incertain", async () => {
  setLegacy("paid")
  remoteMissing = true
  assert.equal((await point("relancer")).status, 409)
  remoteMissing = false
  remoteUser = "autre-client"
  assert.equal((await point("relancer")).status, 409)
  remoteUser = userId
  remoteValue = "125.01"
  assert.equal((await point("relancer")).status, 409)
  remoteValue = "125.00"
  remoteStatus = "authorized"
  assert.equal((await point("relancer")).status, 409)
  assert.equal(creations, 0)
  assert.equal(emails, 0)
  assert.equal(legacy?.status, "paid")
})

test("n'utilise pas un lien expiré comme preuve si un paiement enfant reste ouvert ou si sa lecture échoue", async () => {
  setLegacy("valide", "pl_Legacy")
  remoteChildren = ["failed", "pending"]
  assert.equal((await point("relancer")).status, 409)
  remoteChildren = ["failed"]
  remoteMissing = true
  assert.equal((await point("relancer")).status, 409)
  assert.equal(creations, 0)
  assert.equal(emails, 0)
  remoteMissing = false
  assert.equal((await point("relancer")).status, 200)
  assert.equal(legacy?.status, "failed")
  assert.equal(creations, 1)
})

test("ne remplace un prélèvement que s'il est terminé sans encaissement", async () => {
  pendingDebit = "tr_Prelevement"
  assert.equal((await point("relancer")).status, 409)
  sepaLockKind = "paid"
  assert.equal((await point("relancer")).status, 409)
  assert.equal(creations, 0)
  sepaLockKind = "closed"
  assert.equal((await point("relancer")).status, 200)
  assert.equal(pendingDebit, "pl_Fixture")
  assert.equal(creations, 1)
})

test("refuse un pointage concurrent sans créer de lien", async () => {
  pointageLocked = true
  assert.equal((await point("relancer")).status, 409)
  assert.equal(creations, 0)
})
