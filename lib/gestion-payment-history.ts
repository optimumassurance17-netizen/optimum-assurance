import { cardLinkIsExpired, collapseSettledCardLinkPayments, describeClientPayment, isDirectClientWire, legacyCardPointageId, molliePaymentIsOpen, readOpenCardTarget } from "@/lib/client-echeances"
import { isPaymentLinkId } from "@/lib/card-link-lifetime"
import { getInsuranceProductLabel } from "@/lib/insurance-product"

type PaymentRecord = {
  id: string
  amount: number
  status: string
  createdAt: Date
  paidAt: Date | null
  molliePaymentId: string
}

export type ClientPaymentRecord = PaymentRecord & { metadata: string | null }
export type PlatformPaymentRecord = PaymentRecord & {
  contract: { id: string; productType: string; contractNumber: string }
}

export type GestionPaymentLink = { id: string; label: string; amount: number; checkoutUrl: string }

export function platformPaymentLabel(contract: PlatformPaymentRecord["contract"]): string {
  return `${getInsuranceProductLabel(contract.productType)} ${contract.contractNumber}`
}

export function buildGestionPaymentHistory(payments: ClientPaymentRecord[], contractPayments: PlatformPaymentRecord[]) {
  return [
    ...collapseSettledCardLinkPayments(payments).map((payment) => {
      const { id, amount, status, paidAt, createdAt, metadata, molliePaymentId } = payment
      const described = describeClientPayment({ metadata, molliePaymentId, status })
      const needsVerification = Boolean(legacyCardPointageId(payment))
      return {
        id, amount, createdAt, ...described,
        status: needsVerification ? "a_verifier" : status,
        paidAt: needsVerification ? null : paidAt,
        methodLabel: described.methodLabel ?? (isPaymentLinkId(molliePaymentId) ? "Carte" : null),
        statusLabel: needsVerification ? "À vérifier" : described.statusLabel,
      }
    }),
    ...contractPayments.map(({ id, amount, status, paidAt, createdAt, molliePaymentId, contract }) => ({
      id: `contract:${id}`,
      amount,
      status,
      paidAt,
      createdAt,
      echeanceLabel: platformPaymentLabel(contract),
      methodLabel: isDirectClientWire(null, molliePaymentId) ? "Virement direct" : "Virement Mollie",
      statusLabel: describeClientPayment({ status }).statusLabel,
      virementReference: null,
    })),
  ].sort((a, b) => (b.paidAt ?? b.createdAt).getTime() - (a.paidAt ?? a.createdAt).getTime())
}

/** Les liens d’échéance déjà exposés par la fiche sont gérés séparément. */
export function otherPendingCardPayments(
  payments: ClientPaymentRecord[],
  echeanceIds: ReadonlySet<string>,
  now = new Date(),
): ClientPaymentRecord[] {
  return collapseSettledCardLinkPayments(payments).filter((payment) => {
    if (!molliePaymentIsOpen(payment.status) || cardLinkIsExpired(payment.metadata, now)) return false
    const target = readOpenCardTarget(payment.metadata)
    if (target && echeanceIds.has(target.echeanceId)) return false
    if (isDirectClientWire(payment.metadata, payment.molliePaymentId)) return false
    return isPaymentLinkId(payment.molliePaymentId) ||
      (/^tr_[A-Za-z0-9]+$/.test(payment.molliePaymentId) && describeClientPayment(payment).methodLabel === "Carte")
  })
}
