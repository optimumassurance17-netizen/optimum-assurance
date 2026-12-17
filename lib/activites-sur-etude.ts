// Activités déclarables pour une étude personnalisée, hors tarification automatique.
export const ACTIVITES_SUR_ETUDE = [
  { id: "deratisation", label: "Dératisation", exemples: "Rats et souris" },
  { id: "desinsectisation", label: "Désinsectisation", exemples: "Punaises de lit, cafards, mites, fourmis, guêpes, frelons, poissons d’argent et anthrènes" },
  { id: "traitement-bois", label: "Traitement des bois", exemples: "Termites et autres insectes xylophages" },
] as const

export const METHODES_NUISIBLES_SUR_ETUDE = ["Pulvérisation chimique", "Vapeur", "Cryogénie"] as const

// Un seul taux sur le CA annuel déclaré, même si plusieurs activités sont cochées.
export const TAUX_ACTIVITES_SUR_ETUDE = 0.023
export const TAUX_ACTIVITES_SUR_ETUDE_LIBELLE = new Intl.NumberFormat("fr-FR", {
  style: "percent",
  maximumFractionDigits: 1,
}).format(TAUX_ACTIVITES_SUR_ETUDE)
