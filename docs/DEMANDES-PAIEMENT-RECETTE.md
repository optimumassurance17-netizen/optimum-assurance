# Demandes de règlement : reprise et rapprochement

- **Reprendre la préparation** utilise la réservation de la fiche. Si Mollie a renvoyé un refus explicite, la même réservation peut refaire la tentative. Si la réponse est indéterminée, la reprise recherche un lien Mollie unique et conforme, sans créer de second lien. En l’absence de preuve, vérifier le profil et l’historique Mollie ; la reprise conserve le blocage. Cela couvre aussi les réservations antérieures dont l’identifiant Mollie manque.
- **Reprendre l’envoi initial** apparaît si le lien existe mais qu’aucune tentative d’envoi n’est enregistrée. Après une tentative non confirmée, une relance volontaire est disponible ; Resend peut avoir accepté un message malgré une réponse réseau interrompue.
- Le cron **rapprochement-demandes-paiement** vérifie jusqu’à 16 liens par passage horaire, en privilégiant ceux jamais vérifiés ou les plus anciens dans la file. Il inclut les liens ouverts, ceux fermés depuis moins de 30 jours et les transactions déjà repérées en cours, même au-delà. Il ne crée ni lien ni e-mail. Une erreur remonte dans les journaux Vercel et la ligne redevient éligible au passage suivant. L’action **Vérifier auprès de Mollie** reste disponible.
- Appliquer les migrations Prisma `20261213005900_manual_payment_link_preparation` et `20261213010000_manual_payment_reconciliation` avant d’activer cette version. Le cron réutilise `CRON_SECRET` et `MOLLIE_API_KEY`. Il n’intervient ni sur les contrats ni sur leurs échéances.

## Vérification en recette

1. Utiliser une base isolée, un profil Mollie en mode test, une URL publique HTTPS pour le webhook et une adresse e-mail de recette contrôlée avec Resend.
2. Créer une demande CB ou Pay by Bank, contrôler l’e-mail et payer sur la page Mollie de test. Vérifier la date réelle, la transaction et l’unique écriture exportée. La redirection seule ne doit rien pointer.
3. Vérifier une seconde demande confirmée sans notification reçue : le rapprochement doit retrouver l’écriture. Rejouer la notification puis la vérification Gestion et vérifier que l’export ne contient toujours qu’une ligne.
4. Sur une demande non payée, contrôler l’annulation ou le remplacement, puis reprendre la réservation depuis la fiche après rechargement. L’ancien lien fermé ne doit plus être diffusable depuis Gestion.
