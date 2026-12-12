import { inferDocumentProduct, parseJsonObject } from "./decennale-contract-data"

export const REPLACED_DECENNALE_QUOTE_STATUS = "remplace"
export const REPLACED_DECENNALE_QUOTE_ERROR = "Ce devis décennale a été remplacé. Consultez le nouveau devis dans votre espace client."

export function isReplacedDecennaleQuote(document: { type: string; status: string }) {
  return document.type === "devis" && document.status === REPLACED_DECENNALE_QUOTE_STATUS
}

export function isStoredDecennaleQuote(document: { type: string; data: string }) {
  return document.type === "devis" && inferDocumentProduct(parseJsonObject(document.data)) === "decennale"
}

export function readDecennaleQuoteReplacedAt(data: Record<string, unknown>): Date | null {
  const replacement = data.quoteReplacement
  if (!replacement || typeof replacement !== "object" || !("date" in replacement) || typeof replacement.date !== "string") return null
  const date = new Date(replacement.date)
  return Number.isNaN(date.getTime()) ? null : date
}

type QuoteReference = { id: string; numero: string; createdAt: Date; replacedAt?: Date | null }
type Signature = { signatureRequestId: string; contractNumero: string; contractData: string; createdAt: Date }
type Contract = { numero: string; data: string; createdAt: Date }
type Payment = { status: string; paidAt: Date | null; metadata: string | null }

function sourceRelation(data: Record<string, unknown>, quote: QuoteReference) {
  // The ID, when present, is authoritative. Older requests may have only the number.
  if (typeof data.sourceDevisId === "string" && data.sourceDevisId) return data.sourceDevisId === quote.id ? "same" : "other"
  if (typeof data.sourceDevisNumero === "string" && data.sourceDevisNumero) return data.sourceDevisNumero === quote.numero ? "same" : "other"
  return "unknown"
}

export function decennaleQuoteReplacementDecision(input: {
  quote: QuoteReference
  quotes: QuoteReference[]
  pending: Signature[]
  contracts: Contract[]
  payments: Payment[]
}): { refused: string } | { retire: Signature[] } {
  const { quote, quotes, pending, contracts, payments } = input
  const retire: Signature[] = []
  for (const signature of pending) {
    const data = parseJsonObject(signature.contractData)
    if (!Object.keys(data).length || data.doQuoteFlow === true || data.customUploadedDevisFlow === true ||
      inferDocumentProduct(data) !== "decennale") continue
    const relation = sourceRelation(data, quote)
    if (relation === "other") continue
    if (relation === "same" || signature.contractNumero === quote.numero) {
      retire.push(signature)
      continue
    }
    if (signature.createdAt < quote.createdAt) continue
    // A legacy request without any source may belong to another quote in the account.
    if (quotes.some((other) => other.id !== quote.id && other.createdAt <= signature.createdAt &&
      (!other.replacedAt || other.replacedAt >= signature.createdAt))) {
      return { refused: "Une ancienne demande de signature n’identifie pas son devis. Vérifiez le dossier avant de remplacer ce devis." }
    }
    retire.push(signature)
  }

  const numbers = new Set([quote.numero, ...retire.map((row) => row.contractNumero)])
  const signatureIds = new Set(retire.map((row) => row.signatureRequestId))
  for (const contract of contracts) {
    const data = parseJsonObject(contract.data)
    if (inferDocumentProduct(data) !== "decennale" || data.customUploadedDevisFlow === true) continue
    const relation = sourceRelation(data, quote)
    if (relation === "same" || (relation === "unknown" &&
      (numbers.has(contract.numero) || contract.createdAt >= quote.createdAt))) {
      return { refused: "Le devis est lié à un contrat signé, ou un contrat historique ne permet pas de vérifier ce lien. Il ne peut pas être remplacé." }
    }
  }

  for (const payment of payments) {
    const state = payment.status.trim().toLowerCase()
    // An unknown state is not proof that a checkout has stopped accepting payments.
    if (!payment.paidAt && ["failed", "canceled", "cancelled", "expired"].includes(state)) continue
    const data = parseJsonObject(payment.metadata)
    if (sourceRelation(data, quote) === "same" || data.documentId === quote.id ||
      ["documentNumero", "contractNumero", "signedContractNumero", "contractNumber", "numero"].some((key) =>
        typeof data[key] === "string" && numbers.has(data[key].trim())
      ) || (typeof data.signatureRequestId === "string" && signatureIds.has(data.signatureRequestId))) {
      return { refused: "Ce devis a un paiement en cours ou déjà encaissé. Il ne peut pas être remplacé." }
    }
  }

  return { retire }
}
