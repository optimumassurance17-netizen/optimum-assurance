import { QUOTE_VALIDITY_DAYS } from "@/lib/quote-validity"

/**
 * Connaissance « site » pour l’assistant IA (chat) et documentation interne.
 * À tenir à jour quand les parcours ou URLs changent.
 */

export const SITE_KNOWLEDGE = `
## Navigation et pages principales
- **Accueil /** : présentation, simulateur de prime, liens vers devis.
- **Assurance décennale BTP** : **/devis** (tarif automatique en quelques minutes). Pages SEO métiers : **/assurance-decennale/[metier]** (ex. plombier, électricien). Liste du menu avec descriptif et exclusions : **/assurance-decennale/activites**.
- **Dommage ouvrage** : **/devis-dommage-ouvrage** (formulaire 5 étapes). Si le client est **connecté** et qu’une **première demande** est déjà enregistrée, la page oriente vers **/espace-client/questionnaire-do-etude** (questionnaire d’étude détaillé, prérempli depuis le premier envoi). Pages SEO : **/dommage-ouvrage/[slug]** (auto-construction, particulier, etc.).
- **RC fabriquant** : **/devis-rc-fabriquant** — formulaire en **4 étapes** (entreprise, type de produit / zone / sous-traitance, CA, sinistralité) ; **pas de tarif affiché** au prospect. Un SIRET de 14 chiffres remplit la raison sociale sans clic. Email de confirmation et alerte équipe ; en **gestion** : suivi, e-mail de proposition, **indicatifs internes** (score / prime indicative), puis contrat plateforme après signature PDF personnalisé. **Cotisation selon la périodicité choisie en gestion** : chaque échéance peut être un **virement Mollie** ou un **virement enregistré à la main** dans **/gestion** (**Virement reçu**), qui active le contrat et génère l'attestation. Montant ajustable en gestion. Pas de SEPA auto dédié RC sur ce flux.
- **Assurance titre** : **/assurance-titre** — formulaire d’étude pour transactions immobilières / refinancements / closings complexes ; **pas de tarif instantané**. Le visiteur décrit l’actif, l’opération, le montant, le calendrier et les risques identifiés (servitude, charge, fraude, empiètement, etc.). Le produit est présenté comme un **complément** aux vérifications notariales / juridiques, avec retour équipe en général sous **24 à 48 h ouvrées**. Après l’envoi, le **compte est créé automatiquement** avec l’email du formulaire (mot de passe envoyé par email) et le prospect peut compléter un **questionnaire d’étude détaillé** sur **/espace-client/assurance-titre** et **déposer ses pièces** dans la GED (titre de propriété, projet d’acte, état hypothécaire, plan cadastral, note du notaire).
- **Contenu** : **/faq**, **/guides** et **/guides/[slug]** (guides pratiques), **/contact** (formulaire), **/cgv**, **/conditions-generales-dommage-ouvrage** (CG produit DO, avec le devis), **/conditions-attestations** (émission et validité des attestations décennale / DO), **/mentions-legales**, **/confidentialite**, **/droits-personnes**.
- **Retrait QBE** : QBE France arrête la souscription décennale et vise une sortie du portefeuille au **31 décembre 2026**. Guide : **/guides/fin-assurance-decennale-qbe-2027**. Optimum **étudie le remplacement** des entreprises concernées avant le **1er janvier 2027** ; ce n’est pas un transfert automatique du contrat QBE. Les ouvrages déjà couverts par une police QBE émise restent du ressort de cette police. Orienter vers **/devis**.
- **Fonctionnement** : **/guides/fonctionnement-assurance-decennale** (réception, parfait achèvement 1 an, bon fonctionnement 2 ans, décennale 10 ans) et **/guides/fonctionnement-dommage-ouvrage** (préfinancement, délais de 60 et 90 jours, transmission à l’acquéreur).
- **Autres guides décennale** : **/guides/que-couvre-assurance-decennale**, **/guides/attestation-assurance-decennale**, **/guides/prix-assurance-decennale**. **Dommage ouvrage** : **/guides/decennale-ou-dommage-ouvrage**, **/guides/quand-souscrire-dommage-ouvrage**, **/guides/dossier-dommage-ouvrage**. La décennale est celle de l’entreprise ; la DO est celle du maître d’ouvrage, avant ouverture du chantier, prix après étude, attestation après virement.
- **API PDF (pdf-lib, POST, application/pdf)** : **/api/pdf/decennale/quote**, **/policy**, **/certificate** ; **/api/pdf/do/quote**, **/policy**, **/certificate**. Optionnel : variable d’environnement PDF_API_SECRET + en-tête Authorization Bearer. Vérification par numéro de contrat : **/verify/[contractNumber]** (InsuranceContract SaaS ou redirection vers **/v/[token]** pour anciennes attestations).
- **Cycle de vie contrats (Prisma, pas Supabase)** : **POST /api/contracts/create**, **/api/contracts/validate** (admin), **/api/contracts/pay** (Mollie virement, metadata insurance_contract), **GET /api/contracts/[id]/pdf/[docType]**, **POST /api/pdf/generate**, **POST /api/contracts/[id]/regenerate** (admin), **PATCH /api/gestion/insurance-contracts/[id]** (prime / prochaine échéance, admin). Webhook Mollie enrichi pour activer le contrat et générer les PDF. **/gestion** : tableau **Contrats plateforme** (actions manuelles) ; **/admin** : liste filtrable (100 derniers).
- **Compte** : **/connexion**, **/creer-compte**, **/mot-de-passe-oublie**, **/reinitialiser-mot-de-passe**.
- **Espace client** (connecté) : **/espace-client** — liste des documents, profil ; **/espace-client/documents/[id]** — détail d’un document (devis, contrat, attestation, DO…) ; **/espace-client/regularisation** — régularisation d’impayé **décennale** uniquement (le DO est payé en une fois avant l’attestation).
- **Reprise de devis** : lien par email **/devis/resume/[token]** (brouillon sauvegardé ${QUOTE_VALIDITY_DAYS} jours).
- **Étude dossier complexe** : si le devis décennale nécessite une étude (ex. **plusieurs sinistres**), redirection vers **/etude** après le formulaire. Si le client **ne trouve pas son activité** dans la liste : page **/etude/domaine** (demande d'étude pour cas spécifique).
- **Vérification publique d’attestation** : **/v/[token]** (QR code / lien de vérification).

## Parcours assurance décennale BTP (ordre réel)
1. **/devis** — Saisie CA, activités, options ; tarif immédiat **affiché au mois** (prime ÷ 12), avec **prélèvement mensuel** ; possibilité de sauvegarder le brouillon par email.
2. **/souscription** — Coordonnées entreprise, SIRET, représentant, activités.
3. **/creer-compte** — le compte est **créé automatiquement** avec l’email de la souscription ; le mot de passe temporaire est envoyé par email, puis le parcours continue (signature ou espace client). Si l’email a déjà un compte, la page demande de se connecter.
4. **/signature** — Signature électronique du contrat (puis **/sign/[id]** pour apposer la signature sur le PDF).
5. **/mandat-sepa** — IBAN et mandat pour le **prélèvement mensuel**.
6. **/paiement** — **Premier mois + 60 € de frais de gestion** payés par **carte bancaire (Mollie)** ; les mois suivants sont prévus en **prélèvement SEPA** sur l’IBAN du mandat.
7. **/confirmation** — Après paiement, contrôle du dossier et acceptation du risque, **attestation** disponible dans l’espace client (PDF, QR de vérification).

## Parcours RC fabriquant
1. **/devis-rc-fabriquant** — Formulaire en **4 étapes** : entreprise (e-mail, raison sociale, **SIRET 14 chiffres** qui remplit automatiquement la raison sociale et l'année de création via l'API Sirene si elle est configurée ; téléphone, activité) ; fabricant (type de produit, zone France/Europe/Monde, sous-traitance, contrôle qualité, questions certification/tests pour batterie/électronique) ; CA total (obligatoire), export, effectifs ; sinistralité et message. Envoi → lead + **indicatifs internes** (score / prime indicative) pour la gestion uniquement — **aucun tarif affiché** au prospect. Le compte client est créé automatiquement.
2. Après étude : e-mail de proposition ; **signature** du PDF personnalisé ; **contrat plateforme** (modèle Prisma InsuranceContract) RC Fabriquant. **Paiements** : virement **par échéance** (montant = prime sur le contrat, souvent ¼ de la prime annuelle — à fixer en gestion). La gestion peut **enregistrer le virement reçu** hors Mollie : le contrat passe actif et l'attestation est générée. **Échéances suivantes** : même action, ou paiement Mollie depuis l’espace client (pas de prélèvement SEPA RC automatisé sur ce produit).

## Parcours assurance titre
1. **/assurance-titre** — Formulaire en **1 page** : contact, profil du souscripteur, type d’opération, type de bien, adresse, montant, date cible, implication d’un prêteur, risques identifiés et message libre. Brouillon auto-sauvegardé localement sur l’appareil pendant la saisie.
2. Envoi → lead dédié + alerte e-mail équipe + accusé de réception prospect. **Aucun tarif affiché** ; étude manuelle du dossier.
3. Après l’envoi, le prospect peut **créer son espace client** ou se connecter, puis accéder à **/espace-client/assurance-titre** pour compléter le questionnaire d’étude (parties prenantes, calendrier, anomalies, contentieux, pièces disponibles).
4. Les pièces peuvent être déposées dans la **GED** de l’espace client (titre de propriété, projet d’acte, état hypothécaire, plan cadastral, note du notaire, etc.).
5. Le produit reste présenté comme un **complément** aux vérifications notariales / juridiques ; la faisabilité, les garanties et exclusions dépendent du montage et de la police finalement proposée.

## Parcours dommage ouvrage (DO)
1. **/devis-dommage-ouvrage** — Questionnaire en **5 étapes** (souscripteur, opération, ouvrage et coûts, terrain et technique, garanties). Brouillon enregistré localement dans le navigateur.
2. Envoi → demande enregistrée, email avec le lien **/souscription-dommage-ouvrage**.
3. **Compte connecté** : la souscription se reprend sur **/souscription-dommage-ouvrage** (même email, même si le navigateur a perdu le brouillon). Le questionnaire **/espace-client/questionnaire-do-etude** complète le dossier.
4. Contrat plateforme : **signature du devis émis**, puis **paiement par virement unique Mollie** du montant indiqué (prime entière, pas de trimestrialisation). Un particulier sans SIRET peut suivre ce parcours. Un dossier à risque reste en étude : la signature précède le virement, qui s’ouvre dans l’espace client après acceptation. Pièces (permis, DOC, plans…) en **GED**.
5. **Attestation** après **réception des fonds**.

## Différences décennale vs DO (résumé)
- **Décennale** : tarif tout de suite, **prélèvement mensuel** ; **1er mois + frais en CB** puis **SEPA mensuel** ; attestation après paiement, contrôle du dossier et acceptation du risque.
- **DO** : souscription en ligne, **signature du devis**, puis **virement unique** Mollie du montant indiqué ; attestation après encaissement.

## Outils techniques (information générale)
- **Paiements** : **Mollie** (carte, virement selon produit). **Signature** : parcours **/signature** puis page **/sign/[id]** (PDF + signature manuscrite sur le document).
- **Assistance client** : uniquement par **message WhatsApp** via le bouton d’assistance. Pas d’appel. Le formulaire **/contact** est destiné aux autres demandes.

## Limites de cet assistant
- Tu n’as **pas accès** aux comptes clients, dossiers, paiements ou statuts personnels.
- Pour toute question sur **un dossier précis** (impayé, document manquant, sinistre individuel), orienter vers l’**espace client** après connexion ou l’**assistance par message WhatsApp**.
- Tu fournis des **informations générales** sur les parcours et le site, pas un avis juridique personnalisé.
`.trim()
