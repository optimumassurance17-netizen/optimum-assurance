import type { MollieClient } from "@mollie/api-client"
import type { Prisma } from "@/lib/prisma-client"
import {
  manualPointageTarget, matchesPointageScope, nextSepaInstallmentNumber, paymentPointageTarget,
  stringRecordFromMetadata, validatedMolliePointageTarget, type ClientEcheance,
} from "@/lib/client-echeances"
import { readRemoteCardLink } from "@/lib/gestion-card-link"
import { reconcilePayment, type ReconciliationObservation } from "@/lib/gestion-payment-reconciliation"

const relevantManualStatuses = new Set(["paid", "valide", "pending", "authorized", "open"])
const remoteReference = /^(tr|pl)_[a-z0-9]+$/i
const closedStatuses = new Set(["failed", "expired", "canceled"])

export async function inspectEcheanceReconciliation(
  db: Pick<Prisma.TransactionClient, "payment" | "sepaSubscription">,
  mollie: MollieClient | null,
  userId: string,
  echeance: ClientEcheance,
  action: "corriger" | "relancer",
) {
  const [payments, subscription] = await Promise.all([
    db.payment.findMany({
      where: { userId },
      select: { id: true, molliePaymentId: true, amount: true, metadata: true, status: true },
    }),
    echeance.sepaSubscriptionId ? db.sepaSubscription.findFirst({
      where: { id: echeance.sepaSubscriptionId, userId },
      select: { id: true, firstTrimesterPaidAt: true, trimestresSepaPayes: true, sepaPendingPaymentId: true },
    }) : null,
  ])
  const entries: ReconciliationObservation[] = []
  for (const row of payments) {
    if (paymentPointageTarget(row.metadata) !== echeance.id) continue
    const metadata = stringRecordFromMetadata(row.metadata)
    if (!matchesPointageScope(row.metadata, echeance)) {
      // Une autre souscription identifiée ne concerne pas cette échéance.
      if (metadata.sepaSubscriptionId && metadata.sepaSubscriptionId !== echeance.sepaSubscriptionId) continue
      entries.push({ reference: row.molliePaymentId, amount: row.amount, localStatus: row.status, status: "unknown" })
      continue
    }
    if (manualPointageTarget(row)) {
      if (relevantManualStatuses.has(row.status)) entries.push({
        reference: row.molliePaymentId, amount: row.amount, localStatus: row.status,
        status: action === "corriger" && row.id === echeance.manualPointageId && row.status === "paid"
          ? "manual-to-correct" : row.status === "paid" ? "manual" : "unknown",
      })
      continue
    }
    let status: ReconciliationObservation["status"] = "unknown"
    let reusable = false
    const reference = row.molliePaymentId
    if (mollie && remoteReference.test(reference) && validatedMolliePointageTarget(row) && (!metadata.userId || metadata.userId === userId)) {
      const observed = await readRemoteCardLink(mollie, reference, undefined, {
        userId, echeanceId: echeance.id, amount: row.amount, metadata,
      })
      if (observed.kind === "closed") status = "closed"
      if (observed.kind === "debit-open" || observed.kind === "card-open" || (observed.kind === "blocked" && observed.cardProcessing)) status = "open"
      reusable = observed.kind === "card-open" && action === "relancer" && echeance.unverifiedCardPointage === true &&
        ["paid", "valide"].includes(row.status) && (!metadata.paymentLinkId || metadata.paymentLinkId === reference) &&
        row.amount.toFixed(2) === echeance.amount.toFixed(2)
      if (observed.kind === "paid") {
        try {
          if (reference.startsWith("tr_")) {
            const transaction = await mollie.payments.get(reference)
            if (transaction.status === "paid") {
              const refunded = Number(transaction.amountRefunded?.value ?? 0)
              const chargedBack = Number(transaction.amountChargedBack?.value ?? 0)
              if (refunded === 0 && chargedBack === 0) status = "paid"
            } else if (closedStatuses.has(transaction.status)) {
              // Le parent est payé par une autre tentative : le parent sera vérifié séparément.
              if (payments.some((p) => p.molliePaymentId === metadata.paymentLinkId)) continue
            }
          } else {
            const link = await mollie.paymentLinks.get(reference)
            const paid = []
            for await (const transaction of link.getPayments().filter((payment) => payment.status === "paid").take(2)) {
              paid.push(transaction)
            }
            if (paid.length > 1) {
              for (const transaction of paid) entries.push({
                reference: transaction.id, group: reference, amount: Number(transaction.amount.value), localStatus: row.status, status: "paid",
              })
              continue
            }
            const transaction = paid[0]
            if (paid.length === 1 && transaction?.amount.currency === "EUR" &&
                Number(transaction.amount.value) === Number(row.amount.toFixed(2)) &&
                Number(transaction.amountRefunded?.value ?? 0) === 0 &&
                Number(transaction.amountChargedBack?.value ?? 0) === 0) status = "paid"
          }
        } catch {
          // Un paiement remboursé, contesté ou impossible à relire ne permet aucune relance automatique.
        }
      }
    }
    entries.push({
      reference, amount: row.amount, localStatus: row.status, status,
      ...(reusable ? { reusable: true } : {}),
      ...(metadata.paymentLinkId && metadata.linkRef ? { group: metadata.paymentLinkId } : {}),
    })
  }
  const pendingId = subscription?.sepaPendingPaymentId
  if (subscription && pendingId && !entries.some((entry) => entry.reference === pendingId) &&
      (echeance.installmentNumber === nextSepaInstallmentNumber(subscription) || echeance.paid)) {
    const observed = mollie && /^tr_[a-z0-9]+$/i.test(pendingId) && echeance.installmentNumber === nextSepaInstallmentNumber(subscription)
      ? await readRemoteCardLink(mollie, pendingId, undefined, {
        userId, echeanceId: echeance.id, amount: echeance.amount, metadata: {
          type: "sepa_trimestre", sepaSubscriptionId: subscription.id, sepaInstallmentNumber: String(subscription.trimestresSepaPayes + 1),
        },
      }) : null
    entries.push({
      reference: pendingId, amount: echeance.amount, localStatus: "pending",
      status: observed?.kind === "closed" ? "closed" : observed?.kind === "debit-open" ? "open" : "unknown",
    })
  }
  if (!mollie) entries.push({ reference: "Mollie indisponible", amount: echeance.amount, localStatus: "unknown", status: "unknown" })
  return reconcilePayment(`${userId}/${echeance.id}/${echeance.sepaSubscriptionId ?? ""}/${action}/${echeance.manualPointageId ?? ""}/${echeance.paidAt ?? ""}`, echeance.amount, entries)
}
