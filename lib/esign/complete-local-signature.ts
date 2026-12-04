import type { PendingSignature } from "@/lib/prisma-client"
import { applyPendingFinalize } from "@/lib/pending-signature-finalize"
import { applySignatureToPdf } from "@/lib/esign/apply-signature-to-pdf"
import { sha256Hex } from "@/lib/esign/hash-pdf"
import {
  FALLBACK_PDF_KEY,
  LOCAL_SIGNATURE_PROVIDER,
  LOCAL_SIGNED_PDF_KEY,
  MAX_LOCAL_SIGNED_PDF_BYTES,
  decodeStoredPdfBase64,
  isLocalCustomPdfContract,
  isLocalFallbackContract,
  isRebuildableDecennaleContract,
  readContractObject,
  safeLogMessage,
} from "@/lib/esign/local-signature-fallback"
import { renderPendingDecennalePdf } from "@/lib/esign/render-pending-decennale-pdf"
import { LocalSignatureError } from "@/lib/esign/local-signature-error"
import { completeDoQuoteSignature } from "@/lib/esign/complete-do-quote-signature"
import { storeLocalSignedPdf } from "@/lib/esign/store-signed-pdf"
import { isDoQuoteSignatureData } from "@/lib/do-quote-signature-rules"

export { LocalSignatureError } from "@/lib/esign/local-signature-error"

type LocalSignatureInput = {
  pending: PendingSignature
  signaturePngDataUrl: string
  email: string
  ip: string | null
  userAgent: string | null
}

/** Signe le PDF stocké dans le dossier, puis crée le contrat sans Supabase. */
export async function completeLocalSignature(input: LocalSignatureInput) {
  const raw = readContractObject(input.pending.contractData)
  if (isDoQuoteSignatureData(raw)) {
    return completeDoQuoteSignature(input)
  }
  if (raw && isLocalCustomPdfContract(raw)) {
    return completeLocalCustomPdfSignature(input)
  }
  return completeLocalDecennaleSignature(input)
}

async function completeLocalCustomPdfSignature(
  input: LocalSignatureInput
): Promise<{ documentHash: string; signedDocumentUrl: string }> {
  const raw = readContractObject(input.pending.contractData)
  if (!raw || !isLocalCustomPdfContract(raw)) {
    throw new LocalSignatureError("Demande de signature introuvable.", 404)
  }
  const original = decodeStoredPdfBase64(raw[FALLBACK_PDF_KEY])
  if (!original) {
    throw new LocalSignatureError("Le PDF du contrat est illisible.", 422)
  }
  const signedAtIso = new Date().toISOString()
  let signedBytes: Uint8Array
  try {
    signedBytes = await applySignatureToPdf(original, input.signaturePngDataUrl, input.email, signedAtIso)
  } catch (error) {
    const message = error instanceof Error ? error.message : "Traitement PDF impossible."
    throw new LocalSignatureError(message, 422)
  }
  if (signedBytes.byteLength > MAX_LOCAL_SIGNED_PDF_BYTES) {
    throw new LocalSignatureError("Le PDF signé est trop volumineux.", 422)
  }
  const documentHash = sha256Hex(signedBytes)
  await applyPendingFinalize(input.pending, {
    localSignedPdfBase64: Buffer.from(signedBytes).toString("base64"),
  })
  return { documentHash, signedDocumentUrl: "/espace-client" }
}

/**
 * Appose la signature sur le PDF stocké dans le dossier, puis crée le contrat décennale
 * sans clé de stockage Supabase.
 */
export async function completeLocalDecennaleSignature(input: LocalSignatureInput): Promise<{ documentHash: string; signedDocumentUrl: string }> {
  const raw = readContractObject(input.pending.contractData)
  if (!raw || !isLocalFallbackContract(raw)) {
    throw new LocalSignatureError("Demande de signature introuvable.", 404)
  }

  const original = decodeStoredPdfBase64(raw[FALLBACK_PDF_KEY])
  if (!original) {
    throw new LocalSignatureError("Le PDF du contrat est illisible.", 422)
  }

  return completeDecennaleSignatureFromPdf({ ...input, originalPdf: original })
}

/** Signe un contrat décennale reconstruit quand le PDF n'est pas déjà stocké dans le dossier. */
export async function completeRebuiltDecennaleSignature(input: {
  pending: PendingSignature
  signaturePngDataUrl: string
  email: string
  ip: string | null
  userAgent: string | null
}): Promise<{ documentHash: string; signedDocumentUrl: string }> {
  const raw = readContractObject(input.pending.contractData)
  if (!raw || !isRebuildableDecennaleContract(raw)) {
    throw new LocalSignatureError("Ce dossier ne peut pas être signé sans le stockage.", 409)
  }
  let original: Uint8Array
  try {
    original = await renderPendingDecennalePdf(raw, input.pending.contractNumero)
  } catch (error) {
    console.error("[signature] reconstruction PDF", safeLogMessage(error))
    throw new LocalSignatureError("Le contrat n'a pas pu être préparé pour la signature.", 422)
  }
  return completeDecennaleSignatureFromPdf({ ...input, originalPdf: original })
}

export async function completeDecennaleSignatureFromPdf(input: {
  pending: PendingSignature
  originalPdf: Uint8Array
  signaturePngDataUrl: string
  email: string
  ip: string | null
  userAgent: string | null
}): Promise<{ documentHash: string; signedDocumentUrl: string }> {
  const raw = readContractObject(input.pending.contractData)
  if (!raw) {
    throw new LocalSignatureError("Dossier de signature illisible.", 422)
  }

  const signedAtIso = new Date().toISOString()
  let signedBytes: Uint8Array
  try {
    signedBytes = await applySignatureToPdf(input.originalPdf, input.signaturePngDataUrl, input.email, signedAtIso)
  } catch (error) {
    const message = error instanceof Error ? error.message : "Traitement PDF impossible."
    throw new LocalSignatureError(message, 422)
  }

  const documentHash = sha256Hex(signedBytes)
  const signedPdfBase64 = Buffer.from(signedBytes).toString("base64")
  const signedPdfDocumentId = await storeLocalSignedPdf({
    userId: input.pending.userId,
    signatureRequestId: input.pending.signatureRequestId,
    pdfBase64: signedPdfBase64,
    extra: {
      documentHash,
      signedAt: signedAtIso,
      signerEmail: input.email,
    },
  })
  const nextData: Record<string, unknown> = { ...raw }
  delete nextData[FALLBACK_PDF_KEY]
  delete nextData[LOCAL_SIGNED_PDF_KEY]
  nextData.signatureProvider = LOCAL_SIGNATURE_PROVIDER
  nextData.signatureRequestId = input.pending.signatureRequestId
  if (signedPdfDocumentId) nextData.signedPdfDocumentId = signedPdfDocumentId
  nextData.localSignatureAudit = {
    provider: LOCAL_SIGNATURE_PROVIDER,
    email: input.email,
    signedAt: signedAtIso,
    documentHash,
    ip: input.ip ? input.ip.slice(0, 80) : null,
    userAgent: input.userAgent ? input.userAgent.slice(0, 300) : null,
  }

  const finalized = await applyPendingFinalize({
    ...input.pending,
    contractData: JSON.stringify(nextData),
  })

  return {
    documentHash,
    signedDocumentUrl: finalized.documentId
      ? `/api/documents/${finalized.documentId}/pdf`
      : "/espace-client",
  }
}
