/** Plancher du plafond de la RC décennale, par sinistre. Au-delà, le plafond suit 2× le CA. */
export const PLAFOND_DECENNALE_MINIMUM_EUR = 3_000_000
export const PLAFOND_RC_PRO_EUR = 3_000_000
export const PLAFOND_BIENNALE_EUR = 1_000_000
const MULTIPLE_PLAFOND_DECENNALE = 2

export function plafondDecennaleDepuisCa(chiffreAffaires: number): number {
  const ca = Number.isFinite(chiffreAffaires) ? Math.max(0, Math.round(chiffreAffaires)) : 0
  return Math.max(PLAFOND_DECENNALE_MINIMUM_EUR, ca * MULTIPLE_PLAFOND_DECENNALE)
}

/** Espace normal, pas l'espace fine de toLocaleString : Helvetica l'imprime comme une barre. */
export function formatEurosGroupes(amount: number): string {
  const grouped = Math.round(amount).toString().replace(/\B(?=(\d{3})+(?!\d))/g, " ")
  return `${grouped} €`
}

function montantEuros(amount: number): string {
  return formatEurosGroupes(amount)
}

/** Activité du devis dont le périmètre est exactement la liste transmise par le client. */
export const ACTIVITE_ELECTRICITE_INDUSTRIELLE = "Électricité industrielle"

/** Ouvrages que le client a demandé de garantir, et seulement ceux-là. */
export const GARANTIES_ELECTRICITE_INDUSTRIELLE = [
  "Structure et fixations d'un écran de projection cintré",
  "Supports et accroches des vidéoprojecteurs",
  "Rails d'éclairage scénographique",
  "Rubans LED et leurs alimentations intégrés au bâtiment, avec leurs supports",
  "Câblages fixes et raccordements permanents",
] as const

/** Travaux que le client a exclus de cette garantie. */
export const EXCLUSIONS_ELECTRICITE_INDUSTRIELLE = [
  "Matériels audiovisuels dissociables",
  "Informatique",
  "Contenus",
  "Programmation",
  "Mise en service",
  "Maintenance",
] as const

function textes(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim())
    .filter((item) => item.length > 0)
}

/** Traitement curatif nommé, à faire figurer sur l'attestation avec les lots déclarés. */
export const ACTIVITE_CHAMPIGNONS_LIGNIVORES =
  "Traitement curatif des champignons lignivores et de la mérule"

/** Limites propres à ce traitement. Le plafond du contrat reste la garantie forte. */
export const EXCLUSIONS_CHAMPIGNONS_LIGNIVORES = [
  "Réapparition due à une humidité dont la cause n'a pas été supprimée : fuite, remontée d'eau ou défaut de ventilation",
  "Diagnostic, étude ou surveillance sans exécution du traitement",
  "Biens meubles, contenus et mobiliers",
  "Reconstruction générale de l'ouvrage ou remplacement de l'ensemble de la charpente",
  "Désamiantage et retrait de peintures au plomb",
  "Traitement des termites et injection insecticide dans le sol, s'ils ne sont pas déclarés à part",
  "Produits biocides non autorisés ou appliqués hors homologation",
  "Propagation hors du bâtiment faisant l'objet du marché",
  "Contrôles et entretiens périodiques après la réception du traitement",
  "Pieux, micropieux et fondations spéciales",
] as const

export const MENTION_GARANTIE_FORTE_CHAMPIGNONS =
  "Le traitement curatif des champignons lignivores et de la mérule est couvert dans ce plafond, sans sous-plafond réduit."

export function mentionGarantieForteDecennale(data: { activites?: unknown }): string | null {
  const activites = textes(data.activites)
  const concerne = activites.some(
    (activite) => activite.localeCompare(ACTIVITE_CHAMPIGNONS_LIGNIVORES, "fr", { sensitivity: "base" }) === 0
  )
  return concerne ? MENTION_GARANTIE_FORTE_CHAMPIGNONS : null
}

export function ouvragesGarantisDecennale(data: {
  activites?: unknown
  garantiesListees?: unknown
}): string[] {
  const explicites = textes(data.garantiesListees)
  if (explicites.length > 0) return explicites
  const activites = textes(data.activites)
  const concerne = activites.some((activite) =>
    activite.localeCompare(ACTIVITE_ELECTRICITE_INDUSTRIELLE, "fr", { sensitivity: "base" }) === 0
  )
  return concerne ? [...GARANTIES_ELECTRICITE_INDUSTRIELLE] : []
}

export const garantiesDecennale = [
  {
    nom: "RC Décennale obligatoire",
    description: "Dommages affectant la solidité de l'ouvrage pendant 10 ans après réception.",
    franchise: "1 000 €",
    plafond: montantEuros(PLAFOND_DECENNALE_MINIMUM_EUR),
  },
  {
    nom: "RC Professionnelle",
    description: "Dommages corporels, matériels et immatériels causés aux tiers pendant les travaux.",
    franchise: "1 000 €",
    plafond: montantEuros(PLAFOND_RC_PRO_EUR),
  },
  {
    nom: "Bon fonctionnement (biennale)",
    description: "Équipements dissociables — réparation ou remplacement sous 2 ans.",
    franchise: "1 000 €",
    plafond: montantEuros(PLAFOND_BIENNALE_EUR),
  },
  {
    nom: "Protection juridique",
    description: "Défense/recours et assistance juridique selon les conditions contractuelles applicables.",
    franchise: "—",
    plafond: "Selon conditions contractuelles",
  },
] as const

export const metiersBtp = [
  { label: "Plombier", icon: "🔧", href: "/assurance-decennale/plombier" },
  { label: "Électricien", icon: "⚡", href: "/assurance-decennale/electricien" },
  { label: "Peintre", icon: "🎨", href: "/assurance-decennale/peintre" },
  { label: "Carreleur", icon: "🧱", href: "/assurance-decennale/carreleur" },
  { label: "Maçon", icon: "🏗️", href: "/assurance-decennale/macon" },
  { label: "Couvreur", icon: "🏠", href: "/assurance-decennale/couvreur" },
  { label: "Menuisier", icon: "🪚", href: "/assurance-decennale/menuisier" },
  { label: "Charpentier", icon: "🪵", href: "/assurance-decennale/charpentier" },
  { label: "Étanchéité", icon: "💧", href: "/assurance-decennale/etancheite" },
  { label: "Terrassement", icon: "🚜", href: "/assurance-decennale/terrassement" },
  { label: "Architecte", icon: "📐", href: "/assurance-decennale/architecte" },
  { label: "Maître d'œuvre", icon: "📝", href: "/assurance-decennale/maitre-d-oeuvre" },
] as const

export const faqDevis = [
  {
    q: "Quels métiers sont couverts ?",
    r: "Plomberie, électricité, peinture, maçonnerie, couverture, charpente, carrelage, menuiserie, terrassement, BET… Plus de 100 activités du BTP. Utilisez notre formulaire pour vérifier si votre activité est éligible.",
  },
  {
    q: "Puis-je assurer plusieurs activités ?",
    r: "Oui. Vous pouvez sélectionner jusqu'à 8 activités dans un même devis. La prime est calculée selon votre chiffre d'affaires global et les activités déclarées.",
  },
  {
    q: "Quels documents pour souscrire ?",
    r: "Facture vierge, extrait KBis, pièce d'identité du représentant légal. Pour les sociétés résiliées : relevé de sinistralité. Pour la reprise du passé : attestation de non sinistralité.",
  },
  {
    q: "Combien de temps pour l'attestation ?",
    r: "Après validation du paiement, contrôle du dossier et acceptation du risque. Votre attestation est ensuite disponible dans l'espace client avec un QR code de vérification.",
  },
] as const
