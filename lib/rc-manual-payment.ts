import { normalizeVirementReference } from "@/lib/client-echeances"
import { CONTRACT_STATUS } from "@/lib/insurance-contract-status"

export type ManualRcPaymentKind = "first" | "next" | "retry"

export function manualRcWireReferenceKey(value: unknown): string | null {
  return normalizeVirementReference(value)?.trimEnd().normalize("NFC").toLowerCase() ?? null
}

export function readManualRcWireAudit(details: string | null): Record<string, unknown> | null {
  if (!details) return null
  try {
    const data: unknown = JSON.parse(details)
    return data && typeof data === "object" && !Array.isArray(data) ? data as Record<string, unknown> : null
  } catch {
    return null
  }
}

/** Un libellé ancien n'est exploitable que s'il désigne un paiement manuel payé sans ambiguïté. */
export function findManualRcWireReplay(
  key: string,
  paidPaymentIds: ReadonlySet<string>,
  audit: readonly { details: string | null }[],
): { kind: "match"; paymentId: string } | { kind: "ambiguous" | "missing" } {
  const references = new Map<string, Set<string>>()
  const candidates = new Set<string>()
  for (const log of audit) {
    const details = readManualRcWireAudit(log.details)
    const paymentId = details?.reference
    const bankKey = manualRcWireReferenceKey(details?.virementReference)
    if (!bankKey) continue
    if (typeof paymentId !== "string" || !paidPaymentIds.has(paymentId)) {
      if (bankKey === key) return { kind: "ambiguous" }
      continue
    }
    const keys = references.get(paymentId) ?? new Set<string>()
    keys.add(bankKey)
    references.set(paymentId, keys)
    if (bankKey === key) candidates.add(paymentId)
  }
  if (candidates.size === 0) return { kind: "missing" }
  const [paymentId] = candidates
  return candidates.size === 1 && references.get(paymentId)?.size === 1
    ? { kind: "match", paymentId }
    : { kind: "ambiguous" }
}

/** Conserve les identifiants historiques, même si leur numérotation présente des trous. */
export function nextManualRcPaymentReference(contractId: string, paidCount: number, existingIds: Iterable<string>): string {
  const prefix = `manual-rc-${contractId}-`
  let sequence = paidCount
  const used = new Set(existingIds)
  for (const id of used) {
    if (!id.startsWith(prefix)) continue
    const suffix = id.slice(prefix.length)
    const position = Number(suffix)
    if (/^[1-9]\d*$/.test(suffix) && Number.isSafeInteger(position) && position < Number.MAX_SAFE_INTEGER) {
      sequence = Math.max(sequence, position)
    }
  }
  do {
    sequence = sequence === Number.MAX_SAFE_INTEGER ? 1 : sequence + 1
  } while (used.has(`${prefix}${sequence}`))
  return `${prefix}${sequence}`
}

export function manualRcPaymentKind(input: {
  status: string
  paidAt: Date | string | null
}): "first" | "next" | null {
  if (input.status === CONTRACT_STATUS.approved && !input.paidAt) return "first"
  if (input.status === CONTRACT_STATUS.active && input.paidAt) return "next"
  return null
}

export function rcManualPaymentAction(contract: {
  productType: string
  status: string
  paidAt: string | null
  hasCertificate?: boolean
}): ManualRcPaymentKind | null {
  if (contract.productType !== "rc_fabriquant") return null
  const kind = manualRcPaymentKind(contract)
  return kind === "next" && contract.hasCertificate === false ? "retry" : kind
}
