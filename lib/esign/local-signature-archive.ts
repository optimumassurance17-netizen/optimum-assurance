import { sha256Hex } from "@/lib/esign/hash-pdf"
import { LOCAL_SIGNATURE_PROVIDER, LOCAL_SIGNED_PDF_KEY } from "@/lib/esign/local-signature-fallback"

export function buildLocalSignatureArchive(input: {
  signatureRequestId: string
  original: Uint8Array
  signed: Uint8Array
  signerEmail: string
  signedAt: string
  ip: string | null
  userAgent: string | null
}) {
  return {
    signatureRequestId: input.signatureRequestId,
    provider: LOCAL_SIGNATURE_PROVIDER,
    signerEmail: input.signerEmail,
    signedAt: input.signedAt,
    sourceDocumentHash: sha256Hex(input.original),
    documentHash: sha256Hex(input.signed),
    ip: input.ip?.slice(0, 80) || null,
    userAgent: input.userAgent?.slice(0, 300) || null,
    [LOCAL_SIGNED_PDF_KEY]: Buffer.from(input.signed).toString("base64"),
  }
}

export type LocalSignatureArchive = ReturnType<typeof buildLocalSignatureArchive>
