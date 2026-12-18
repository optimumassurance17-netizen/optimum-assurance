/**
 * Types partagés — contrats plateforme (Prisma) côté client / API.
 */

export type InsuranceContractListItem = {
  id: string
  contractNumber: string
  status: string
  premium: number
  productType: string
  clientName: string
  projectName?: string | null
  projectAddress?: string | null
  doProjectId?: string | null
  createdAt: string
  paidAt: string | null
  rejectedReason: string | null
  /** Devis DO signé. Les autres produits restent payables sans cette étape. */
  quoteSigned: boolean
  signedQuoteAvailable?: boolean
  manualCoverage?: { inForce: boolean; effectiveDate: string; label: string } | null
}

/** Snapshot sessionStorage après création (parcours souscription / signature). */
export type InsuranceContractSnapshot = {
  contractId: string
  contractNumber: string
  status: string
  rejectedReason?: string | null
  /** Décennale : signature → mandat → paiement mensuel. DO / Assurance titre : virement contrat plateforme. RC Fab : virements par échéance. */
  productType?: "decennale" | "do" | "rc_fabriquant" | "assurance_titre"
}
