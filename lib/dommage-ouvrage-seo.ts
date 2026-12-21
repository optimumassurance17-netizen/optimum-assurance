export type DoSeoEntry = {
  slug: string
  nom: string
  titre: string
  activite?: string
  description: string
  avantages: string[]
  dossierPreparation: {
    titre: string
    paragraphes: string[]
    documentsRequis: string[]
  }
  faq: { q: string; r: string }[]
}

export const DO_SEO: readonly DoSeoEntry[] = [
  {
    slug: "auto-construction",
    nom: "Auto-construction",
    titre: "Assurance dommages-ouvrage en auto-construction",
    description:
      "Vous construisez votre maison et réalisez certains lots vous-même ? Préparez votre dossier dommages-ouvrage en auto-construction : coûts, lots et assurances.",
    avantages: [
      "Particuliers faisant construire pour leur compte",
      "Habitation principale, locatif ou projet destiné à la revente",
      "Formule clos et couvert selon les lots et le dossier",
      "Étude personnalisée selon les travaux et les intervenants",
    ],
    dossierPreparation: {
      titre: "Préparer un dossier DO en auto-construction",
      paragraphes: [
        "En auto-construction, le particulier est maître d’ouvrage. Indiquez quels travaux vous réalisez vous-même et quels lots sont confiés à des entreprises. Demandez à votre banque les pièces requises pour votre financement.",
        "Les lots structurels (fondations, gros œuvre, charpente, toiture, menuiseries extérieures) réalisés par des artisans doivent impérativement être accompagnés de leurs attestations d'assurance décennale valides à la date d'ouverture du chantier.",
      ],
      documentsRequis: [
        "Permis de construire accordé et déclaration d'ouverture de chantier (DROC)",
        "Étude de sol (G2 AVP ou PRO) et plans côtés du projet",
        "Attestations décennales des artisans intervenant sur les lots structurels",
        "Estimation détaillée du coût total de construction (matériaux et main-d'œuvre)",
      ],
    },
    faq: [
      {
        q: "L'auto-construction est-elle couverte par Optimum Assurance ?",
        r: "Nous étudions les dossiers de particuliers qui construisent pour leur propre compte, pour habiter, louer ou revendre. L’acceptation dépend du chantier et des justificatifs.",
      },
      {
        q: "Qu'est-ce que la formule clos et couvert en auto-construction ?",
        r: "Cette formule limite l'assurance aux lots de l'enveloppe et de la structure : terrassement, fondations, gros œuvre, charpente, couverture et menuiseries extérieures. Elle permet de réduire significativement le montant de la prime tout en protégeant les éléments les plus critiques de la maison.",
      },
      {
        q: "Que se passe-t-il en cas de revente de la maison avant 10 ans sans DO ?",
        r: "En cas de vente dans les dix ans suivant l'achèvement, le notaire mentionne obligatoirement dans l'acte authentique l'absence d'assurance dommage ouvrage. L'acquéreur peut exiger une baisse substantielle du prix de vente ou se retourner directement contre vous sur votre patrimoine personnel en cas de désordre grave.",
      },
      {
        q: "Combien coûte une assurance dommage ouvrage en auto-construction ?",
        r: "L’estimation dépend du coût de construction déclaré. Le prix définitif tient compte des travaux que vous réalisez vous-même, des lots confiés à des professionnels assurés et des justificatifs de votre projet.",
      },
    ],
  },
  {
    slug: "particulier",
    nom: "Particulier faisant construire",
    titre: "Assurance dommages-ouvrage pour une maison individuelle",
    activite: "Construction maison individuelle",
    description:
      "Vous faites construire ou agrandir votre maison ? Découvrez quand souscrire la dommages-ouvrage et quelles pièces réunir avant l’ouverture du chantier.",
    avantages: [
      "Maisons individuelles, extensions et rénovations lourdes",
      "Souscription impérative avant l'ouverture du chantier",
      "Garantie des dommages relevant de la décennale, jusqu’à 10 ans après réception",
      "Indemnisation rapide sans recherche préalable de responsabilité",
    ],
    dossierPreparation: {
      titre: "Constituer votre dossier de particulier maître d'ouvrage",
      paragraphes: [
        "Lorsque vous faites construire une maison individuelle par un maître d'œuvre, des artisans ou un architecte, l'assurance dommage ouvrage est obligatoire en vertu de la loi Spinetta (article L.242-1 du Code des assurances).",
        "Cette assurance est une protection financière directe pour votre famille : en cas de fissure structurelle, d'effondrement partiel ou d'infiltration grave, l'assureur DO préfinance les travaux de réparation, avec une offre d'indemnité due sous 90 jours, sans attendre les conclusions d'un procès entre les différents corps de métier.",
      ],
      documentsRequis: [
        "Copie de l'arrêté de permis de construire et récépissé de dépôt de la DROC",
        "Contrat de maîtrise d'œuvre ou devis descriptifs des entreprises du bâtiment",
        "Attestations d'assurance décennale en cours de validité de chaque intervenant",
        "Rapport d'étude géotechnique des sols (G2)",
      ],
    },
    faq: [
      {
        q: "Le particulier qui fait construire doit-il obligatoirement souscrire une DO ?",
        r: "Oui, avant d’ouvrir un chantier soumis à l’obligation d’assurance. Votre prêteur peut aussi vous demander une attestation selon les conditions de votre financement.",
      },
      {
        q: "Quand faut-il souscrire l'assurance dommage ouvrage ?",
        r: "La souscription doit obligatoirement avoir lieu avant l'ouverture officielle du chantier (date de la DROC). Une fois les fondations ou le gros œuvre engagés, la souscription devient beaucoup plus complexe et plus coûteuse.",
      },
      {
        q: "Y a-t-il une franchise sur la garantie dommage ouvrage pour un particulier ?",
        r: "Non. Sur la garantie obligatoire décennale préfinancée par la DO pour les logements d'habitation, la loi interdit toute franchise opposable au particulier assuré. La réparation est prise en charge à 100 % des coûts de réfection.",
      },
      {
        q: "Quelle est la durée exacte de validité du contrat DO ?",
        r: "La garantie intervient normalement après le parfait achèvement, un an après la réception, sauf cas d’intervention anticipée prévus par la loi. Elle s’achève dix ans après la réception et reste attachée au bien en cas de revente.",
      },
    ],
  },
  {
    slug: "constructeur-promoteur",
    nom: "Constructeur et promoteur",
    titre: "Assurance dommages-ouvrage pour promoteurs et constructeurs",
    description:
      "Assurance dommage ouvrage pour constructeurs et promoteurs immobiliers. Immeubles, logements collectifs, VEFA. Devis sur mesure.",
    avantages: [
      "Promoteurs immobiliers, marchands de biens et constructeurs",
      "Immeubles de logements collectifs, bureaux et opérations mixtes",
      "Conformité VEFA et transmission immédiate des attestations notariales",
      "Possibilité d'intégrer les garanties complémentaires (CNR, CCRD, RCM)",
    ],
    dossierPreparation: {
      titre: "Cadre technique et juridique pour professionnels de la construction",
      paragraphes: [
        "Pour un promoteur immobilier ou un marchand de biens vendant des immeubles à construire (VEFA) ou après achèvement, l'attestation dommage ouvrage est une condition de validité de l'acte notarié de vente.",
        "Le dossier technique doit faire l'objet d'un contrôle technique obligatoire (contrôleur technique agréé avec missions L, S, Th) et d'une étude de sol complète pour valider la tarification auprès de notre compagnie partenaire.",
      ],
      documentsRequis: [
        "Dossier de permis de construire complet et plans d'architecte",
        "Contrat de contrôle technique avec rapport initial de contrôle technique (RICT)",
        "Rapport d'étude de sol G2 AVP/PRO et étude géotechnique",
        "Planning prévisionnel de l'opération et tableau des marchés de travaux par lot",
      ],
    },
    faq: [
      {
        q: "Le promoteur est-il pénalement responsable du défaut de DO ?",
        r: "Oui. L'article L.243-3 du Code des assurances punit le défaut de souscription d'une peine de six mois d'emprisonnement et de 75 000 € d'amende pour les professionnels de la construction et de la promotion.",
      },
      {
        q: "Peut-on adjoindre des garanties complémentaires au contrat DO ?",
        r: "Tout à fait. Nous proposons l'intégration de la garantie Constructeur Non Réalisateur (CNR), de la police Tous Risques Chantier (TRC), de la Responsabilité Civile Maître d'Ouvrage (RCMO) et des garanties de bon fonctionnement et dommages immatériels.",
      },
      {
        q: "Quels types d'opérations immobilières sont éligibles ?",
        r: "Nous couvrons les immeubles de logements collectifs neufs, les réhabilitations lourdes avec surélévation, les locaux commerciaux, bureaux et bâtiments tertiaires. Chaque étude s'ajuste au coût global HT des travaux.",
      },
      {
        q: "Quel est le délai de délivrance de l'attestation pour les actes notariés ?",
        r: "Dès l'acceptation du devis, la validation des pièces techniques principales et le règlement de la prime unique, l'attestation officielle de couverture est émise et mise à disposition dans l'espace gestion pour transmission immédiate au notaire.",
      },
    ],
  },
  {
    slug: "clos-et-couvert",
    nom: "Garantie clos et couvert",
    titre: "Assurance dommages-ouvrage clos et couvert : les lots garantis",
    description:
      "Assurance dommage ouvrage clos et couvert uniquement : garantie limitée aux lots structure. Réduction de prime pour auto-construction et petits chantiers.",
    avantages: [
      "Concentration de l'assurance sur l'ossature et l'enveloppe du bâtiment",
      "Économie de prime substantielle par rapport à une DO complète",
      "Lots structurels protégés : terrassement, gros œuvre, charpente, toiture, menuiseries extérieures",
      "Idéal en auto-construction assistée ou rénovation structurelle",
    ],
    dossierPreparation: {
      titre: "Périmètre de la formule dommage ouvrage clos et couvert",
      paragraphes: [
        "La garantie clos et couvert est une formule sur mesure conçue pour protéger ce qui coûte le plus cher à réparer en cas de sinistre : la stabilité de l'immeuble et son étanchéité à l'eau et à l'air.",
        "Tous les lots de second œuvre (cloisons, revêtements de sols, plomberie sanitaire, électricité, peintures) restent exclus du préfinancement DO, mais demeurent couverts par les polices d'assurance décennale individuelles des entreprises ayant réalisé ces travaux.",
      ],
      documentsRequis: [
        "Permis de construire et descriptif précis des lots formant le clos et couvert",
        "Marchés ou devis des lots gros œuvre, charpente, couverture et menuiseries extérieures",
        "Attestations décennales des entreprises titulaires des lots structurels",
        "Déclaration de la valeur de construction propre aux lots clos et couvert",
      ],
    },
    faq: [
      {
        q: "Quels lots sont exactement couverts par la formule clos et couvert ?",
        r: "Sont inclus : terrassement, voiries et réseaux divers indispensables, fondations, maçonnerie de structure, charpente bois ou métal, couverture, étanchéité de toiture-terrasse et menuiseries extérieures vitrées (portes et fenêtres).",
      },
      {
        q: "Pourquoi choisir une DO clos et couvert plutôt qu'une DO complète ?",
        r: "Le montant peut être différent parce que le périmètre est plus restreint. Comparez les lots couverts avant de comparer les primes. Cette formule ne dispense pas de l’obligation d’assurance pour les travaux non inclus qui y sont soumis.",
      },
      {
        q: "Les banques acceptent-elles la garantie clos et couvert ?",
        r: "Cela dépend des conditions de votre financement. Avant de choisir la formule, vérifiez avec votre banque quels lots doivent figurer sur l’attestation.",
      },
      {
        q: "Que se passe-t-il si une fuite de plomberie survient avec une DO clos et couvert ?",
        r: "La plomberie étant un lot exclu de la garantie clos et couvert, ce n'est pas l'assureur DO qui préfinance la réparation. Vous devez alors actionner directement l'assurance décennale du plombier via son attestation d'assurance.",
      },
    ],
  },
] as const
