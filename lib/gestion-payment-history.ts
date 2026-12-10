import {
  cardLinkIsExpired, collapseSettledCardLinkPayments, describeClientPayment, installmentFromPaymentMetadata,
  isDirectClientWire, legacyCardPointageId, molliePaymentIsOpen, normalizeVirementReference, readOpenCardTarget,
  stringRecordFromMetadata,
} from "@/lib/client-echeances"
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

export type GestionPaymentProvenance = {
  origin: "mollie_confirmed" | "direct_wire" | "unverified" | "corrected" | null
  reference: string | null
  verifiedAt: string | null
  correction: { at: string | null; reason: string | null } | null
}

const isMollieTransactionId = (id: string) => /^tr_[A-Za-z0-9]+$/.test(id)

function isoDateOrNull(value: string | undefined): string | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}T/.test(value)) return null
  const timestamp = Date.parse(value)
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null
}

function paymentProvenance(payment: PaymentRecord, metadata: string | null, platform: boolean): GestionPaymentProvenance {
  const { status, paidAt, molliePaymentId } = payment
  const details = stringRecordFromMetadata(metadata)
  const direct = isDirectClientWire(metadata, molliePaymentId)
  const transaction = isMollieTransactionId(molliePaymentId)
  const reference = !direct && (transaction || isPaymentLinkId(molliePaymentId)) ? molliePaymentId : null
  const verifiedAt = reference ? isoDateOrNull(details.molliePointageVerifieAt) : null
  const confirmedSepa = transaction && details.type === "sepa_trimestre" &&
    Boolean(details.sepaSubscriptionId?.trim() && installmentFromPaymentMetadata(metadata))
  // Un préfixe tr_ ou pl_ ne suffit pas : des pointages historiques ont été marqués payés localement.
  const confirmed = status === "paid" && reference && (verifiedAt ||
    (paidAt && (details.effectsApplied === "true" || confirmedSepa || (platform && transaction))))
  const corrected = status === "pointage_annule"

  return {
    origin: corrected ? "corrected" : direct && status === "paid" ? "direct_wire"
      : confirmed ? "mollie_confirmed" : status === "paid" || status === "valide" ? "unverified" : null,
    reference,
    verifiedAt,
    correction: corrected ? {
      at: isoDateOrNull(details.pointageAnnuleAt),
      reason: details.motifAnnulationPointage?.trim().slice(0, 300) || null,
    } : null,
  }
}

export function platformPaymentLabel(contract: PlatformPaymentRecord["contract"]): string {
  return `${getInsuranceProductLabel(contract.productType)} ${contract.contractNumber}`
}

type ContractWireLog = { contractId: string; details: string | null }
const contractPaymentKey = (contractId: string, reference: string) => `${contractId}:${reference}`

export function buildGestionPaymentHistory(
  payments: ClientPaymentRecord[],
  contractPayments: PlatformPaymentRecord[],
  contractWireLogs: ContractWireLog[] = [],
) {
  const wireReferences = new Map<string, string>()
  // Les références bancaires du RC sont dans le journal, pas dans la ligne de paiement.
  for (const log of contractWireLogs) {
    const { reference, virementReference } = stringRecordFromMetadata(log.details)
    if (!reference?.startsWith("manual-rc-")) continue
    const key = contractPaymentKey(log.contractId, reference)
    const bankReference = normalizeVirementReference(virementReference)
    if (bankReference && !wireReferences.has(key)) wireReferences.set(key, bankReference)
  }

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
        provenance: paymentProvenance(payment, metadata, false),
      }
    }),
    ...contractPayments.map((payment) => {
      const { id, amount, status, paidAt, createdAt, molliePaymentId, contract } = payment
      return {
        id: `contract:${id}`, amount, status, paidAt, createdAt,
        echeanceLabel: platformPaymentLabel(contract),
        methodLabel: isDirectClientWire(null, molliePaymentId) ? "Virement direct"
          : isMollieTransactionId(molliePaymentId) ? "Virement Mollie" : null,
        statusLabel: describeClientPayment({ status }).statusLabel,
        virementReference: wireReferences.get(contractPaymentKey(contract.id, molliePaymentId)) ?? null,
        provenance: paymentProvenance(payment, null, true),
      }
    }),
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
