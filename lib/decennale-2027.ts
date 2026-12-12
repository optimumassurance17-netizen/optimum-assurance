import { calendarDateInParis, frenchOrIsoToIso } from "@/lib/decennale-reprise-passe"
import type { ClientEcheance } from "@/lib/client-echeances"

export const ANNUAL_YEAR = 2027
export const ANNUAL_START = "2027-01-01"
export const ANNUAL_END = "2027-12-31"

export function annualDispatchOpen(now: Date) {
  const day = calendarDateInParis(now)
  return day >= "2026-12-15" && day <= ANNUAL_END
}

export function annualDate(value: unknown): string | null {
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? calendarDateInParis(value) : null
  const iso = typeof value === "string" ? frenchOrIsoToIso(value) : null
  if (!iso) return null
  const parsed = new Date(`${iso}T12:00:00Z`)
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === iso ? iso : null
}

export function annualCoverage(start: string | null, end: string | null): "confirmed" | "confirmable" | "blocked" {
  if (!start || !end || start > end) return "blocked"
  if (start <= ANNUAL_START && end >= ANNUAL_END) return "confirmed"
  if (start <= "2026-12-31" && end === "2026-12-31") return "confirmable"
  return "blocked"
}

/** Une ligne « payée » sans pointage confirmé et horodaté ne suffit pas. */
export function annualInstallmentsUpToDate(rows: ClientEcheance[], now: Date) {
  const installments = rows.filter((row) => row.kind === "decennale")
  const today = calendarDateInParis(now)
  const withDates = installments.map((row) => ({ row, date: row.dueDate ? annualDate(new Date(row.dueDate)) : null }))
  const due = withDates.filter(({ date }) => !date || date <= today)
  return due.length > 0 && due.every(({ date, row }) => date && row.paid && row.paidAt &&
    Date.parse(row.paidAt) <= now.getTime() && !row.unverifiedCardPointage && !row.pointageAnnule)
}

export function annualSnapshot(data: Record<string, unknown>, now: Date) {
  const original = { ...data }
  for (const key of ["reprisePasse", "dateReprisePasse", "verificationUrl", "verificationQrDataUri"]) {
    delete original[key]
  }
  return {
    ...original,
    dateEffet: "01/01/2027", dateEffetIso: ANNUAL_START,
    dateEcheance: "31/12/2027", dateEcheanceIso: ANNUAL_END,
    dateEmission: calendarDateInParis(now).split("-").reverse().join("/"),
  }
}
