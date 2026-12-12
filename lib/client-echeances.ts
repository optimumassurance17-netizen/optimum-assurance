import { isPaymentLinkId } from "@/lib/card-link-lifetime"
import {
  moisEntreEcheancesDecennale,
  nombreEcheancesAnnuellesDecennale,
  periodiciteDecennale,
  primeEcheanceDecennale,
  type PeriodiciteCotisationDecennale,
} from "@/lib/premium"

export type ClientEcheanceKind = "decennale" | "avenant" | "attestation"

export type ClientEcheance = {
  id: string
  kind: ClientEcheanceKind
  label: string
  amount: number
  dueDate: string | null
  paid: boolean
  paidAt: string | null
  paidMethod?: string | null
  unverifiedCardPointage?: boolean
  manualPointageId?: string
  canRecheckValidatedPointage?: boolean
  pointageAnnule?: boolean
  installmentNumber: number | null
  sepaSubscriptionId: string | null
  avenantFeeId: string | null
  attestationId: string | null
  cardLinkStatus: "none" | "open" | "expired"
  checkoutUrl: string | null
  cardLinkSentAt: string | null
  sepaInProgress?: boolean
  sepaFailure: string | null
  clientNotifiedAt: string | null
}

export type ClientEcheanceSource = {
  primeAnnuelle: number | null
  anchorDate: Date | null
  firstTrimesterPaidAt: Date | null
  nextSepaDue?: Date | null
  trimestresSepaPayes: number
  sepaSubscriptionId: string | null
  sepaLastError?: string | null
  periodicite?: PeriodiciteCotisationDecennale | string | null
  sepaInProgress?: boolean
  explicitPaidInstallments: { installment: number; paidAt: Date | null; method?: string | null }[]
  avenantFees: { id: string; amount: number; status: string; paidAt: Date | null; createdAt: Date }[]
  suspendedAttestations: {
    id: string
    numero: string
    amount: number
    createdAt: Date
    paid?: boolean
    paidAt?: Date | null
  }[]
}

function addMonths(date: Date, months: number): Date {
  const out = new Date(date.getTime())
  out.setMonth(out.getMonth() + months)
  return out
}

function roundMoney(value: number): number {
  return Math.round(value * 100) / 100
}

function shortenSepaFailure(value: string): string {
  const trimmed = value.trim()
  if (trimmed.length <= 180) return trimmed
  return `${trimmed.slice(0, 177)}…`
}

export function installmentFromPaymentMetadata(metadata: string | null | undefined): number | null {
  if (!metadata?.trim()) return null
  try {
    const parsed = JSON.parse(metadata) as Record<string, unknown>
    if (parsed.type === "decennale_premier_trimestre") return 1
    const raw = parsed.installmentNumber ?? parsed.sepaInstallmentNumber
    const value = typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw) : NaN
    if (Number.isInteger(value) && value >= 1 && value <= 40) return value
    if (typeof parsed.echeanceId === "string") {
      const match = /^decennale:(\d+)$/.exec(parsed.echeanceId)
      if (match) {
        const fromId = Number(match[1])
        if (fromId >= 1 && fromId <= 40) return fromId
      }
    }
  } catch {
    return null
  }
  return null
}

export function buildClientEcheances(source: ClientEcheanceSource): ClientEcheance[] {
  const rows: ClientEcheance[] = []
  const prime = source.primeAnnuelle
  if (prime != null && prime > 0) {
    const periodicite = periodiciteDecennale(source.periodicite ?? "trimestriel")
    const amount = primeEcheanceDecennale(prime, periodicite)
    const stepMonths = moisEntreEcheancesDecennale(periodicite)
    const installmentsPerYear = nombreEcheancesAnnuellesDecennale(periodicite)
    const paidNumbers = new Set<number>()
    const paidAtByNumber = new Map<number, Date>()
    const paidMethodByNumber = new Map<number, string>()
    if (source.firstTrimesterPaidAt) {
      paidNumbers.add(1)
    }
    const sepaPaid = Math.max(0, Math.floor(source.trimestresSepaPayes))
    for (let index = 1; index <= sepaPaid; index += 1) {
      paidNumbers.add(index + 1)
    }
    for (const entry of source.explicitPaidInstallments) {
      if (entry.installment < 1 || entry.installment > 40) continue
      paidNumbers.add(entry.installment)
      const currentAt = paidAtByNumber.get(entry.installment)
      if (entry.paidAt && (!currentAt || entry.paidAt >= currentAt)) {
        paidAtByNumber.set(entry.installment, entry.paidAt)
        if (entry.method) paidMethodByNumber.set(entry.installment, entry.method)
        else paidMethodByNumber.delete(entry.installment)
      }
    }
    const maxPaid = paidNumbers.size > 0 ? Math.max(...paidNumbers) : 0
    const count = Math.max(installmentsPerYear, maxPaid >= installmentsPerYear ? maxPaid + 1 : installmentsPerYear)
    const anchor = source.anchorDate ?? source.firstTrimesterPaidAt
    const failureText = source.sepaLastError?.trim() || null
    const nextSepaInstallment = nextSepaInstallmentNumber(source)
    for (let installment = 1; installment <= count; installment += 1) {
      const paid = paidNumbers.has(installment)
      const paidAt = paidAtByNumber.get(installment) ?? (installment === 1 ? source.firstTrimesterPaidAt : null)
      const dueDate = source.nextSepaDue && installment >= nextSepaInstallment
        ? addMonths(source.nextSepaDue, (installment - nextSepaInstallment) * stepMonths)
        : anchor && addMonths(anchor, (installment - 1) * stepMonths)
      rows.push({
        id: `decennale:${installment}`,
        kind: "decennale",
        label: `Échéance ${installment}`,
        amount,
        dueDate: dueDate?.toISOString() ?? null,
        paid,
        paidAt: paidAt ? paidAt.toISOString() : null,
        paidMethod: paidMethodByNumber.get(installment) ?? null,
        installmentNumber: installment,
        sepaSubscriptionId: source.sepaSubscriptionId,
        avenantFeeId: null,
        attestationId: null,
        cardLinkStatus: "none",
        checkoutUrl: null,
        cardLinkSentAt: null,
        sepaInProgress: !paid && source.sepaInProgress === true && installment === nextSepaInstallment,
        sepaFailure: !paid && source.sepaSubscriptionId && installment === nextSepaInstallment && failureText ? shortenSepaFailure(failureText) : null,
        clientNotifiedAt: null,
      })
    }
  }

  for (const fee of source.avenantFees) {
    const paid = fee.status === "paid"
    rows.push({
      id: `avenant:${fee.id}`,
      kind: "avenant",
      label: "Frais d'avenant",
      amount: roundMoney(fee.amount),
      dueDate: fee.createdAt.toISOString(),
      paid,
      paidAt: paid && fee.paidAt ? fee.paidAt.toISOString() : null,
      installmentNumber: null,
      sepaSubscriptionId: null,
      avenantFeeId: fee.id,
      attestationId: null,
      cardLinkStatus: "none",
      checkoutUrl: null,
      cardLinkSentAt: null,
      sepaFailure: null,
      clientNotifiedAt: null,
    })
  }

  for (const attestation of source.suspendedAttestations) {
    const paid = attestation.paid === true
    if (!(attestation.amount > 0) && !paid) continue
    rows.push({
      id: `attestation:${attestation.id}`,
      kind: "attestation",
      label: `Régularisation ${attestation.numero}`,
      amount: roundMoney(attestation.amount),
      dueDate: attestation.createdAt.toISOString(),
      paid,
      paidAt: paid && attestation.paidAt ? attestation.paidAt.toISOString() : null,
      installmentNumber: null,
      sepaSubscriptionId: null,
      avenantFeeId: null,
      attestationId: attestation.id,
      cardLinkStatus: "none",
      checkoutUrl: null,
      cardLinkSentAt: null,
      sepaFailure: null,
      clientNotifiedAt: null,
    })
  }

  return rows
}

export function findClientEcheance(rows: ClientEcheance[], echeanceId: string): ClientEcheance | null {
  return rows.find((row) => row.id === echeanceId) ?? null
}

export type PendingCardPayment = {
  status: string
  metadata: string | null
  molliePaymentId: string
  createdAt: Date
}

export function molliePaymentIsOpen(status: string): boolean {
  return status === "open" || status === "pending" || status === "authorized"
}

export function mollieCardLinkIsClosed(status: string): boolean {
  return status === "expired" || status === "canceled" || status === "cancelled" || status === "failed"
}

export function readEcheanceCardLink(metadata: string | null | undefined): {
  echeanceId: string
  checkoutUrl: string | null
} | null {
  if (!metadata?.trim()) return null
  try {
    const parsed = JSON.parse(metadata) as Record<string, unknown>
    if (parsed.type !== "echeance_carte") return null
    if (typeof parsed.echeanceId !== "string" || !parsed.echeanceId.trim()) return null
    const checkoutUrl =
      typeof parsed.checkoutUrl === "string" && parsed.checkoutUrl.startsWith("https://")
        ? parsed.checkoutUrl
        : null
    return { echeanceId: parsed.echeanceId, checkoutUrl }
  } catch {
    return null
  }
}

/** Un pointage carte local sans preuve peut être revérifié, sans toucher aux virements manuels. */
export function legacyCardPointageId(payment: { molliePaymentId: string; metadata: string | null; status: string }): string | null {
  if (payment.status !== "paid" && payment.status !== "valide") return null
  const metadata = stringRecordFromMetadata(payment.metadata)
  if (metadata.effectsApplied === "true" || metadata.molliePointageVerifieAt) return null
  return cardPointageId(payment)
}

export function cardPointageId(payment: { molliePaymentId: string; metadata: string | null }): string | null {
  if (!/^tr_[A-Za-z0-9]+$/.test(payment.molliePaymentId) && !isPaymentLinkId(payment.molliePaymentId)) return null
  if (stringRecordFromMetadata(payment.metadata).type !== "echeance_carte") return null
  return readOpenCardTarget(payment.metadata)?.echeanceId ?? null
}

export function manualPointageTarget(payment: { molliePaymentId: string; metadata: string | null }): string | null {
  const metadata = stringRecordFromMetadata(payment.metadata)
  return ((payment.molliePaymentId.startsWith("virement_") && metadata.type === "virement_externe") ||
    (payment.molliePaymentId.startsWith("manuel_") && metadata.type === "echeance_manuelle"))
    ? metadata.echeanceId || null : null
}

export function paymentPointageTarget(metadata: string | null): string | null {
  const details = stringRecordFromMetadata(metadata)
  const installment = installmentFromPaymentMetadata(metadata)
  return readOpenCardTarget(metadata)?.echeanceId || details.echeanceId ||
    (details.avenantFeeId ? `avenant:${details.avenantFeeId}` : details.attestationId ? `attestation:${details.attestationId}` :
      installment ? `decennale:${installment}` : null)
}

export function validatedMolliePointageTarget(payment: { molliePaymentId: string; metadata: string | null }): string | null {
  const details = stringRecordFromMetadata(payment.metadata)
  if (/^tr_[A-Za-z0-9]+$/.test(payment.molliePaymentId) && details.type === "sepa_trimestre" &&
      details.sepaSubscriptionId && details.sepaInstallmentNumber && details.installmentNumber) {
    return paymentPointageTarget(payment.metadata)
  }
  return cardPointageId(payment)
}

export function matchesPointageScope(metadata: string | null, echeance: ClientEcheance): boolean {
  const details = stringRecordFromMetadata(metadata)
  return (details.sepaSubscriptionId || null) === echeance.sepaSubscriptionId &&
    (details.avenantFeeId || null) === echeance.avenantFeeId &&
    (details.attestationId || null) === echeance.attestationId
}

export function stringRecordFromMetadata(metadata: string | null | undefined): Record<string, string> {
  if (!metadata?.trim()) return {}
  try {
    const parsed = JSON.parse(metadata) as Record<string, unknown>
    const out: Record<string, string> = {}
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === "string") out[key] = value
      else if (typeof value === "number" || typeof value === "boolean") out[key] = String(value)
    }
    return out
  } catch {
    return {}
  }
}

/** Date d'expiration enregistrée à la création du lien. Sans cette date, le lien reste « ouvert ». */
export function cardLinkIsExpired(metadata: string | null | undefined, now = new Date()): boolean {
  const parsed = parseMetadataRecord(metadata)
  const raw = parsed?.cardLinkExpiresAt
  if (typeof raw !== "string" || !raw.trim()) return false
  const expires = Date.parse(raw)
  return Number.isFinite(expires) && expires <= now.getTime()
}

/**
 * Le lien encore payable le plus récent est affiché.
 * S'il ne reste que des liens dont les 7 jours sont passés, l'échéance est « expirée » sans appel Mollie.
 */
export function attachOpenCardLinks(
  rows: ClientEcheance[],
  payments: PendingCardPayment[],
  now = new Date()
): ClientEcheance[] {
  type StoredLink = { checkoutUrl: string | null; createdAt: number; sentAt: string | null }
  const openLinks = new Map<string, StoredLink>()
  const expiredLinks = new Map<string, StoredLink>()
  for (const payment of payments) {
    if (payment.status !== "pending") continue
    const paymentId = payment.molliePaymentId
    if (!paymentId || paymentId.startsWith("manuel_") || paymentId.startsWith("virement_")) continue
    const link = readOpenCardTarget(payment.metadata)
    if (!link) continue
    const createdAt = payment.createdAt.getTime()
    const bucket = cardLinkIsExpired(payment.metadata, now) ? expiredLinks : openLinks
    const previous = bucket.get(link.echeanceId)
    if (!previous || createdAt >= previous.createdAt) {
      const metadata = parseMetadataRecord(payment.metadata)
      const delivery = typeof metadata?.cardLinkSentAt === "string" ? Date.parse(metadata.cardLinkSentAt) : NaN
      const sentAt = Number.isFinite(delivery) ? new Date(delivery).toISOString()
        : metadata?.cardLinkEmailSent === "false" ? null : payment.createdAt.toISOString()
      bucket.set(link.echeanceId, { checkoutUrl: link.checkoutUrl, createdAt, sentAt })
    }
  }

  return rows.map((row) => {
    if (row.paid) return { ...row, cardLinkStatus: "none", checkoutUrl: null, cardLinkSentAt: null }
    const openLink = openLinks.get(row.id)
    if (openLink) {
      return {
        ...row,
        cardLinkStatus: "open",
        checkoutUrl: openLink.checkoutUrl,
        cardLinkSentAt: openLink.sentAt,
      }
    }
    const expiredLink = expiredLinks.get(row.id)
    if (expiredLink) {
      return {
        ...row,
        cardLinkStatus: "expired",
        checkoutUrl: null,
        cardLinkSentAt: expiredLink.sentAt,
      }
    }
    return { ...row, cardLinkStatus: "none", checkoutUrl: null, cardLinkSentAt: null }
  })
}

export function attestationIdFromPaymentMetadata(metadata: string | null | undefined): string | null {
  const record = parseMetadataRecord(metadata)
  const id = record?.attestationId
  return typeof id === "string" && id.trim() ? id.trim() : null
}

export function paidAttestationMoments(
  payments: { status: string; metadata: string | null; paidAt: Date | null; createdAt: Date }[]
): Map<string, Date> {
  const moments = new Map<string, Date>()
  for (const payment of payments) {
    if (payment.status !== "paid") continue
    const id = attestationIdFromPaymentMetadata(payment.metadata)
    if (!id) continue
    const at = payment.paidAt ?? payment.createdAt
    const previous = moments.get(id)
    if (!previous || at.getTime() >= previous.getTime()) moments.set(id, at)
  }
  return moments
}

export function paymentStatusLabel(status: string, metadata?: string | null, now = new Date()): string {
  if (status === "paid") return "Payé"
  if (status === "pointage_annule") return "Validation annulée"
  if (status === "valide") return "À vérifier"
  if (status === "pending" && cardLinkIsExpired(metadata, now)) return "Lien expiré"
  if (status === "pending") return parseMetadataRecord(metadata)?.cardLinkEmailSent === "false" ? "Lien disponible" : "Lien envoyé"
  if (status === "failed" || status === "expired" || status === "canceled" || status === "cancelled") return "Échoué"
  return status
}

export function readOpenCardTarget(metadata: string | null | undefined): {
  echeanceId: string
  checkoutUrl: string | null
} | null {
  const direct = readEcheanceCardLink(metadata)
  if (direct) return direct
  const parsed = parseMetadataRecord(metadata)
  if (!parsed) return null
  const checkoutUrl =
    typeof parsed.checkoutUrl === "string" && parsed.checkoutUrl.startsWith("https://") ? parsed.checkoutUrl : null
  if (typeof parsed.cardLinkEcheanceId === "string" && parsed.cardLinkEcheanceId.trim()) {
    return { echeanceId: parsed.cardLinkEcheanceId.trim(), checkoutUrl }
  }
  if (parsed.type !== "regularisation") return null
  if (typeof parsed.attestationId !== "string" || !parsed.attestationId.trim()) return null
  return { echeanceId: `attestation:${parsed.attestationId.trim()}`, checkoutUrl }
}

export function cardPaymentMatches(
  metadata: string | null | undefined,
  target: { echeanceId?: string | null; attestationId?: string | null }
): boolean {
  const parsed = parseMetadataRecord(metadata)
  if (!parsed) return false
  if (parsed.type !== "echeance_carte" && parsed.type !== "regularisation") return false
  if (target.echeanceId && (parsed.echeanceId === target.echeanceId || parsed.cardLinkEcheanceId === target.echeanceId)) {
    return true
  }
  if (target.attestationId && parsed.attestationId === target.attestationId) return true
  if (target.attestationId && parsed.echeanceId === `attestation:${target.attestationId}`) return true
  if (target.echeanceId?.startsWith("attestation:") && parsed.attestationId === target.echeanceId.slice("attestation:".length)) {
    return true
  }
  return false
}

/** Lien carte du premier trimestre, rattaché au numéro de contrat quand il est connu. */
export function premierTrimestrePaymentMatches(
  metadata: string | null | undefined,
  contractNumero?: string | null
): boolean {
  const parsed = parseMetadataRecord(metadata)
  if (!parsed || parsed.type !== "decennale_premier_trimestre") return false
  const expected = contractNumero?.trim() || ""
  const stored = typeof parsed.contractNumero === "string" ? parsed.contractNumero.trim() : ""
  if (expected && stored) return stored === expected
  if (expected || stored) return false
  return true
}

export function nextUnpaidEcheance<T extends { paid: boolean }>(rows: T[]): T | null {
  return rows.find((row) => !row.paid) ?? null
}

/** Prochaine échéance décennale que le prélèvement SEPA va chercher. */
export function nextSepaInstallmentNumber(input: {
  firstTrimesterPaidAt: Date | string | null
  trimestresSepaPayes: number
}): number {
  const first = input.firstTrimesterPaidAt ? 1 : 0
  const sepaPaid = Math.max(0, Math.floor(input.trimestresSepaPayes))
  return first + sepaPaid + 1
}

export type DecennaleInstallmentReminder =
  | { send: true; label: string; amount: number }
  | { send: false; reason: "paid" | "missing" }

/** Une échéance déjà réglée ne doit plus déclencher de relance ni un second prélèvement. */
export function decennaleInstallmentReminder(
  rows: Pick<ClientEcheance, "kind" | "paid" | "installmentNumber" | "label" | "amount">[],
  installmentNumber: number
): DecennaleInstallmentReminder {
  const row = rows.find((item) => item.kind === "decennale" && item.installmentNumber === installmentNumber)
  if (!row) return { send: false, reason: "missing" }
  if (row.paid || !(row.amount > 0)) return { send: false, reason: "paid" }
  return {
    send: true,
    label: row.label.trim() || "échéance",
    amount: row.amount,
  }
}

/** Identifiant d'échéance d'un lien carte encore payable, sinon null. Un lien dont les 7 jours sont passés ne compte plus. */
export function pendingCardEcheanceId(
  payment: {
    status: string
    molliePaymentId?: string | null
    metadata?: string | null
  },
  now = new Date()
): string | null {
  if (payment.status !== "pending") return null
  const paymentId = payment.molliePaymentId
  if (!paymentId || paymentId.startsWith("manuel_") || paymentId.startsWith("virement_")) return null
  if (cardLinkIsExpired(payment.metadata, now)) return null
  return readOpenCardTarget(payment.metadata)?.echeanceId ?? null
}

/** Virement arrivé sur le compte, saisi en gestion, sans encaissement Mollie. */
export function isDirectClientWire(metadata: string | null | undefined, molliePaymentId?: string | null): boolean {
  if (molliePaymentId?.startsWith("virement_") || molliePaymentId?.startsWith("manuel_")) return true
  if (molliePaymentId?.startsWith("manual-do-") || molliePaymentId?.startsWith("manual-rc-")) return true
  const parsed = parseMetadataRecord(metadata)
  const type = typeof parsed?.type === "string" ? parsed.type : ""
  return type === "virement_externe" || type === "echeance_manuelle"
}

export function paymentMethodLabel(metadata: string | null | undefined, molliePaymentId?: string | null): string | null {
  if (isDirectClientWire(metadata, molliePaymentId)) return "Virement direct"
  const parsed = parseMetadataRecord(metadata)
  const type = typeof parsed?.type === "string" ? parsed.type : ""
  if (type === "sepa_trimestre") return "Prélèvement SEPA"
  if (type === "demande_paiement_manuelle") {
    return parsed?.method === "paybybank" ? "Pay by Bank" : "Carte"
  }
  if (type === "echeance_carte" || type === "regularisation" || type === "decennale_premier_trimestre") return "Carte"
  return null
}

function cardSettlementKey(metadata: string | null | undefined): string | null {
  const parsed = parseMetadataRecord(metadata)
  if (!parsed) return null
  const type = typeof parsed.type === "string" ? parsed.type : ""
  if (type === "decennale_premier_trimestre") {
    const contract = typeof parsed.contractNumero === "string" ? parsed.contractNumero.trim() : ""
    return contract ? `premier:${contract}` : "premier"
  }
  if (type !== "echeance_carte" && type !== "regularisation") return null
  const echeanceId = typeof parsed.echeanceId === "string" ? parsed.echeanceId.trim() : ""
  if (echeanceId) return `${type}:${echeanceId}`
  const attestationId = typeof parsed.attestationId === "string" ? parsed.attestationId.trim() : ""
  if (type === "regularisation" && attestationId) return `regularisation:attestation:${attestationId}`
  return null
}

/**
 * Le webhook reçoit le paiement `tr_` alors que le lien `pl_` est déjà en base.
 * Les deux lignes portent la même échéance carte : la gestion n'affiche que le paiement réel.
 * Un lien encore ouvert, ou un lien sans paiement encaissé, reste visible.
 */
export function collapseSettledCardLinkPayments<
  T extends { molliePaymentId: string; status: string; metadata: string | null },
>(rows: T[]): T[] {
  const settledLinkIds = new Set<string>()
  const settledKeys = new Set<string>()
  for (const row of rows) {
    if (row.status !== "paid" || isPaymentLinkId(row.molliePaymentId)) continue
    const parsed = parseMetadataRecord(row.metadata)
    const linkId = typeof parsed?.paymentLinkId === "string" ? parsed.paymentLinkId.trim() : ""
    if (isPaymentLinkId(linkId)) settledLinkIds.add(linkId)
    const key = cardSettlementKey(row.metadata)
    if (key) settledKeys.add(key)
  }

  return rows.filter((row) => {
    if (!isPaymentLinkId(row.molliePaymentId)) return true
    if (row.status !== "paid" && row.status !== "pending") return true
    if (settledLinkIds.has(row.molliePaymentId)) return false
    const key = cardSettlementKey(row.metadata)
    return !(key && settledKeys.has(key))
  })
}

export function paymentEcheanceLabel(metadata: string | null | undefined): string | null {
  const parsed = parseMetadataRecord(metadata)
  if (!parsed) return null
  if (typeof parsed.label === "string" && parsed.label.trim()) return parsed.label.trim()
  if (parsed.type === "decennale_premier_trimestre") return "Échéance 1"
  if (parsed.type === "devis_do") return "Dommage ouvrage"
  if (parsed.type === "regularisation") {
    const numero = typeof parsed.attestationNumero === "string" ? parsed.attestationNumero.trim() : ""
    return numero ? `Régularisation ${numero}` : "Régularisation"
  }
  if (
    parsed.type === "sepa_trimestre" ||
    parsed.type === "echeance_carte" ||
    parsed.type === "echeance_manuelle" ||
    parsed.type === "virement_externe" ||
    typeof parsed.echeanceId === "string"
  ) {
    return echeanceReceiptLabel(parsed)
  }
  return null
}

function parseMetadataRecord(metadata: string | null | undefined): Record<string, unknown> | null {
  if (!metadata?.trim()) return null
  try {
    const parsed = JSON.parse(metadata) as unknown
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null
    return parsed as Record<string, unknown>
  } catch {
    return null
  }
}

export function echeanceReceiptLabel(metadata: Record<string, unknown>): string {
  const label = metadata.label
  if (typeof label === "string" && label.trim()) return label.trim()
  if (metadata.type === "sepa_trimestre") {
    const installment = metadata.sepaInstallmentNumber
    if (typeof installment === "string" && installment.trim()) return `Prélèvement SEPA n°${installment.trim()}`
    if (typeof installment === "number" && Number.isFinite(installment)) return `Prélèvement SEPA n°${installment}`
    return "Prélèvement SEPA"
  }
  const id = typeof metadata.echeanceId === "string" ? metadata.echeanceId : ""
  const decennale = /^decennale:(\d+)$/.exec(id)
  if (decennale) return `Échéance ${decennale[1]}`
  if (id.startsWith("avenant:")) return "Frais d'avenant"
  if (id.startsWith("attestation:")) return "Régularisation"
  return "Échéance"
}

const VIREMENT_REFERENCE_MAX = 80

export function normalizeVirementReference(value: unknown): string | null {
  if (typeof value !== "string") return null
  const trimmed = value.replace(/\s+/g, " ").trim()
  if (!trimmed) return null
  return trimmed.slice(0, VIREMENT_REFERENCE_MAX)
}

export function virementReferenceFromMetadata(metadata: string | null | undefined): string | null {
  return normalizeVirementReference(parseMetadataRecord(metadata)?.virementReference)
}

export function clientPaymentStatusLabel(
  status: string,
  methodLabel: string | null,
  metadata?: string | null,
  now = new Date()
): string {
  if (status === "paid") return "Payé"
  if (status === "failed" || status === "expired" || status === "canceled" || status === "cancelled") return "Échoué"
  const waiting = status === "pending" || status === "open" || status === "authorized"
  if (waiting && methodLabel === "Carte" && cardLinkIsExpired(metadata, now)) return "Lien expiré"
  if (waiting) return methodLabel === "Carte" ? paymentStatusLabel("pending", metadata, now) : "En attente"
  return paymentStatusLabel(status, metadata, now)
}

export function describeClientPayment(input: {
  metadata?: string | null
  molliePaymentId?: string | null
  status: string
  now?: Date
}): {
  echeanceLabel: string | null
  methodLabel: string | null
  statusLabel: string
  virementReference: string | null
} {
  const now = input.now ?? new Date()
  const methodLabel = paymentMethodLabel(input.metadata, input.molliePaymentId)
  return {
    echeanceLabel: paymentEcheanceLabel(input.metadata),
    methodLabel,
    statusLabel: clientPaymentStatusLabel(input.status, methodLabel, input.metadata, now),
    virementReference: virementReferenceFromMetadata(input.metadata),
  }
}

export function contractLifecyclePresentation(input: {
  productType?: string | null
  contractNumber?: string | null
  status: string
}): {
  echeanceLabel: string
  methodLabel: "Virement direct"
  statusLabel: string
  virementReference: null
} {
  const product =
    input.productType === "do"
      ? "Dommage ouvrage"
      : input.productType === "rc_fabriquant"
        ? "RC Fabriquant"
        : input.productType === "decennale"
          ? "Décennale"
          : "Contrat"
  const number = input.contractNumber?.trim()
  return {
    echeanceLabel: number ? `${product} ${number}` : product,
    methodLabel: "Virement direct",
    statusLabel: clientPaymentStatusLabel(input.status, "Virement direct"),
    virementReference: null,
  }
}

function pendingPaymentIsCardLink(metadata: string | null | undefined): boolean {
  const parsed = parseMetadataRecord(metadata)
  if (!parsed) return false
  const type = typeof parsed.type === "string" ? parsed.type : ""
  if (type === "echeance_carte" || type === "regularisation" || type === "decennale_premier_trimestre") return true
  return parsed.paiementCarteRelance === "true" || parsed.paiementCarteRelance === true
}

/** Un identifiant Mollie posé par le cron est un prélèvement, sauf si la ligne locale est un lien carte. */
export function sepaDebitIsInFlight(input: {
  sepaPendingPaymentId?: string | null
  localPayment?: { status: string; metadata?: string | null; molliePaymentId?: string | null } | null
}): boolean {
  const id = input.sepaPendingPaymentId?.trim() || ""
  if (!id) return false
  if (id.startsWith("pl_") || id.startsWith("manuel_") || id.startsWith("virement_")) return false
  const local = input.localPayment
  if (!local) return true
  if (local.status !== "pending") return false
  if (pendingPaymentIsCardLink(local.metadata)) return false
  return true
}

export type EcheanceSuiviInput = {
  userId: string
  clientLabel: string
  rows: ClientEcheance[]
  sepaPendingPaymentId?: string | null
  pendingLocalPayment?: { status: string; metadata?: string | null; molliePaymentId?: string | null } | null
}

export type EcheanceASuivre = {
  userId: string
  clientLabel: string
  echeanceId: string
  label: string
  amount: number
  dueDate: string
  cardLinkStatus: "none" | "expired"
}

/** Échéances dues, sans lien carte encore payable, et sans prélèvement déjà parti sur la prochaine décennale. */
export function selectEcheancesASuivre(inputs: EcheanceSuiviInput[], now = new Date()): EcheanceASuivre[] {
  const nowMs = now.getTime()
  const out: EcheanceASuivre[] = []
  for (const input of inputs) {
    const debitInFlight = sepaDebitIsInFlight({
      sepaPendingPaymentId: input.sepaPendingPaymentId,
      localPayment: input.pendingLocalPayment,
    })
    const activationPaid = !input.rows.some(
      (row) => row.kind === "decennale" && row.installmentNumber === 1 && !row.paid
    )
    const nextDecennaleId = input.rows.find((row) => row.kind === "decennale" && !row.paid)?.id ?? null
    for (const row of input.rows) {
      if (row.kind === "decennale" && !activationPaid) continue
      if (row.paid || row.cardLinkStatus === "open" || !row.dueDate) continue
      const due = Date.parse(row.dueDate)
      if (!Number.isFinite(due) || due > nowMs) continue
      if (debitInFlight && nextDecennaleId && row.id === nextDecennaleId) continue
      out.push({
        userId: input.userId,
        clientLabel: input.clientLabel,
        echeanceId: row.id,
        label: row.label,
        amount: row.amount,
        dueDate: row.dueDate,
        cardLinkStatus: row.cardLinkStatus === "expired" ? "expired" : "none",
      })
    }
  }
  out.sort((left, right) => left.dueDate.localeCompare(right.dueDate) || left.clientLabel.localeCompare(right.clientLabel, "fr"))
  return out
}

/** Dernier email « Prévenir le client » réellement parti, par échéance. Une lecture ne renvoie rien. */
export function attachSepaNotices<T extends { id: string }>(
  rows: T[],
  logs: { action: string; details: string | null; createdAt: Date }[]
): (T & { clientNotifiedAt: string | null })[] {
  const latest = new Map<string, number>()
  for (const log of logs) {
    if (log.action !== "echeance_refus_sepa_prevenu") continue
    const parsed = parseMetadataRecord(log.details)
    if (!parsed) continue
    if (parsed.emailSent === false || parsed.emailSent === "false") continue
    const echeanceId = typeof parsed.echeanceId === "string" ? parsed.echeanceId.trim() : ""
    if (!echeanceId) continue
    const at = log.createdAt.getTime()
    const previous = latest.get(echeanceId)
    if (previous == null || at >= previous) latest.set(echeanceId, at)
  }
  return rows.map((row) => {
    const at = latest.get(row.id)
    return { ...row, clientNotifiedAt: at == null ? null : new Date(at).toISOString() }
  })
}

/** Ancre HTML stable : un identifiant d'échéance contient des « : ». */
export function echeanceDomId(echeanceId: string): string {
  const safe = echeanceId
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
  return safe ? `echeance-${safe}` : "echeances-client"
}

export function echeanceFicheHref(userId: string, echeanceId: string): string {
  const id = userId.trim()
  if (!id) return "/gestion#factures-en-retard"
  return `/gestion/clients/${id}#${echeanceDomId(echeanceId)}`
}

export function clientEcheanceStatusLabel(
  row: { paid: boolean; dueDate: string | null; cardLinkStatus: "none" | "open" | "expired"; cardLinkSentAt?: string | null },
  now = new Date()
): "Réglé" | "Lien disponible" | "Lien envoyé" | "Lien expiré" | "À venir" | "À régler" {
  if (row.paid) return "Réglé"
  if (row.cardLinkStatus === "open") return row.cardLinkSentAt === null ? "Lien disponible" : "Lien envoyé"
  if (row.cardLinkStatus === "expired") return "Lien expiré"
  if (!row.dueDate) return "À venir"
  const due = Date.parse(row.dueDate)
  if (!Number.isFinite(due) || due > now.getTime()) return "À venir"
  return "À régler"
}
