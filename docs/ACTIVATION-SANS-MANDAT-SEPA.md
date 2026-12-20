# Activation d’un contrat sans mandat SEPA

Dans **Gestion → fiche client**, utilisez le raccourci **Activation manuelle des contrats**,
puis **Activer le contrat sans mandat SEPA** sur la ligne du contrat.
Si le bouton est grisé, le motif s’affiche dessous. Un contrat dont la signature n’est
pas archivée renvoie au suivi des signatures : il s’agit de la signature du contrat, pas du mandat SEPA.
Sur un contrat décennale plateforme approuvé, **Envoyer le contrat à signer** ouvre une demande
sur le numéro existant. Si le mail n’est pas confirmé, le lien reste copiable et la demande peut
être relancée depuis **Signatures** après actualisation de la fiche. Une modification du contrat
ou de l’adresse du client impose un nouveau lien. La signature seule n’active pas la garantie.
Ce bouton sert à enregistrer une décision de prise d’effet déjà accordée par l’assureur,
avec la référence écrite de son accord, un motif et le mode de règlement prévu.
Il n’est pas disponible pour les demandes ou les devis ; en particulier, le registre Supabase
`rcpro_quotes` ne contient pas de contrats RC professionnelle activables.

Le parcours concerne les contrats plateforme décennale, dommages-ouvrage, RC fabricant et
assurance titre, ainsi que les contrats décennale signés stockés dans la GED. La signature
du contrat doit être archivée. La date d’effet est une date civile de Paris, sans rétroactivité.
Une date contractuelle déjà fixée dans un contrat plateforme est conservée.

Pour régulariser la prise d’effet passée d’un contrat décennal signé de la plateforme,
utilisez l’action distincte **Enregistrer une prise d’effet rétroactive**. Elle exige
la date et la référence de l’accord écrit autorisant expressément cette rétroactivité,
le motif et le mode de règlement. Une date contractuelle déjà fixée ne peut pas être
modifiée et la période ne doit pas être terminée. La date de saisie est journalisée
séparément de la prise d’effet et de l’accord. Le PDF signé, le paiement et le mandat
ne sont pas modifiés ; ce n’est pas l’option commerciale de reprise du passé.
L’attestation et sa vérification publique ne sont disponibles qu’en période de garantie
et restent soumises aux états de suspension/résiliation.
Une attestation délivrée sur cet accord spécifique reste consultable lorsque la garantie
est en vigueur, mais ne sert pas de base à un renouvellement annuel automatique.

L’activation ne crée aucun encaissement, mandat, prélèvement ou échéancier. Utilisez
**Demandes de règlement** pour générer un lien de paiement séparé ou le pointage existant
après réception effective d’un règlement. **Relancer la signature du mandat SEPA** envoie
un lien vers un formulaire réservé au compte du client. Ce mandat peut être enregistré
indépendamment du règlement : il ne programme aucun débit et ne modifie pas la garantie.

Les échéanciers SEPA historiques sont liés au compte. Pour un compte avec une activation
manuelle décennale, un échéancier que l’on peut rattacher à un autre contrat par son premier
encaissement conserve son fonctionnement. Si le rattachement est ambigu, aucun nouveau
prélèvement automatique n’est lancé sans vérification ; les paiements déjà lancés restent
rapprochables. Les états de suspension et de résiliation existants ne sont pas levés.

## Déploiement et recette

Appliquer la migration additive `20261214154500_manual_contract_activation` avec
`npx prisma migrate deploy` avant de déployer le code, conformément à la procédure du projet.
Aussi appliquer `20261220174000_retroactive_decennale_activation` pour la régularisation rétroactive.
Aucune ligne de contrat existante n’est modifiée par la migration. Après la migration, vérifier
un dossier signé de chaque produit, une date future, la relance de mandat, les PDF/QR, le
journal et l’absence de création d’un encaissement. La suite intégrée utilise une base
PostgreSQL locale ; les appels Mollie et Resend doivent être vérifiés uniquement dans un
environnement de recette, avec leurs accès de test.
