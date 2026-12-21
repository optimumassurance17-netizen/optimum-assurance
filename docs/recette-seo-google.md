# Recette Google et identité Optimum Assurance

## Destinations canoniques à vérifier

| Page | URL sur `https://www.optimum-assurance.fr` |
|---|---|
| Accueil | `/` |
| Décennale et devis | `/assurance-decennale`, `/devis-assurance-decennale-en-ligne`, `/devis` |
| Métiers | `/assurance-decennale/photovoltaique`, `/assurance-decennale/plombier`, `/assurance-decennale/electricien`, `/assurance-decennale/macon`, `/assurance-decennale/couvreur` |
| Responsabilité civile | `/devis/rcpro`, `/devis-rc-fabriquant` |
| Dommages-ouvrage, prix et devis | `/dommage-ouvrage`, `/guides/prix-assurance-dommages-ouvrage`, `/devis-dommage-ouvrage` |
| Assurance titre | `/assurance-titre` |
| Aide | `/verification-attestation`, `/contact` |

La TRC est une option du dossier dommages-ouvrage, pas une offre autonome. Aucune offre de garantie financière d’achèvement n’a été confirmée : pas de page créée sur cette base. L’espace client reste accessible depuis la navigation, avec authentification et hors index. La page publique sur le QR n’affiche aucun document, numéro ni dossier individuel.

## Contrôles sur Preview et après promotion autorisée

1. Sur la Preview, vérifier `X-Robots-Tag: noindex, nofollow` avec une requête GET et contrôler les pages publiques en lecture seule. Exécuter les essais de formulaires sur une base de test isolée.
2. Après promotion, vérifier le 308 de `https://optimum-assurance.fr/assurance-decennale?utm_source=recette` vers le même chemin et les mêmes paramètres sur `www`. Sur `www` : HTTP 200, une canonique sans paramètres, pas d’en-tête `noindex`.
3. Vérifier `/favicon.ico`, `/icon-32.png`, `/icon-48.png`, `/icon-96.png`, `/icon-192.png`, `/icon-512.png`, `/apple-touch-icon.png`, `/manifest.webmanifest` et `/opengraph-image`. Le favicon se met à jour lors d’une nouvelle exploration de l’accueil par Google, sans délai garanti.
4. Dans [Search Console](https://search.google.com/search-console), sélectionner la propriété de domaine `optimum-assurance.fr` ou le préfixe `https://www.optimum-assurance.fr`. Dans **Sitemaps**, soumettre `https://www.optimum-assurance.fr/sitemap.xml`. L’ancien `/gsc-sitemap.xml` redonne le même index : ne pas soumettre les deux.
5. Pour les destinations prioritaires, ouvrir **Inspection de l’URL**, **Tester l’URL publiée**, contrôler l’indexabilité et la canonique, puis **Demander une indexation** après validation. Utiliser **Indexation des pages** pour surveiller les doublons, erreurs et exclusions ; ne pas demander l’indexation des variantes à paramètres, de l’espace client ou des résultats individuels.
6. Contrôler les graphes avec le [validateur Schema.org](https://validator.schema.org/) et vérifier l’éligibilité des éléments compatibles dans le [test des résultats enrichis Google](https://search.google.com/test/rich-results). Un `Service` valide n’implique pas un résultat enrichi. Google choisit ses extraits et ses liens annexes.
7. Relever clics, impressions et CTR par page et requête dans **Performances**. Dans **Signaux Web essentiels**, vérifier les mesures de terrain au 75e percentile (LCP ≤ 2,5 s, INP ≤ 200 ms, CLS ≤ 0,1). Lighthouse mobile permet un diagnostic de laboratoire ; le TBT ne valide pas l’INP.

## Mesure du référencement dommages-ouvrage

1. Après publication, inspecter les trois URL canoniques DO dans Search Console. Dans **Performances**, comparer 28 jours complets aux 28 jours précédents, en notant la date de publication.
2. Isoler les pages par intention : `/dommage-ouvrage` et ses profils (garanties), `/guides/prix-assurance-dommages-ouvrage` (budget) et `/devis-dommage-ouvrage` (demande). Filtrer les requêtes hors marque en excluant notamment `optimum` et comparer les impressions, clics, CTR et positions moyennes. Relever quelle page Google affiche pour des requêtes comme « prix dommages ouvrage » ou « devis dommage ouvrage ».
3. Suivre séparément les ouvertures de formulaire et les demandes effectivement enregistrées. Les clics Search Console, les ouvertures et les demandes ne mesurent pas la même chose. Si les clics progressent sans hausse des demandes, examiner le parcours et les sources de trafic, sans attribuer automatiquement l’écart au référencement.

Dans **Gestion → Parcours devis dommages-ouvrage**, la fenêtre glissante de 30 jours présente les étapes atteintes et les parcours avec une nouvelle demande enregistrée, lorsqu’une mesure a été autorisée. Rebrousser chemin, actualiser la page ou rejouer une demande déjà enregistrée ne donne pas une conversion supplémentaire. Les marqueurs usuels Google Ads permettent d’identifier la catégorie payante, mais ils ne sont ni stockés dans le journal de mesure ni envoyés à Google. Une attribution inconnue reste « Autres / non attribués ». Le chiffre des demandes présentes en base tous canaux confondus reste distinct de l’échantillon mesuré.

## Propositions Google Ads (aucune campagne créée)

Titres prêts à adapter (maximum 30 caractères chacun) :

- Assurance décennale BTP
- Votre devis décennale en ligne
- Assurance dommages-ouvrage
- RC professionnelle : devis
- Assurance RC fabricant
- Décennale photovoltaïque

Descriptions (maximum 90 caractères chacune) :

- Demandez un devis décennale en ligne selon vos activités et votre dossier.
- Préparez votre dossier dommages-ouvrage et découvrez les options de chantier.
- Étudiez la responsabilité civile professionnelle adaptée à votre activité.

Liens annexes suggérés : « Devis décennale » → `/devis-assurance-decennale-en-ligne` ; « Dommages-ouvrage » → `/dommage-ouvrage` ; « Devis RC Pro » → `/devis/rcpro` ; « Décennale photovoltaïque » → `/assurance-decennale/photovoltaique` ; « Contact » → `/contact`.
