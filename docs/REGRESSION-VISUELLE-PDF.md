# Régression visuelle des PDF
Le contrôle appelle les vrais générateurs `pdf-lib` et React PDF avec les dossiers fictifs de `scripts/pdf-print-fixtures.ts`, également utilisés par le contrôle d’impression. Il n’utilise ni base de données, ni service externe. Les QR et liens internes qui dépendent de l’environnement pointent vers le domaine réservé `pdf-qa.example` ; les textes légaux et les logos restent ceux des modèles.

## Vérifier et relire
```sh
npm ci --include=optional
npm run test:pdf-impression
npx --no-install tsx scripts/verify-pdf-visual.ts
```

Le moteur est `pdfjs-dist@6.5.438` (entrée Node `legacy`) et sa dépendance optionnelle `@napi-rs/canvas@1.2.1`. Aucune dépendance directe à ajouter au projet ; `npm ci` doit installer le binaire natif. La référence a été validée sous Linux x64 glibc et Node 22. Utiliser cet environnement pour une comparaison de référence : le rendu natif exact n’est pas garanti entre architectures, systèmes ou versions de moteur.

Les pages sont rasterisées à 144 dpi, en mode impression, sur fond blanc, avec les polices standard fournies par PDF.js et sans les polices système. Le fuseau est fixé à UTC. Le manifeste `scripts/pdf-visual-baseline.json` versionne les dimensions et le SHA-256 des pixels RGBA de **toutes les pages**, ordonnées par document. La comparaison échoue pour toute modification de pixels, de dimensions, de nombre ou d’ordre de pages, ou de la liste des documents. Elle ignore les métadonnées PDF et l’encodage PNG. Elle ne produit pas de carte des pixels modifiés : les empreintes évitent de stocker des centaines de PNG dans Git.

Pour obtenir les pages à examiner, même si la comparaison échoue, indiquer un dossier de sortie vide (ou inexistant). `--case` est répétable et ne s’utilise pas avec `--update` :

```sh
npx --no-install tsx scripts/verify-pdf-visual.ts \
  --case attestation-decennale-2027-client --case contrat-do-autonome \
  --output /tmp/pdf-a-relire
```

Pour une modification voulue, examiner les PNG des pages affectées. Au besoin, produire les anciens PNG depuis la révision de référence dans un autre dossier, avec la même chaîne de rendu. Régénérer ensuite le manifeste complet et relancer sans `--update` :

```sh
npx --no-install tsx scripts/verify-pdf-visual.ts --update
npx --no-install tsx scripts/verify-pdf-visual.ts
```

## Périmètre du lot
La référence compare 33 variantes et 458 pages. Les identifiants ci-dessous peuvent être passés à `--case` :

| Famille | Cas couverts |
|---|---|
| Attestations | `attestation-decennale-officielle`, `attestation-decennale-officielle-longue`, `attestation-decennale-2027-client`, `attestation-decennale-2027-client-longue`, `attestation-decennale-nominative-client`, `attestation-do`, `attestation-do-client`, `attestation-rc-fabricant`, `attestation-assurance-titre`, `attestation-non-sinistralite` |
| Décennale | `devis-decennale-autonome`, `conditions-decennale-autonomes`, `contrat-decennale-plateforme`, `contrat-decennale-archive-client`, `contrat-decennale-a-signer`, `contrat-decennale-a-signer-sepa`, `export-devis-decennale`, `export-avenant` |
| Dommages-ouvrage | `devis-do-autonome`, `devis-do-proposition` (devis et conditions particulières), `contrat-do-autonome` (`generateDOPolicy`, en mode contrat avec mentions légales), `export-devis-do`, `pv-reception-vierge` |
| RC fabricant, assurance titre | `devis-rc-fabricant`, `fic-rc-fabricant`, `contrat-rc-fabricant`, `conditions-assurance-titre` |
| Factures | `facture-plateforme-acquittee`, `facture-plateforme-non-reglee`, `facture-echeance`, `factures-dossier` (export combiné décennale et DO) |
| Échéanciers | `echeancier-mensuel`, `echeancier-trimestriel` |

Le jeu d’essai privilégie les dossiers longs (adresses, activités, exclusions, références sans espaces) et les changements de page. Il ne couvre ni toutes les combinaisons métier (statuts d’attestation, produits et périodicités), ni l’ensemble des modèles du dépôt, ni les PDF tiers/téléversés ou réellement signés. Il ne valide pas non plus les liens interactifs, la lecture du QR, l’impression physique ou un moteur différent de PDF.js. Les contrôles textuels et géométriques restent nécessaires : une empreinte ne dit pas si le contenu de référence est correct.
