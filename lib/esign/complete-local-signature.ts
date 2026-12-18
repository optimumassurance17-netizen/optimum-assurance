import type { PendingSignature } from "@/lib/prisma-client"
import { applyPendingFinalize } from "@/lib/pending-signature-finalize"
import { applySignatureToPdf } from "@/lib/esign/apply-signature-to-pdf"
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
} from "@/lib/esign/local-signature-fallback"
import { renderPendingDecennalePdf } from "@/lib/esign/render-pending-decennale-pdf"
import { LocalSignatureError } from "@/lib/esign/local-signature-error"
import { buildLocalSignatureArchive } from "@/lib/esign/local-signature-archive"
import { requireMatchingSignerEmail } from "@/lib/esign/signature-recipient"
import { completeDoQuoteSignature } from "@/lib/esign/complete-do-quote-signature"
import { isDoQuoteSignatureData } from "@/lib/do-quote-signature-rules"
import { DecennaleQuoteError } from "@/lib/decennale-quote-replacement.server"
import { completeExistingDecennaleSignature } from "@/lib/existing-decennale-signature"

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
  if (raw?.existingDecennaleSignature === true) {
    return completeExistingDecennaleSignature(input)
  }
  if (!raw || raw.doQuoteFlow === true || (!isLocalCustomPdfContract(raw) && !isLocalFallbackContract(raw))) {
    throw new LocalSignatureError("Demande de signature introuvable.", 404)
  }
  const email = await requireMatchingSignerEmail(input.pending.userId, raw, input.email)
  if (isLocalCustomPdfContract(raw)) {
    return completeLocalCustomPdfSignature({ ...input, email }, raw)
  }
  return completeLocalDecennaleSignature({ ...input, email }, raw)
}

async function completeLocalCustomPdfSignature(
  input: LocalSignatureInput,
  raw: Record<string, unknown>
): Promise<{ documentHash: string; signedDocumentUrl: string }> {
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
  const archive = buildLocalSignatureArchive({
    signatureRequestId: input.pending.signatureRequestId,
    original,
    signed: signedBytes,
    signerEmail: input.email,
    signedAt: signedAtIso,
    ip: input.ip,
    userAgent: input.userAgent,
  })
  await applyPendingFinalize(input.pending, archive)
  return { documentHash: archive.documentHash, signedDocumentUrl: "/espace-client" }
}

/**
 * Appose la signature sur le PDF stocké dans le dossier, puis crée le contrat décennale
 * sans clé de stockage Supabase.
 */
async function completeLocalDecennaleSignature(input: LocalSignatureInput, raw: Record<string, unknown>) {
  const original = decodeStoredPdfBase64(raw[FALLBACK_PDF_KEY])
  if (!original) {
    throw new LocalSignatureError("Le PDF du contrat est illisible.", 422)
  }

  return completeDecennaleSignatureFromPdf(input, raw, original)
}

/** Signe un contrat décennale reconstruit quand le PDF n'est pas déjà stocké dans le dossier. */
export async function completeRebuiltDecennaleSignature(input: LocalSignatureInput) {
  const raw = readContractObject(input.pending.contractData)
  if (!raw || raw.doQuoteFlow === true || !isRebuildableDecennaleContract(raw)) {
    throw new LocalSignatureError("Ce dossier ne peut pas être signé sans le stockage.", 409)
  }
  const email = await requireMatchingSignerEmail(input.pending.userId, raw, input.email)
  const original = await renderPendingDecennalePdf(raw, input.pending.contractNumero)
  return completeDecennaleSignatureFromPdf({ ...input, email }, raw, original)
}

async function completeDecennaleSignatureFromPdf(
  input: LocalSignatureInput,
  raw: Record<string, unknown>,
  original: Uint8Array
) {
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
  const { [LOCAL_SIGNED_PDF_KEY]: signedPdf, ...proof } = buildLocalSignatureArchive({
    signatureRequestId: input.pending.signatureRequestId,
    original,
    signed: signedBytes,
    signerEmail: input.email,
    signedAt: signedAtIso,
    ip: input.ip,
    userAgent: input.userAgent,
  })
  const nextData: Record<string, unknown> = { ...raw }
  delete nextData[FALLBACK_PDF_KEY]
  delete nextData.signatureRecipientEmail
  nextData.signatureProvider = LOCAL_SIGNATURE_PROVIDER
  nextData[LOCAL_SIGNED_PDF_KEY] = signedPdf
  nextData.localSignatureAudit = { ...proof, email: proof.signerEmail }

  const finalized = await applyPendingFinalize({
    ...input.pending,
    contractData: JSON.stringify(nextData),
  }).catch((error: unknown) => {
    if (error instanceof DecennaleQuoteError) throw new LocalSignatureError(error.message, error.status)
    throw error
  })

  return {
    documentHash: finalized.archivedDocumentHash ?? proof.documentHash,
    signedDocumentUrl: finalized.documentId
      ? `/api/documents/${finalized.documentId}/pdf`
      : "/espace-client",
  }
}
