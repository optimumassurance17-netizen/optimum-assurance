CREATE TABLE "DecennaleAnnualEdition" (
    "id" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "contractKey" TEXT NOT NULL,
    "verificationToken" TEXT NOT NULL,
    "confirmedBy" TEXT NOT NULL,
    "confirmedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "snapshot" TEXT,
    "recipient" TEXT,
    "firstAttemptAt" TIMESTAMP(3),
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" TIMESTAMP(3),
    "needsReview" BOOLEAN NOT NULL DEFAULT FALSE,
    CONSTRAINT "DecennaleAnnualEdition_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "DecennaleAnnualEdition_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "DecennaleAnnualEdition_documentId_year_key" ON "DecennaleAnnualEdition"("documentId", "year");
CREATE UNIQUE INDEX "DecennaleAnnualEdition_contractKey_year_key" ON "DecennaleAnnualEdition"("contractKey", "year");
CREATE UNIQUE INDEX "DecennaleAnnualEdition_verificationToken_key" ON "DecennaleAnnualEdition"("verificationToken");
CREATE INDEX "DecennaleAnnualEdition_year_needsReview_sentAt_nextAttemptAt_idx" ON "DecennaleAnnualEdition"("year", "needsReview", "sentAt", "nextAttemptAt");
