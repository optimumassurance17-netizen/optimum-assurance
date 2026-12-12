export function companySiren(value: unknown): string | null {
  const digits = typeof value === "string" ? value.trim().replace(/[\s.-]/g, "") : ""
  return /^(?:\d{9}|\d{14})$/.test(digits) && !/^0+$/.test(digits) ? digits.slice(0, 9) : null
}

type CoveragePeriod = { start: string | null; end: string | null }

export function coverageOverlaps(a: CoveragePeriod, b: CoveragePeriod): boolean {
  return (!a.end || !b.start || a.end >= b.start) && (!b.end || !a.start || b.end >= a.start)
}

export const decennaleCompanyAction = "/contact#sujet"
