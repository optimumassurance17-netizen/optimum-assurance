import type { DevisResult } from "./tarification"

export interface DevisData {
  siret: string
  chiffreAffaires: number
  sinistres: number
  jamaisAssure: boolean
  resilieNonPaiement?: boolean
  reprisePasse?: boolean
  /** Date de création de la société (AAAA-MM-JJ) - requis si jamaisAssure, pour attestation non sinistralité */
  dateCreationSociete?: string
  activites: string[]
  /** Exclusions d'activité déclarées au contrat (hors périmètre couvert) */
  exclusionsActivites?: string[]
  /** Exclusions optimisées générées automatiquement */
  exclusionsOptimisees?: string[]
  /** Score de compétitivité des exclusions (0-100) */
  exclusionScore?: {
    restrictiveness: number
    competitiveness: number
  }
  tarif?: DevisResult
  montantIndemnisations?: number
  releveSinistraliteNom?: string
}

export interface SouscriptionData extends DevisData {
  raisonSociale: string
  adresse: string
  codePostal: string
  ville: string
  email: string
  telephone: string
  representantLegal: string
  civilite: "M" | "Mme" | "Mlle"
  /** Identifiant du devis décennale enregistré, avant signature. */
  sourceDevisId?: string
  /** Après `/api/sign/create-request` : identifiant de la demande locale. */
  signatureRequestId?: string
  /** Données contrat pour mandat / paiement (post-signature). */
  signedContractNumero?: string
  signedContractData?: Record<string, unknown>
  /** @deprecated Anciennes sessions — lire via `getSignedContract*` dans signature-session-fields */
  yousignSignatureRequestId?: string
  yousignContractNumero?: string
  yousignContractData?: Record<string, unknown>
  /** Parcours signature / récap (optionnel) */
  insuranceProduct?: "decennale" | "do"
  doProjectName?: string
  doProjectAddress?: string
}

/** Souscription plateforme — dommage ouvrage (sessionStorage → création contrat + Paiement). */
export interface DoSouscriptionInsurancePayload {
  productType: "do"
  doProjectId?: string
  /** Optionnel pour les particuliers maîtres d’ouvrage sans société. */
  siret?: string
  qualiteMaitreOuvrage?: string
  raisonSociale: string
  adresse: string
  codePostal: string
  ville: string
  email: string
  telephone: string
  representantLegal?: string
  civilite?: "M" | "Mme" | "Mlle"
  dateCreationSociete?: string
  premium: number
  projectName: string
  projectAddress: string
  constructionNature?: string
  lotsCouverts?: string[]
  operationClosCouvert?: boolean
}

export interface MandatSepaData {
  iban: string
  bic?: string
  titulaireCompte: string
  accepteMandat: boolean
}

export const STORAGE_KEYS = {
  devis: "optimum-devis",
  souscription: "optimum-souscription",
  signature: "optimum-signature",
  mandatSepa: "optimum-mandat-sepa",
  paiementOptions: "optimum-paiement-options",
  /** Contrat plateforme (Prisma) créé après souscription */
  insuranceContract: "optimum-insurance-contract",
  /** Id contrat déjà créé dans cet onglet — évite un doublon POST /contracts/create */
  insuranceContractSessionCreatedId: "optimum-insurance-contract-session-created-id",
  /** Brouillon souscription DO avant création de compte */
  doSouscription: "optimum-do-souscription",
}

export const FRAIS_GESTION_PRELEVEMENT = 60
export const FRAIS_AVENANT = 60

/** Décennale : 1er mois par carte + frais, puis prélèvements SEPA mensuels. */
export type PeriodicitePrelevement = "mensuel"
