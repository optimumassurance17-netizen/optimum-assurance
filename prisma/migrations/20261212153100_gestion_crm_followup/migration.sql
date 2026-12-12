BEGIN;

CREATE TABLE "CrmDossierFollowup" (
  "source" TEXT NOT NULL,
  "dossierId" TEXT NOT NULL,
  "priority" TEXT NOT NULL DEFAULT 'normale',
  "assigneeEmail" TEXT,
  "dueOn" DATE,
  "revision" INTEGER NOT NULL DEFAULT 1,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CrmDossierFollowup_pkey" PRIMARY KEY ("source", "dossierId"),
  CONSTRAINT "CrmDossierFollowup_priority_check" CHECK ("priority" IN ('urgente', 'haute', 'normale', 'faible'))
);

-- Aucune politique navigateur : l'accès passe par les routes Gestion et le rôle Prisma.
ALTER TABLE "CrmDossierFollowup" ENABLE ROW LEVEL SECURITY;
CREATE INDEX "CrmDossierFollowup_dueOn_idx" ON "CrmDossierFollowup" ("dueOn");

COMMIT;
