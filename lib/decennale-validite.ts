import { calendarDateInParis, frenchOrIsoToIso, isoToFrenchDate } from "@/lib/decennale-reprise-passe"

/**
 * La décennale court jusqu'au 31 décembre de l'année de prise d'effet,
 * puis se reconduit du 1er janvier au 31 décembre.
 * Une fin « un an jour pour jour » n'est pas l'échéance du contrat.
 */

export function periodeDecennale(now = new Date()): {
  dateEffet: string
  dateEffetIso: string
  dateEcheance: string
  dateEcheanceIso: string
} {
  const dateEffetIso = calendarDateInParis(now)
  const dateEcheanceIso = `${dateEffetIso.slice(0, 4)}-12-31`
  return {
    dateEffetIso,
    dateEcheanceIso,
    dateEffet: isoToFrenchDate(dateEffetIso),
    dateEcheance: isoToFrenchDate(dateEcheanceIso),
  }
}

/** Fin de validité : 31 décembre 23 h 59, heure de Paris. */
export function finValiditeDecennale(now = new Date()): Date {
  return new Date(`${periodeDecennale(now).dateEcheanceIso}T22:59:59.999Z`)
}

function asIso(value: string | null | undefined): string | null {
  const trimmed = (value || "").trim()
  if (!trimmed) return null
  const stamp = /^(\d{4}-\d{2}-\d{2})/.exec(trimmed)
  if (stamp) return frenchOrIsoToIso(stamp[1])
  const short = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(trimmed)
  if (short) {
    return frenchOrIsoToIso(`${short[1].padStart(2, "0")}/${short[2].padStart(2, "0")}/${short[3]}`)
  }
  return frenchOrIsoToIso(trimmed)
}

export function afficherValiditeDecennale(input: {
  dateEffet?: string | null
  dateEcheance?: string | null
  reprisePasse?: boolean
  dateReprisePasse?: string | null
}): { dateEffet: string; dateEcheance: string; reprise: string | null } {
  const repriseIso = input.reprisePasse ? asIso(input.dateReprisePasse) : null
  const effetIso = asIso(input.dateEffet)
  const startIso = repriseIso || effetIso
  let endIso = asIso(input.dateEcheance)
  if (startIso) {
    const decembre = `${startIso.slice(0, 4)}-12-31`
    if (!endIso || endIso <= startIso || endIso.slice(5) !== "12-31") {
      endIso = decembre
    }
  }
  return {
    dateEffet: startIso ? isoToFrenchDate(startIso) : input.dateEffet?.trim() || "—",
    dateEcheance: endIso ? isoToFrenchDate(endIso) : input.dateEcheance?.trim() || "—",
    reprise: repriseIso ? isoToFrenchDate(repriseIso) : null,
  }
}

/** null si la date de fin est illisible. Le 31 décembre reste inclus. */
export function validiteDecennaleEnCours(
  input: {
    dateEffet?: string | null
    dateEcheance?: string | null
    reprisePasse?: boolean
    dateReprisePasse?: string | null
  },
  now = new Date()
): boolean | null {
  const end = frenchOrIsoToIso(afficherValiditeDecennale(input).dateEcheance)
  if (!end) return null
  return calendarDateInParis(now) <= end
}
