# Parcours de souscription — Optimum Assurance

Documentation de référence pour les parcours **dommage ouvrage (DO)** et **assurance décennale BTP**, alignée sur l’application.

---

## Dommage ouvrage (DO)

| Étape | Description |
|--------|-------------|
| **Entrée** | Page [`/devis-dommage-ouvrage`](https://www.optimum-assurance.fr/devis-dommage-ouvrage), fiches SEO `/dommage-ouvrage/...`, guides. |
| **Devis en ligne** | Formulaire en **5 étapes** : Souscripteur → Opération → Ouvrage & coûts → Terrain & technique → Garanties & réalisateurs. Brouillon possible (localStorage). |
| **Envoi** | Enregistrement d’une demande (lead) + email d’estimation avec le lien **/souscription-dommage-ouvrage**. |
| **Souscription** | **/souscription-dommage-ouvrage** reprend le projet sélectionné. Les anciens liens sans référence de projet restent compatibles avec la reprise existante. Le particulier sans SIRET reste éligible. |
| **Signature et paiement** | Lorsque le devis est émis, signature interne du PDF puis **virement unique** de la prime. Une estimation ou un dossier encore en étude ne permet pas de payer. |
| **Espace client** | **Nouvelle demande** ouvre un dossier distinct et ne reprend que les coordonnées client. Chaque chantier a son estimation, son questionnaire, ses pièces, son devis, sa signature et son paiement. |
| **Attestation** | Délivrée après **réception des fonds** sur le compte indiqué. |

**Résumé** : demande par chantier → devis → signature → virement unique → attestation après encaissement selon les conditions du dossier.

---

## Assurance décennale BTP

| Étape | Route | Rôle |
|--------|--------|------|
| 1. **Devis** | `/devis` (ou pages métiers `/assurance-decennale/[metier]`) | Tarif automatique pour les dossiers éligibles ; possibilité de sauvegarder le brouillon par email (`/devis/resume/[token]`). Si l’activité n’est pas dans la liste : **`/etude/domaine`** (demande d’étude). |
| 2. **Souscription** | `/souscription` | Coordonnées entreprise, SIRET, activités. |
| 3. **Compte** | `/creer-compte` | Email + mot de passe ; création des documents côté serveur. |
| 4. **Signature** | `/signature` puis **`/sign/[id]`** | PDF du contrat, signature manuscrite sur le document ; finalisation serveur (`POST /api/sign`). |
| 5. **Mandat SEPA** | `/mandat-sepa` | Enregistrement du mandat pour les échéances suivantes. La périodicité des nouveaux dossiers est mensuelle ; certains dossiers historiques restent trimestriels. |
| 6. **Paiement** | `/paiement` | **Première échéance et frais applicables au dossier** en **carte bancaire (Mollie)** ; les échéances suivantes suivent le calendrier du contrat. |
| 7. **Confirmation** | `/confirmation` | Attestation disponible lorsque le paiement est confirmé et les conditions du dossier sont remplies. |

**Étude personnalisée** pour les profils hors tarification automatique, notamment certaines sinistralités ou activités non listées (`/etude/domaine`). Le devis propose des liens directs pour déclarer la dératisation, la désinsectisation et le traitement des bois contre les termites et autres xylophages. Dans le formulaire, ces activités et les méthodes utilisées peuvent être cochées ensemble. L’estimation indicative de 2,3 % du chiffre d’affaires annuel n’est pas cumulée par activité ; le devis définitif et les garanties restent soumis à étude. Les intitulés et taux du tarificateur existant restent inchangés.

**Stepper UI** : Devis → Souscription → Compte → Signature → IBAN & SEPA → Paiement.

**Résumé** : devis → souscription → compte → signature (`/sign`) → mandat → carte (première échéance et frais applicables) → prélèvements selon contrat. Un contrat en vigueur pour le même SIREN oriente le dossier vers un avenant ou un renouvellement sans chevauchement.

---

## Différences clés

| | **DO** | **Décennale** |
|---|--------|----------------|
| **Tarif** | Estimation indicative puis tarif proposé au dossier | Calcul immédiat pour les dossiers éligibles |
| **Paiement** | Virement unique après signature | Carte à la première échéance, puis prélèvements selon le calendrier du contrat |
| **Attestation** | Après **encaissement du virement** | Après **validation du paiement** en ligne |

---

## Assistant IA (chat)

Le fichier **`lib/site-knowledge.ts`** documente les parcours internes. Le guide public de l’assistant est dans **`lib/assistant-guide.ts`** : ses réponses et liens doivent rester alignés sur les étapes côté client. Le modèle sélectionne une rubrique prédéfinie ; il ne consulte pas les dossiers et ne peut pas déclencher d’action.
