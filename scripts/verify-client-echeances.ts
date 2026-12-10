import { readFileSync } from "node:fs"
import {
  attachOpenCardLinks,
  attestationIdFromPaymentMetadata,
  buildClientEcheances,
  cardLinkIsExpired,
  cardPaymentMatches,
  clientPaymentStatusLabel,
  contractLifecyclePresentation,
  describeClientPayment,
  echeanceReceiptLabel,
  installmentFromPaymentMetadata,
  legacyCardPointageId,
  mollieCardLinkIsClosed,
  molliePaymentIsOpen,
  decennaleInstallmentReminder,
  nextSepaInstallmentNumber,
  nextUnpaidEcheance,
  normalizeVirementReference,
  pendingCardEcheanceId,
  paidAttestationMoments,
  paymentEcheanceLabel,
  paymentMethodLabel,
  paymentStatusLabel,
  readEcheanceCardLink,
  selectEcheancesASuivre,
  sepaDebitIsInFlight,
  attachSepaNotices,
  clientEcheanceStatusLabel,
  collapseSettledCardLinkPayments,
  echeanceDomId,
  echeanceFicheHref,
} from "../lib/client-echeances"
import { adminActivityClientHref, adminActivityLabel } from "../lib/admin-activity-label"
import { buildGestionPaymentHistory, otherPendingCardPayments } from "../lib/gestion-payment-history"

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message)
}

const historyNow = new Date("2026-11-12T10:00:00Z")
const historyEarlier = new Date("2026-11-01T10:00:00Z")
const cardMetadata = JSON.stringify({ type: "echeance_carte", echeanceId: "decennale:2" })
const basePayment = { amount: 100, status: "pending", createdAt: historyEarlier, paidAt: null }
const historyPayments = [
  { ...basePayment, id: "requested", molliePaymentId: "pl_link", metadata: cardMetadata },
  { ...basePayment, id: "collected", molliePaymentId: "tr_paid", metadata: cardMetadata, status: "paid", paidAt: historyNow },
  { ...basePayment, id: "sepa", molliePaymentId: "tr_sepa", metadata: '{"type":"sepa_trimestre"}' },
  { ...basePayment, id: "manual", molliePaymentId: "manuel_1", metadata: '{"type":"echeance_manuelle","virementReference":"VIR 11/11"}', status: "paid" },
  { ...basePayment, id: "open-first", molliePaymentId: "pl_first", metadata: '{"type":"decennale_premier_trimestre"}' },
  { ...basePayment, id: "expired", molliePaymentId: "pl_expired", metadata: '{"cardLinkExpiresAt":"2026-11-08T10:00:00Z"}' },
  { ...basePayment, id: "linked", molliePaymentId: "pl_other", metadata: '{"type":"echeance_carte","echeanceId":"decennale:3"}' },
]
const insurance = { id: "contract", productType: "do", contractNumber: "DO-26-01" }
const history = buildGestionPaymentHistory(historyPayments, [
  { ...basePayment, id: "direct", molliePaymentId: "manual-do-contract", status: "paid", contract: insurance },
  { ...basePayment, id: "bank", molliePaymentId: "tr_bank", contract: insurance },
])
assert(history[0]?.id === "collected" && !history.some((row) => row.id === "requested"), "l'historique remonte l'encaissement réel sans doubler le lien Mollie")
assert(history.find((row) => row.id === "manual")?.virementReference === "VIR 11/11", "la référence bancaire reste visible")
assert(history.find((row) => row.id === "sepa")?.methodLabel === "Prélèvement SEPA", "le prélèvement n'est pas un virement")
assert(history.find((row) => row.id === "contract:direct")?.methodLabel === "Virement direct", "le virement manuel du contrat est classé à part")
assert(history.find((row) => row.id === "contract:bank")?.methodLabel === "Virement Mollie", "le virement Mollie est identifié")
assert(otherPendingCardPayments(historyPayments, new Set(["decennale:2", "decennale:3"]), historyNow).map((row) => row.id).join() === "open-first", "seul le lien carte hors échéancier encore exploitable est proposé")
const unverified = historyPayments[1]!
assert(legacyCardPointageId(unverified) === "decennale:2", "un ancien pointage carte local doit être revérifié")
const unverifiedHistoryRow = history.find((row) => row.id === "collected")
assert(unverifiedHistoryRow?.status === "a_verifier" && unverifiedHistoryRow.statusLabel === "À vérifier" && !unverifiedHistoryRow.paidAt, "un pointage local n'est pas compté dans les encaissements")
assert(legacyCardPointageId({ ...unverified, molliePaymentId: "virement_direct" }) === null, "un virement direct n'est pas vérifié chez Mollie")
assert(legacyCardPointageId({ ...unverified, metadata: JSON.stringify({ ...JSON.parse(cardMetadata), effectsApplied: "true" }) }) === null, "le règlement traité par le webhook n'est pas à refaire")

const recorded = historyNow.toISOString()
const originHistory = buildGestionPaymentHistory([
  ...historyPayments,
  { ...basePayment, id: "card-verified", molliePaymentId: "pl_verified", status: "paid", paidAt: historyNow,
    metadata: JSON.stringify({ type: "echeance_carte", echeanceId: "decennale:4", molliePointageVerifieAt: recorded }) },
  { ...basePayment, id: "card-effects", molliePaymentId: "tr_effects", status: "paid", paidAt: historyNow,
    metadata: '{"type":"echeance_carte","echeanceId":"decennale:5","effectsApplied":"true"}' },
  { ...basePayment, id: "sepa-paid", molliePaymentId: "tr_debit", status: "paid", paidAt: historyNow,
    metadata: '{"type":"sepa_trimestre","sepaSubscriptionId":"subscription","installmentNumber":"2"}' },
  { ...basePayment, id: "unproven", molliePaymentId: "tr_unproven", status: "paid", paidAt: historyNow,
    metadata: '{"molliePointageVerifieAt":"sans date"}' },
  { ...basePayment, id: "rechecked-open", molliePaymentId: "tr_open", metadata: JSON.stringify({ molliePointageVerifieAt: recorded }) },
  { ...basePayment, id: "corrected", molliePaymentId: "virement_corrected", status: "pointage_annule", paidAt: historyNow,
    metadata: JSON.stringify({ pointageAnnuleAt: recorded, motifAnnulationPointage: " Mauvaise échéance ", pointageAnnulePar: "admin@example.invalid" }) },
], [
  { ...basePayment, id: "direct", molliePaymentId: "manual-do-contract", status: "paid", contract: insurance },
  { ...basePayment, id: "bank", molliePaymentId: "tr_bank", status: "paid", paidAt: historyNow, contract: insurance },
  { ...basePayment, id: "rc", molliePaymentId: "manual-rc-1", status: "paid", contract: { ...insurance, id: "rc", productType: "rc_fabriquant" } },
], [
  { contractId: "other", details: '{"reference":"manual-rc-1","virementReference":"Autre contrat"}' },
  { contractId: "rc", details: '{"reference":"manual-rc-2","virementReference":"Autre échéance"}' },
  { contractId: "rc", details: '{"reference":"manual-rc-1","virementReference":" VIR  123 "}' },
  { contractId: "rc", details: '{"reference":"manual-rc-1","virementReference":"Ancienne référence"}' },
])
const paymentOrigins = new Map(originHistory.map(({ id, provenance }) => [id, provenance]))

assert(paymentOrigins.get("collected")?.origin === "unverified", "le préfixe tr_ ne prouve pas l’encaissement")
assert(paymentOrigins.get("manual")?.origin === "direct_wire" && paymentOrigins.get("manual")?.reference === null, "un virement pointé n’est jamais confirmé chez Mollie")
assert(paymentOrigins.get("contract:direct")?.origin === "direct_wire", "un virement manuel de contrat conserve son origine")
assert(originHistory.find((row) => row.id === "contract:rc")?.virementReference === "VIR 123", "le virement RC reprend la référence bancaire du bon contrat et de la bonne échéance")
assert(paymentOrigins.get("contract:bank")?.origin === "mollie_confirmed", "le paiement confirmé et tracé au contrat garde sa référence")
assert(paymentOrigins.get("card-verified")?.origin === "mollie_confirmed" && paymentOrigins.get("card-verified")?.verifiedAt === recorded, "le lien vérifié garde la date du contrôle")
assert(paymentOrigins.get("card-effects")?.origin === "mollie_confirmed" && paymentOrigins.get("card-effects")?.verifiedAt === null, "ne pas inventer une date de vérification")
assert(paymentOrigins.get("sepa-paid")?.origin === "mollie_confirmed", "un débit SEPA enregistré avec son échéance est distingué du pointage manuel")
assert(paymentOrigins.get("unproven")?.origin === "unverified" && paymentOrigins.get("unproven")?.verifiedAt === null, "une date invalide ne constitue pas une confirmation")
assert(paymentOrigins.get("rechecked-open")?.origin === null && paymentOrigins.get("rechecked-open")?.verifiedAt === recorded, "une lecture Mollie sans encaissement ne confirme pas le paiement")
const correction = paymentOrigins.get("corrected")
assert(correction?.origin === "corrected" && correction.correction?.reason === "Mauvaise échéance" && correction.correction.at === recorded, "l’historique garde la date et le motif de correction")
assert(!JSON.stringify(correction).includes("admin@example.invalid"), "le détail conserve uniquement les données nécessaires")

const open = buildClientEcheances({
  primeAnnuelle: 1200,
  anchorDate: new Date("2026-01-15T00:00:00.000Z"),
  firstTrimesterPaidAt: null,
  trimestresSepaPayes: 0,
  sepaSubscriptionId: "sepa-1",
  explicitPaidInstallments: [],
  avenantFees: [],
  suspendedAttestations: [],
})
assert(open.length === 4, "une prime annuelle ouvre 4 échéances")
assert(open.every((row) => row.amount === 300 && !row.paid), "chaque échéance ouverte vaut le trimestre")
assert(open[1]?.dueDate?.startsWith("2026-04-15"), "la deuxième échéance est trois mois plus tard")

const liveSchedule = buildClientEcheances({
  primeAnnuelle: 1200,
  anchorDate: new Date("2026-01-31T12:00:00Z"),
  firstTrimesterPaidAt: new Date("2026-01-31T12:01:00Z"),
  nextSepaDue: new Date("2026-03-03T12:00:00Z"),
  trimestresSepaPayes: 0,
  sepaSubscriptionId: "sepa-1",
  periodicite: "mensuel",
  sepaInProgress: true,
  explicitPaidInstallments: [{ installment: 1, paidAt: new Date("2026-01-31T12:00:00Z"), method: "Virement direct" }],
  avenantFees: [],
  suspendedAttestations: [],
})
assert(liveSchedule[0]?.paidMethod === "Virement direct", "le pointage affiche le mode du paiement enregistré")
assert(liveSchedule[1]?.dueDate?.startsWith("2026-03-03"), "la prochaine échéance reprend la date SEPA enregistrée")
assert(liveSchedule[2]?.dueDate?.startsWith("2026-04-03"), "les dates indicatives suivantes suivent la prochaine échéance")
assert(liveSchedule.filter((row) => row.sepaInProgress).map((row) => row.id).join() === "decennale:2", "seule l'échéance en prélèvement est bloquée")

const partial = buildClientEcheances({
  primeAnnuelle: 800,
  anchorDate: new Date("2026-01-01T00:00:00.000Z"),
  firstTrimesterPaidAt: new Date("2026-01-01T00:00:00.000Z"),
  trimestresSepaPayes: 1,
  sepaSubscriptionId: "sepa-1",
  explicitPaidInstallments: [{ installment: 4, paidAt: new Date("2026-10-01T00:00:00.000Z") }],
  avenantFees: [
    { id: "fee1", amount: 60, status: "pending", paidAt: null, createdAt: new Date("2026-03-01T00:00:00.000Z") },
    { id: "fee2", amount: 60, status: "paid", paidAt: new Date("2026-03-02T00:00:00.000Z"), createdAt: new Date("2026-03-01T00:00:00.000Z") },
  ],
  suspendedAttestations: [{ id: "doc1", numero: "AT-1", amount: 200, createdAt: new Date("2026-05-01T00:00:00.000Z") }],
})
const byId = new Map(partial.map((row) => [row.id, row]))
assert(byId.get("decennale:1")?.paid === true, "le premier trimestre payé est réglé")
assert(byId.get("decennale:2")?.paid === true, "le prélèvement SEPA suivant est réglé")
assert(byId.get("decennale:3")?.paid === false, "l'échéance suivante reste à régler")
assert(byId.get("decennale:4")?.paid === true, "une échéance marquée explicitement est réglée")
assert(byId.get("avenant:fee1")?.paid === false, "les frais d'avenant en attente restent ouverts")
assert(byId.get("avenant:fee2")?.paid === true, "les frais d'avenant payés sont réglés")
assert(byId.get("attestation:doc1")?.amount === 200 && byId.get("attestation:doc1")?.paid === false, "la régularisation suspendue est ouverte")
assert(byId.get("decennale:3")?.sepaFailure == null, "sans incident, l'échéance ouverte n'est pas marquée refusée")

const settled = buildClientEcheances({
  primeAnnuelle: null,
  anchorDate: null,
  firstTrimesterPaidAt: null,
  trimestresSepaPayes: 0,
  sepaSubscriptionId: null,
  explicitPaidInstallments: [],
  avenantFees: [],
  suspendedAttestations: [{
    id: "doc2",
    numero: "AT-2",
    amount: 150,
    createdAt: new Date("2026-06-01T00:00:00.000Z"),
    paid: true,
    paidAt: new Date("2026-06-02T00:00:00.000Z"),
  }],
})
assert(settled[0]?.id === "attestation:doc2" && settled[0]?.paid === true, "une régularisation payée reste affichée comme réglée")

const refused = buildClientEcheances({
  primeAnnuelle: 400,
  anchorDate: new Date("2026-01-01T00:00:00.000Z"),
  firstTrimesterPaidAt: new Date("2026-01-01T00:00:00.000Z"),
  trimestresSepaPayes: 1,
  sepaSubscriptionId: "sepa-1",
  sepaLastError: "Solde insuffisant",
  explicitPaidInstallments: [],
  avenantFees: [],
  suspendedAttestations: [],
})
assert(refused.find((row) => row.id === "decennale:2")?.sepaFailure == null, "une échéance déjà réglée ne porte pas le refus")
assert(refused.find((row) => row.id === "decennale:3")?.sepaFailure === "Solde insuffisant", "le refus SEPA est sur la prochaine échéance")
assert(refused.find((row) => row.id === "decennale:4")?.sepaFailure == null, "les échéances suivantes ne répètent pas le refus")

assert(installmentFromPaymentMetadata(JSON.stringify({ type: "decennale_premier_trimestre" })) === 1, "le premier paiement carte compte pour l'échéance 1")
assert(installmentFromPaymentMetadata(JSON.stringify({ echeanceId: "decennale:3" })) === 3, "l'identifiant d'échéance donne son numéro")
assert(installmentFromPaymentMetadata("pas-json") === null, "un metadata illisible est ignoré")
assert(open.every((row) => row.cardLinkStatus === "none" && row.checkoutUrl === null), "aucune échéance neuve n'a de lien carte")

const withLink = attachOpenCardLinks(open, [
  {
    status: "pending",
    molliePaymentId: "tr_old",
    createdAt: new Date("2026-02-01T00:00:00.000Z"),
    metadata: JSON.stringify({ type: "echeance_carte", echeanceId: "decennale:2", checkoutUrl: "https://pay.example/old" }),
  },
  {
    status: "pending",
    molliePaymentId: "tr_new",
    createdAt: new Date("2026-02-02T00:00:00.000Z"),
    metadata: JSON.stringify({ type: "echeance_carte", echeanceId: "decennale:2", checkoutUrl: "https://pay.example/new" }),
  },
  {
    status: "paid",
    molliePaymentId: "tr_paid",
    createdAt: new Date("2026-02-03T00:00:00.000Z"),
    metadata: JSON.stringify({ type: "echeance_carte", echeanceId: "decennale:1", checkoutUrl: "https://pay.example/paid" }),
  },
])
assert(withLink.find((row) => row.id === "decennale:2")?.cardLinkStatus === "open", "le lien carte en attente est visible")
assert(
  withLink.find((row) => row.id === "decennale:2")?.cardLinkSentAt === "2026-02-02T00:00:00.000Z",
  "la date d'envoi du lien est celle du paiement en attente"
)
assert(
  withLink.find((row) => row.id === "decennale:2")?.checkoutUrl === "https://pay.example/new",
  "le lien le plus récent est conservé"
)
assert(withLink.find((row) => row.id === "decennale:1")?.cardLinkStatus === "none", "un paiement déjà payé n'affiche pas de lien ouvert")
assert(readEcheanceCardLink(JSON.stringify({ type: "echeance_manuelle", echeanceId: "decennale:1" })) === null, "un règlement manuel n'est pas un lien carte")
assert(molliePaymentIsOpen("open") && molliePaymentIsOpen("pending") && molliePaymentIsOpen("authorized"), "un paiement Mollie ouvert bloque un second lien")
assert(mollieCardLinkIsClosed("expired") && mollieCardLinkIsClosed("canceled") && mollieCardLinkIsClosed("failed"), "un lien expiré peut être remplacé")
assert(echeanceReceiptLabel({ label: "Échéance 2" }) === "Échéance 2", "le reçu reprend le libellé enregistré")
assert(echeanceReceiptLabel({ type: "sepa_trimestre", sepaInstallmentNumber: "3" }) === "Prélèvement SEPA n°3", "le reçu SEPA indique le numéro")
assert(echeanceReceiptLabel({ type: "echeance_carte", echeanceId: "avenant:fee1" }) === "Frais d'avenant", "le reçu d'avenant a un libellé")
assert(paymentStatusLabel("paid") === "Payé" && paymentStatusLabel("pending") === "Lien envoyé" && paymentStatusLabel("failed") === "Échoué", "les statuts de paiement sont en français")
assert(clientPaymentStatusLabel("pending", "Virement") === "En attente", "un virement en attente n'est pas un lien carte")
assert(clientPaymentStatusLabel("pending", "Prélèvement SEPA") === "En attente", "un prélèvement en attente n'est pas un lien carte")
assert(
  describeClientPayment({
    status: "pending",
    molliePaymentId: "virement_suivi",
    metadata: JSON.stringify({ type: "virement_externe", label: "Dommage ouvrage", virementReference: "DO-1" }),
  }).statusLabel === "En attente",
  "le suivi nomme un virement en attente"
)
assert(
  paymentEcheanceLabel(JSON.stringify({ type: "echeance_carte", label: "Échéance 2" })) === "Échéance 2",
  "le tableau des paiements reprend le nom de l'échéance"
)
assert(
  paymentEcheanceLabel(JSON.stringify({ type: "regularisation", attestationNumero: "AT-9" })) === "Régularisation AT-9",
  "une régularisation porte son numéro"
)
const moments = paidAttestationMoments([
  {
    status: "paid",
    metadata: JSON.stringify({ attestationId: "doc2" }),
    paidAt: new Date("2026-06-02T00:00:00.000Z"),
    createdAt: new Date("2026-06-01T00:00:00.000Z"),
  },
])
assert(attestationIdFromPaymentMetadata(JSON.stringify({ attestationId: "doc2" })) === "doc2", "le paiement identifie l'attestation")
assert(moments.get("doc2")?.toISOString() === "2026-06-02T00:00:00.000Z", "la date de règlement de l'attestation est conservée")
assert(paymentMethodLabel(null, "manuel_1") === "Virement direct", "un règlement manuel est un virement direct du client")
assert(paymentMethodLabel(JSON.stringify({ type: "echeance_manuelle" })) === "Virement direct", "une validation manuelle reste un virement direct")
assert(paymentMethodLabel(JSON.stringify({ type: "virement_externe" }), "virement_1") === "Virement direct", "un virement externe est un virement direct")
assert(
  paymentEcheanceLabel(JSON.stringify({ type: "virement_externe", label: "Échéance 2" })) === "Échéance 2",
  "le virement externe garde le nom de l'échéance"
)
assert(
  !cardPaymentMatches(JSON.stringify({ type: "virement_externe", echeanceId: "decennale:2" }), { echeanceId: "decennale:2" }),
  "un virement externe n'est pas un lien carte"
)
assert(paymentMethodLabel(JSON.stringify({ type: "sepa_trimestre" })) === "Prélèvement SEPA", "un prélèvement SEPA est identifié")
assert(paymentMethodLabel(JSON.stringify({ type: "echeance_carte" })) === "Carte", "un paiement carte est identifié")
assert(nextUnpaidEcheance(partial)?.id === "decennale:3", "la prochaine échéance est la première non réglée")
assert(
  cardPaymentMatches(JSON.stringify({ type: "regularisation", attestationId: "doc1" }), { echeanceId: "attestation:doc1" }),
  "une régularisation correspond à l'échéance d'attestation"
)
assert(
  !cardPaymentMatches(JSON.stringify({ type: "echeance_manuelle", echeanceId: "decennale:1" }), { echeanceId: "decennale:1" }),
  "un règlement manuel n'est pas un lien carte réutilisable"
)

const attestationRows = buildClientEcheances({
  primeAnnuelle: null,
  anchorDate: null,
  firstTrimesterPaidAt: null,
  trimestresSepaPayes: 0,
  sepaSubscriptionId: null,
  explicitPaidInstallments: [],
  avenantFees: [],
  suspendedAttestations: [{ id: "doc1", numero: "AT-1", amount: 80, createdAt: new Date("2026-05-01T00:00:00.000Z") }],
})
const reusedAttestation = attachOpenCardLinks(attestationRows, [
  {
    status: "pending",
    molliePaymentId: "tr_reg",
    createdAt: new Date("2026-05-02T00:00:00.000Z"),
    metadata: JSON.stringify({
      type: "regularisation",
      attestationId: "doc1",
      checkoutUrl: "https://pay.example/reg",
    }),
  },
])
assert(reusedAttestation[0]?.cardLinkStatus === "open", "le lien de régularisation client s'affiche sur l'échéance")
assert(reusedAttestation[0]?.checkoutUrl === "https://pay.example/reg", "l'adresse du lien de régularisation est conservée")

const createPayment = readFileSync(new URL("../app/api/mollie/create-payment/route.ts", import.meta.url), "utf8")
const clientEcheance = readFileSync(new URL("../app/api/client/prochaine-echeance/route.ts", import.meta.url), "utf8")
const adminEcheance = readFileSync(new URL("../app/api/gestion/clients/[id]/echeances/route.ts", import.meta.url), "utf8")
assert(createPayment.includes("reused: true") && createPayment.includes('status: "pending"'), "la régularisation réutilise et enregistre le lien ouvert")
assert(!clientEcheance.includes("payments.create"), "l'espace client ne crée pas de nouveau paiement pour l'échéance")
assert(clientEcheance.includes("resolveOpenCardLink"), "l'espace client renvoie le lien déjà ouvert")
const prevenirAt = adminEcheance.indexOf('action === "prevenir"')
const refreshAt = adminEcheance.indexOf("await refreshPendingCardPayment")
assert(prevenirAt > 0 && refreshAt > prevenirAt, "l'information de refus SEPA part avant toute lecture Mollie")
assert(adminEcheance.includes("sendSepaFailureNotice"), "le refus SEPA prévient le client par email")
const reglerAt = adminEcheance.indexOf('if (action === "regler" || action === "virement")')
const receiptAt = adminEcheance.indexOf("sendEcheancePaidReceipt", reglerAt)
assert(reglerAt > 0 && receiptAt > reglerAt, "le règlement manuel et le virement envoient le reçu")
assert(adminEcheance.includes("virement_externe"), "le virement externe est enregistré comme tel")
assert(adminEcheance.includes("Un prélèvement SEPA est déjà parti à la banque"), "un prélèvement déjà parti bloque le virement")
assert(!adminEcheance.includes("payments.create"), "la fiche ne crée pas un paiement Mollie pour le virement")

const adoptedLink = JSON.stringify({
  type: "echeance_carte",
  cardLinkEcheanceId: "decennale:2",
  checkoutUrl: "https://pay.example/adopted",
})
assert(pendingCardEcheanceId({ status: "pending", molliePaymentId: "tr_old", metadata: adoptedLink }) === "decennale:2", "un lien carte repris s'affiche")
assert(installmentFromPaymentMetadata(adoptedLink) === null, "un lien repris ne compte pas comme une échéance payée")
assert(cardPaymentMatches(adoptedLink, { echeanceId: "decennale:2" }), "un lien repris correspond à l'échéance")
assert(
  pendingCardEcheanceId({ status: "paid", molliePaymentId: "tr_old", metadata: adoptedLink }) === null,
  "un paiement déjà réglé n'est plus un lien ouvert"
)

const attestationRelance = readFileSync(new URL("../app/api/gestion/documents/[id]/relance-carte/route.ts", import.meta.url), "utf8")
const sepaRelance = readFileSync(new URL("../app/api/gestion/sepa/[id]/relance-carte/route.ts", import.meta.url), "utf8")
assert(attestationRelance.includes("resolveOpenCardLink") && attestationRelance.includes("createStoredCardPayment"), "la relance attestation réutilise le lien ouvert")
assert(
  attestationRelance.indexOf("await resolveOpenCardLink") < attestationRelance.indexOf("createStoredCardPayment({"),
  "la relance attestation vérifie le lien avant d'en créer un"
)
assert(!attestationRelance.includes("payments.create"), "la relance attestation ne crée pas le paiement elle-même")
assert(sepaRelance.includes("resolveOpenCardLink") && sepaRelance.includes("readRemotePaymentLock"), "la relance SEPA vérifie le paiement déjà lancé")
assert(
  sepaRelance.indexOf("await readRemotePaymentLock") < sepaRelance.indexOf("createStoredCardPayment({"),
  "la relance SEPA bloque un prélèvement ouvert avant un nouveau lien"
)
assert(sepaRelance.includes("Un prélèvement SEPA est déjà en cours"), "un prélèvement ouvert empêche un second lien")
assert(!sepaRelance.includes("payments.create"), "la relance SEPA ne crée pas le paiement elle-même")

const expiredAt = "2026-02-08T00:00:00+00:00"
const expiredMeta = JSON.stringify({
  type: "echeance_carte",
  echeanceId: "decennale:2",
  checkoutUrl: "https://pay.example/expired",
  cardLinkExpiresAt: expiredAt,
})
const stillOpenMeta = JSON.stringify({
  type: "echeance_carte",
  echeanceId: "decennale:3",
  checkoutUrl: "https://pay.example/live",
  cardLinkExpiresAt: "2026-02-20T00:00:00+00:00",
})
const nowAfterExpiry = new Date("2026-02-09T00:00:00.000Z")
assert(cardLinkIsExpired(expiredMeta, nowAfterExpiry), "un lien dont la date est passée est expiré")
assert(!cardLinkIsExpired(stillOpenMeta, nowAfterExpiry), "un lien encore dans les 7 jours reste ouvert")
assert(!cardLinkIsExpired(JSON.stringify({ type: "echeance_carte", echeanceId: "decennale:2" }), nowAfterExpiry), "un ancien lien sans date reste ouvert")
const withExpiry = attachOpenCardLinks(open, [
  {
    status: "pending",
    molliePaymentId: "pl_expired",
    createdAt: new Date("2026-02-01T00:00:00.000Z"),
    metadata: expiredMeta,
  },
  {
    status: "pending",
    molliePaymentId: "pl_live",
    createdAt: new Date("2026-02-02T00:00:00.000Z"),
    metadata: stillOpenMeta,
  },
  {
    status: "pending",
    molliePaymentId: "virement_ignored",
    createdAt: new Date("2026-02-04T00:00:00.000Z"),
    metadata: JSON.stringify({ type: "echeance_carte", echeanceId: "decennale:4", checkoutUrl: "https://pay.example/no" }),
  },
], nowAfterExpiry)
assert(withExpiry.find((row) => row.id === "decennale:2")?.cardLinkStatus === "expired", "la fiche affiche le lien expiré")
assert(withExpiry.find((row) => row.id === "decennale:2")?.checkoutUrl === null, "un lien expiré ne propose plus son adresse")
assert(withExpiry.find((row) => row.id === "decennale:3")?.cardLinkStatus === "open", "un lien dans les 7 jours reste envoyé")
assert(withExpiry.find((row) => row.id === "decennale:4")?.cardLinkStatus === "none", "un virement n'est pas un lien carte")
assert(pendingCardEcheanceId({ status: "pending", molliePaymentId: "pl_expired", metadata: expiredMeta }, nowAfterExpiry) === null, "un lien expiré ne se renvoie pas")
assert(
  pendingCardEcheanceId({ status: "pending", molliePaymentId: "pl_live", metadata: stillOpenMeta }, nowAfterExpiry) === "decennale:3",
  "un lien encore valable se renvoie"
)
assert(
  paymentStatusLabel("pending", expiredMeta, nowAfterExpiry) === "Lien expiré",
  "le tableau des paiements dit lien expiré"
)

assert(normalizeVirementReference("  VIR   08/10  ") === "VIR 08/10", "la référence de virement est nettoyée")
assert(normalizeVirementReference("   ") === null, "une référence vide est refusée")
assert(normalizeVirementReference("x".repeat(120))?.length === 80, "la référence de virement est limitée")
const describedVirement = describeClientPayment({
  status: "paid",
  molliePaymentId: "virement_1",
  metadata: JSON.stringify({ type: "virement_externe", label: "Échéance 2", virementReference: "VIR 08/10" }),
})
assert(describedVirement.methodLabel === "Virement direct" && describedVirement.echeanceLabel === "Échéance 2", "l'historique client nomme le virement direct")
assert(describedVirement.virementReference === "VIR 08/10" && describedVirement.statusLabel === "Payé", "l'historique client montre la référence")
assert(
  clientPaymentStatusLabel("pending", "Prélèvement SEPA") === "En attente",
  "un prélèvement en attente n'est pas un lien carte"
)
assert(
  contractLifecyclePresentation({ productType: "do", contractNumber: "DO-1", status: "paid" }).echeanceLabel === "Dommage ouvrage DO-1",
  "un contrat virement porte son produit"
)
assert(
  contractLifecyclePresentation({ productType: "do", contractNumber: "DO-1", status: "pending" }).methodLabel === "Virement direct",
  "un paiement de contrat est un virement"
)

const suiviRows = attachOpenCardLinks(open, [
  {
    status: "pending",
    molliePaymentId: "pl_open_1",
    createdAt: new Date("2026-01-20T00:00:00.000Z"),
    metadata: JSON.stringify({
      type: "echeance_carte",
      echeanceId: "decennale:1",
      checkoutUrl: "https://pay.example/open",
      cardLinkExpiresAt: "2026-06-01T00:00:00+00:00",
    }),
  },
], new Date("2026-05-01T00:00:00.000Z"))
const suiviNow = new Date("2026-05-01T00:00:00.000Z")
const activated = buildClientEcheances({
  primeAnnuelle: 1200,
  anchorDate: new Date("2026-01-15T00:00:00.000Z"),
  firstTrimesterPaidAt: new Date("2026-01-15T00:00:00.000Z"),
  trimestresSepaPayes: 0,
  sepaSubscriptionId: "sepa-1",
  explicitPaidInstallments: [],
  avenantFees: [],
  suspendedAttestations: [],
})
const suivi = selectEcheancesASuivre([
  {
    userId: "user-1",
    clientLabel: "Atelier",
    rows: activated,
    sepaPendingPaymentId: null,
  },
], suiviNow)
assert(suivi.some((row) => row.echeanceId === "decennale:2"), "une échéance due après activation est à suivre")
assert(!suivi.some((row) => row.echeanceId === "decennale:1"), "le paiement d'activation déjà fait n'est pas un impayé")
assert(!suivi.some((row) => row.echeanceId === "decennale:3"), "une échéance future n'est pas à suivre")
const avantActivation = selectEcheancesASuivre([
  {
    userId: "user-1",
    clientLabel: "Atelier",
    rows: suiviRows,
    sepaPendingPaymentId: null,
  },
], suiviNow)
assert(
  !avantActivation.some((row) => row.echeanceId.startsWith("decennale:")),
  "sans paiement d'activation, l'échéancier n'est pas un impayé"
)
const blocked = selectEcheancesASuivre([
  {
    userId: "user-1",
    clientLabel: "Atelier",
    rows: activated,
    sepaPendingPaymentId: "tr_debit",
    pendingLocalPayment: null,
  },
], suiviNow)
assert(sepaDebitIsInFlight({ sepaPendingPaymentId: "tr_debit", localPayment: null }), "un prélèvement sans ligne locale est en cours")
assert(!blocked.some((row) => row.echeanceId === "decennale:2"), "le prélèvement en cours retire la prochaine échéance")
assert(!blocked.some((row) => row.echeanceId === "decennale:3"), "une échéance future n'est pas à suivre")
assert(!sepaDebitIsInFlight({ sepaPendingPaymentId: "pl_card" }), "un lien carte n'est pas un prélèvement")
assert(
  !sepaDebitIsInFlight({
    sepaPendingPaymentId: "tr_card",
    localPayment: { status: "pending", metadata: JSON.stringify({ type: "echeance_carte", paiementCarteRelance: "true" }) },
  }),
  "une relance carte en attente n'est pas un prélèvement"
)
const expiredSuivi = selectEcheancesASuivre([
  {
    userId: "user-1",
    clientLabel: "Atelier",
    rows: attachOpenCardLinks(activated, [
      {
        status: "pending",
        molliePaymentId: "pl_expired",
        createdAt: new Date("2026-02-01T00:00:00.000Z"),
        metadata: expiredMeta,
      },
    ], new Date("2026-05-01T00:00:00.000Z")),
  },
], new Date("2026-05-01T00:00:00.000Z"))
assert(
  expiredSuivi.find((row) => row.echeanceId === "decennale:2")?.cardLinkStatus === "expired",
  "un lien expiré reste dans les échéances à suivre"
)

const refAt = adminEcheance.indexOf("Indiquez le libellé ou la date du virement.")
assert(refAt > 0 && refAt < refreshAt, "la référence du virement est exigée avant toute lecture Mollie")
assert(adminEcheance.includes("virementReference"), "la référence est enregistrée avec le virement")
const clientPayments = readFileSync(new URL("../app/api/client/payments/route.ts", import.meta.url), "utf8")
assert(clientPayments.includes("describeClientPayment"), "l'historique client reprend l'échéance et le mode")
assert(clientPayments.includes("contractLifecyclePresentation"), "les virements de contrat sont nommés")
assert(!clientPayments.includes("checkoutUrl"), "l'historique client ne renvoie pas l'adresse de paiement")
const reconciliation = readFileSync(new URL("../lib/mollie-paid-reconciliation.ts", import.meta.url), "utf8")
assert(reconciliation.includes('remote.kind !== "paid"'), "seuls les paiements encaissés chez Mollie sont repris")
assert(reconciliation.includes("isMollieChargeId"), "un virement direct saisi en gestion n'est pas relu chez Mollie")
assert(reconciliation.includes("applyEcheancePaidEffects"), "une échéance encaissée chez Mollie est soldée")
assert(!reconciliation.includes("payments.create") && !reconciliation.includes("paymentLinks.create"), "la vérification ne crée aucun paiement")
assert(clientPayments.includes("reconcilePaidMolliePayments"), "l'historique client vérifie Mollie avant d'afficher les paiements")
assert(clientEcheance.includes("reconcilePaidMolliePayments"), "les échéances client vérifient Mollie avant l'affichage")
const clientFiche = readFileSync(new URL("../app/api/gestion/clients/[id]/route.ts", import.meta.url), "utf8")
assert(
  clientFiche.indexOf("await reconcilePaidMolliePayments") > 0 &&
    clientFiche.indexOf("await reconcilePaidMolliePayments") < clientFiche.indexOf("loadClientEcheances(id)"),
  "la fiche gestion vérifie Mollie avant de calculer les échéances"
)
const dashboard = readFileSync(new URL("../app/api/gestion/dashboard/route.ts", import.meta.url), "utf8")
assert(dashboard.includes("loadEcheancesASuivre"), "le tableau de bord charge les échéances à suivre")
assert(!dashboard.includes("payments.create") && !dashboard.includes("paymentLinks.create"), "la liste à suivre n'appelle pas Mollie")
const fiche = readFileSync(new URL("../app/gestion/clients/[id]/page.tsx", import.meta.url), "utf8")
const pointage = readFileSync(new URL("../components/gestion/ClientEcheancePanel.tsx", import.meta.url), "utf8")
assert(fiche.includes("virementReference") && pointage.includes("Lien de paiement expiré"), "la fiche saisit la référence et montre le lien expiré")
assert(pointage.includes("row.checkoutUrl") && pointage.includes("Copier le lien"), "la fiche affiche le lien de paiement à copier")
assert(pointage.includes("Prévenu le"), "la fiche affiche la date du dernier avertissement")
assert(fiche.includes("Suspendre le QR code"), "la fiche peut suspendre le QR code de l'attestation décennale")
assert(fiche.includes("Remettre en service"), "la fiche peut remettre le QR code en service")
assert(fiche.includes('status: "suspendu"') && fiche.includes('status: "valide"'), "la suspension et la remise passent par le statut lu par le QR code")
const attestationStatus = readFileSync(new URL("../app/api/gestion/documents/[id]/status/route.ts", import.meta.url), "utf8")
assert(attestationStatus.includes('type: { in: ["attestation", "attestation_nominative"] }') || attestationStatus.includes("DECENNALE_ATTESTATION_TYPES"), "seule une attestation décennale peut être suspendue")
const verificationPage = readFileSync(new URL("../app/v/[token]/page.tsx", import.meta.url), "utf8")
assert(verificationPage.includes('document.status === "suspendu"'), "le QR code affiche l'attestation suspendue")
assert(fiche.includes("pendingLabel"), "la fiche nomme le paiement en attente sans identifiant")
assert(!fiche.includes("data.sepa.pendingPaymentId"), "la fiche n'affiche plus l'identifiant Mollie")
assert(clientEcheance.includes("Le lien de paiement a expiré"), "l'espace client ne recrée pas un lien expiré")
assert(clientEcheance.includes("echeances: rows.map"), "l'espace client reçoit tout le calendrier")
assert(!clientEcheance.includes("paymentLinks.create"), "le calendrier client ne crée pas de lien")
assert(dashboard.includes("adminActivityLabel"), "le journal d'audit est traduit avant l'envoi")

const noticed = attachSepaNotices(
  [{ id: "decennale:3" }, { id: "decennale:4" }],
  [
    {
      action: "echeance_refus_sepa_prevenu",
      details: JSON.stringify({ echeanceId: "decennale:3", emailSent: false }),
      createdAt: new Date("2026-10-01T10:00:00.000Z"),
    },
    {
      action: "echeance_refus_sepa_prevenu",
      details: JSON.stringify({ echeanceId: "decennale:3", emailSent: true }),
      createdAt: new Date("2026-10-02T10:00:00.000Z"),
    },
    {
      action: "echeance_lien_carte",
      details: JSON.stringify({ echeanceId: "decennale:3" }),
      createdAt: new Date("2026-10-03T10:00:00.000Z"),
    },
  ]
)
assert(noticed[0]?.clientNotifiedAt === "2026-10-02T10:00:00.000Z", "la date Prévenu le est celle du dernier email parti")
assert(noticed[1]?.clientNotifiedAt === null, "une autre échéance ne reprend pas l'avertissement")
assert(
  clientEcheanceStatusLabel({ paid: true, dueDate: "2026-01-01T00:00:00.000Z", cardLinkStatus: "none" }) === "Réglé",
  "une échéance payée est réglée"
)
assert(
  clientEcheanceStatusLabel({ paid: false, dueDate: "2026-12-01T00:00:00.000Z", cardLinkStatus: "none" }, new Date("2026-10-08T00:00:00.000Z")) === "À venir",
  "une échéance future est à venir"
)
assert(
  clientEcheanceStatusLabel({ paid: false, dueDate: "2026-01-01T00:00:00.000Z", cardLinkStatus: "expired" }) === "Lien expiré",
  "un lien expiré garde ce statut dans le calendrier"
)
const createdOnly = attachOpenCardLinks(open, [{
  status: "pending",
  molliePaymentId: "pl_SansEmail",
  createdAt: new Date("2026-10-01T10:00:00Z"),
  metadata: '{"type":"echeance_carte","echeanceId":"decennale:1","checkoutUrl":"https://pay.example/link","cardLinkEmailSent":"false"}',
}])[0]
assert(createdOnly?.cardLinkSentAt === null && clientEcheanceStatusLabel(createdOnly) === "Lien disponible", "un lien créé sans email est ouvert mais pas présenté comme envoyé")
assert(adminActivityLabel("echeance_virement_externe") === "Virement externe validé", "le journal nomme le virement")
assert(
  adminActivityClientHref({ targetType: "user", targetId: "cm1234567890abcd" }) === "/gestion/clients/cm1234567890abcd",
  "le journal ouvre la fiche client"
)
assert(adminActivityClientHref({ targetType: "document", targetId: "doc1234567890" }) === null, "une cible document sans compte ne devient pas un lien")

const cardMeta = (echeanceId: string, extra: Record<string, string> = {}) =>
  JSON.stringify({ type: "echeance_carte", echeanceId, label: "Échéance 2", ...extra })
const duplicateCardPayments = collapseSettledCardLinkPayments([
  {
    id: "link",
    molliePaymentId: "pl_link",
    status: "paid",
    metadata: cardMeta("decennale:2", { paymentLinkId: "pl_link" }),
  },
  {
    id: "paid",
    molliePaymentId: "tr_paid",
    status: "paid",
    metadata: cardMeta("decennale:2", { paymentLinkId: "pl_link" }),
  },
  {
    id: "other",
    molliePaymentId: "pl_other",
    status: "pending",
    metadata: cardMeta("decennale:3"),
  },
  {
    id: "failed",
    molliePaymentId: "pl_failed",
    status: "failed",
    metadata: cardMeta("decennale:2"),
  },
])
assert(
  duplicateCardPayments.map((row) => row.id).join(",") === "paid,other,failed",
  "un lien carte déjà encaissé ne double pas l'échéance dans la gestion"
)
assert(
  collapseSettledCardLinkPayments([
    {
      id: "only-link",
      molliePaymentId: "pl_only",
      status: "pending",
      metadata: cardMeta("decennale:4"),
    },
  ]).length === 1,
  "un lien carte encore ouvert reste visible"
)
const clientRoute = readFileSync(new URL("../app/api/gestion/clients/[id]/route.ts", import.meta.url), "utf8")
assert(dashboard.includes("collapseSettledCardLinkPayments"), "le tableau de bord retire le doublon de paiement carte")
assert(clientRoute.includes("buildGestionPaymentHistory(payments, contractPayments, contractWireLogs)"), "la fiche regroupe l’historique des échéances et des contrats")
const gestionPage = readFileSync(new URL("../app/gestion/page.tsx", import.meta.url), "utf8")
assert(gestionPage.includes("describeClientPayment"), "le suivi gestion distingue un virement d'un lien carte")
assert(gestionPage.includes("openClientPaymentLink") && gestionPage.includes("paymentLinksByUser"), "chaque client de la gestion a son lien de paiement")
assert(gestionPage.includes("Signé, activation en attente"), "le pilotage nomme un contrat signé non activé")
assert(!gestionPage.includes('status: "approved_unpaid"'), "un contrat sans activation n'entre pas dans les impayés")
assert(clientPayments.includes("collapseSettledCardLinkPayments"), "l'historique client retire le doublon de paiement carte")

assert(
  nextSepaInstallmentNumber({ firstTrimesterPaidAt: new Date("2026-01-01"), trimestresSepaPayes: 0 }) === 2,
  "le premier prélèvement vise l'échéance 2"
)
const paidSecond = decennaleInstallmentReminder(
  [
    { kind: "decennale", paid: true, installmentNumber: 2, label: "Échéance 2", amount: 450 },
    { kind: "decennale", paid: false, installmentNumber: 3, label: "Échéance 3", amount: 450 },
  ],
  2
)
assert(!paidSecond.send, "une échéance déjà payée n'est pas relancée")
const openThird = decennaleInstallmentReminder(
  [
    { kind: "decennale", paid: true, installmentNumber: 2, label: "Échéance 2", amount: 450 },
    { kind: "decennale", paid: false, installmentNumber: 3, label: "Échéance 3", amount: 450 },
  ],
  3
)
assert(openThird.send && openThird.label === "Échéance 3", "l'échéance suivante impayée peut encore être relancée")

const reminderRoute = readFileSync(new URL("../app/api/cron/relance-echeance-10-jours/route.ts", import.meta.url), "utf8")
const sepaCron = readFileSync(new URL("../app/api/cron/sepa-trimestriel/route.ts", import.meta.url), "utf8")
const webhook = readFileSync(new URL("../app/api/mollie/webhook/route.ts", import.meta.url), "utf8")
const impayeRoute = readFileSync(new URL("../app/api/gestion/documents/[id]/resend-impaye-email/route.ts", import.meta.url), "utf8")
const contractReminder = readFileSync(new URL("../app/api/cron/rappel-paiements-contrats/route.ts", import.meta.url), "utf8")
assert(reminderRoute.includes("decennaleInstallmentReminder"), "la relance à 10 jours vérifie le paiement")
assert(reminderRoute.includes("skippedAlreadyPaid"), "une échéance payée est comptée à part")
assert(sepaCron.includes("decennaleInstallmentReminder"), "le prélèvement SEPA vérifie le paiement")
assert(sepaCron.includes("recordCollectedSepaDebit"), "un prélèvement déjà encaissé est enregistré sans être relancé")
assert(sepaCron.includes("onSepaTrimestrePaid"), "une échéance déjà payée avance le calendrier au lieu d'être redébitée")
assert(reconciliation.includes("recordCollectedSepaDebit"), "la fiche solde un prélèvement déjà passé à la banque")
assert(webhook.includes("recordCollectedSepaDebit"), "le webhook et la relecture utilisent le même encaissement")
assert(impayeRoute.includes("echeance?.paid"), "la relance impayé ne part pas si l'attestation est réglée")
assert(contractReminder.includes("contract.paidAt"), "le rappel contrat ignore un dossier déjà payé")

assert(echeanceDomId("decennale:2") === "echeance-decennale-2", "l'ancre d'échéance retire les deux-points")
assert(
  echeanceFicheHref("user_late", "decennale:2") === "/gestion/clients/user_late#echeance-decennale-2",
  "une facture en retard ouvre l'échéance sur la fiche"
)
assert(echeanceFicheHref("  ", "decennale:2") === "/gestion#factures-en-retard", "sans fiche, on reste sur la liste")
assert(pointage.includes("id={echeanceDomId(row.id)}"), "la ligne d'échéance a l'ancre ouverte depuis la gestion")
assert(gestionPage.includes("echeanceFicheHref"), "la liste des factures en retard ouvre l'échéance")

console.log("Échéances fiche client : OK")
