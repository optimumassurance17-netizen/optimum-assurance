import { sha256Hex } from "@/lib/esign/hash-pdf"
import {
  LOCAL_SIGNED_PDF_KEY,
  MAX_LOCAL_SIGNED_PDF_BYTES,
  decodeStoredPdfBase64,
} from "@/lib/esign/local-signature-fallback"

export class SignedPdfUnavailableError extends Error {
  constructor() {
    super("Le PDF signé est indisponible ou son intégrité n’a pas pu être confirmée. Contactez votre courtier.")
  }
}

export function hasSignedContractEvidence(data: Record<string, unknown>): boolean {
  return [LOCAL_SIGNED_PDF_KEY, "localSignatureAudit", "decennaleSignatureRequestId"]
    .some((key) => Object.hasOwn(data, key))
}

/**
 * L’archive reste la source du PDF signé. Les anciennes archives sans empreinte
 * restent téléchargeables ; une empreinte enregistrée n’est jamais ignorée.
 */
export function readSignedPdf(data: Record<string, unknown> | null): Uint8Array {
  const bytes = decodeStoredPdfBase64(data?.[LOCAL_SIGNED_PDF_KEY], MAX_LOCAL_SIGNED_PDF_BYTES)
  if (!data || !bytes) throw new SignedPdfUnavailableError()

  const audit = data.localSignatureAudit
  const hashes: unknown[] = []
  if (Object.hasOwn(data, "documentHash")) hashes.push(data.documentHash)
  if (Object.hasOwn(data, "localSignatureAudit")) {
    hashes.push(audit && typeof audit === "object" && "documentHash" in audit ? audit.documentHash : null)
  }
  if (hashes.length) {
    const actualHash = sha256Hex(bytes)
    if (hashes.some((hash) => hash !== actualHash)) throw new SignedPdfUnavailableError()
  }
  return bytes
}
