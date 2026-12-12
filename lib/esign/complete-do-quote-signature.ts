import type { PendingSignature } from "@/lib/prisma-client"
import { prisma } from "@/lib/prisma"
import { getNextNumero } from "@/lib/documents"
import { logContractAction } from "@/lib/insurance-contract-service"
import { applySignatureToPdf } from "@/lib/esign/apply-signature-to-pdf"
import { buildLocalSignatureArchive } from "@/lib/esign/local-signature-archive"
import {
  FALLBACK_PDF_KEY,
  LOCAL_DOCUMENT_KEY_PREFIX,
  LOCAL_SIGNED_DOCUMENT_TYPE,
  MAX_LOCAL_SIGNED_PDF_BYTES,
  decodeStoredPdfBase64,
  readContractObject,
} from "@/lib/esign/local-signature-fallback"
import { LocalSignatureError } from "@/lib/esign/local-signature-error"
import { requireMatchingSignerEmail } from "@/lib/esign/signature-recipient"
import { lockDoQuoteForSignature } from "@/lib/do-quote-signature-lock"
import {
  doQuotePaymentAllowed,
  doQuoteAfterSignPath,
  isDoQuoteSignatureData,
} from "@/lib/do-quote-signature-rules"

type LocalSignatureInput = {
  pending: PendingSignature
  signaturePngDataUrl: string
  email: string
  ip: string | null
  userAgent: string | null
}

/** Signe le devis DO déjà émis et débloque le virement. Ne crée pas un second contrat. */
export async function completeDoQuoteSignature(
  input: LocalSignatureInput
): Promise<{ documentHash: string; signedDocumentUrl: string }> {
  const raw = readContractObject(input.pending.contractData)
  if (!isDoQuoteSignatureData(raw)) {
    throw new LocalSignatureError("Demande de signature introuvable.", 404)
  }
  const email = await requireMatchingSignerEmail(input.pending.userId, raw, input.email)
  const contractId = raw.insuranceContractId.trim()
  const original = decodeStoredPdfBase64(raw[FALLBACK_PDF_KEY])
  if (!original) {
    throw new LocalSignatureError("Le PDF du devis est illisible.", 422)
  }

  const signedAtIso = new Date().toISOString()
  let signedBytes: Uint8Array
  try {
    signedBytes = await applySignatureToPdf(original, input.signaturePngDataUrl, email, signedAtIso)
  } catch (error) {
    const message = error instanceof Error ? error.message : "Traitement PDF impossible."
    throw new LocalSignatureError(message, 422)
  }
  if (signedBytes.byteLength > MAX_LOCAL_SIGNED_PDF_BYTES) {
    throw new LocalSignatureError("Le PDF signé est trop volumineux.", 422)
  }

  const proof = buildLocalSignatureArchive({
    signatureRequestId: input.pending.signatureRequestId,
    original,
    signed: signedBytes,
    signerEmail: email,
    signedAt: signedAtIso,
    ip: input.ip,
    userAgent: input.userAgent,
  })
  const { documentHash } = proof
  const numero = await getNextNumero(LOCAL_SIGNED_DOCUMENT_TYPE)
  await prisma.$transaction(async (tx) => {
    const dossier = { id: contractId, userId: input.pending.userId, productType: "do", status: { not: "rejected" } }
    const contract = await lockDoQuoteForSignature(tx, contractId)
    if (!contract || contract.userId !== input.pending.userId || contract.status === "rejected") {
      throw new LocalSignatureError("Le devis à signer est introuvable.", 404)
    }
    if (doQuotePaymentAllowed("do", contract.signedQuoteStorageKey)) {
      throw new LocalSignatureError("Le devis a déjà été signé.", 409)
    }

    const consumed = await tx.pendingSignature.deleteMany({
      where: { signatureRequestId: input.pending.signatureRequestId, userId: input.pending.userId },
    })
    if (!consumed.count) throw new LocalSignatureError("Cette demande de signature n’est plus disponible.", 409)

    const archive = await tx.document.create({
      data: {
        userId: input.pending.userId,
        type: LOCAL_SIGNED_DOCUMENT_TYPE,
        numero,
        data: JSON.stringify({
          ...proof,
          insuranceContractId: contractId,
        }),
        status: "valide",
      },
    })
    const updated = await tx.insuranceContract.updateMany({
      where: { ...dossier, signedQuoteStorageKey: contract.signedQuoteStorageKey },
      data: { signedQuoteStorageKey: `${LOCAL_DOCUMENT_KEY_PREFIX}${archive.id}` },
    })
    if (!updated.count) throw new LocalSignatureError("Le devis a changé. Rechargez votre dossier.", 409)
  })
  try {
    await logContractAction(contractId, "do_quote_signed", {
      signatureRequestId: input.pending.signatureRequestId,
      documentHash,
      signerEmail: email,
      ip: input.ip,
      userAgent: input.userAgent,
    })
  } catch (error) {
    // Le devis est signé et la demande supprimée : un journal manquant ne doit pas afficher un échec.
    console.warn("[complete-do-quote-signature] journal non écrit:", error)
  }

  return { documentHash, signedDocumentUrl: doQuoteAfterSignPath(typeof raw.doProjectId === "string" ? raw.doProjectId : null) }
}
