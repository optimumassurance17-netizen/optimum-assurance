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
let open: { id: string; molliePaymentId: string; metadata: string; amount: number } | null = null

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
stub("@mollie/api-client", { createMollieClient: () => ({}) })
stub("../lib/email.ts", {
  EMAIL_TEMPLATES: { paiementEcheanceCarte: () => ({ subject: "Lien", text: "Lien" }) },
  emailNotSentBody: () => ({ ok: false, emailSent: false, warning: "Email non envoyé." }),
  sendEmail: async () => { emails++; return emailSucceeds },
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
    return open ? [{ ...row, cardLinkStatus: "open", checkoutUrl }] : [row]
  },
})
stub("../lib/gestion-card-link.ts", {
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
  readRemoteCardLink: async () => ({ kind: "card-open", checkoutUrl }),
  readRemotePaymentLock: async () => ({ kind: "debit-open" }),
  retireRemoteCardLink: async () => {},
})
stub("../lib/prisma.ts", {
  prisma: {
    user: { findUnique: async () => ({ id: userId, email: "client@example.test", raisonSociale: "Client fictif" }) },
    sepaSubscription: { findUnique: async () => ({ firstTrimesterPaidAt: new Date(), trimestresSepaPayes: 0, sepaPendingPaymentId: pendingDebit }) },
    payment: {
      findMany: async () => open ? [open] : [],
      findUnique: async () => open,
      updateMany: async ({ where, data }: { where: { userId: string; status: string; metadata?: string }; data: { metadata?: string } }) => {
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
  },
})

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
