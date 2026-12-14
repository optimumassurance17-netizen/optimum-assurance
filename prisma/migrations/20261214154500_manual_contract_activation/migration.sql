CREATE TABLE "InsuranceContractManualActivation" (
  "id" TEXT PRIMARY KEY,
  "contractId" TEXT UNIQUE REFERENCES "InsuranceContract"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "documentId" TEXT UNIQUE REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "certificateDocumentId" TEXT UNIQUE REFERENCES "Document"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "effectiveDate" TIMESTAMP(3) NOT NULL,
  "coverageUntil" TIMESTAMP(3) NOT NULL,
  "paymentMode" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "insurerApprovalReference" TEXT NOT NULL,
  "actorEmail" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "manual_activation_exact_source" CHECK (("contractId" IS NULL) <> ("documentId" IS NULL)),
  CONSTRAINT "manual_activation_valid_period" CHECK ("coverageUntil" > "effectiveDate"),
  CONSTRAINT "manual_activation_payment_mode" CHECK ("paymentMode" IN ('bank_transfer', 'card', 'manual', 'pending'))
);

ALTER TABLE "InsuranceContractManualActivation" ENABLE ROW LEVEL SECURITY;
