/**
 * Tarification indicative - Assurance dommage ouvrage
 * Prix approximatifs selon le coût de construction.
 * Prix définitif à la fin de l'étude sous 24h.
 * Toute la tarification fournie est réduite de 30 % : paliers, taux au-delà de 500 000 €, TRC et RCMO.
 * Remise web : 5 % sur la part DO, appliquée après cette baisse.
 * Option TRC fournie : +0,4 % du montant du chantier, soit 0,28 % après baisse.
 * Option RCMO fournie : +0,2 % du montant du chantier, soit 0,14 % après baisse.
 */

/** Franchise dommage ouvrage : aucune (garantie obligatoire — pas de retenue sur sinistre) */
export const FRANCHISE_DOMMAGE_OUVRAGE_EUR = 0

export interface TarifDommageOuvrageResult {
  primeAnnuelle: number
  tranche: string
  isEstimation: true
  remiseWeb?: number
  supplementTrc?: number
  supplementRcmo?: number
}

/** Paliers fournis, avant la baisse de 30 %. */
const PALIERS_FOURNIS = [
  { min: 0, max: 100_000, prix: 1900 },
  { min: 100_000, max: 150_000, prix: 2700 },
  { min: 150_000, max: 250_000, prix: 3200 },
  { min: 250_000, max: 500_000, prix: 4200 },
] as const

const BAISSE_TARIF_DO = 0.3
const TAUX_FOURNI_AU_DELA_500K = 0.017
const TAUX_TRC_FOURNI = 0.004
const TAUX_RCMO_FOURNI = 0.002

function appliquerBaisse(valeur: number): number {
  return valeur * (1 - BAISSE_TARIF_DO)
}

function libelleTaux(taux: number): string {
  return `${(taux * 100).toLocaleString("fr-FR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })} %`
}

const TRANCHES: { min: number; max: number; prix: number }[] = PALIERS_FOURNIS.map((palier) => ({
  min: palier.min,
  max: palier.max,
  prix: Math.round(appliquerBaisse(palier.prix)),
}))

const TAUX_AU_DELA_500K = appliquerBaisse(TAUX_FOURNI_AU_DELA_500K) // 1,19 %
const REMISE_WEB_DO = 0.05 // 5% sur la part DO
const TAUX_TRC = appliquerBaisse(TAUX_TRC_FOURNI) // 0,28 % du montant du chantier
const TAUX_RCMO = appliquerBaisse(TAUX_RCMO_FOURNI) // 0,14 % du montant du chantier

export const LIBELLE_TAUX_TRC = libelleTaux(TAUX_TRC)
export const LIBELLE_TAUX_RCMO = libelleTaux(TAUX_RCMO)

export function calculerTarifDommageOuvrage(
  coutConstruction: number,
  options?: { garanties?: string[] }
): TarifDommageOuvrageResult | null {
  if (coutConstruction <= 0) return null

  const cout = Math.round(coutConstruction)
  const garanties = options?.garanties ?? []
  const avecTrc = garanties.includes("trc")
  const avecRcmo = garanties.includes("rcmo")

  let prime: number | undefined
  let tranche: string | undefined

  for (const t of TRANCHES) {
    if (cout >= t.min && cout < t.max) {
      prime = t.prix
      tranche = `${(t.min / 1000).toFixed(0)} k€ à ${(t.max / 1000).toFixed(0)} k€`
      break
    }
  }

  // Au-delà de 500 000 € : 1,19 % (1,7 % fourni, moins 30 %)
  if (prime === undefined && cout >= 500_000) {
    prime = Math.round(cout * TAUX_AU_DELA_500K)
    tranche = `> 500 k€ (${libelleTaux(TAUX_AU_DELA_500K)})`
  }

  if (prime === undefined || tranche === undefined) return null

  // Remise web 5 % sur la part DO
  const remiseWeb = Math.round(prime * REMISE_WEB_DO)
  prime -= remiseWeb

  let supplementTrc = 0
  let supplementRcmo = 0
  if (avecTrc) {
    supplementTrc = Math.round(cout * TAUX_TRC)
    prime += supplementTrc
  }
  if (avecRcmo) {
    supplementRcmo = Math.round(cout * TAUX_RCMO)
    prime += supplementRcmo
  }

  return {
    primeAnnuelle: prime,
    tranche,
    isEstimation: true,
    ...(remiseWeb > 0 && { remiseWeb }),
    ...(supplementTrc > 0 && { supplementTrc }),
    ...(supplementRcmo > 0 && { supplementRcmo }),
  }
}
