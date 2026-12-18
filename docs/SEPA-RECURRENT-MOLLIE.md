# Prélèvements SEPA trimestriels — reconduction automatique annuelle

## Parcours

1. **1er trimestre** : paiement **carte** (Mollie), métadonnées avec `premierPaiementCarte`, `iban`, `titulaireCompte`, `primeAnnuelle` (`app/paiement/page.tsx`).
2. **Webhook** `POST /api/mollie/webhook` : après paiement `paid`, création **Customer Mollie** + **mandat** `directdebit` sur l’IBAN, enregistrement **`SepaSubscription`** (`lib/mollie-sepa.ts` → `setupSepaSubscriptionAfterT1Card`).
3. **Cron** `GET /api/cron/sepa-trimestriel` (sécurisé par `CRON_SECRET`, planifié dans `vercel.json`) : pour chaque abonnement avec `nextSepaDue` atteint, `customerPayments.create` avec `sequenceType: recurring`, `mandateId`, `sepaPendingPaymentId` pour éviter les doublons avant réponse webhook.
4. **Webhook** : `metadata.type === sepa_trimestre` → incrémente `trimestresSepaPayes`, recalcule `nextSepaDue` (+3 mois) et maintient l’abonnement actif ; échec → `lastError` et libère `sepaPendingPaymentId`.

## Exception : contrat décennale activé en gestion

- [Mandat indépendant](/mandat-sepa/independant) : le titulaire du compte client peut enregistrer un mandat pour son dossier activé en gestion sans régler par carte. Les références du mandat Mollie, le texte accepté et sa version sont journalisés sans IBAN. Le client Mollie utilisé par ce parcours est distinct de celui de l’échéancier ; aucune ligne `SepaSubscription` n’est créée ni modifiée.
- Un encaissement Mollie véritable reste enregistré. Le webhook d’ouverture décennale ne crée pas de deuxième attestation et ne rattache pas de mandat automatique au dossier activé en gestion. Une régularisation ne rétablit pas automatiquement une attestation issue de cette activation.
- Pendant la période de couverture d’un dossier décennale activé en gestion, l’enrôlement d’après un ancien IBAN, l’envoi des rappels SEPA et les nouveaux débits automatiques sont écartés pour ce compte : l’échéancier historique n’indique pas de contrat. Le rapprochement des débits déjà lancés conserve la preuve sans faire avancer cet échéancier. Le mandat indépendant ne sera jamais repris automatiquement par le cron ; programmer des prélèvements demanderait une action distincte avec une affectation au contrat.

## Objectif métier

- Montant : `primeTrimestrielle` = `primeAnnuelle / 4` (arrondi comme sur la page paiement / `lib/mollie-sepa.ts` → `primeTrimestrielle`).
- Calendrier : `nextSepaDue` = +3 mois après le paiement T1 (carte), puis +3 mois après chaque prélèvement SEPA réussi (reconduction automatique).

## Données

- Table **`SepaSubscription`** (`prisma/schema.prisma`) : `mollieCustomerId`, `mollieMandateId`, `primeAnnuelle`, `trimestresSepaPayes`, `nextSepaDue`, `sepaPendingPaymentId`, etc.
- Variables : `MOLLIE_API_KEY`, `NEXT_PUBLIC_APP_URL` (webhook), `CRON_SECRET` (cron).

## Hors périmètre code seul

- Activation SEPA / mandats sur le **dashboard Mollie**.
- Conseil juridique sur les échéances contractuelles.

## Référence

- [TODO.md](../TODO.md)
- `lib/mollie-sepa.ts`, `app/api/mollie/webhook/route.ts`, `app/api/cron/sepa-trimestriel/route.ts`
