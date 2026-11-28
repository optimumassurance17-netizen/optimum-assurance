import { insuranceProductAllowsActiveInstallmentPayments } from "@/lib/insurance-product"
import { primeEcheanceDecennale, type PeriodiciteCotisationDecennale } from "@/lib/premium"
import { readRcFabDossierConfig, type RcFabPeriodicity } from "@/lib/rc-fabriquant-dossier-config"

/** Fenêtre affichée dans l'espace gestion : assez large pour le mensuel, assez courte pour rester une liste de travail. */
export const PAIEMENTS_A_VENIR_HORIZON_DAYS = 90

const PAIEMENTS_A_VENIR_CAP = 80
const DAY_MS = 24 * 60 * 60 * 1000

export type PaiementAVenir = {
  id: string
  source: "sepa" | "rc_fabriquant"
  userId: string | null
  clientLabel: string
  label: string
  amount: number
  dueDate: string
  detail: string | null
  href: string
}

export type PaiementsAVenirPayload = {
  horizonDays: number
  rows: PaiementAVenir[]
}

type NamedClient = { raisonSociale: string | null; email: string } | null | undefined

export type PaiementAVenirSepa = {
  id: string
  userId: string
  status: string
  primeAnnuelle: number
  periodicite?: string | null
  nextSepaDue: Date | string | null
  lastError?: string | null
  user?: NamedClient
}

export type PaiementAVenirContract = {
  id: string
  contractNumber: string
  productType: string
  clientName: string
  premium: number
  status: string
  paidAt: Date | string | null
  validUntil: Date | string | null
  userId: string | null
  exclusionsJson?: string | null
  user?: NamedClient
}

function toIso(value: Date | string | null | undefined): string | null {
  if (value == null || value === "") return null
  const date = value instanceof Date ? value : new Date(value)
  const time = date.getTime()
  if (!Number.isFinite(time)) return null
  return date.toISOString()
}

function inComingWindow(iso: string, nowMs: number, untilMs: number): boolean {
  const due = Date.parse(iso)
  return Number.isFinite(due) && due > nowMs && due <= untilMs
}

/** Sans colonne lue, on reste sur le rythme historique des prélèvements déjà ouverts. */
export function periodicitePrelevementAVenir(value: string | null | undefined): PeriodiciteCotisationDecennale {
  return value === "mensuel" ? "mensuel" : "trimestriel"
}

export function montantEcheanceSepa(primeAnnuelle: number, periodicite: string | null | undefined): number {
  if (!Number.isFinite(primeAnnuelle) || primeAnnuelle <= 0) return 0
  return primeEcheanceDecennale(primeAnnuelle, periodicitePrelevementAVenir(periodicite))
}

function clientLabelFrom(user: NamedClient, fallback: string): string {
  const company = user?.raisonSociale?.trim()
  if (company) return company
  const email = user?.email?.trim()
  if (email) return email
  const name = fallback.trim()
  return name || "Client"
}

function shorten(value: string): string {
  const trimmed = value.trim().replace(/\s+/g, " ")
  if (!trimmed) return ""
  if (trimmed.length <= 140) return trimmed
  return `${trimmed.slice(0, 137)}…`
}

function sepaIsClosed(status: string): boolean {
  const normalized = status.trim().toLowerCase()
  return normalized === "cancelled" || normalized === "canceled" || normalized === "completed"
}

function sepaDetail(status: string, lastError: string | null | undefined): string | null {
  const normalized = status.trim().toLowerCase()
  if (normalized === "pending_mandate") return "Mandat en attente"
  const error = lastError ? shorten(lastError) : ""
  if (error) return error
  if (normalized === "failed") return "Prélèvement à reprendre"
  return null
}

function rcEcheanceDetail(periodicite: RcFabPeriodicity): string {
  if (periodicite === "mensuel") return "Échéance mensuelle"
  if (periodicite === "semestriel") return "Échéance semestrielle"
  if (periodicite === "annuel") return "Échéance annuelle"
  return "Échéance trimestrielle"
}

function ficheHref(userId: string | null, hash: string): string {
  const id = userId?.trim() ?? ""
  if (!id) return "/gestion#contrats-plateforme"
  return `/gestion/clients/${id}${hash}`
}

/**
 * Prochains encaissements encore dans le futur : prochain prélèvement décennale,
 * et prochaine échéance RC Fabriquant (fin de la période déjà payée).
 * Les échéances déjà dépassées restent dans « Factures en retard ».
 */
export function selectPaiementsAVenir(
  input: {
    sepaSubscriptions?: readonly PaiementAVenirSepa[]
    insuranceContracts?: readonly PaiementAVenirContract[]
    now?: Date
    horizonDays?: number
  }
): PaiementsAVenirPayload {
  const now = input.now ?? new Date()
  const horizonDays =
    typeof input.horizonDays === "number" && Number.isFinite(input.horizonDays) && input.horizonDays > 0
      ? Math.round(input.horizonDays)
      : PAIEMENTS_A_VENIR_HORIZON_DAYS
  const nowMs = now.getTime()
  const untilMs = nowMs + horizonDays * DAY_MS
  const rows: PaiementAVenir[] = []

  for (const subscription of input.sepaSubscriptions ?? []) {
    if (sepaIsClosed(subscription.status)) continue
    const dueDate = toIso(subscription.nextSepaDue)
    if (!dueDate || !inComingWindow(dueDate, nowMs, untilMs)) continue
    const amount = montantEcheanceSepa(subscription.primeAnnuelle, subscription.periodicite)
    if (!(amount > 0)) continue
    const periodicite = periodicitePrelevementAVenir(subscription.periodicite)
    const userId = subscription.userId.trim()
    rows.push({
      id: `sepa:${subscription.id}`,
      source: "sepa",
      userId: userId || null,
      clientLabel: clientLabelFrom(subscription.user, ""),
      label: periodicite === "mensuel" ? "Prélèvement mensuel" : "Prélèvement trimestriel",
      amount,
      dueDate,
      detail: sepaDetail(subscription.status, subscription.lastError),
      href: ficheHref(userId, "#echeances-client"),
    })
  }

  for (const contract of input.insuranceContracts ?? []) {
    if (!insuranceProductAllowsActiveInstallmentPayments(contract.productType)) continue
    if (contract.status !== "active" || !toIso(contract.paidAt)) continue
    const dueDate = toIso(contract.validUntil)
    if (!dueDate || !inComingWindow(dueDate, nowMs, untilMs)) continue
    const config = readRcFabDossierConfig(contract.exclusionsJson, contract.premium, contract.contractNumber)
    const amount = config.montantParEcheanceTtc
    if (!(amount > 0)) continue
    const userId = contract.userId?.trim() || null
    const reference = contract.contractNumber.trim() || "RC"
    rows.push({
      id: `rc:${contract.id}`,
      source: "rc_fabriquant",
      userId,
      clientLabel: clientLabelFrom(contract.user, contract.clientName),
      label: `RC Fabriquant · ${reference}`,
      amount,
      dueDate,
      detail: rcEcheanceDetail(config.periodicite),
      href: ficheHref(userId, ""),
    })
  }

  rows.sort(
    (left, right) =>
      left.dueDate.localeCompare(right.dueDate) ||
      left.clientLabel.localeCompare(right.clientLabel, "fr") ||
      left.label.localeCompare(right.label, "fr")
  )

  return {
    horizonDays,
    rows: rows.slice(0, PAIEMENTS_A_VENIR_CAP),
  }
}
