# Runbook Production - Optimum Assurance

Ce document sert de procedure standard pour deployer, verifier et surveiller la production.

## 1) Pre-deploiement (obligatoire)

- Verifier que la branche de reference est `main`.
- Verifier que la CI est verte sur le commit vise (lint, build, tests).
- Verifier que le build local passe:
  - `npm run vercel-build`
- Verifier que les changements sensibles sont couverts:
  - auth / connexion
  - devis
  - paiement / signature
  - routes cron

## 2) Promotion contrôlée

1. Sur la pull request, attendre **Contrôles obligatoires** et valider la Preview du même SHA dans un environnement isolé. Le suivi GitHub ne bloque pas, à lui seul, un déploiement Git automatique : appliquer les conditions dans [la recette de stabilisation](STABILISATION-RECETTE.md).
2. Identifier le dernier déploiement stable. Pour un changement de schéma, répéter sur une restauration isolée, vérifier la sauvegarde et sa restauration, puis coordonner migration et promotion autorisée. Ni `db push` sur production ni réécriture du registre pour faire passer une vérification.
3. Vérifier le SHA réellement promu et les sondes de lecture. En cas d’échec, ne pas rejouer le trafic financier. Après vérification de la compatibilité avec le schéma présent, revenir au déploiement stable Vercel ; les données et opérations externes se rapprochent séparément.

## 3) Verification post-release (5 minutes)

- `GET /api/health` -> 200 + `status: ok`
- `GET /` -> 200
- `GET /connexion` -> 200
- `GET /devis` -> 200
- `GET /devis/rcpro` -> 200
- `GET /devis/rcpro/result?id=test&price=123.45` -> 200
- `GET /signature/callback` -> 200
- `GET /espace-client/rcpro` -> 200

### Verifications API sensibles

- `POST /api/rcpro/calculate` avec payload valide -> 200
- `POST /api/rcpro/create-quote` sans session -> 401 attendu
- `GET /api/rcpro/get-user-quotes` sans session -> 401 attendu
- `GET /api/cron/*` sans token -> 401 attendu

## 4) Surveillance quotidienne (exploitation)

- Verifier les derniers runs CI de `main`.
- Pour `/api/health`, le statut `503` reste bloquant. Le motif `databaseFailure: "pool-timeout"` indique que la sonde de lecture n’a toujours pas obtenu de connexion Prisma après un second essai. Si la connexion revient au second essai, le Watchdog garde un avertissement dans son rapport.
- Si ces délais se répètent, corréler l’heure et l’identifiant de requête dans Vercel avec les métriques de connexions et d’attente PostgreSQL/Supavisor. Vérifier la saturation et le mode de connexion avant de changer la taille du pool ; augmenter la limite Prisma sans vérifier la capacité serveur peut aggraver la saturation.
- Verifier les logs Vercel sur:
  - `/connexion`
  - `/devis`
  - `/devis/rcpro`
  - `/api/rcpro/*`
  - `/signature/callback`
- Verifier l'execution des crons:
  - `/api/cron/rappels-renouvellement`
  - `/api/cron/rappel-devis-abandonne`
  - `/api/cron/rappel-signatures-en-attente`
  - `/api/cron/rappel-paiements-contrats`
  - `/api/cron/sepa-trimestriel`

### Campagne des attestations décennales 2027

1. Avant le déploiement Vercel, appliquer la migration additive `20261211160000_decennale_annual_edition` sur la base de production. `prisma migrate deploy` suppose un historique à jour. Si la base a été maintenue hors migrations, faire vérifier l’historique avant d’avancer ; le SQL de la migration a été testé seul sur le schéma préexistant. Le build Vercel n’applique aucune migration.
2. Dans **Gestion → Attestations décennales 2027**, vérifier la couverture assureur et programmer les contrats à jour. Pour une période qui finit le 31/12/2026, confirmer effectivement sa reconduction avant de programmer l’envoi. Un contrat non relié avec certitude, ambigu, en résiliation ou dont un règlement est incertain reste à vérifier.
3. Le cron `/api/cron/attestations-decennale-2027` ne traite que les éditions programmées, à compter du 15/12/2026 (date de Paris). Il recontrôle le contrat et les règlements. Le client reçoit un lien sécurisé vers le PDF 2027 au numéro d’origine ; le PDF et le QR de l’édition précédente restent inchangés.
4. Suivre les statuts dans Gestion. « Accepté par le service d’envoi » ne signifie pas livré. Après une réponse indéterminée, le cron réessaie avec la même clé Resend pendant moins de 24 h. Si Gestion indique « Envoi à vérifier dans Resend », vérifier le journal Resend avant toute réexpédition ; aucune nouvelle tentative automatique n’a lieu. Pour arrêter une édition avant sa première tentative, utiliser « Retirer de la campagne ».

### Renouvellement annuel des attestations

1. Appliquer la migration additive `20261217171000_annual_certificate_renewals` avant promotion, selon la procédure du §2. Les PDF sont archivés dans PostgreSQL (Supabase) avec RLS ; l’accès client ne passe que par l’API authentifiée. Ne pas supprimer les tables ou réattribuer les jetons QR lors d’une restauration ou d’une purge.
2. Dans chaque fiche client, **Générer l’attestation 2027** ouvre le renouvellement du dossier avec l’année 2027 présélectionnée, sans générer ni envoyer au clic. L’année reste modifiable, et la vue **Gestion → Renouvellement annuel des attestations** permet les opérations groupées. La reconduction du 1er janvier au 31 décembre s’ouvre le 1er décembre de l’année précédente. Un contrat non identifiable ou dont les dates ne correspondent pas est bloqué. La DO liée à un chantier, les attestations nominatives et les produits sans cette échéance annuelle conservent leurs parcours.
3. Vérifier l’accord effectif de l’assureur et saisir sa référence par police. L’aperçu n’est jamais une attestation. La génération n’envoie rien : publier séparément ou utiliser « Envoyer par e-mail », qui publie aussi le document. Les lots (jusqu’à six dossiers sélectionnés) n’utilisent que les confirmations propres à chaque police.
4. Le QR de chaque édition reste consultable après échéance ou correction ; il indique alors « périmée » ou « remplacée ». En Gestion, sélectionner l’année pour retrouver les versions, sans modifier la police ni la première attestation. Un dossier déjà présent dans la campagne historique 2027 reste géré dans celle-ci pour éviter un doublon.
5. Pour un envoi incertain, contrôler Resend avant de renvoyer. La reprise utilise le même destinataire et la même clé Resend dans les 23 h ; « envoyé » signifie accepté par le prestataire, pas livré. La recette reproduit les réponses Resend sans contact réel.

**Surveillance de l’alignement :** chaque PDF décennale est contrôlé à la génération. Le workflow **Production Watchdog**, planifié toutes les 30 minutes, interroge `/api/health/attestation-layout`. La sonde exécute les vrais moteurs sur des dossiers fictifs (édition annuelle avec QR, export groupé avec dossier long, attestation plateforme), sans créer de document ni envoyer d’e-mail. Son résultat public ne révèle aucune donnée client.

- `models: "error"` : au moins un modèle échoue ; consulter les logs Vercel de la sonde, reproduire avec `npm run test:decennale-attestation-pdf`.
- `incidents: "detected"` : un PDF réel a été bloqué dans les dernières 24 heures ; ouvrir **Gestion → Attestations décennales 2027 → Surveillance de l’alignement** pour trouver l’étape, le contrôle en échec et le document lorsqu’il est connu. Une fois la cause corrigée, contrôler un nouveau rendu. Une édition bloquée avant la première tentative peut être retirée puis reprogrammée. Ne pas modifier le paiement.
- Une indisponibilité de la sonde ou l’un de ces échecs fait remonter un incident au watchdog GitHub. La fenêtre de 24 heures conserve la visibilité des rejets même si le dossier est corrigé entre deux passages du watchdog.

## 5) Gestion incident build Next.js (cas connu)

### Symptom

- Build echoue avec:
  - `'searchParams' is possibly 'null'`
  - `'params' is possibly 'null'`
  - `useSearchParams() should be wrapped in a suspense boundary`

### Correctif type

- Toujours proteger les usages:
  - `const safeSearchParams = searchParams ?? new URLSearchParams()`
  - `const routeId = typeof params?.id === "string" ? params.id : ""`
- Encapsuler les pages qui utilisent `useSearchParams` dans `Suspense`.

### Validation

- `npm run vercel-build`
- vérifier les contrôles de la pull request et la Preview du SHA, puis suivre la promotion contrôlée ci-dessus

## 6) Methode performance reproductible (Lighthouse)

Objectif: mesurer de facon stable, prioriser les pages critiques, et valider chaque optimisation par des chiffres.

### Scope minimum a mesurer

- Home: `/`
- Devis: `/devis`
- RC Pro: `/devis/rcpro`
- Pages SEO metier:
  - `/assurance-decennale/plombier`
  - `/assurance-decennale/electricien`
  - `/assurance-decennale/macon`
- Pages SEO dommage-ouvrage:
  - `/dommage-ouvrage/auto-construction`
  - `/dommage-ouvrage/clos-et-couvert`

### Regle de mesure

- Toujours faire **3 runs** par page.
- Travailler en mobile en priorite, puis desktop.
- Utiliser le meme binaire Chromium pour eviter les variations d'environnement:
  - `CHROME_PATH="/home/ubuntu/.cache/ms-playwright/chromium-1208/chrome-linux64/chrome"`

### Commande type (mobile)

```bash
CHROME_PATH="/home/ubuntu/.cache/ms-playwright/chromium-1208/chrome-linux64/chrome"
for i in 1 2 3; do
  npx lighthouse "https://www.optimum-assurance.fr/devis" \
    --quiet \
    --chrome-path="$CHROME_PATH" \
    --chrome-flags="--headless=new --no-sandbox --disable-gpu --disable-dev-shm-usage" \
    --output=json \
    --output-path="/tmp/lh-devis-$i.json" \
    --only-categories=performance \
    --preset=perf
done
```

### Seuils cibles (mobile)

- Score performance >= 95
- LCP <= 2.5s (ideal proche de 1s sur pages legeres)
- TBT < 150ms
- CLS < 0.1

### Procedure d'optimisation

1. Identifier la page la plus faible (score / LCP).
2. Identifier le vrai LCP (texte principal, cookie banner, hero, image).
3. Appliquer un changement **cible** (pas de refacto global):
   - code splitting des blocs non critiques
   - suppression d'un suspense bloquant au-dessus de la ligne de flottaison
   - reduction JS initial
   - report des widgets secondaires (chat, FAQ, etc.)
4. Refaire 3 runs et comparer la moyenne.
5. Conserver le changement seulement si la moyenne s'ameliore.

### Validation finale

- `npm run vercel-build`
- suivre la promotion contrôlée après réussite de la CI et de la recette Preview
- re-mesurer en production et archiver le resultat dans le suivi ops

## 7) Commandes utiles

- Build prod local:
  - `npm run vercel-build`
- Health/check prod:
  - `npm run verify:prod`
- Afficher planning crons:
  - `npm run print:crons`
- Verifier variables Vercel:
  - `npm run verify:vercel-env`

## 8) Responsabilites

- Dev: qualite code + build + checks post-release.
- Ops: monitoring quotidien + verification crons + suivi erreurs prod.
- Owner: validation metier finale (devis, contrats, paiements, emails).

## 9) Autoréparation des parcours

Le job `journey-autorepair` du workflow **Production Watchdog** vérifie toutes les 30 minutes les pages publiques des parcours devis décennale et dommages-ouvrage, souscription, signature, mandat SEPA et confirmation Mollie. Il ne consulte que les pages en lecture (`GET`), sans identifiant de client ou de paiement. La redirection attendue vers la connexion n’est pas un incident.

- Si une page échoue deux fois avec le même symptôme et que l’accueil reste disponible, le job lance un [agent Grok Build](https://cursor.com/docs/cloud-agent/api/endpoints). Une panne générale, une maintenance ou une réponse réseau indéterminée ne déclenchent pas de modification.
- L’agent doit reproduire le défaut sur des données fictives, simuler les services externes, ajouter un test et proposer un correctif dans une PR. Il travaille sur une branche dédiée, sans fusion ni mise en production. S’il ne reproduit pas de bug de code, il s’arrête au diagnostic.
- Un nouvel échec du même groupe de parcours sur le même commit de `main` retrouve le même agent. Le lien figure dans les logs du job. Les sondes vérifient la disponibilité et les marqueurs attendus du HTML : elles ne contrôlent pas chaque situation authentifiée, ne rejouent pas de paiement réel et ne lisent pas les logs Vercel contenant des données client.

**Activation :** après fusion, ajouter `CURSOR_REPAIR_API_KEY` dans les secrets **GitHub Actions** du dépôt. Utiliser une clé API Grok Build autorisée à lancer des agents et limitée à ce dépôt ; l’intégration GitHub doit pouvoir y ouvrir une PR. Ne pas fournir de secrets ou de connexions de production à l’agent. Sans clé, les sondes restent actives et aucun agent n’est lancé. Pour désactiver le lancement, retirer ce secret.

**Blocage détecté par le support :** dans **Actions → Production Watchdog → Run workflow**, choisir la branche `main` et le parcours concerné. Le mode ciblé demande un diagnostic avec les tests du parcours, sans fabriquer un constat de panne et sans envoyer à l’agent un message ou un identifiant client. Le choix `automatique` relance les sondes sans contourner la déduplication.
