-- Un lien des versions antérieures peut avoir été créé à distance sans confirmation locale.
ALTER TABLE "ManualPaymentRequest"
    ADD COLUMN "mollieLinkCreationAllowed" BOOLEAN NOT NULL DEFAULT false;
