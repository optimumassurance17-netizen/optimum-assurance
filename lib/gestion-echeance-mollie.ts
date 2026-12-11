import { isPaymentLinkId } from "@/lib/card-link-lifetime"
import {
  matchesPointageScope, nextSepaInstallmentNumber, stringRecordFromMetadata, validatedMolliePointageTarget,
  type ClientEcheance,
} from "@/lib/client-echeances"

export type MollieEcheanceReading = {
  status: "paid" | "card-open" | "card-processing" | "debit-open" | "closed" | "unavailable" | "unlinked" | "ambiguous" | "manual"
  reference?: string
}

type Payment = { molliePaymentId: string; metadata: string | null; amount: number }
type Subscription = {
  id: string; sepaPendingPaymentId: string | null; status: string
  firstTrimesterPaidAt: Date | null; trimestresSepaPayes: number
}
type Candidate = { molliePaymentId: string; metadata: Record<string, string> }

const transactionId = /^tr_[A-Za-z0-9]+$/

/** Une référence est exploitable seulement si elle désigne cette échéance et ce dossier. */
export function findMollieEcheanceReference(
  userId: string, row: ClientEcheance, payments: Payment[], subscription: Subscription | null,
): Candidate | MollieEcheanceReading {
  if (row.manualPointageId || row.paid && row.paidMethod === "Virement direct") return { status: "manual" }
  const candidates = new Map<string, Candidate>()
  for (const payment of payments) {
    if (validatedMolliePointageTarget(payment) !== row.id ||
      !matchesPointageScope(payment.metadata, row) || payment.amount.toFixed(2) !== row.amount.toFixed(2)) continue
    const metadata = stringRecordFromMetadata(payment.metadata)
    if (metadata.userId && metadata.userId !== userId) continue
    candidates.set(payment.molliePaymentId, { molliePaymentId: payment.molliePaymentId, metadata })
  }
  const pendingId = subscription?.sepaPendingPaymentId?.trim()
  if (subscription && subscription.status !== "cancelled" && pendingId && transactionId.test(pendingId) &&
    row.kind === "decennale" && row.sepaSubscriptionId === subscription.id &&
    row.installmentNumber === nextSepaInstallmentNumber(subscription) &&
    !payments.some((payment) => payment.molliePaymentId === pendingId)) {
    candidates.set(pendingId, {
      molliePaymentId: pendingId,
      metadata: {
        type: "sepa_trimestre",
        sepaSubscriptionId: subscription.id,
        sepaInstallmentNumber: String(subscription.trimestresSepaPayes + 1),
      },
    })
  }
  const entries = [...candidates.values()]
  if (!entries.length) return { status: "unlinked" }
  if (entries.length === 1) return entries[0]!
  // Webhook et lien source peuvent représenter le même règlement. Ne pas choisir
  // arbitrairement parmi plusieurs tentatives distinctes pour cette échéance.
  const parent = entries.find(({ molliePaymentId }) => isPaymentLinkId(molliePaymentId))
  if (parent?.metadata.linkRef && entries.every((entry) => entry === parent ||
    (entry.metadata.paymentLinkId === parent.molliePaymentId && entry.metadata.linkRef === parent.metadata.linkRef))) return parent
  return { status: "ambiguous" }
}
