-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "raisonSociale" TEXT,
    "siret" TEXT,
    "adresse" TEXT,
    "codePostal" TEXT,
    "ville" TEXT,
    "telephone" TEXT,
    "doInitialQuestionnaireJson" TEXT,
    "doEtudeQuestionnaireJson" TEXT,
    "titleInitialQuestionnaireJson" TEXT,
    "titleEtudeQuestionnaireJson" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InsuranceContract" (
    "id" TEXT NOT NULL,
    "contractNumber" TEXT NOT NULL,
    "userId" TEXT,
    "productType" TEXT NOT NULL,
    "clientName" TEXT NOT NULL,
    "siret" TEXT,
    "address" TEXT NOT NULL,
    "activitiesJson" TEXT,
    "exclusionsJson" TEXT,
    "projectName" TEXT,
    "projectAddress" TEXT,
    "constructionNature" TEXT,
    "premium" DOUBLE PRECISION NOT NULL,
    "status" TEXT NOT NULL,
    "paidAt" TIMESTAMP(3),
    "validFrom" TIMESTAMP(3),
    "validUntil" TIMESTAMP(3),
    "insurerValidatedAt" TIMESTAMP(3),
    "riskScore" INTEGER,
    "rejectedReason" TEXT,
    "signedQuoteStorageKey" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InsuranceContract_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContractStoredDocument" (
    "id" TEXT NOT NULL,
    "contractId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ContractStoredDocument_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContractLifecyclePayment" (
    "id" TEXT NOT NULL,
    "contractId" TEXT NOT NULL,
    "molliePaymentId" TEXT NOT NULL,
    "amount" DOUBLE PRECISION NOT NULL,
    "status" TEXT NOT NULL,
    "paidAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ContractLifecyclePayment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContractActionLog" (
    "id" TEXT NOT NULL,
    "contractId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "details" TEXT,
    "actorEmail" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ContractActionLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SepaSubscription" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "mollieCustomerId" TEXT NOT NULL,
    "mollieMandateId" TEXT,
    "primeAnnuelle" DOUBLE PRECISION NOT NULL,
    "trimestresSepaPayes" INTEGER NOT NULL DEFAULT 0,
    "periodicite" TEXT NOT NULL DEFAULT 'trimestriel',
    "firstTrimesterPaidAt" TIMESTAMP(3),
    "nextSepaDue" TIMESTAMP(3),
    "status" TEXT NOT NULL DEFAULT 'active',
    "lastError" TEXT,
    "sepaPendingPaymentId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SepaSubscription_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UserDocument" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "filename" TEXT NOT NULL,
    "filepath" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UserDocument_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Sinistre" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "userDocumentId" TEXT,
    "dateSinistre" TIMESTAMP(3) NOT NULL,
    "montantIndemnisation" DOUBLE PRECISION,
    "description" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Sinistre_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ActivityGroup" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "definition" TEXT,
    "version" TEXT NOT NULL DEFAULT 'france-assureurs-2019',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ActivityGroup_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Activity" (
    "id" TEXT NOT NULL,
    "groupId" TEXT NOT NULL,
    "groupCode" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "definition" TEXT NOT NULL,
    "includedWorks" TEXT,
    "excludedWorks" TEXT,
    "relatedActivities" TEXT,
    "isAccessoryAllowed" BOOLEAN NOT NULL DEFAULT false,
    "version" TEXT NOT NULL DEFAULT 'france-assureurs-2019',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Activity_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SubActivity" (
    "id" TEXT NOT NULL,
    "activityId" TEXT NOT NULL,
    "groupCode" TEXT NOT NULL,
    "activityCode" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "includedWorks" TEXT,
    "excludedWorks" TEXT,
    "relatedActivities" TEXT,
    "version" TEXT NOT NULL DEFAULT 'france-assureurs-2019',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SubActivity_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MissingSubActivity" (
    "id" TEXT NOT NULL,
    "userId" TEXT,
    "userInput" TEXT NOT NULL,
    "suggestedGroupCode" TEXT,
    "suggestedGroupName" TEXT,
    "suggestedActivityCode" TEXT,
    "suggestedActivityName" TEXT,
    "suggestedSubActivityCode" TEXT,
    "suggestedSubActivityName" TEXT,
    "confidence" DOUBLE PRECISION,
    "validated" BOOLEAN NOT NULL DEFAULT false,
    "occurrenceCount" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MissingSubActivity_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Document" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "numero" TEXT NOT NULL,
    "data" TEXT NOT NULL,
    "verificationToken" TEXT,
    "status" TEXT NOT NULL DEFAULT 'valide',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Document_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Payment" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "molliePaymentId" TEXT NOT NULL,
    "amount" DOUBLE PRECISION NOT NULL,
    "status" TEXT NOT NULL,
    "paidAt" TIMESTAMP(3),
    "metadata" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Payment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AvenantFee" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "amount" DOUBLE PRECISION NOT NULL DEFAULT 60,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "paidAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AvenantFee_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DevisLead" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "raisonSociale" TEXT,
    "siret" TEXT,
    "primeAnnuelle" DOUBLE PRECISION,
    "rappelSentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DevisLead_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DevisEtudeLead" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "raisonSociale" TEXT,
    "siret" TEXT,
    "data" TEXT NOT NULL,
    "statut" TEXT NOT NULL DEFAULT 'pending',
    "primeProposee" DOUBLE PRECISION,
    "miseEnvoyeeAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DevisEtudeLead_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DevisDommageOuvrageLead" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "data" TEXT NOT NULL,
    "coutTotal" DOUBLE PRECISION,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DevisDommageOuvrageLead_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DevisRcFabriquantLead" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "data" TEXT NOT NULL,
    "statut" TEXT NOT NULL DEFAULT 'a_traiter',
    "notesInternes" TEXT,
    "primeProposee" DOUBLE PRECISION,
    "propositionEnvoyeeAt" TIMESTAMP(3),
    "lastWhatsappClickAt" TIMESTAMP(3),
    "lastWhatsappSource" TEXT,
    "lastWhatsappRef" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DevisRcFabriquantLead_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DevisAssuranceTitreLead" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "data" TEXT NOT NULL,
    "statut" TEXT NOT NULL DEFAULT 'a_traiter',
    "notesInternes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DevisAssuranceTitreLead_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PendingSignature" (
    "id" TEXT NOT NULL,
    "signatureRequestId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "contractData" TEXT NOT NULL,
    "contractNumero" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PendingSignature_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DevoirConseilLog" (
    "id" TEXT NOT NULL,
    "email" TEXT,
    "userId" TEXT,
    "page" TEXT NOT NULL,
    "produit" TEXT NOT NULL,
    "acceptedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DevoirConseilLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PasswordResetToken" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PasswordResetToken_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ResiliationLog" (
    "id" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "adminEmail" TEXT NOT NULL,
    "motif" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ResiliationLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ResiliationRequest" (
    "id" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "motif" TEXT,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "approvedAt" TIMESTAMP(3),
    "approvedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ResiliationRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DevisDraft" (
    "id" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "data" TEXT NOT NULL,
    "produit" TEXT NOT NULL DEFAULT 'decennale',
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DevisDraft_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClientNote" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "adminEmail" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClientNote_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdminActivityLog" (
    "id" TEXT NOT NULL,
    "adminEmail" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "targetType" TEXT,
    "targetId" TEXT,
    "details" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AdminActivityLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WhatsappClickLog" (
    "id" TEXT NOT NULL,
    "target" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "text" TEXT,
    "reference" TEXT,
    "leadType" TEXT,
    "leadId" TEXT,
    "userId" TEXT,
    "userEmail" TEXT,
    "ip" TEXT,
    "userAgent" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WhatsappClickLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContractCounter" (
    "year" INTEGER NOT NULL,
    "product" TEXT NOT NULL,
    "lastSeq" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "ContractCounter_pkey" PRIMARY KEY ("year","product")
);

-- CreateTable
CREATE TABLE "AdsConnection" (
    "id" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "accountEmail" TEXT,
    "customerId" TEXT,
    "refreshTokenEncrypted" TEXT NOT NULL,
    "connectedByEmail" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AdsConnection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PdfGenerationLog" (
    "id" TEXT NOT NULL,
    "contractNumber" TEXT NOT NULL,
    "productType" TEXT NOT NULL,
    "documentType" TEXT NOT NULL,
    "userId" TEXT,
    "generatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "metadata" TEXT,

    CONSTRAINT "PdfGenerationLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE UNIQUE INDEX "InsuranceContract_contractNumber_key" ON "InsuranceContract"("contractNumber");

-- CreateIndex
CREATE UNIQUE INDEX "ContractStoredDocument_contractId_type_key" ON "ContractStoredDocument"("contractId", "type");

-- CreateIndex
CREATE UNIQUE INDEX "ContractLifecyclePayment_molliePaymentId_key" ON "ContractLifecyclePayment"("molliePaymentId");

-- CreateIndex
CREATE UNIQUE INDEX "SepaSubscription_userId_key" ON "SepaSubscription"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "UserDocument_userId_type_key" ON "UserDocument"("userId", "type");

-- CreateIndex
CREATE UNIQUE INDEX "ActivityGroup_code_key" ON "ActivityGroup"("code");

-- CreateIndex
CREATE UNIQUE INDEX "Activity_code_key" ON "Activity"("code");

-- CreateIndex
CREATE INDEX "Activity_groupId_idx" ON "Activity"("groupId");

-- CreateIndex
CREATE INDEX "Activity_groupCode_idx" ON "Activity"("groupCode");

-- CreateIndex
CREATE UNIQUE INDEX "SubActivity_code_key" ON "SubActivity"("code");

-- CreateIndex
CREATE INDEX "SubActivity_activityId_idx" ON "SubActivity"("activityId");

-- CreateIndex
CREATE INDEX "SubActivity_groupCode_idx" ON "SubActivity"("groupCode");

-- CreateIndex
CREATE INDEX "SubActivity_activityCode_idx" ON "SubActivity"("activityCode");

-- CreateIndex
CREATE INDEX "MissingSubActivity_userInput_idx" ON "MissingSubActivity"("userInput");

-- CreateIndex
CREATE UNIQUE INDEX "missing_sub_activity_user_input_unique" ON "MissingSubActivity"("userId", "userInput");

-- CreateIndex
CREATE UNIQUE INDEX "Document_numero_key" ON "Document"("numero");

-- CreateIndex
CREATE UNIQUE INDEX "Document_verificationToken_key" ON "Document"("verificationToken");

-- CreateIndex
CREATE UNIQUE INDEX "Payment_molliePaymentId_key" ON "Payment"("molliePaymentId");

-- CreateIndex
CREATE UNIQUE INDEX "PendingSignature_signatureRequestId_key" ON "PendingSignature"("signatureRequestId");

-- CreateIndex
CREATE UNIQUE INDEX "PasswordResetToken_token_key" ON "PasswordResetToken"("token");

-- CreateIndex
CREATE UNIQUE INDEX "DevisDraft_token_key" ON "DevisDraft"("token");

-- CreateIndex
CREATE UNIQUE INDEX "AdsConnection_provider_key" ON "AdsConnection"("provider");

-- AddForeignKey
ALTER TABLE "InsuranceContract" ADD CONSTRAINT "InsuranceContract_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContractStoredDocument" ADD CONSTRAINT "ContractStoredDocument_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "InsuranceContract"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContractLifecyclePayment" ADD CONSTRAINT "ContractLifecyclePayment_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "InsuranceContract"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContractActionLog" ADD CONSTRAINT "ContractActionLog_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "InsuranceContract"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SepaSubscription" ADD CONSTRAINT "SepaSubscription_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserDocument" ADD CONSTRAINT "UserDocument_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Sinistre" ADD CONSTRAINT "Sinistre_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Sinistre" ADD CONSTRAINT "Sinistre_userDocumentId_fkey" FOREIGN KEY ("userDocumentId") REFERENCES "UserDocument"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Activity" ADD CONSTRAINT "Activity_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "ActivityGroup"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SubActivity" ADD CONSTRAINT "SubActivity_activityId_fkey" FOREIGN KEY ("activityId") REFERENCES "Activity"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MissingSubActivity" ADD CONSTRAINT "MissingSubActivity_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Document" ADD CONSTRAINT "Document_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AvenantFee" ADD CONSTRAINT "AvenantFee_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PasswordResetToken" ADD CONSTRAINT "PasswordResetToken_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ResiliationLog" ADD CONSTRAINT "ResiliationLog_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ResiliationRequest" ADD CONSTRAINT "ResiliationRequest_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ResiliationRequest" ADD CONSTRAINT "ResiliationRequest_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClientNote" ADD CONSTRAINT "ClientNote_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
