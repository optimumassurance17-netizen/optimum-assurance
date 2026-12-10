import assert from "node:assert/strict"
import { buildGestionPaymentReview } from "@/lib/gestion-payment-review"

type Input = Parameters<typeof buildGestionPaymentReview>[0]
type Payment = Input["payments"][number]
type Subscription = Input["subscriptions"][number]
type Contract = Input["contracts"][number]
const date = new Date("2026-10-04T10:00:00Z")
const later = new Date("2026-10-05T10:00:00Z")
const user = { email: "client@example.invalid", raisonSociale: "Client de test" }
const card = { type: "echeance_carte", echeanceId: "decennale:2" }

const payment = (id: string, overrides: Partial<Payment> = {}): Payment => ({
  id, userId: "pointage", user, molliePaymentId: `tr_${id}`, amount: 100,
  status: "paid", metadata: JSON.stringify(card), createdAt: date, paidAt: date, ...overrides,
})
const sub = (id: string, overrides: Partial<Subscription> = {}): Subscription => ({
  id, userId: id, user, status: "active", primeAnnuelle: 1201, periodicite: "mensuel",
  firstTrimesterPaidAt: date, trimestresSepaPayes: 0, updatedAt: date,
  lastError: "Échec du prélèvement SEPA", sepaPendingPaymentId: null, ...overrides,
})
const contract = (id: string, overrides: Partial<Contract> = {}): Contract => ({
  id, userId: "assurance", user, clientName: "Assuré", contractNumber: `CTR-${id}`, status: "active",
  hasCertificate: false, lifecyclePayments: [payment(id)], ...overrides,
})

const review = buildGestionPaymentReview({
  scanLimited: false,
  payments: [
    payment("ancien"),
    payment("doublon", { status: "valide", paidAt: later }),
    payment("autreclient", { userId: "autre" }),
    payment("inconnu", { status: "valide", userId: "a identifier", paidAt: null, metadata: "{invalide" }),
    payment("corrige", { status: "pointage_annule" }),
    payment("verifie", {
      userId: "confirme",
      metadata: JSON.stringify({ ...card, effectsApplied: "true", paymentLinkId: "pl_lien" }),
    }),
    payment("lien", { userId: "confirme", molliePaymentId: "pl_lien" }),
    payment("encours", { userId: "encours", status: "pending", metadata: null }),
    payment("autorise", { userId: "autorise", status: "authorized", metadata: null }),
    payment("impaye", { status: "failed" }),
    payment("virement", {
      userId: "virement", molliePaymentId: "virement_manuel",
      metadata: JSON.stringify({ type: "virement_externe", echeanceId: "decennale:2" }),
    }),
  ],
  subscriptions: [
    sub("mensuel"),
    sub("premiere", { firstTrimesterPaidAt: null, periodicite: "trimestriel" }),
    sub("virement"),
    sub("annule", { status: "cancelled" }),
    sub("mandat", { status: "pending_mandate" }),
    sub("vide", { lastError: " " }),
    sub("encours", { sepaPendingPaymentId: "tr_encours" }),
    sub("autorise", { sepaPendingPaymentId: "tr_autorise" }),
    sub("observe", { sepaPendingPaymentId: "tr_invisible" }),
  ],
  contracts: [
    contract("activation", { status: "approved" }),
    contract("document"),
    contract("documentpresent", { hasCertificate: true }),
    contract("sansclient", { userId: null }),
    contract("pasdepreuve", { lifecyclePayments: [payment("manuel", { molliePaymentId: "virement_manuel" })] }),
    contract("refuse", { status: "rejected" }),
  ],
})

assert.deepEqual(review.rows.map(({ id, kind, amount, reference, href }) => ({ id, kind, amount, reference, href })), [
  { id: "activation:activation", kind: "activation", amount: 100, reference: "tr_activation", href: "/gestion/clients/assurance#assurance-client-activation" },
  { id: "attestation:document", kind: "attestation", amount: 100, reference: "tr_document", href: "/gestion/clients/assurance#assurance-client-document" },
  { id: "pointage:a identifier::inconnu", kind: "pointage", amount: 100, reference: "tr_inconnu", href: "/gestion/clients/a%20identifier#paiements-client" },
  { id: "pointage:autre::decennale:2", kind: "pointage", amount: 100, reference: "tr_autreclient", href: "/gestion/clients/autre#echeance-decennale-2" },
  { id: "pointage:pointage::decennale:2", kind: "pointage", amount: 100, reference: "tr_doublon", href: "/gestion/clients/pointage#echeance-decennale-2" },
  { id: "sepa:mensuel:2", kind: "sepa", amount: 100.08, reference: null, href: "/gestion/clients/mensuel#echeance-decennale-2" },
  { id: "sepa:premiere:1", kind: "sepa", amount: 300.25, reference: null, href: "/gestion/clients/premiere#echeance-decennale-1" },
])
assert.equal(review.count, 7)
assert.equal(review.scanLimited, false)
const limited = buildGestionPaymentReview({
  scanLimited: true, payments: [], contracts: [],
  subscriptions: Array.from({ length: 60 }, (_, i) => sub(`client${i}`)),
})
assert.equal(limited.rows.length, 50)
assert.equal(limited.count, 60)
assert.equal(limited.scanLimited, true)
console.log("Revue des paiements : pointages, incidents SEPA, dossier incomplet, liens et plafonds vérifiés.")
