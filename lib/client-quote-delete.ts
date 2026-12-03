/** Suppression d'un devis ou d'un contrat depuis l'espace client, tant que le paiement n'est pas fait. */

export const BLOCKING_QUOTE_PAYMENT_STATUSES = ["paid", "pending", "open", "authorized"] as const

export const CLIENT_QUOTE_DELETE_ERRORS = {
  payment: "Ce devis a un paiement en cours ou déjà encaissé. Il ne peut plus être supprimé.",
  contractPayment: "Ce contrat a un paiement en cours ou déjà encaissé. Il ne peut plus être supprimé.",
  notQuote: "Seuls un devis ou un contrat peuvent être supprimés, tant que le paiement n'est pas effectué.",
} as const

const BLOCKING_PAYMENT_STATUS_SET = new Set<string>(BLOCKING_QUOTE_PAYMENT_STATUSES)
const PAID_INSURANCE_CONTRACT_STATUSES = new Set(["paid", "active"])

export function isStoredClientQuoteType(type: string): boolean {
  return type === "devis" || type === "devis_do"
}

/** Devis enregistré ou contrat enregistré. Les PDF générés restent à part. */
export function isClientDeletableStoredType(type: string): boolean {
  return isStoredClientQuoteType(type) || type === "contrat"
}

/** Vrai pour un devis ou un contrat enregistré en base, pas pour un PDF généré. */
export function isClientDeletableQuoteDocument(doc: {
  type: string
  href?: string | null
  generated?: boolean | null
}): boolean {
  if (doc.generated) return false
  if (typeof doc.href === "string" && doc.href.trim().length > 0) return false
  return isClientDeletableStoredType(doc.type)
}

export function clientDocumentDeleteLabels(type: string, numero = "") {
  const noun = type === "contrat" ? "contrat" : "devis"
  const named = numero.trim() ? `${noun} ${numero.trim()}` : noun
  return {
    idle: `Supprimer le ${noun}`,
    aria: `Supprimer le ${named}`,
    confirm: `Confirmer la suppression du ${named}`,
    cancel: `Annuler la suppression du ${named}`,
    prompt: `Supprimer ce ${noun} ?`,
    success: type === "contrat" ? "Contrat supprimé." : "Devis supprimé.",
    failure: type === "contrat" ? "Impossible de supprimer ce contrat." : "Impossible de supprimer ce devis.",
  }
}

export function clientDocumentDeletePaymentError(type: string): string {
  return type === "contrat" ? CLIENT_QUOTE_DELETE_ERRORS.contractPayment : CLIENT_QUOTE_DELETE_ERRORS.payment
}

/** Fragments JSON exacts, avec et sans espace après les deux-points. */
export function jsonFieldEqualsNeedles(field: string, value: string): [string, string] {
  const encoded = JSON.stringify(value)
  return [`"${field}":${encoded}`, `"${field}": ${encoded}`]
}

function readRecord(value: string | null | undefined): Record<string, unknown> | null {
  if (!value?.trim()) return null
  try {
    const parsed = JSON.parse(value) as unknown
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null
    return parsed as Record<string, unknown>
  } catch {
    return null
  }
}

const CONTRACT_PAYMENT_NUMERO_KEYS = [
  "contractNumero",
  "signedContractNumero",
  "contractNumber",
  "documentNumero",
  "numero",
] as const

function metadataNumeroMatches(record: Record<string, unknown>, documentNumero: string): boolean {
  const expected = documentNumero.trim()
  if (!expected) return false
  return CONTRACT_PAYMENT_NUMERO_KEYS.some((key) => {
    const value = record[key]
    return typeof value === "string" && value.trim() === expected
  })
}

export function paymentMetadataBlocksQuote(
  metadata: string | null | undefined,
  status: string,
  documentId: string,
  documentNumero: string,
  documentType?: string
): boolean {
  if (!BLOCKING_PAYMENT_STATUS_SET.has(status.trim().toLowerCase())) return false
  const record = readRecord(metadata)
  if (!record) {
    if (!metadata) return false
    if (jsonFieldEqualsNeedles("documentId", documentId).some((needle) => metadata.includes(needle))) return true
    if (documentType !== "contrat") return false
    return CONTRACT_PAYMENT_NUMERO_KEYS.some((field) =>
      jsonFieldEqualsNeedles(field, documentNumero).some((needle) => metadata.includes(needle))
    )
  }
  const metaDocumentId = typeof record.documentId === "string" ? record.documentId : ""
  if (metaDocumentId && metaDocumentId === documentId) return true
  const metaNumero = typeof record.documentNumero === "string" ? record.documentNumero : ""
  const metaType = typeof record.type === "string" ? record.type : ""
  if (
    metaNumero &&
    metaNumero === documentNumero &&
    (metaType === "devis" || metaType === "devis_do" || metaType === documentType)
  ) {
    return true
  }
  return documentType === "contrat" && metadataNumeroMatches(record, documentNumero)
}

/** Un frais d'avenant encore demandé n'est pas un paiement. Seul un règlement lancé ou encaissé bloque. */
export function avenantFeeBlocksDocumentDelete(status: string): boolean {
  const normalized = status.trim().toLowerCase()
  return normalized === "paid" || normalized === "open" || normalized === "authorized"
}

export function insuranceContractHasPayment(contract: {
  status: string
  paidAt?: Date | string | null
  lifecyclePayments?: { status: string }[]
} | null): boolean {
  if (!contract) return false
  if (contract.paidAt) return true
  if (PAID_INSURANCE_CONTRACT_STATUSES.has(contract.status)) return true
  return (contract.lifecyclePayments ?? []).some((payment) =>
    BLOCKING_PAYMENT_STATUS_SET.has(payment.status.trim().toLowerCase())
  )
}

export function clientQuoteDeleteRefusal(flags: {
  blockingPayment: boolean
  documentType?: string
  pendingSignature?: boolean
  linkedContract?: boolean
  linkedInvoice?: boolean
  avenantFee?: boolean
}): string | null {
  if (flags.blockingPayment) return clientDocumentDeletePaymentError(flags.documentType ?? "devis")
  return null
}
