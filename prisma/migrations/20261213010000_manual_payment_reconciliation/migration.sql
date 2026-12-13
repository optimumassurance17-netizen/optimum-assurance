ALTER TABLE "ManualPaymentRequest"
    ADD COLUMN "lastMollieReconciliationAt" TIMESTAMP(3);

CREATE INDEX "ManualPaymentRequest_reconciliation_idx"
    ON "ManualPaymentRequest"("lastMollieReconciliationAt", "id");
