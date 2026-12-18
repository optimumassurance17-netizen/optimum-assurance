import { isExistingDecennaleSignature } from "@/lib/esign/existing-decennale-signature-data"
import { readContractObject } from "@/lib/esign/local-signature-fallback"
import { normalizeSignatureEmail } from "@/lib/esign/signature-recipient"
import { CONTRACT_STATUS } from "@/lib/insurance-contract-status"
import { prisma } from "@/lib/prisma"

export async function existingSignatureIsCurrent(pending: { userId: string; contractData: string }, email: string) {
  const data = readContractObject(pending.contractData)
  if (data?.existingDecennaleSignature !== true) return true
  const recipient = normalizeSignatureEmail(email)
  if (!isExistingDecennaleSignature(data) || !recipient || normalizeSignatureEmail(data.signatureRecipientEmail) !== recipient ||
      Number.isNaN(Date.parse(data.contractUpdatedAt))) return false
  const contract = await prisma.insuranceContract.findFirst({
    where: {
      id: data.insuranceContractId, userId: pending.userId, productType: "decennale",
      status: { in: [CONTRACT_STATUS.approved, CONTRACT_STATUS.paid] },
      insurerValidatedAt: { not: null }, updatedAt: new Date(data.contractUpdatedAt),
      OR: [{ validUntil: null }, { validUntil: { gte: new Date() } }],
    },
    select: { signedQuoteStorageKey: true },
  })
  return Boolean(contract && !contract.signedQuoteStorageKey?.trim())
}
