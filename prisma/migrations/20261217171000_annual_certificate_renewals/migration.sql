ALTER TABLE "DecennaleAnnualEdition"
  ADD COLUMN "periodStart" TEXT,
  ADD COLUMN "periodEnd" TEXT,
  ADD COLUMN "renewalEvidence" TEXT,
  ADD COLUMN "contractNumber" TEXT;

CREATE TABLE "DecennaleAnnualVersion" (
  "id" TEXT NOT NULL,
  "editionId" TEXT,
  "revision" INTEGER NOT NULL,
  "reference" TEXT NOT NULL,
  "verificationToken" TEXT NOT NULL,
  "pdf" BYTEA NOT NULL,
  "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "issuedBy" TEXT NOT NULL,
  "correctionReason" TEXT,
  "supersededAt" TIMESTAMP(3),
  "publishedAt" TIMESTAMP(3),
  "sendFirstAttemptAt" TIMESTAMP(3),
  "lastSendAttemptAt" TIMESTAMP(3),
  "sentAt" TIMESTAMP(3),
  "recipient" TEXT,
  CONSTRAINT "DecennaleAnnualVersion_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "DecennaleAnnualVersion_editionId_fkey" FOREIGN KEY ("editionId")
    REFERENCES "DecennaleAnnualEdition"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "DecennaleAnnualVersion_reference_key" ON "DecennaleAnnualVersion"("reference");
CREATE UNIQUE INDEX "DecennaleAnnualVersion_verificationToken_key" ON "DecennaleAnnualVersion"("verificationToken");
CREATE UNIQUE INDEX "DecennaleAnnualVersion_editionId_revision_key" ON "DecennaleAnnualVersion"("editionId", "revision");

-- Les PDF privés ne doivent pas être lisibles via l’API publique de Supabase.
ALTER TABLE "DecennaleAnnualEdition" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "DecennaleAnnualVersion" ENABLE ROW LEVEL SECURITY;
