# Remplacer un devis décennale non signé

Dans **Gestion → fiche client → Documents → Voir** sur le devis, choisir **Remplacer le devis**, ajuster les données et créer le nouveau devis. Le numéro change et la validité repart de la nouvelle émission. Le nouveau devis apparaît dans les devis émis et dans l’espace client. Il faut ensuite utiliser **Envoyer pour signature** sur le nouveau devis si nécessaire.

Le remplacement conserve la ligne et le contenu du devis d’origine dans la fiche Gestion, au statut **Remplacé**, avec un lien vers son successeur. Il ne figure plus dans les devis émis du tableau de bord ni dans les documents ou exports du client. L’opération crée d’abord le nouveau document, puis archive l’ancien, retire ses demandes de signature et inscrit l’opération au journal dans une seule transaction. Une erreur (y compris une collision de numéro) ne modifie ni l’ancien devis ni ses demandes. Une deuxième demande sur le même devis ne crée pas de doublon.

## Limites

- Le remplacement est explicite et limité au devis décennale enregistré `Document(type=devis)` de cette fiche. Il ne concerne ni les simulations/brouillons, ni le DO, ni les contrats. Une création de devis ordinaire ne remplace rien.
- Le client ne peut plus utiliser un lien de signature retiré. Un contrat signé, un paiement encaissé, une tentative non terminale ou un lien de paiement historique d’état non vérifiable bloque le remplacement. L’application n’annule ni ne rembourse de transaction Mollie ; elle n’archive qu’une fois le dossier libéré. Un lien émis hors de l’application et qui n’a jamais été enregistré ne peut pas être détecté ici.
- Les données anciennes ne lient pas toujours le devis, la signature et les paiements par identifiant. Une signature non référencée n’est retirée que si l’ancien devis est le seul candidat connu à la date de la demande. Un contrat ou un paiement plateforme décennale potentiellement lié, sans preuve suffisante pour l’écarter, peut bloquer le remplacement. Le paiement plateforme historique est également bloqué si sa création correspond à la période de l’ancien devis archivé. Dans ces cas, vérifier le dossier en Gestion. Un ancien navigateur qui n’a jamais enregistré de référence de devis ne peut pas être relié rétrospectivement à un devis ; ses liens de signature déjà émis sont toutefois traités comme ci-dessus.
- La finalisation revérifie le lien et l’absence de chevauchement pour le SIREN dans la transaction qui écrit le contrat. Les anciens contrats ne sont ni supprimés ni résiliés par ces contrôles.

## Vérification locale

Sur une base PostgreSQL locale dédiée dont le nom commence par `optimum_test_`, avec le schéma synchronisé :

```sh
NODE_OPTIONS=--conditions=react-server npx --no-install tsx --test scripts/verify-decennale-quote-replacement.ts
```

Le test utilise des devis, signatures et paiements fictifs. Il n’appelle aucun prestataire. Il vérifie notamment un échec d’insertion forcé et la concurrence avec une seconde création ou une signature.
