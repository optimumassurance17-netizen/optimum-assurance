/**
 * Ordre de souscription : la première demande, le premier devis et le premier
 * paiement restent devant. À date égale, le devis précède le contrat, le
 * paiement et l'attestation.
 */

const DOCUMENT_RANK: Record<string, number> = {
  devis: 10,
  devis_do: 10,
  devis_cp: 10,
  quote: 10,
  fic: 20,
  contrat: 30,
  conditions_particulieres: 30,
  policy: 30,
  facture: 40,
  facture_decennale: 40,
  facture_do: 40,
  facture_rc: 40,
  invoice: 40,
  attestation: 50,
  attestation_nominative: 52,
  attestation_do: 50,
  attestation_rc: 50,
  attestation_non_sinistralite: 55,
  echeancier: 60,
  schedule: 60,
  avenant: 70,
}

function subscriptionTime(value: Date | string | null | undefined): number {
  if (value == null || value === "") return Number.POSITIVE_INFINITY
  const time = value instanceof Date ? value.getTime() : new Date(value).getTime()
  return Number.isFinite(time) ? time : Number.POSITIVE_INFINITY
}

function documentRank(type: string | null | undefined): number {
  if (!type) return 0
  return DOCUMENT_RANK[type] ?? 80
}

export function sortBySubscriptionOrder<
  T extends { createdAt?: Date | string | null; type?: string | null },
>(rows: readonly T[]): T[] {
  return [...rows].sort((left, right) => {
    const time = subscriptionTime(left.createdAt) - subscriptionTime(right.createdAt)
    if (time !== 0) return time
    return documentRank(left.type) - documentRank(right.type)
  })
}
