import { ACTIVITES_SUR_ETUDE } from "@/lib/activites-sur-etude"

const contenus = {
  deratisation: {
    slug: "deratisation",
    titre: "Assurance dératisation : étude décennale",
    description: "Vous intervenez contre les rats et les souris ? Demandez une étude d’assurance pour votre activité de dératisation selon vos interventions.",
    introduction: "La dératisation consiste à lutter contre les rats et les souris. Lors de l’étude, distinguez les interventions ponctuelles, les contrats de suivi et les éventuels travaux sur le bâtiment, comme l’obturation de points d’entrée.",
    declaration: "Précisez les lieux d’intervention, les procédés employés et les travaux que vous réalisez vous-même ou faites sous-traiter. Si vous exercez aussi en désinsectisation, déclarez les deux activités dans le même formulaire.",
    question: "La dératisation relève-t-elle toujours de la garantie décennale ?",
    reponse: "Non. Une prestation de lutte contre les rongeurs ne relève pas automatiquement de la décennale. L’étude permet de distinguer les prestations courantes des travaux susceptibles d’engager la responsabilité décennale.",
  },
  desinsectisation: {
    slug: "desinsectisation",
    titre: "Assurance désinsectisation : étude décennale",
    description: "Punaises de lit, cafards ou guêpes : demandez une étude d’assurance pour votre activité de désinsectisation et les méthodes employées.",
    introduction: "L’étude concerne les professionnels qui interviennent contre les punaises de lit, cafards, mites, fourmis, guêpes, frelons, poissons d’argent ou anthrènes.",
    declaration: "Indiquez les insectes visés, les locaux traités et les méthodes utilisées, par exemple la pulvérisation chimique, la vapeur ou la cryogénie. Précisez si la mission inclut d’autres travaux que le traitement des locaux.",
    question: "Le traitement de punaises de lit est-il automatiquement couvert en décennale ?",
    reponse: "Non. Le traitement d’une infestation ne relève pas automatiquement de la décennale. La nature des travaux et les responsabilités engagées déterminent les garanties à examiner.",
  },
  "traitement-bois": {
    slug: "traitement-des-bois",
    titre: "Assurance décennale : traitement des bois et termites",
    description: "Vous traitez le bois contre les termites et autres insectes xylophages ? Demandez une étude selon les ouvrages et les techniques utilisés.",
    introduction: "Le traitement préventif ou curatif des bois contre les termites et autres insectes xylophages peut concerner la charpente, les planchers ou d’autres éléments en bois. Décrivez le support, le nuisible ciblé et la technique effectivement utilisée.",
    declaration: "Précisez si vous intervenez par pulvérisation, injection ou un autre procédé. Signalez séparément toute réparation ou reprise d’un élément porteur : traiter une charpente et en remplacer une partie ne sont pas la même intervention.",
    question: "Traitement des bois et injection anti-termites : quelle activité déclarer ?",
    reponse: "Choisissez l’intitulé exact s’il correspond au travail proposé dans le catalogue. Si le chantier combine plusieurs techniques ou si le périmètre est incertain, utilisez l’étude pour décrire les interventions. La page ne remplace pas les activités ni les garanties inscrites au contrat.",
  },
} as const satisfies Record<(typeof ACTIVITES_SUR_ETUDE)[number]["id"], {
  slug: string
  titre: string
  description: string
  introduction: string
  declaration: string
  question: string
  reponse: string
}>

export const ACTIVITES_SUR_ETUDE_SEO = ACTIVITES_SUR_ETUDE.map((activite) => {
  const contenu = contenus[activite.id]
  return {
    ...activite,
    ...contenu,
    path: `/assurance-decennale/${contenu.slug}`,
    etudePath: `/etude/domaine?activite=${activite.id}`,
  }
})
