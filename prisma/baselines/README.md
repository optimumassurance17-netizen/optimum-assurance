# Socle historique de recette Prisma

`pre-attestations-2027.sql` est le SQL généré par `prisma migrate diff --from-empty --to-schema-datamodel … --script`, à partir du schéma Prisma du parent de `8078d4c` (avant `20261211160000_decennale_annual_edition`).

La première migration d’avril 2026 ne reconstruit pas les tables préexistantes ; elle contient uniquement `SELECT 1`. Le socle permet de tester les migrations suivantes avec `prisma migrate deploy` sur une base PostgreSQL éphémère. Le contrôle fige les fichiers historiques par empreinte et vérifie ensuite qu’aucun écart ne subsiste avec `schema.prisma`. Un changement de modèle doit donc être accompagné de sa migration.

Ce socle n’est ni une sauvegarde de production ni un installateur Supabase. Il ne contient pas les politiques RLS, les buckets, les données ni les objets SQL hors Prisma. Ne pas l’appliquer à une base existante. Ne pas modifier une migration historique pour corriger le registre de production : vérifier le schéma et l’historique réels sur une restauration isolée avant toute décision.
