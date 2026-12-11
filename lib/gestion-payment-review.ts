import {
  echeanceDomId, legacyCardPointageId, manualPointageTarget, nextSepaInstallmentNumber,
  paymentPointageTarget, sepaDebitIsInFlight, stringRecordFromMetadata,
} from "@/lib/client-echeances"
import { CONTRACT_STATUS } from "@/lib/insurance-contract-status"
import { periodiciteDecennale, primeEcheanceDecennale } from "@/lib/premium"

type Client = { email: string; raisonSociale: string | null } | null
type Payment = {
  id: string; userId: string; user: Client; molliePaymentId: string; amount: number
  status: string; metadata: string | null; createdAt: Date; paidAt: Date | null
}
type Subscription = {
  id: string; userId: string; user: Client; status: string; primeAnnuelle: number; periodicite: string
  firstTrimesterPaidAt: Date | null; trimestresSepaPayes: number; updatedAt: Date
  lastError: string | null; sepaPendingPaymentId: string | null
}
type Contract = {
  id: string; userId: string | null; user: Client; clientName: string; contractNumber: string; status: string
  hasCertificate: boolean
  lifecyclePayments: Pick<Payment, "id" | "molliePaymentId" | "amount" | "status" | "paidAt">[]
}

export type GestionPaymentReviewRow = {
  id: string
  kind: "pointage" | "sepa" | "activation" | "attestation"
  client: string
  item: string
  reference: string | null
  amount: number
  at: string
  href: string
}

export type GestionPaymentReview = { rows: GestionPaymentReviewRow[]; count: number; scanLimited: boolean }

const transactionId = /^tr_[a-z0-9]+$/i
const mollieId = /^(tr|pl)_[a-z0-9]+$/i
const priority = { activation: 0, attestation: 0, pointage: 1, sepa: 2 } as const
const fiche = (id: string, anchor: string) => `/gestion/clients/${encodeURIComponent(id)}#${anchor}`
const displayClient = (user: Client) => user?.raisonSociale?.trim() || user?.email || "Client"

/** Revue des écritures locales. Elle ne confirme jamais un encaissement auprès de Mollie. */
export function buildGestionPaymentReview({
  payments, subscriptions, contracts, scanLimited,
}: {
  payments: Payment[]
  subscriptions: Subscription[]
  contracts: Contract[]
  scanLimited: boolean
}): GestionPaymentReview {
  const rows = new Map<string, GestionPaymentReviewRow>()
  const put = (row: GestionPaymentReviewRow) => {
    const previous = rows.get(row.id)
    if (!previous || previous.at < row.at) rows.set(row.id, row)
  }
  const paymentsByReference = new Map<string, Payment>()
  const recordedLinks = new Set<string>()
  const paidInstallments = new Set<string>()
  for (const payment of payments) {
    const metadata = stringRecordFromMetadata(payment.metadata)
    paymentsByReference.set(payment.molliePaymentId, payment)
    if (payment.status !== "paid" || legacyCardPointageId(payment)) continue
    if (payment.paidAt && transactionId.test(payment.molliePaymentId) && metadata.paymentLinkId) {
      recordedLinks.add(`${payment.userId}/${metadata.paymentLinkId}`)
    }
    const target = paymentPointageTarget(payment.metadata)
    if (target?.startsWith("decennale:")) paidInstallments.add(`${payment.userId}/${target}`)
  }

  for (const payment of payments) {
    if (recordedLinks.has(`${payment.userId}/${payment.molliePaymentId}`)) continue
    const legacy = legacyCardPointageId(payment)
    if (!legacy && payment.status !== "valide") continue
    const target = legacy || manualPointageTarget(payment) || paymentPointageTarget(payment.metadata)
    const details = stringRecordFromMetadata(payment.metadata)
    put({
      id: `pointage:${payment.userId}:${details.sepaSubscriptionId || ""}:${target || payment.id}`,
      kind: "pointage",
      client: displayClient(payment.user),
      item: target?.startsWith("decennale:") ? `Échéance ${target.slice("decennale:".length)}`
        : target?.startsWith("avenant:") ? "Frais d’avenant"
          : target?.startsWith("attestation:") ? "Régularisation d’attestation" : "Règlement à identifier",
      reference: mollieId.test(payment.molliePaymentId) ? payment.molliePaymentId : null,
      amount: payment.amount,
      at: (payment.paidAt ?? payment.createdAt).toISOString(),
      href: fiche(payment.userId, target ? echeanceDomId(target) : "paiements-client"),
    })
  }

  for (const sub of subscriptions) {
    if (!["active", "failed"].includes(sub.status) || !sub.lastError?.trim() || !(sub.primeAnnuelle > 0)) continue
    const pendingId = sub.sepaPendingPaymentId?.trim()
    const pending = pendingId ? paymentsByReference.get(pendingId) : undefined
    const payment = pending?.userId === sub.userId ? pending : null
    // Tant que l'identifiant de débit est encore posé, attendre le traitement d'un paiement
    // ouvert, autorisé ou encaissé au lieu de présenter l'ancien incident comme actuel.
    const localPayment = payment && ["open", "authorized", "paid"].includes(payment.status)
      ? { ...payment, status: "pending" } : payment
    if (sepaDebitIsInFlight({ sepaPendingPaymentId: pendingId, localPayment })) continue
    const installment = nextSepaInstallmentNumber(sub)
    const target = `decennale:${installment}`
    if (paidInstallments.has(`${sub.userId}/${target}`)) continue
    put({
      id: `sepa:${sub.id}:${installment}`,
      kind: "sepa",
      client: displayClient(sub.user),
      item: `Échéance ${installment}`,
      reference: null,
      amount: primeEcheanceDecennale(sub.primeAnnuelle, periodiciteDecennale(sub.periodicite)),
      at: sub.updatedAt.toISOString(),
      href: fiche(sub.userId, echeanceDomId(target)),
    })
  }

  for (const contract of contracts) {
    if (!contract.userId) continue
    const kind = contract.status === CONTRACT_STATUS.approved || contract.status === CONTRACT_STATUS.paid ? "activation"
      : contract.status === CONTRACT_STATUS.active && !contract.hasCertificate ? "attestation" : null
    if (!kind) continue
    for (const payment of contract.lifecyclePayments) {
      if (payment.status !== "paid" || !payment.paidAt || !transactionId.test(payment.molliePaymentId)) continue
      put({
        id: `${kind}:${contract.id}`,
        kind,
        client: contract.user ? displayClient(contract.user) : contract.clientName,
        item: contract.contractNumber,
        reference: payment.molliePaymentId,
        amount: payment.amount,
        at: payment.paidAt.toISOString(),
        href: fiche(contract.userId, `assurance-client-${contract.id}`),
      })
    }
  }

  const ordered = [...rows.values()].sort((a, b) => priority[a.kind] - priority[b.kind] ||
    a.at.localeCompare(b.at) || a.id.localeCompare(b.id))
  return { rows: ordered.slice(0, 50), count: ordered.length, scanLimited }
}
