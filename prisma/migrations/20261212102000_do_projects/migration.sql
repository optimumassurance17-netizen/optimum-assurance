ALTER TABLE "DevisDommageOuvrageLead"
  ADD COLUMN "userId" TEXT,
  ADD COLUMN "submissionKey" TEXT,
  ADD COLUMN "etudeJson" TEXT,
  ADD COLUMN "estimationNumber" TEXT;

CREATE UNIQUE INDEX "DevisDommageOuvrageLead_userId_submissionKey_key" ON "DevisDommageOuvrageLead"("userId", "submissionKey");
CREATE UNIQUE INDEX "DevisDommageOuvrageLead_estimationNumber_key" ON "DevisDommageOuvrageLead"("estimationNumber");
ALTER TABLE "DevisDommageOuvrageLead" ADD CONSTRAINT "DevisDommageOuvrageLead_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "InsuranceContract" ADD COLUMN "doProjectId" TEXT;
CREATE UNIQUE INDEX "InsuranceContract_doProjectId_key" ON "InsuranceContract"("doProjectId");
ALTER TABLE "InsuranceContract" ADD CONSTRAINT "InsuranceContract_doProjectId_fkey"
  FOREIGN KEY ("doProjectId") REFERENCES "DevisDommageOuvrageLead"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "UserDocument" ADD COLUMN "doProjectScope" TEXT NOT NULL DEFAULT '';
CREATE UNIQUE INDEX "UserDocument_userId_type_doProjectScope_key" ON "UserDocument"("userId", "type", "doProjectScope");
DROP INDEX "UserDocument_userId_type_key";
