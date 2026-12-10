import { isValidIban, normalizeIban } from "@/lib/iban"
import {
  moisEntreEcheancesDecennale,
  periodiciteDecennale,
  type PeriodiciteCotisationDecennale,
} from "@/lib/premium"

const FOLLOWING_DEBIT_AFTER_MS = 30 * 24 * 60 * 60 * 1000

function addMonths(date: Date, months: number): Date {
  const out = new Date(date.getTime())
  out.setMonth(out.getMonth() + months)
  return out
}

function positiveNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) return value
  if (typeof value === "string") {
    const parsed = Number(value.replace(",", ".").trim())
    if (Number.isFinite(parsed) && parsed > 0) return parsed
  }
  return null
}

export type StoredSepaIban = {
  iban: string
  titulaire: string
  primeAnnuelle: number | null
  periodicite: PeriodiciteCotisationDecennale
}

/** IBAN déjà envoyé avec un paiement carte, sans le réafficher. */
export function readSepaIbanFromMetadata(metadata: string | null | undefined): StoredSepaIban | null {
  if (!metadata?.trim()) return null
  let parsed: Record<string, unknown>
  try {
    const value = JSON.parse(metadata) as unknown
    if (!value || typeof value !== "object" || Array.isArray(value)) return null
    parsed = value as Record<string, unknown>
  } catch {
    return null
  }
  const rawIban = typeof parsed.iban === "string" ? parsed.iban : ""
  const iban = normalizeIban(rawIban)
  if (!isValidIban(iban)) return null
  const titulaire =
    (typeof parsed.titulaireCompte === "string" && parsed.titulaireCompte.trim()) ||
    (typeof parsed.raisonSociale === "string" && parsed.raisonSociale.trim()) ||
    ""
  if (!titulaire) return null
  return {
    iban,
    titulaire,
    primeAnnuelle: positiveNumber(parsed.primeAnnuelle),
    periodicite: periodiciteDecennale(typeof parsed.periodicite === "string" ? parsed.periodicite : null),
  }
}

/** Un mandat invalide ne bloque pas l'enregistrement d'un nouvel IBAN. */
export function sepaMandateIsUsable(
  mandateId: string | null | undefined,
  lastError: string | null | undefined,
  status?: string | null,
): boolean {
  if (!mandateId?.trim() || status === "cancelled") return false
  return !lastError?.startsWith("Mandat invalid")
}

/** Un contrat déjà en cours peut ouvrir les prélèvements suivants sans refaire le premier paiement carte. */
export function decennaleCanStartFollowingDebit(input: {
  hasContract: boolean
  pendingSignature: boolean
  mandatePresent: boolean
  firstPaymentDone: boolean
  certificateAvailable: boolean
  contractCreatedAt: Date | null
  now: Date
}): boolean {
  if (!input.hasContract || input.mandatePresent) return false
  if (input.firstPaymentDone || input.certificateAvailable) return true
  if (input.pendingSignature || !input.contractCreatedAt) return false
  return input.now.getTime() - input.contractCreatedAt.getTime() >= FOLLOWING_DEBIT_AFTER_MS
}

/**
 * Date du prochain ordre Mollie.
 * Une échéance déjà passée part au passage du jour, une seule fois : les mois en retard ne s'empilent pas.
 */
export function scheduleNextSepaDue(input: {
  now: Date
  anchor: Date
  periodicite: PeriodiciteCotisationDecennale
  nextInstallmentNumber: number
}): Date {
  const installment = Math.max(1, Math.floor(input.nextInstallmentNumber))
  const step = moisEntreEcheancesDecennale(input.periodicite)
  const due = addMonths(input.anchor, (installment - 1) * step)
  return due.getTime() <= input.now.getTime() ? new Date(input.now.getTime()) : due
}

export function nextInstallmentToCollect(input: {
  openingSettled: boolean
  sepaPaidCount: number
  explicitPaid: number[]
}): number {
  const paid = new Set<number>()
  if (input.openingSettled) paid.add(1)
  const sepaPaid = Math.max(0, Math.floor(input.sepaPaidCount))
  for (let index = 1; index <= sepaPaid; index += 1) paid.add(index + 1)
  for (const installment of input.explicitPaid) {
    if (installment >= 1 && installment <= 40) paid.add(installment)
  }
  if (paid.size === 0) return input.openingSettled ? 2 : 1
  return Math.max(...paid) + 1
}
