import { closeContractExcerpt } from "@/lib/decennale-contract-data"
import { prisma } from "@/lib/prisma"
import { Prisma } from "@/lib/prisma-client"

function asDate(value: Date | string): Date {
  const date = value instanceof Date ? value : new Date(value)
  return Number.isNaN(date.getTime()) ? new Date(0) : date
}

export type ContratExcerpt = {
  id: string
  userId: string
  numero: string
  status: string
  createdAt: Date
  data: string
}

export type PendingSignatureExcerpt = {
  id: string
  userId: string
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
    Array<{ id: string; userId: string; numero: string; status: string; createdAt: Date | string; excerpt: string | null }>
  >`
    SELECT id, "userId", numero, status, "createdAt",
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
    userId: row.userId,
    numero: row.numero,
    status: row.status,
    createdAt: asDate(row.createdAt),
    data: closeContractExcerpt(row.excerpt ?? ""),
  }))
}

/** Contrats de plusieurs clients, toujours sans le PDF. */
export async function loadContratExcerptsForUsers(userIds: string[]): Promise<ContratExcerpt[]> {
  const ids = [...new Set(userIds.map((id) => id.trim()).filter(Boolean))]
  if (ids.length === 0) return []
  const rows = await prisma.$queryRaw<
    Array<{ id: string; userId: string; numero: string; status: string; createdAt: Date | string; excerpt: string | null }>
  >`
    SELECT id, "userId", numero, status, "createdAt",
      CASE
        WHEN strpos(data, '"localSignedPdfBase64"') > 1 THEN left(data, strpos(data, '"localSignedPdfBase64"') - 1)
        WHEN strpos(data, '"fallbackPdfBase64"') > 1 THEN left(data, strpos(data, '"fallbackPdfBase64"') - 1)
        ELSE left(data, 200000)
      END AS excerpt
    FROM "Document"
    WHERE type = 'contrat' AND "userId" IN (${Prisma.join(ids)})
    ORDER BY "createdAt" DESC
    LIMIT 500
  `
  return rows.map((row) => ({
    id: row.id,
    userId: row.userId,
    numero: row.numero,
    status: row.status,
    createdAt: asDate(row.createdAt),
    data: closeContractExcerpt(row.excerpt ?? ""),
  }))
}

/** Contrats encore ouverts qui n'ont pas de mandat, sans charger leur PDF. */
export async function loadUncoveredContratExcerpts(excludeUserIds: string[], limit = 2000): Promise<ContratExcerpt[]> {
  const take = Math.min(2000, Math.max(1, Math.floor(limit)))
  const excluded = [...new Set(excludeUserIds.map((id) => id.trim()).filter(Boolean))]
  const rows = excluded.length
    ? await prisma.$queryRaw<
        Array<{ id: string; userId: string; numero: string; status: string; createdAt: Date | string; excerpt: string | null }>
      >`
        SELECT id, "userId", numero, status, "createdAt",
          CASE
            WHEN strpos(data, '"localSignedPdfBase64"') > 1 THEN left(data, strpos(data, '"localSignedPdfBase64"') - 1)
            WHEN strpos(data, '"fallbackPdfBase64"') > 1 THEN left(data, strpos(data, '"fallbackPdfBase64"') - 1)
            ELSE left(data, 200000)
          END AS excerpt
        FROM "Document"
        WHERE type = 'contrat' AND status <> 'resilie' AND "userId" NOT IN (${Prisma.join(excluded)})
        ORDER BY "createdAt" ASC
        LIMIT ${take}
      `
    : await prisma.$queryRaw<
        Array<{ id: string; userId: string; numero: string; status: string; createdAt: Date | string; excerpt: string | null }>
      >`
        SELECT id, "userId", numero, status, "createdAt",
          CASE
            WHEN strpos(data, '"localSignedPdfBase64"') > 1 THEN left(data, strpos(data, '"localSignedPdfBase64"') - 1)
            WHEN strpos(data, '"fallbackPdfBase64"') > 1 THEN left(data, strpos(data, '"fallbackPdfBase64"') - 1)
            ELSE left(data, 200000)
          END AS excerpt
        FROM "Document"
        WHERE type = 'contrat' AND status <> 'resilie'
        ORDER BY "createdAt" ASC
        LIMIT ${take}
      `
  return rows.map((row) => ({
    id: row.id,
    userId: row.userId,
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
      id: string
      userId: string
      signatureRequestId: string
      contractNumero: string
      createdAt: Date | string
      excerpt: string | null
    }>
  >`
    SELECT id, "userId", "signatureRequestId", "contractNumero", "createdAt",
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
    id: row.id,
    userId: row.userId,
    signatureRequestId: row.signatureRequestId,
    contractNumero: row.contractNumero,
    createdAt: asDate(row.createdAt),
    contractData: closeContractExcerpt(row.excerpt ?? ""),
  }))
}

/** Signatures récentes de plusieurs dossiers, sans le PDF. */
export async function loadRecentPendingSignatureExcerpts(options?: {
  since?: Date
  until?: Date
  limit?: number
  oldestFirst?: boolean
}): Promise<PendingSignatureExcerpt[]> {
  const take = Math.min(500, Math.max(1, Math.floor(options?.limit ?? 25)))
  const since = options?.since ?? new Date(0)
  const until = options?.until ?? new Date()
  const rows = options?.oldestFirst
    ? await prisma.$queryRaw<
        Array<{
          id: string
          userId: string
          signatureRequestId: string
          contractNumero: string
          createdAt: Date | string
          excerpt: string | null
        }>
      >`
        SELECT id, "userId", "signatureRequestId", "contractNumero", "createdAt",
          CASE
            WHEN strpos("contractData", '"fallbackPdfBase64"') > 1 THEN left("contractData", strpos("contractData", '"fallbackPdfBase64"') - 1)
            WHEN strpos("contractData", '"localSignedPdfBase64"') > 1 THEN left("contractData", strpos("contractData", '"localSignedPdfBase64"') - 1)
            ELSE left("contractData", 200000)
          END AS excerpt
        FROM "PendingSignature"
        WHERE "createdAt" > ${since} AND "createdAt" <= ${until}
        ORDER BY "createdAt" ASC
        LIMIT ${take}
      `
    : await prisma.$queryRaw<
        Array<{
          id: string
          userId: string
          signatureRequestId: string
          contractNumero: string
          createdAt: Date | string
          excerpt: string | null
        }>
      >`
        SELECT id, "userId", "signatureRequestId", "contractNumero", "createdAt",
          CASE
            WHEN strpos("contractData", '"fallbackPdfBase64"') > 1 THEN left("contractData", strpos("contractData", '"fallbackPdfBase64"') - 1)
            WHEN strpos("contractData", '"localSignedPdfBase64"') > 1 THEN left("contractData", strpos("contractData", '"localSignedPdfBase64"') - 1)
            ELSE left("contractData", 200000)
          END AS excerpt
        FROM "PendingSignature"
        WHERE "createdAt" > ${since} AND "createdAt" <= ${until}
        ORDER BY "createdAt" DESC
        LIMIT ${take}
      `
  return rows.map((row) => ({
    id: row.id,
    userId: row.userId,
    signatureRequestId: row.signatureRequestId,
    contractNumero: row.contractNumero,
    createdAt: asDate(row.createdAt),
    contractData: closeContractExcerpt(row.excerpt ?? ""),
  }))
}

export type DocumentListExcerpt = {
  id: string
  userId: string
  type: string
  numero: string
  status: string
  verificationToken: string | null
  createdAt: Date
  data: string
  user: { email: string; raisonSociale: string | null } | null
}

/**
 * Documents du dossier sans le PDF signé.
 * Les listes, le devis à payer et l'échéancier n'ont besoin que du JSON métier.
 */
export async function loadDocumentExcerpts(options?: {
  userId?: string
  limit?: number
}): Promise<DocumentListExcerpt[]> {
  const take = Math.min(3000, Math.max(1, Math.floor(options?.limit ?? 3000)))
  const userId = options?.userId?.trim() ?? ""
  const rows = await prisma.$queryRaw<
    Array<{
      id: string
      userId: string
      type: string
      numero: string
      status: string
      verificationToken: string | null
      createdAt: Date | string
      userEmail: string | null
      userRaisonSociale: string | null
      excerpt: string | null
    }>
  >`
    SELECT d.id, d."userId", d.type, d.numero, d.status, d."verificationToken", d."createdAt",
      u.email AS "userEmail",
      u."raisonSociale" AS "userRaisonSociale",
      CASE
        WHEN strpos(d.data, '"localSignedPdfBase64"') > 1 THEN left(d.data, strpos(d.data, '"localSignedPdfBase64"') - 1)
        WHEN strpos(d.data, '"fallbackPdfBase64"') > 1 THEN left(d.data, strpos(d.data, '"fallbackPdfBase64"') - 1)
        ELSE left(d.data, 200000)
      END AS excerpt
    FROM "Document" d
    LEFT JOIN "User" u ON u.id = d."userId"
    WHERE d.type <> 'signature_locale'
      AND (${userId} = '' OR d."userId" = ${userId})
    ORDER BY d."createdAt" DESC
    LIMIT ${take}
  `
  return rows.map(toDocumentListExcerpt)
}

export async function loadDocumentExcerptById(id: string, userId?: string): Promise<DocumentListExcerpt | null> {
  const owner = userId?.trim() ?? ""
  const rows = await prisma.$queryRaw<
    Array<{
      id: string
      userId: string
      type: string
      numero: string
      status: string
      verificationToken: string | null
      createdAt: Date | string
      userEmail: string | null
      userRaisonSociale: string | null
      excerpt: string | null
    }>
  >`
    SELECT d.id, d."userId", d.type, d.numero, d.status, d."verificationToken", d."createdAt",
      u.email AS "userEmail",
      u."raisonSociale" AS "userRaisonSociale",
      CASE
        WHEN strpos(d.data, '"localSignedPdfBase64"') > 1 THEN left(d.data, strpos(d.data, '"localSignedPdfBase64"') - 1)
        WHEN strpos(d.data, '"fallbackPdfBase64"') > 1 THEN left(d.data, strpos(d.data, '"fallbackPdfBase64"') - 1)
        ELSE left(d.data, 200000)
      END AS excerpt
    FROM "Document" d
    LEFT JOIN "User" u ON u.id = d."userId"
    WHERE d.id = ${id}
      AND d.type <> 'signature_locale'
      AND (${owner} = '' OR d."userId" = ${owner})
    LIMIT 1
  `
  const row = rows[0]
  return row ? toDocumentListExcerpt(row) : null
}

function toDocumentListExcerpt(row: {
  id: string
  userId: string
  type: string
  numero: string
  status: string
  verificationToken: string | null
  createdAt: Date | string
  userEmail: string | null
  userRaisonSociale: string | null
  excerpt: string | null
}): DocumentListExcerpt {
  return {
    id: row.id,
    userId: row.userId,
    type: row.type,
    numero: row.numero,
    status: row.status,
    verificationToken: row.verificationToken,
    createdAt: asDate(row.createdAt),
    data: closeContractExcerpt(row.excerpt ?? ""),
    user: row.userEmail
      ? { email: row.userEmail, raisonSociale: row.userRaisonSociale }
      : null,
  }
}

export async function loadPendingSignatureExcerptsForUsers(userIds: string[]): Promise<PendingSignatureExcerpt[]> {
  const ids = [...new Set(userIds.map((id) => id.trim()).filter(Boolean))]
  if (ids.length === 0) return []
  const rows = await prisma.$queryRaw<
    Array<{
      id: string
      userId: string
      signatureRequestId: string
      contractNumero: string
      createdAt: Date | string
      excerpt: string | null
    }>
  >`
    SELECT id, "userId", "signatureRequestId", "contractNumero", "createdAt",
      CASE
        WHEN strpos("contractData", '"fallbackPdfBase64"') > 1 THEN left("contractData", strpos("contractData", '"fallbackPdfBase64"') - 1)
        WHEN strpos("contractData", '"localSignedPdfBase64"') > 1 THEN left("contractData", strpos("contractData", '"localSignedPdfBase64"') - 1)
        ELSE left("contractData", 200000)
      END AS excerpt
    FROM "PendingSignature"
    WHERE "userId" IN (${Prisma.join(ids)})
    ORDER BY "createdAt" DESC
    LIMIT 200
  `
  return rows.map((row) => ({
    id: row.id,
    userId: row.userId,
    signatureRequestId: row.signatureRequestId,
    contractNumero: row.contractNumero,
    createdAt: asDate(row.createdAt),
    contractData: closeContractExcerpt(row.excerpt ?? ""),
  }))
}

/** Une demande de signature, sans le PDF, pour une relance ou une annulation. */
export async function loadPendingSignatureExcerptByRequest(
  signatureRequestId: string
): Promise<PendingSignatureExcerpt | null> {
  const id = signatureRequestId.trim()
  if (!id) return null
  const rows = await prisma.$queryRaw<
    Array<{
      id: string
      userId: string
      signatureRequestId: string
      contractNumero: string
      createdAt: Date | string
      excerpt: string | null
    }>
  >`
    SELECT id, "userId", "signatureRequestId", "contractNumero", "createdAt",
      CASE
        WHEN strpos("contractData", '"fallbackPdfBase64"') > 1 THEN left("contractData", strpos("contractData", '"fallbackPdfBase64"') - 1)
        WHEN strpos("contractData", '"localSignedPdfBase64"') > 1 THEN left("contractData", strpos("contractData", '"localSignedPdfBase64"') - 1)
        ELSE left("contractData", 200000)
      END AS excerpt
    FROM "PendingSignature"
    WHERE "signatureRequestId" = ${id}
    LIMIT 1
  `
  const row = rows[0]
  if (!row) return null
  return {
    id: row.id,
    userId: row.userId,
    signatureRequestId: row.signatureRequestId,
    contractNumero: row.contractNumero,
    createdAt: asDate(row.createdAt),
    contractData: closeContractExcerpt(row.excerpt ?? ""),
  }
}
