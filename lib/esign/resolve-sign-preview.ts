import "server-only"
import {
  isLocalSignableContract,
  isRebuildableDecennaleContract,
  readContractObject,
  safeLogMessage,
} from "@/lib/esign/local-signature-fallback"
import { prisma } from "@/lib/prisma"
import { isQuoteExpired } from "@/lib/quote-validity"
import { isExistingDecennaleSignature } from "@/lib/esign/existing-decennale-signature-data"

export type SignPreview =
  | { kind: "local"; documentId: string; existingDecennaleContract?: true }
  | { kind: "expired" }
  | { kind: "missing" }

async function loadPending(id: string): Promise<{ contractData: string; createdAt: Date } | null> {
  try {
    return await prisma.pendingSignature.findUnique({
      where: { signatureRequestId: id },
      select: { contractData: true, createdAt: true },
    })
  } catch (error) {
    console.error("[esign] dossier signature", safeLogMessage(error))
    return null
  }
}

/** Aperçu du contrat à signer. Le PDF reste dans le dossier, sans Supabase. */
export async function resolveSignPreview(id: string): Promise<SignPreview> {
  const pending = await loadPending(id)
  if (!pending) return { kind: "missing" }
  const pendingData = readContractObject(pending.contractData)
  if (!isLocalSignableContract(pendingData) && !isRebuildableDecennaleContract(pendingData)) {
    return { kind: "missing" }
  }
  if (isQuoteExpired(pending.createdAt)) return { kind: "expired" }
  return { kind: "local", documentId: id, ...(isExistingDecennaleSignature(pendingData) ? { existingDecennaleContract: true } : {}) }
}

/** L’action est écrite dans la même transaction que l’archivage et la consommation du lien. */
export async function resolveExistingDecennaleSignatureReceipt(id: string) {
  const action = await prisma.contractActionLog.findFirst({
    where: {
      action: "signature_contrat_existant_terminee",
      details: { startsWith: `${JSON.stringify({ signatureRequestId: id }).slice(0, -1)},` },
    },
    select: { contract: { select: { id: true, userId: true, signedQuoteStorageKey: true } } },
  })
  return action?.contract ?? null
}
