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
let remoteMethod: string | undefined
let remoteMetadata = {}
let remoteMissing = false
let remoteChildren: string[] = []
let remoteLinkArchived = true
let sepaLockKind = "debit-open"
let pointageLocked = false
let transactionInProgress = false
let manual: (StoredPayment & { status: string }) | null = null
let recordedInstallments = 0
let createFails = false
let competingStatus: string | null = null
let audits: string[] = []
let remoteReads = 0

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
  PaymentMethod: { directdebit: "directdebit" },
  createMollieClient: () => ({
    payments: {
      get: async (id: string) => {
        remoteReads++
        if (remoteMissing) throw Object.assign(new Error("Mollie indisponible"), { statusCode: 404 })
        return {
          id, status: id === "tr_Prelevement" ? (sepaLockKind === "closed" ? "failed" : sepaLockKind === "paid" ? "paid" : "pending") : remoteStatus,
          amount: { currency: "EUR", value: remoteValue },
          method: id === pendingDebit ? "directdebit" : remoteMethod,
          metadata: id === pendingDebit
            ? { ...legacyMetadata, type: "sepa_trimestre", sepaInstallmentNumber: String(recordedInstallments + 1) }
            : { ...legacyMetadata, ...remoteMetadata, userId: remoteUser },
          _links: { checkout: { href: checkoutUrl } },
        }
      },
    },
    paymentLinks: {
      get: async (id: string) => {
        remoteReads++
        return {
          id, amount: { currency: "EUR", value: remoteValue }, description: "ref a1b2c3d4 — Échéance",
          archived: remoteLinkArchived, getPaymentUrl: () => checkoutUrl,
          getPayments: () => ({
            find: async (predicate: (payment: { status: string }) => boolean) => {
              if (remoteMissing) throw new Error("Liste indisponible")
              return remoteChildren.map((status) => ({ status })).find(predicate)
            },
          }),
        }
      },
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
stub("../lib/admin-activity.ts", { logAdminActivity: async ({ action }: { action: string }) => { audits.push(action) } })
stub("../lib/echeance-receipt.ts", {
  sendEcheancePaidReceipt: async () => {
    assert.equal(transactionInProgress, false, "le règlement doit être enregistré avant l’envoi du reçu")
    assert.ok(audits.some((action) => ["echeance_virement_externe", "echeance_marquee_reglee"].includes(action)))
    emails++
    return emailSucceeds
  },
})
stub("../lib/client-echeance-service.ts", {
  applyEcheancePaidEffects: async () => {},
  loadClientEcheances: async (id: string) => {
    assert.equal(id, userId)
    if (manual) {
      const actual = (await actualLoadClientEcheances(id)).find(({ id }) => id === row.id)
      assert.ok(actual)
      return [actual]
    }
    if (paid) return [{ ...row, paid: true }]
    if (legacy?.status === "paid" && (JSON.parse(legacy.metadata).effectsApplied || JSON.parse(legacy.metadata).type === "sepa_trimestre")) {
      return [{ ...row, paid: true, canRecheckValidatedPointage: true }]
    }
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
    if (createFails) return { kind: "blocked", message: "Mollie indisponible" }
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
    document: { findMany: async () => [] },
    avenantFee: { findMany: async () => [] },
    insuranceContract: { findFirst: async () => null },
    adminActivityLog: { create: async ({ data }: { data: { action: string } }) => { audits.push(data.action) } },
    sepaSubscription: {
      findFirst: async () => ({
        id: row.sepaSubscriptionId, firstTrimesterPaidAt: new Date(), trimestresSepaPayes: recordedInstallments, sepaPendingPaymentId: pendingDebit,
      }),
      findUnique: async () => ({
        id: row.sepaSubscriptionId, primeAnnuelle: 500, periodicite: "trimestriel",
        firstTrimesterPaidAt: new Date(), trimestresSepaPayes: recordedInstallments, sepaPendingPaymentId: pendingDebit,
      }),
      updateMany: async ({ where, data }: { where: { sepaPendingPaymentId: string }; data: { sepaPendingPaymentId: string } }) => {
        assert.equal(where.sepaPendingPaymentId, pendingDebit)
        pendingDebit = data.sepaPendingPaymentId
        return { count: 1 }
      },
    },
    payment: {
      findMany: async ({ where, select }: { where: { userId?: string; status?: unknown; id?: object }; select?: { amount?: boolean } }) => {
        if (where.status === "pending") return [open, legacy?.status === "pending" ? legacy : null].filter(Boolean)
        if (where.id) return competingStatus ? [{ status: competingStatus, metadata: JSON.stringify(legacyMetadata) }] : []
        if (where.status) return legacy ? [legacy] : []
        if (select?.amount) {
          assert.equal(where.userId, userId)
          return [legacy, open ? { ...open, status: "pending" } : null, manual].filter(Boolean)
        }
        return [
          ...(manual ? [{
            ...manual, createdAt: new Date("2026-12-01T10:00:00Z"), paidAt: new Date("2026-12-01T10:00:00Z"),
          }] : []),
          ...(open ? [{ ...open, status: "pending", createdAt: new Date(), paidAt: null }] : []),
        ]
      },
      findFirst: async ({ where }: { where: { id: string; userId: string } }) =>
        where.userId === userId && manual?.id === where.id ? manual : null,
      findUnique: async ({ where }: { where: { molliePaymentId: string } }) =>
        [open, legacy].find((payment) => payment?.molliePaymentId === where.molliePaymentId),
      updateMany: async ({ where, data }: {
        where: { id?: string; userId: string; status: string; metadata?: string; molliePaymentId?: string }
        data: { status?: string; metadata?: string }
      }) => {
        if (manual && where.id === manual.id) {
          assert.equal(where.userId, userId)
          assert.equal(where.status, manual.status)
          assert.equal(where.metadata, manual.metadata)
          Object.assign(manual, data)
          return { count: 1 }
        }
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
        if (data.molliePaymentId.startsWith("manuel_")) {
          assert.equal(JSON.parse(data.metadata).justificatif, "Chèque encaissé, reçu fictif A12")
        } else {
          assert.match(data.molliePaymentId, /^virement_/)
          assert.equal(JSON.parse(data.metadata).virementReference, "VIR 07/12")
        }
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

stub("../lib/client-dossier-excerpt.ts", { loadContratExcerpts: async () => [] })
stub("../lib/mollie-sepa.ts", {})
stub("../lib/manual-activation-sepa.ts", { sepaCalendarNeedsReview: async () => false })
// Tester aussi la lecture réelle : les anciens compteurs ne doivent pas masquer
// une échéance rouverte, ni annuler les échéances déjà payées après elle.
const servicePath = requireForTest.resolve("../lib/client-echeance-service.ts")
const mockedService = requireForTest.cache[servicePath]
delete requireForTest.cache[servicePath]
const { loadClientEcheances: actualLoadClientEcheances } = requireForTest(servicePath) as typeof import("../lib/client-echeance-service")
requireForTest.cache[servicePath] = mockedService

const { readRemoteCardLink: actualReader } = requireForTest("../lib/gestion-card-link.ts") as typeof import("../lib/gestion-card-link")
stub("../lib/gestion-card-link.ts", cardMocks)
const { GET, POST } = requireForTest("../app/api/gestion/clients/[id]/echeances/route.ts") as typeof import("../app/api/gestion/clients/[id]/echeances/route")
function readStatus(echeanceId = row.id) {
  const query = new URLSearchParams({ echeanceId })
  return GET(new NextRequest(`http://localhost/api/gestion/clients/${userId}/echeances?${query}`), { params: Promise.resolve({ id: userId }) })
}
function preview(action: string) {
  const query = new URLSearchParams({ echeanceId: row.id, rapprochement: action })
  return GET(new NextRequest(`http://localhost/api/gestion/clients/${userId}/echeances?${query}`), { params: Promise.resolve({ id: userId }) })
}
async function point(action: string, extra: Record<string, unknown> = {}) {
  const previewResult = action === "relancer" || action === "corriger" ? await (await preview(action)).json() : {}
  return POST(new NextRequest(`http://localhost/api/gestion/clients/${userId}/echeances`, {
    method: "POST",
    body: JSON.stringify({
      action, echeanceId: row.id, rapprochement: previewResult.snapshot,
      ...(action === "relancer" ? { motif: "Pointage erroné" } : {}), ...extra,
    }),
  }), { params: Promise.resolve({ id: userId }) })
}

const originalApiKey = process.env.MOLLIE_API_KEY
beforeEach(() => {
  process.env.MOLLIE_API_KEY = "test_simule"
  authenticated = emailSucceeds = true
  paid = false
  open = pendingDebit = null
  legacy = null
  manual = null
  recordedInstallments = 0
  createFails = false
  competingStatus = null
  audits = []
  remoteStatus = "expired"
  remoteUser = userId
  remoteValue = "125.00"
  remoteMethod = undefined
  remoteMetadata = {}
  remoteMissing = pointageLocked = false
  remoteLinkArchived = true
  remoteChildren = []
  sepaLockKind = "debit-open"
  emails = creations = remoteReads = 0
})
after(() => {
  if (originalApiKey === undefined) delete process.env.MOLLIE_API_KEY
  else process.env.MOLLIE_API_KEY = originalApiKey
})

test("consulte le statut carte sans changer le pointage ni lancer de relance", async () => {
  setLegacy("valide")
  const before = structuredClone(legacy)
  for (const [remote, expected] of [["paid", "paid"], ["pending", "card-processing"], ["open", "card-open"], ["expired", "closed"]]) {
    remoteStatus = remote
    const response = await readStatus()
    assert.equal(response.headers.get("cache-control"), "private, no-store")
    assert.deepEqual(await response.json(), { status: expected, reference: "tr_Legacy" })
  }
  remoteStatus = "paid"
  remoteUser = "autre-client"
  assert.equal((await (await readStatus()).json()).status, "unavailable")
  remoteUser = userId
  remoteValue = "130.00"
  assert.equal((await (await readStatus()).json()).status, "unavailable")
  assert.deepEqual(legacy, before)
  assert.equal(remoteReads, 6)
  assert.equal(creations + emails + audits.length, 0)
  assert.equal(open, null)
})

test("rattache le prélèvement en cours sans consommer son verrou SEPA", async () => {
  pendingDebit = "tr_Debit"
  remoteMethod = "directdebit"
  remoteMetadata = { type: "sepa_trimestre", sepaInstallmentNumber: "1" }
  remoteStatus = "pending"
  assert.deepEqual(await (await readStatus()).json(), { status: "debit-open", reference: pendingDebit })
  remoteStatus = "failed"
  assert.equal((await (await readStatus()).json()).status, "closed")
  assert.equal(pendingDebit, "tr_Debit")
  assert.equal(creations + emails + audits.length, 0)
})

test("rejette les accès sans session et ne consulte pas de référence incertaine", async () => {
  authenticated = false
  assert.equal((await readStatus()).status, 403)
  authenticated = true
  assert.equal((await readStatus("invalide")).status, 400)
  assert.equal((await readStatus("decennale:20")).status, 404)
  assert.equal((await (await readStatus()).json()).status, "unlinked")
  setLegacy("valide")
  open = { id: "autre-carte", molliePaymentId: "pl_Autre", amount: 125, metadata: JSON.stringify(legacyMetadata) }
  assert.equal((await (await readStatus()).json()).status, "ambiguous")
  assert.equal(remoteReads + creations + emails + audits.length, 0)
})

test("reconnaît le lien d’origine d’un paiement carte sans le relancer", async () => {
  setLegacy("paid")
  open = {
    id: "lien-origine", molliePaymentId: "pl_Origine", amount: 125,
    metadata: JSON.stringify({ ...legacyMetadata, linkRef: "a1b2c3d4" }),
  }
  legacy!.metadata = JSON.stringify({ ...JSON.parse(legacy!.metadata), paymentLinkId: open.molliePaymentId })
  remoteChildren = ["paid"]
  assert.deepEqual(await (await readStatus()).json(), { status: "paid", reference: open.molliePaymentId })
  delete process.env.MOLLIE_API_KEY
  assert.equal((await (await readStatus()).json()).status, "unavailable")
  assert.equal(remoteReads, 1)
  assert.equal(creations + emails + audits.length, 0)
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

test("le règlement manuel exige un justificatif et journalise le pointage avant d’envoyer le reçu", async () => {
  assert.equal((await point("regler")).status, 400)
  assert.equal(paid, false)
  assert.equal(emails, 0)
  assert.equal((await point("regler", { justificatif: "Chèque encaissé, reçu fictif A12" })).status, 200)
  assert.equal(paid, true)
  assert.equal(emails, 1)
  assert.ok(audits.includes("echeance_marquee_reglee"))
  assert.equal(creations, 0)
})

test("revérifie un faux pointage avant d'envoyer un seul lien et conserve l'échec dans l'historique", async () => {
  setLegacy("valide")
  assert.equal((await point("carte")).status, 409)
  assert.equal((await point("regler")).status, 409)
  assert.equal((await point("relancer")).status, 200)
  assert.equal(legacy?.status, "failed")
  assert.equal(creations, 1)
  assert.equal(emails, 1)
  assert.equal((await point("relancer")).status, 409)
  assert.equal(creations, 1)
})

test("un pointage payé confirmé par Mollie reste réglé sans e-mail ni nouveau lien", async () => {
  setLegacy("paid")
  remoteStatus = "paid"
  assert.equal((await (await preview("relancer")).json()).status, "paid")
  assert.equal((await point("relancer")).status, 409)
  assert.equal(JSON.parse(legacy!.metadata).molliePointageVerifieAt, undefined)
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

test("revérifie un faux pointage et prépare le lien sans envoyer de courriel", async () => {
  setLegacy("valide")
  const result = await (await point("relancer", { sendEmail: false })).json()
  assert.equal(result.checkoutUrl, checkoutUrl)
  assert.equal(result.emailSent, false)
  assert.equal(legacy?.status, "failed")
  assert.equal(creations, 1)
  assert.equal(emails, 0)
})

test("un lien ancien réutilisé sans e-mail n’est pas affiché comme envoyé", async () => {
  setLegacy("paid")
  remoteStatus = "open"
  const result = await (await point("relancer", { sendEmail: false })).json()
  assert.equal(result.reused, true)
  assert.equal(result.emailSent, false)
  assert.equal(legacy?.status, "pending")
  assert.equal(JSON.parse(legacy!.metadata).cardLinkEmailSent, "false")
  assert.equal(creations, 0)
  assert.equal(emails, 0)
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
  setLegacy("valide")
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
  setLegacy("valide")
  pointageLocked = true
  assert.equal((await point("relancer")).status, 409)
  assert.equal(creations, 0)
})

test("refuse un rapprochement devenu obsolète entre l’aperçu et la confirmation", async () => {
  setLegacy("valide")
  const { snapshot } = await (await preview("relancer")).json()
  remoteStatus = "paid"
  const response = await point("relancer", { rapprochement: snapshot })
  assert.equal(response.status, 409)
  assert.equal((await response.json()).reconciliation.status, "paid")
  assert.equal(creations, 0)
  assert.equal(emails, 0)
  assert.equal(legacy?.status, "valide")
})

function setManual() {
  recordedInstallments = 2
  const payment = {
    id: "virement-fixture", status: "paid", molliePaymentId: "virement_Fixture", amount: row.amount,
    metadata: JSON.stringify({ ...legacyMetadata, type: "virement_externe", virementReference: "VIR 07/12" }),
  }
  manual = payment
  return payment
}

test("corrige un virement mal validé sur la bonne échéance sans décaler le calendrier", async () => {
  const payment = setManual()
  assert.equal((await actualLoadClientEcheances(userId))[1]?.manualPointageId, payment.id)
  assert.equal((await point("corriger", { paymentId: payment.id })).status, 400)
  assert.equal((await point("corriger", { paymentId: "autre", motif: "Absent du relevé" })).status, 409)
  assert.equal(creations, 0)
  const result = await (await point("corriger", { paymentId: payment.id, motif: "Absent du relevé" })).json()
  assert.equal(result.checkoutUrl, checkoutUrl)
  assert.equal(payment.status, "pointage_annule")
  assert.equal(JSON.parse(payment.metadata).motifAnnulationPointage, "Absent du relevé")
  const schedule = await actualLoadClientEcheances(userId)
  assert.equal(schedule[1]?.paid, false)
  assert.equal(schedule[1]?.pointageAnnule, true)
  assert.equal(schedule[1]?.checkoutUrl, checkoutUrl)
  assert.equal(schedule[2]?.paid, true)
  assert.ok(audits.includes("echeance_pointage_annule"))
  assert.equal(emails, 1)
  assert.equal((await point("corriger", { paymentId: payment.id, motif: "Absent du relevé" })).status, 409)
  assert.equal(creations, 1)
})

test("conserve le pointage manuel si un autre paiement est engagé ou si la création du lien échoue", async () => {
  const payment = setManual()
  const payload = { paymentId: payment.id, motif: "Pointage erroné" }
  competingStatus = "paid"
  assert.equal((await point("corriger", payload)).status, 409)
  competingStatus = null
  pendingDebit = "tr_Prelevement"
  assert.equal((await point("corriger", payload)).status, 409)
  pendingDebit = null
  createFails = true
  assert.equal((await point("corriger", payload)).status, 502)
  assert.equal(payment.status, "paid")
  assert.equal(creations, 0)
  assert.equal(emails, 0)
})

test("corrige un pointage manuel sans e-mail puis permet l’envoi du même lien", async () => {
  const payment = setManual()
  const prepared = await (await point("corriger", {
    paymentId: payment.id, motif: "Absent du relevé", sendEmail: false,
  })).json()
  assert.equal(prepared.checkoutUrl, checkoutUrl)
  assert.equal(prepared.emailSent, false)
  assert.equal(payment.status, "pointage_annule")
  assert.equal(creations, 1)
  assert.equal(emails, 0)

  const resent = await (await point("carte")).json()
  assert.equal(resent.checkoutUrl, checkoutUrl)
  assert.equal(resent.reused, true)
  assert.equal(resent.emailSent, true)
  assert.equal(creations, 1)
  assert.equal(emails, 1)
})

test("revérifie également une carte déjà validée sans annuler un encaissement confirmé", async () => {
  setLegacy("paid")
  const payment = legacy!
  payment.metadata = JSON.stringify({ ...legacyMetadata, effectsApplied: "true" })
  remoteStatus = "paid"
  assert.equal((await (await preview("relancer")).json()).status, "paid")
  assert.equal((await point("relancer")).status, 409)
  assert.equal(creations, 0)
  assert.equal(emails, 0)
  remoteStatus = "expired"
  assert.equal((await (await point("relancer")).json()).checkoutUrl, checkoutUrl)
  assert.equal(payment.status, "pointage_annule")
  assert.equal(creations, 1)
  assert.equal(emails, 1)
})

test("revérifie un prélèvement validé seulement si la référence Mollie correspond à cette échéance", async () => {
  setLegacy("paid")
  const payment = legacy!
  payment.metadata = JSON.stringify({
    type: "sepa_trimestre", userId, sepaSubscriptionId: row.sepaSubscriptionId,
    installmentNumber: "2", sepaInstallmentNumber: "1",
  })
  remoteMethod = "directdebit"
  remoteMetadata = { type: "sepa_trimestre", sepaInstallmentNumber: "2" }
  remoteStatus = "failed"
  assert.equal((await point("relancer")).status, 409)
  remoteMetadata = { type: "sepa_trimestre", sepaInstallmentNumber: "1" }
  remoteStatus = "pending"
  assert.equal((await point("relancer")).status, 409)
  remoteStatus = "paid"
  assert.equal((await (await preview("relancer")).json()).status, "paid")
  assert.equal((await point("relancer")).status, 409)
  assert.equal(creations, 0)
  remoteStatus = "failed"
  assert.equal((await (await point("relancer")).json()).checkoutUrl, checkoutUrl)
  assert.equal(payment.status, "pointage_annule")
  assert.equal(creations, 1)
})
