import { prisma } from "@/lib/prisma"
import { PdfValidationError } from "@/lib/pdf/errors"

/** Un PDF SaaS activé sur accord assureur ne peut pas être produit avec les données POST du demandeur. */
export async function assertStandaloneCertificateAllowed(contractNumber: string): Promise<void> {
  if (typeof contractNumber !== "string" || !contractNumber.trim()) return
  const contract = await prisma.insuranceContract.findUnique({
    where: { contractNumber: contractNumber.trim() },
    select: { manualActivation: { select: { contractId: true } } },
  })
  if (contract?.manualActivation) {
    throw new PdfValidationError("Cette attestation doit être téléchargée depuis l’espace client.", "CERTIFICATE_BLOCKED")
  }
}
