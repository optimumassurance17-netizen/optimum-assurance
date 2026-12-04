import { Prisma } from "@/lib/prisma-client"
import { prisma } from "@/lib/prisma"
import { getNextNumero } from "@/lib/documents"
import {
  LOCAL_SIGNED_DOCUMENT_TYPE,
  LOCAL_SIGNED_PDF_KEY,
  MAX_LOCAL_SIGNED_PDF_BYTES,
  decodeStoredPdfBase64,
  readContractObject,
  safeLogMessage,
} from "@/lib/esign/local-signature-fallback"

function isUniqueConstraint(error: unknown): boolean {
  return (
    (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") ||
    (typeof error === "object" && error !== null && "code" in error && (error as { code?: unknown }).code === "P2002")
  )
}

/**
 * Range le PDF signé dans une pièce à part.
 * Le contrat lui-même reste un petit JSON : le relire ne doit pas faire échouer la signature.
 */
export async function storeLocalSignedPdf(input: {
  userId: string
  signatureRequestId: string
  pdfBase64: string
  extra?: Record<string, unknown>
}): Promise<string | null> {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const created = await prisma.document.create({
        data: {
          userId: input.userId,
          type: LOCAL_SIGNED_DOCUMENT_TYPE,
          numero: await getNextNumero(LOCAL_SIGNED_DOCUMENT_TYPE),
          data: JSON.stringify({
            [LOCAL_SIGNED_PDF_KEY]: input.pdfBase64,
            signatureRequestId: input.signatureRequestId,
            ...(input.extra ?? {}),
          }),
          status: "valide",
        },
        select: { id: true },
      })
      return created.id
    } catch (error) {
      if (isUniqueConstraint(error)) continue
      console.warn("[store-signed-pdf] archive non créée:", safeLogMessage(error))
      return null
    }
  }
  console.warn("[store-signed-pdf] numéro d'archive indisponible")
  return null
}

export async function loadLocalSignedPdf(documentId: string): Promise<Uint8Array | null> {
  const id = documentId.trim()
  if (!id) return null
  const doc = await prisma.document.findUnique({
    where: { id },
    select: { type: true, data: true },
  })
  if (!doc || doc.type !== LOCAL_SIGNED_DOCUMENT_TYPE) return null
  const stored = readContractObject(doc.data)
  return decodeStoredPdfBase64(stored?.[LOCAL_SIGNED_PDF_KEY], MAX_LOCAL_SIGNED_PDF_BYTES)
}
