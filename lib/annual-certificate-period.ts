import { calendarDateInParis, isoToFrenchDate } from "@/lib/decennale-reprise-passe"

export type AnnualCertificatePeriod = { year: number; start: string; end: string }

export function nextCertificateYear(now = new Date()) {
  return Number(calendarDateInParis(now).slice(0, 4)) + 1
}

export function annualCertificatePeriod(year: number): AnnualCertificatePeriod {
  return { year, start: `${year}-01-01`, end: `${year}-12-31` }
}

/** Le modèle décennale Optimum a une échéance au 31 décembre. Un contrat atypique est à vérifier. */
export function renewalPeriodError(input: {
  period: AnnualCertificatePeriod
  contractStart: string | null
  contractEnd: string | null
  now: Date
}): string | null {
  const { period, contractStart, contractEnd, now } = input
  const today = calendarDateInParis(now)
  const maxYear = nextCertificateYear(now)
  if (!Number.isInteger(period.year) || period.year < maxYear - 1 || period.year > maxYear) {
    return "Sélectionnez l’année en cours ou l’année suivante."
  }
  const expected = annualCertificatePeriod(period.year)
  if (period.start !== expected.start || period.end !== expected.end) {
    return `La période annuelle du contrat doit aller du 1er janvier au 31 décembre ${period.year}.`
  }
  if (!contractStart || !contractEnd || contractStart >= expected.start || contractEnd < contractStart ||
      !contractEnd.endsWith("-12-31") || contractEnd < `${period.year - 1}-12-31`) {
    return "Dates contractuelles non compatibles avec cette reconduction annuelle : vérifiez la police en vigueur."
  }
  if (today < `${period.year - 1}-12-01`) return "La génération pour l’année suivante ouvre le 1er décembre."
  return null
}

export function annualRenewalSnapshot(
  contract: Record<string, unknown>, period: AnnualCertificatePeriod, contractNumber: string, now: Date,
): Record<string, unknown> {
  const snapshot = { ...contract }
  for (const key of ["reprisePasse", "dateReprisePasse", "verificationUrl", "verificationQrDataUri", "localSignedPdfBase64", "fallbackPdfBase64"]) {
    delete snapshot[key]
  }
  return {
    ...snapshot,
    contractNumero: contractNumber,
    dateEffet: isoToFrenchDate(period.start), dateEffetIso: period.start,
    dateEcheance: isoToFrenchDate(period.end), dateEcheanceIso: period.end,
    dateEmission: isoToFrenchDate(calendarDateInParis(now)),
  }
}
