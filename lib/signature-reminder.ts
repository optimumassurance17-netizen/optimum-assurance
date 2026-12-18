import { DO_QUOTE_AFTER_SIGN_PATH, signatureFlowFromPendingData, signatureFlowLabel } from "@/lib/do-quote-signature-rules"
import { isDisplayedQuoteExpired } from "@/lib/quote-validity"
import { isExistingDecennaleSignature } from "@/lib/esign/existing-decennale-signature-data"

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

function parseContractData(raw: string): Record<string, unknown> {
  try {
    return asObject(JSON.parse(raw || "{}"))
  } catch {
    return {}
  }
}

function isoDate(value: Date | string): string {
  const date = value instanceof Date ? value : new Date(value)
  return Number.isNaN(date.getTime()) ? "" : date.toISOString()
}

export function productSignatureLabel(productType: string | null | undefined): string {
  if (productType === "do" || productType === "dommage-ouvrage") return "Dommage ouvrage"
  if (productType === "rc_fabriquant") return "RC Fabriquant"
  if (productType === "assurance_titre") return "Assurance titre"
  if (productType === "decennale") return "Décennale"
  return "Contrat"
}

function internalPath(value: unknown, fallback: string): string {
  const raw = typeof value === "string" ? value.trim() : ""
  if (!raw.startsWith("/") || raw.startsWith("//")) return fallback
  return raw.slice(0, 512)
}

/** Page ouverte après la signature. La décennale continue au mandat, le devis DO à l'espace client. */
export function signatureResumeNextPath(data: Record<string, unknown>): string {
  if (isExistingDecennaleSignature(data)) return "/espace-client"
  const flow = signatureFlowFromPendingData(data)
  if (flow === "do_quote") return internalPath(data.afterSignNextPath, DO_QUOTE_AFTER_SIGN_PATH)
  if (flow === "custom_pdf") return internalPath(data.afterSignNextPath, "/espace-client")
  return "/mandat-sepa"
}

/** Lien relatif de la demande déjà ouverte. */
export function signatureResumePath(pending: { signatureRequestId: string; contractData: string }): string {
  return `/sign/${pending.signatureRequestId}?next=${encodeURIComponent(signatureResumeNextPath(parseContractData(pending.contractData)))}`
}

/** Lien de signature déjà créé. Ne crée pas de nouvelle demande. */
export function signatureReminderPayload(
  pending: { contractData: string; contractNumero: string; signatureRequestId: string },
  userLabel: string,
  siteUrl: string
): {
  raisonSociale: string
  signatureLink: string
  produitLabel: string
  reference?: string
} {
  const data = parseContractData(pending.contractData)
  const flow = signatureFlowFromPendingData(data)
  const produitLabelRaw = typeof data.produitLabel === "string" ? data.produitLabel.trim() : ""
  const produitLabel =
    flow === "do_quote"
      ? "devis dommage ouvrage"
      : flow === "custom_pdf"
        ? produitLabelRaw || "proposition commerciale"
        : "contrat décennale"
  const referenceRaw =
    typeof data.devisReference === "string" ? data.devisReference.trim() : pending.contractNumero.trim()
  const base = siteUrl.replace(/\/$/, "")
  return {
    raisonSociale: userLabel,
    signatureLink: `${base}${signatureResumePath(pending)}`,
    produitLabel,
    reference: referenceRaw || undefined,
  }
}

export type ClientSignatureContract = {
  label: string
  numero: string
  signedAt: string
}

export type ClientSignaturePending = {
  signatureRequestId: string
  label: string
  numero: string
  createdAt: string
  signatureLink: string
  remindedAt: string | null
  expired: boolean
}

export type SignatureReminderLog = {
  action: string
  targetType?: string | null
  targetId?: string | null
  details?: string | null
  createdAt: Date | string
}

function reminderInstant(value: Date | string): number | null {
  const date = value instanceof Date ? value : new Date(value)
  const time = date.getTime()
  return Number.isNaN(time) ? null : time
}

/** Dernier rappel réellement parti, bouton ou cron. Un échec d'envoi ne compte pas. */
export function latestSignatureReminderByRequest(logs: SignatureReminderLog[]): Map<string, string> {
  const latest = new Map<string, number>()
  for (const log of logs) {
    let requestId = ""
    if (log.action === "cron_signature_reminder_client_sent" && log.targetType === "pending_signature") {
      requestId = log.targetId?.trim() || ""
    } else if (log.action === "signature_relance_manuelle") {
      const details = parseContractData(log.details || "")
      if (details.emailSent === false || details.emailSent === "false") continue
      requestId = typeof details.signatureRequestId === "string" ? details.signatureRequestId.trim() : ""
    }
    if (!requestId) continue
    const at = reminderInstant(log.createdAt)
    if (at == null) continue
    const previous = latest.get(requestId)
    if (previous == null || at >= previous) latest.set(requestId, at)
  }
  return new Map([...latest.entries()].map(([id, at]) => [id, new Date(at).toISOString()]))
}

export type ClientSignatureState = {
  signed: boolean
  summary: "Contrat signé" | "Contrat non signé"
  contracts: ClientSignatureContract[]
  pending: ClientSignaturePending[]
}

export function describeClientSignature(input: {
  documents: { type: string; numero: string; status: string; createdAt: Date | string }[]
  insuranceContracts: { productType: string; contractNumber: string; createdAt: Date | string }[]
  pending: { signatureRequestId: string; contractNumero: string; contractData: string; createdAt: Date | string }[]
  siteUrl?: string
  reminderLogs?: SignatureReminderLog[]
  now?: Date
}): ClientSignatureState {
  const contracts: ClientSignatureContract[] = []
  for (const document of input.documents) {
    if (document.type !== "contrat" || document.status === "resilie") continue
    const signedAt = isoDate(document.createdAt)
    if (!signedAt) continue
    contracts.push({ label: "Décennale", numero: document.numero, signedAt })
  }
  for (const contract of input.insuranceContracts) {
    const signedAt = isoDate(contract.createdAt)
    if (!signedAt || !contract.contractNumber.trim()) continue
    contracts.push({
      label: productSignatureLabel(contract.productType),
      numero: contract.contractNumber,
      signedAt,
    })
  }
  const remindedAtByRequest = latestSignatureReminderByRequest(input.reminderLogs ?? [])
  const pending: ClientSignaturePending[] = []
  for (const row of input.pending) {
    const createdAt = isoDate(row.createdAt)
    if (!row.signatureRequestId.trim() || !createdAt) continue
    const data = parseContractData(row.contractData)
    const flow = signatureFlowFromPendingData(data)
    const produitLabelRaw = typeof data.produitLabel === "string" ? data.produitLabel.trim() : ""
    pending.push({
      signatureRequestId: row.signatureRequestId,
      label: flow === "decennale" ? "Décennale" : signatureFlowLabel(flow, produitLabelRaw),
      numero: row.contractNumero,
      createdAt,
      signatureLink: input.siteUrl
        ? signatureReminderPayload(row, "", input.siteUrl).signatureLink
        : "",
      remindedAt: remindedAtByRequest.get(row.signatureRequestId) ?? null,
      expired: isDisplayedQuoteExpired(createdAt, input.now),
    })
  }
  return {
    signed: contracts.length > 0,
    summary: contracts.length > 0 ? "Contrat signé" : "Contrat non signé",
    contracts,
    pending,
  }
}
