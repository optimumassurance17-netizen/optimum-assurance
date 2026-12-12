BEGIN;

CREATE TABLE "ManualPaymentRequest" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "submissionKey" TEXT NOT NULL,
    "replacesId" TEXT REFERENCES "ManualPaymentRequest"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    "amountCents" INTEGER NOT NULL CHECK ("amountCents" > 0),
    "reason" TEXT NOT NULL,
    "recipientName" TEXT NOT NULL,
    "originalEmail" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "methods" TEXT[] NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "status" TEXT NOT NULL DEFAULT 'pending' CHECK ("status" IN ('pending', 'paid', 'failed', 'expired', 'canceled')),
    "processing" BOOLEAN NOT NULL DEFAULT false,
    "archivedAt" TIMESTAMP(3),
    "webhookKey" TEXT NOT NULL,
    "mollieLinkId" TEXT,
    "checkoutUrl" TEXT,
    "molliePaymentId" TEXT,
    "paidAt" TIMESTAMP(3)
);

CREATE UNIQUE INDEX "ManualPaymentRequest_userId_submissionKey_key" ON "ManualPaymentRequest"("userId", "submissionKey");
CREATE UNIQUE INDEX "ManualPaymentRequest_replacesId_key" ON "ManualPaymentRequest"("replacesId");
CREATE UNIQUE INDEX "ManualPaymentRequest_webhookKey_key" ON "ManualPaymentRequest"("webhookKey");
CREATE UNIQUE INDEX "ManualPaymentRequest_mollieLinkId_key" ON "ManualPaymentRequest"("mollieLinkId");
CREATE UNIQUE INDEX "ManualPaymentRequest_molliePaymentId_key" ON "ManualPaymentRequest"("molliePaymentId");
CREATE INDEX "ManualPaymentRequest_userId_createdAt_id_idx" ON "ManualPaymentRequest"("userId", "createdAt", "id");

CREATE TABLE "ManualPaymentEmail" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "requestId" TEXT NOT NULL REFERENCES "ManualPaymentRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "submissionKey" TEXT NOT NULL,
    "kind" TEXT NOT NULL CHECK ("kind" IN ('initial', 'reminder')),
    "email" TEXT NOT NULL,
    "status" TEXT NOT NULL CHECK ("status" IN ('sent', 'failed')),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" TIMESTAMP(3)
);

CREATE UNIQUE INDEX "ManualPaymentEmail_requestId_submissionKey_key" ON "ManualPaymentEmail"("requestId", "submissionKey");
CREATE INDEX "ManualPaymentEmail_requestId_createdAt_idx" ON "ManualPaymentEmail"("requestId", "createdAt");

ALTER TABLE "ManualPaymentRequest" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ManualPaymentEmail" ENABLE ROW LEVEL SECURITY;

COMMIT;
