# Registre CRM Gestion — recette et limites

## Utiliser le CRM

Dans **Gestion → CRM par produit**, choisir une rubrique. Les compteurs portent sur la recherche et les filtres actifs, avant pagination. Ils comptent des entrées du registre, pas des personnes ni des transactions uniques. Une même entrée peut apparaître dans plusieurs vues. Les interfaces historiques de Gestion restent accessibles.

- Les recherches et tris s’appliquent en base, avec des pages de 25 lignes. L’export CSV porte sur la vue et les filtres, même au-delà de la page actuelle, avec une limite de 2 000 lignes ; au-delà, affiner la recherche. L’export est administrateur uniquement, sans cache et sans écriture comptable. Il n’atteste aucun encaissement Mollie.
- Une vue personnelle enregistre les critères dans ce navigateur et pour cette session de compte. Les termes de recherche, le SIREN et le gestionnaire sont exclus. Les vues ne sont pas synchronisées entre appareils.
- Sous **Suivi des dossiers sélectionnés**, sélectionner une ou plusieurs lignes de la page, puis modifier la priorité, attribuer un gestionnaire figurant dans `ADMIN_EMAILS` ou planifier un rappel interne. Une échéance de rappel atteinte et une priorité urgente alimentent **À traiter aujourd’hui**. Aucun envoi automatique. Un conflit de version ou une écriture du journal indisponible annule le lot entier. Si un dossier a changé, actualiser la liste avant de réessayer.
- **Entreprise · SIREN** affiche les dossiers décennale portant le même SIREN normalisé, même sur des comptes ou établissements distincts. Ce regroupement ne fusionne ni comptes ni contrats. Les règles existantes d’activation et de remplacement restent appliquées par les routes métier.
- **Nouvelle demande dommages-ouvrage** sur la fiche reprend uniquement les coordonnées du client. L’adresse, le code postal, la ville, la nature et le montant sont requis ; la nouvelle demande apparaît dans le CRM et dans l’espace du client. Elle a sa propre référence et le client peut compléter son questionnaire et ses pièces. La création ne génère ni devis, ni contrat, ni paiement, ni e-mail.

## Sources et frontières

| Produit | Source effectivement interrogée | Limites et anomalies relevées |
|---|---|---|
| Décennale | Prospects, demandes d’étude, documents de devis et contrat, contrats plateforme, invitations, brouillons. Le paiement initial n’est associé à un contrat historique que par compte, type et référence explicite. | Un `Document` « valide » ne prouve pas l’encaissement. La vue des actifs exige, pour les contrats historiques, une signature, un règlement local daté et une période couvrant la date du jour. Si une même référence existe comme contrat et comme document sur le même compte, le registre n’affiche que le document ; une archive incomplète peut donc réduire le compteur d’actifs. Un ancien devis reprenant une preuve du même compte n’est pas proposé à la relance. |
| DO | `DevisDommageOuvrageLead`, `InsuranceContract`, `PendingSignature`, `ContractLifecyclePayment`, devis PDF historiques. Un chantier et son contrat associé par `doProjectId` forment une seule entrée. | Pas de rattachement historique par e-mail ou adresse. Les dossiers sans clé conservent leurs références d’origine. La liste ne déduit pas de réception définitive des travaux d’un PV vierge. |
| TRC | Option du questionnaire DO initial ou d’étude. | Rubrique indépendante de consultation, mais aucun deuxième contrat ou projet n’est créé. Les mêmes priorités et rappels sont visibles dans DO et TRC. |
| RC fabricant, assurance titre | Leads, statuts commerciaux, propositions horodatées, contrats et invitations identifiables. | Pas de regroupement prospect et contrat par e-mail. Les parcours restent administrés dans Gestion. |
| RC professionnelle | Lecture dédiée de `rcpro_quotes` dans Supabase via le client serveur existant ; panne ou configuration absente affichée explicitement. | `user_id` est `uuid` dans `sql/rcpro_quotes.sql`, alors que `User.id` du compte Prisma est un CUID et l’API transmet l’identifiant NextAuth. Un rattachement fiable n’est pas établi ; aucune correspondance n’est inventée. Le schéma effectivement déployé, ses permissions et la lecture réelle avec un fournisseur de recette n’ont pas été vérifiés. |
| GFA et autres | GFA : aucun registre autonome retrouvé. Autres : entrées métier non classables dans les produits connus, y compris les métadonnées historiques illisibles. | Aucun compteur GFA fictif, ni reclassement implicite d’un dossier mal formé en décennale. |

L’état commercial, les dates contractuelles, les paiements, les invitations et le suivi d’équipe sont lus séparément. Il est possible de voir à la fois un encaissement local et un échec sur un dossier : ils peuvent concerner deux échéances différentes. L’échec reste à examiner. Le CRM ne rejoue pas le webhook Mollie, ne déclenche pas de rapprochement à sa lecture et ne crée aucun paiement ou mandat. Un lien **Échéances et vérification Mollie** ouvre l’outil existant : il ne lance pas un paiement depuis le CRM. Voir `AUDIT_QUALITE.md` pour les effets historiques encore présents à l’ouverture d’une fiche client.

## Déploiement et retour arrière

- Deux migrations additives : fonctions de lecture tolérant JSON/dates historiques mal formés, index PostgreSQL et table `CrmDossierFollowup` distincte des dossiers d’assurance. RLS activée sans politique navigateur. Aucun champ métier existant réécrit et aucun historique supprimé.
- Avant toute promotion : vérifier le rôle Prisma utilisé sur une Preview isolée, l’existence des tables réellement déployées, le coût des tris/recherches et le temps de verrouillage lors de la création des index sur une copie de données représentative. Appliquer les migrations via le processus Prisma dédié avant d’activer l’interface ; ne pas lancer de migration lors du build Vercel. Rejouer le parcours RC Pro avec une base Supabase de recette.
- Retour arrière applicatif : remettre la version précédente et laisser les migrations en place pour conserver le suivi et le journal. Ce retour ne supprime pas les demandes DO créées, compatibles avec la version de base.

## Non livré / non prouvé

La refonte n’est pas intégrale. Restent notamment : les relances e-mail/SMS et demandes de pièces **groupées**, l’archivage manuel et les étiquettes, l’identification précise d’une étape de reprise et son pourcentage sur tous les produits, la preuve de dépôt documentaire par dossier, la file SEPA/mandats unifiée, les commissions et statistiques financières rapprochées, et les transitions contractuelles avancées. Les actions existantes de signature, rappel, courrier et paiement demeurent individuelles. La recette n’a utilisé ni paiement réel, ni e-mail/SMS réel, ni données client, ni système de signature externe.

Les autres filtres demandés (solde réel, origine, nombre de relances, dernière connexion et dates de prise d’effet) et les taux de conversion et d’abandon ne sont pas inclus. Les totaux sont des compteurs de vues, pas des indicateurs de conversion. Les accès rapides réutilisent les écrans existants ; les boutons historiques de Gestion n’ont pas tous été recettés dans ce lot. Les requêtes utilisent des index sur les tables sources, mais leur latence n’a pas été mesurée sur un volume de production.

## Fichiers et preuves

- Registre : `app/gestion/crm/`, `app/api/gestion/crm/`, `lib/gestion-crm-db.ts`, `lib/gestion-crm-rcpro.ts`, `lib/gestion-crm-filters.ts`.
- Suivi et création DO : `components/gestion/CrmFollowupForm.tsx`, `CrmSavedViews.tsx`, `CrmNewDoProject.tsx`, `app/api/gestion/clients/[id]/do-projects/route.ts`, `lib/admin-activity-label.ts`.
- Schéma et recette : `prisma/schema.prisma`, les deux migrations `gestion_crm_*`, `e2e/gestion-crm.spec.ts`, `scripts/gestion-crm.test.ts`, `.github/workflows/ci.yml`.

Le scénario CRM combine autorisations administrateur, chantiers séparés, accès espace client, rejeu de création DO, regroupement par SIREN, recherche, export CSV, concurrence du suivi d’équipe et vérifications responsive à 1 440, 768 et 390 px sous Chromium. La matrice navigateur des autres scénarios ne constitue pas une recette CRM exhaustive sur appareils physiques.

- Les deux migrations CRM ont été appliquées sur un PostgreSQL local neuf, dans le rejeu complet des six migrations de recette. `prisma migrate diff` ne détecte aucun écart. RLS de `CrmDossierFollowup` : avec une ligne fictive et un droit `SELECT`, le rôle propriétaire voit une ligne et le rôle de lecture sans politique en voit zéro ; transaction annulée.
- Les scripts PostgreSQL de contrôle des migrations, de rapprochement financier simulé, de garde décennale par SIREN, de remplacement de devis et de finalisation de signature ont donné 21 résultats réussis sur 21. Les 35 étapes locales du job de vérification ont réussi ; la comparaison PDF a donné 33 documents et 458 pages identiques. L’audit npm a relevé 14 vulnérabilités modérées dans l’outillage, aucune critique.
- Le test enrichi a reproduit la perte du statut d’encaissement lorsqu’un contrat portait également un échec. Il couvre aussi les contrats payés mais échus et les devis reliés à une preuve historique. Un premier rejeu a échoué parce que la preuve fictive était rattachée à l’autre compte de la même société ; la recette vérifie désormais à la fois la correspondance sur le bon compte et l’absence de correspondance sur l’autre.
- Build de production réussi, ESLint, TypeScript, contrôle des frontières serveur/client et 2 tests unitaires CRM réussis. Le scénario CRM final est passé trois fois de suite, sans nouvel essai automatique.
- Deux campagnes Playwright complètes : 193/193 sur le premier candidat et 193/193 sur le candidat final, avec `--fail-on-flaky-tests`, sans échec, rejeu automatique ou test ignoré dans ces campagnes. Le résultat ne couvre ni les intégrations réelles ni la préproduction.
