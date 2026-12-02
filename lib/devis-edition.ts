import { formatDoConstructionCostActivity } from "@/lib/do-attestation-facts"

const EDITABLE_TYPES = new Set(["contrat", "avenant", "devis", "devis_do"])

const TEXT_KEYS = new Set([
  "motifAvenant",
  "dateEffet",
  "dateEcheance",
  "raisonSociale",
  "siret",
  "adresse",
  "codePostal",
  "ville",
  "email",
  "telephone",
  "representantLegal",
  "civilite",
  "modePaiement",
  "periodicitePrelevement",
  "adresseOperation",
  "projectAddress",
  "adresseConstruction",
  "typeConstruction",
  "destination",
])

const MONEY_KEYS = new Set([
  "chiffreAffaires",
  "primeAnnuelle",
  "primeMensuelle",
  "primeTrimestrielle",
  "fraisGestionPrelevement",
  "franchise",
  "plafond",
  "coutConstruction",
  "montantGaranties",
  "fraisGestion",
  "fraisCourtage",
])

const LOCKED_CONTRACT_STATUSES = new Set(["valide", "suspendu", "active"])
const CLIENT_QUOTE_TYPES = new Set(["devis", "devis_do"])
const PER_DOCUMENT_EDITION_TYPES = new Set(["devis", "devis_do", "contrat"])
const COST_ACTIVITY_LINE = /co[uû]t\s+construction\s*:/i

/** Journal : l'autorisation de modification d'un devis, pas de toute la fiche. */
export const DOCUMENT_DEVIS_EDITION_ACTION = "document_devis_edition_updated"

export function isGestionEditableDocumentType(type: string): boolean {
  return EDITABLE_TYPES.has(type)
}

/** Devis, devis DO et contrat : l'autorisation se décide document par document. */
export function isPerDocumentDevisEditionType(type: string): boolean {
  return PER_DOCUMENT_EDITION_TYPES.has(type)
}

export function parseDocumentDevisEditionDecision(details: string | null | undefined): boolean | null {
  if (!details?.trim()) return null
  try {
    const parsed = JSON.parse(details) as { allowDevisEdition?: unknown }
    return typeof parsed.allowDevisEdition === "boolean" ? parsed.allowDevisEdition : null
  } catch {
    return null
  }
}

/** Le dernier journal de ce devis l'emporte. Sinon, l'ancienne autorisation de fiche reste. */
export function resolveDocumentDevisEdition(input: {
  documentDecision: boolean | null
  clientWide: boolean
}): boolean {
  return describeDocumentDevisEdition(input).allowed
}

export type DocumentDevisEditionSource = "document" | "fiche" | "aucune"

/** Distingue un devis réglé un par un d'un devis seulement ouvert par la règle générale. */
export function describeDocumentDevisEdition(input: {
  documentDecision: boolean | null
  clientWide: boolean
}): { allowed: boolean; source: DocumentDevisEditionSource } {
  if (typeof input.documentDecision === "boolean") {
    return { allowed: input.documentDecision, source: "document" }
  }
  if (input.clientWide) return { allowed: true, source: "fiche" }
  return { allowed: false, source: "aucune" }
}

/** Le journal nomme le devis et dit s'il a été ouvert ou fermé. */
export function documentDevisEditionActivityLabel(details: string | null | undefined): string {
  const fallback = "Autorisation de devis mise à jour"
  if (!details?.trim()) return fallback
  try {
    const parsed = JSON.parse(details) as { allowDevisEdition?: unknown; numero?: unknown }
    const numero = typeof parsed.numero === "string" ? parsed.numero.trim() : ""
    const target = numero ? `le devis ${numero}` : "un devis"
    if (parsed.allowDevisEdition === true) return `Modification autorisée pour ${target}`
    if (parsed.allowDevisEdition === false) return `Autorisation retirée pour ${target}`
  } catch {
    return fallback
  }
  return fallback
}

export function collectDocumentDevisEditionDecisions(
  logs: { targetId: string | null; details: string | null; createdAt?: Date | string }[]
): Map<string, boolean> {
  const sorted = [...logs].sort((left, right) => {
    const leftTime = left.createdAt ? new Date(left.createdAt).getTime() : 0
    const rightTime = right.createdAt ? new Date(right.createdAt).getTime() : 0
    return rightTime - leftTime
  })
  const decisions = new Map<string, boolean>()
  for (const log of sorted) {
    if (!log.targetId || decisions.has(log.targetId)) continue
    const decision = parseDocumentDevisEditionDecision(log.details)
    if (decision != null) decisions.set(log.targetId, decision)
  }
  return decisions
}

function asMoney(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value
  if (typeof value !== "string") return undefined
  const trimmed = value.trim()
  if (!trimmed) return undefined
  const parsed = Number(trimmed.replace(/\s/g, "").replace(",", "."))
  return Number.isFinite(parsed) ? parsed : undefined
}

function asActivities(value: unknown): string[] | undefined {
  if (Array.isArray(value)) {
    return value
      .filter((item): item is string => typeof item === "string")
      .map((item) => item.trim())
      .filter(Boolean)
  }
  if (typeof value !== "string") return undefined
  return value
    .split(/[,\n;]/)
    .map((item) => item.trim())
    .filter(Boolean)
}

/** Champs qu'un administrateur peut écrire sur un devis, un contrat ou un avenant. */
export function filterGestionDocumentPatch(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== "object" || Array.isArray(input)) return {}
  const source = input as Record<string, unknown>
  const patch: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(source)) {
    if (value == null) continue
    if (key === "activites") {
      const activities = asActivities(value)
      if (activities) patch.activites = activities
      continue
    }
    if (MONEY_KEYS.has(key)) {
      const amount = asMoney(value)
      if (amount !== undefined) patch[key] = amount
      continue
    }
    if (TEXT_KEYS.has(key) && typeof value === "string") {
      patch[key] = value.trim()
    }
  }
  return patch
}

/**
 * Un devis DO enregistré depuis la fiche garde la même adresse de construction
 * et le même montant de garantie sur le document imprimé.
 */
export function alignDoDevisStoredData(
  type: string,
  merged: Record<string, unknown>,
  patch: Record<string, unknown>
): Record<string, unknown> {
  if (type !== "devis_do") return merged
  const next = { ...merged }
  if ("adresseOperation" in patch) {
    const address = typeof patch.adresseOperation === "string" ? patch.adresseOperation.trim() : ""
    next.adresseOperation = address
    next.projectAddress = address
    next.adresseConstruction = address
  }
  if (typeof patch.coutConstruction === "number" && Number.isFinite(patch.coutConstruction)) {
    next.coutConstruction = patch.coutConstruction
    const activities = Array.isArray(next.activites)
      ? next.activites.filter((item): item is string => typeof item === "string")
      : []
    next.activites = [
      ...activities.filter((item) => !COST_ACTIVITY_LINE.test(item)),
      formatDoConstructionCostActivity(patch.coutConstruction),
    ]
  }
  return next
}

/** La couverture d'un contrat déjà en vigueur ne bouge que si ce document est autorisé. */
export function isContractCoverageLocked(
  type: string,
  status: string | null | undefined,
  allowDevisEdition: boolean
): boolean {
  if (allowDevisEdition) return false
  if (type !== "contrat") return false
  return LOCKED_CONTRACT_STATUSES.has((status || "").trim().toLowerCase())
}

/** Un devis dommage ouvrage ne se modifie dans l'espace client que s'il est autorisé. Un devis décennale reste ouvert. */
export function isClientQuoteEditionLocked(type: string, allowDevisEdition: boolean): boolean {
  if (allowDevisEdition) return false
  if (type === "devis") return false
  return CLIENT_QUOTE_TYPES.has(type)
}

/** Le devis conserve l'identité imprimée. Elle ne remplace pas la fiche ni l'email de connexion. */
export function quoteKeepsOwnIdentity(type: string): boolean {
  return CLIENT_QUOTE_TYPES.has(type)
}

/** Seuls le contrat et l'avenant recopient l'identité sur le compte. */
export function documentSyncsAccountIdentity(type: string): boolean {
  return type === "contrat" || type === "avenant"
}

/**
 * La fiche reste la source affichée d'un contrat ou d'une attestation.
 * Un devis affiche les coordonnées enregistrées sur le document.
 */
export function overlayAccountIdentityOnDocument<T extends Record<string, unknown>>(
  type: string,
  data: T,
  account: { raisonSociale?: string | null; email?: string | null } | null | undefined
): T {
  if (!account || quoteKeepsOwnIdentity(type)) return data
  return {
    ...data,
    raisonSociale: account.raisonSociale ?? data.raisonSociale,
    email: account.email ?? data.email,
  }
}
