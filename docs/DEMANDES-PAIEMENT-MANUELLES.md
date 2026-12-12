# Demandes de paiement manuelles

Dans **Gestion → Fiche client → Paiements**, créer une demande indépendante d’un contrat ou d’une échéance. Le montant est saisi en euros et conservé en centimes. La date d’expiration inclut toute la journée en heure de Paris. Les choix sont filtrés selon les moyens activés sur le profil Mollie ; Pay by Bank est distinct du virement manuel et du prélèvement SEPA.

- La création enregistre un lien Mollie non réutilisable (`reusable: false`), puis tente l’envoi à l’adresse choisie. En cas d’échec e-mail, le lien reste enregistré et peut être copié ou renvoyé. Un échec de génération peut être rejoué avec la même soumission.
- La fermeture chez Mollie retire le lien des nouveaux règlements. Une transaction déjà en cours peut encore être encaissée, même après expiration. Tant que Mollie ne l’a pas déclarée terminale, aucun remplacement n’est émis.
- Le webhook dédié contient une clé par demande ; le contenu de la notification ne constitue jamais une preuve. La vérification manuelle et le webhook lisent le lien et ses transactions auprès de Mollie. Seule une transaction `paid` rattachée au lien, du bon montant, en EUR, avec un moyen autorisé et une date d’encaissement Mollie, alimente le journal `Payment`. La transaction PostgreSQL et les index d’unicité empêchent une seconde écriture sur rejeu. Aucun effet de souscription, de signature, de prime ou d’échéancier n’est déclenché.
- Le journal `Payment` alimente la Gestion et le CSV des écritures de la fiche. Les demandes, les envois et les actions Gestion sont suivis séparément. Annuler une demande ne rembourse pas un paiement déjà encaissé.

## Mise en service et recette fournisseur

1. Appliquer la migration `20261213000500_manual_payment_requests` avant le déploiement. Utiliser `MOLLIE_API_KEY` et `RESEND_API_KEY` existantes côté serveur ; `MOLLIE_PUBLIC_BASE_URL` ou `NEXT_PUBLIC_APP_URL` doit désigner le domaine HTTPS joignable par Mollie.
2. Sur un environnement avec base isolée, configurer uniquement une clé Mollie **test** et une destination e-mail de recette. Vérifier la disponibilité de Carte et Pay by Bank sur le profil de test. L’adresse de webhook doit être publique pour Mollie, y compris si le reste de la préproduction est protégé.
3. Créer une demande depuis un client fictif déjà payé. Contrôler le contenu du premier e-mail et de la relance, ainsi que l’adresse modifiée et la copie. Ouvrir le lien avec le checkout de test Mollie et passer le paiement en attente, puis payé, via son interface de test.
4. Vérifier que le webhook enregistre exactement une écriture du bon montant et à la date Mollie, que « Vérifier auprès de Mollie » ne la duplique pas et que le contrat et l’échéancier restent intacts. Rejouer le lien payé : il ne doit pas accepter de second règlement.
5. Tester une demande abandonnée, une expiration et un remplacement. Vérifier que le lien remplacé est inutilisable et qu’une transaction en cours bloque la création du remplacement. Les tests de bascule d’état ne sont pas à réaliser en production.
