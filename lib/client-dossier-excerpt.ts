import { closeContractExcerpt } from "@/lib/decennale-contract-data"
import { prisma } from "@/lib/prisma"

function asDate(value: Date | string): Date {
  const date = value instanceof Date ? value : new Date(value)
  return Number.isNaN(date.getTime()) ? new Date(0) : date
}

export type ContratExcerpt = {
  id: string
  numero: string
  status: string
  createdAt: Date
  data: string
}

export type PendingSignatureExcerpt = {
  signatureRequestId: string
  contractNumero: string
  createdAt: Date
  contractData: string
}

/**
 * Contrats du client sans le PDF signé.
 * Le relire en entier fait échouer le mandat SEPA et le paiement.
 */
export async function loadContratExcerpts(userId: string, limit = 20): Promise<ContratExcerpt[]> {
  const take = Math.min(200, Math.max(1, Math.floor(limit)))
  const rows = await prisma.$queryRaw<
    Array<{ id: string; numero: string; status: string; createdAt: Date | string; excerpt: string | null }>
  >`
    SELECT id, numero, status, "createdAt",
      CASE
        WHEN strpos(data, '"localSignedPdfBase64"') > 1 THEN left(data, strpos(data, '"localSignedPdfBase64"') - 1)
        WHEN strpos(data, '"fallbackPdfBase64"') > 1 THEN left(data, strpos(data, '"fallbackPdfBase64"') - 1)
        ELSE left(data, 200000)
      END AS excerpt
    FROM "Document"
    WHERE "userId" = ${userId} AND type = 'contrat'
    ORDER BY "createdAt" DESC
    LIMIT ${take}
  `
  return rows.map((row) => ({
    id: row.id,
    numero: row.numero,
    status: row.status,
    createdAt: asDate(row.createdAt),
    data: closeContractExcerpt(row.excerpt ?? ""),
  }))
}

/** Signatures en attente, sans le PDF du devis. */
export async function loadPendingSignatureExcerpts(
  userId: string,
  options?: { since?: Date; limit?: number }
): Promise<PendingSignatureExcerpt[]> {
  const take = Math.min(200, Math.max(1, Math.floor(options?.limit ?? 20)))
  const since = options?.since ?? new Date(0)
  const rows = await prisma.$queryRaw<
    Array<{
      signatureRequestId: string
      contractNumero: string
      createdAt: Date | string
      excerpt: string | null
    }>
  >`
    SELECT "signatureRequestId", "contractNumero", "createdAt",
      CASE
        WHEN strpos("contractData", '"fallbackPdfBase64"') > 1 THEN left("contractData", strpos("contractData", '"fallbackPdfBase64"') - 1)
        WHEN strpos("contractData", '"localSignedPdfBase64"') > 1 THEN left("contractData", strpos("contractData", '"localSignedPdfBase64"') - 1)
        ELSE left("contractData", 200000)
      END AS excerpt
    FROM "PendingSignature"
    WHERE "userId" = ${userId} AND "createdAt" > ${since}
    ORDER BY "createdAt" DESC
    LIMIT ${take}
  `
  return rows.map((row) => ({
    signatureRequestId: row.signatureRequestId,
    contractNumero: row.contractNumero,
    createdAt: asDate(row.createdAt),
    contractData: closeContractExcerpt(row.excerpt ?? ""),
  }))
}
