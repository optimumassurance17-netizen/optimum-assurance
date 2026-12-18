import { parseContractExcerpt, isDecennaleContractData } from "@/lib/decennale-contract-data"
import { calendarDateInParis, frenchOrIsoToIso } from "@/lib/decennale-reprise-passe"
import { prisma } from "@/lib/prisma"
import { Prisma } from "@/lib/prisma-client"
import { companySiren, coverageOverlaps, decennaleCompanyAction } from "@/lib/decennale-company-rules"

export { companySiren, decennaleCompanyAction } from "@/lib/decennale-company-rules"

export type CompanyCoverage = {
  id: string
  reference: string
  userId: string | null
  siren: string
  start: string | null
  end: string | null
  createdAt: Date
  source: "platform" | "document"
}

function dateOnly(value: unknown): string | null {
  return typeof value === "string" ? frenchOrIsoToIso(value.trim()) : null
}

export function signedDecennaleStart(data: Record<string, unknown>, now = new Date()): string {
  return (data.reprisePasse === true ? dateOnly(data.dateReprisePasse) : null) ||
    dateOnly(data.dateEffetIso) || dateOnly(data.dateEffet) || calendarDateInParis(now)
}

/** Aucun choix automatique entre deux dossiers historiques encore ouverts. */
export function selectDecennaleForPayment<T extends { status: string; createdAt: Date; data: string }>(
  rows: T[], now = new Date(),
): { contract: T | null; ambiguous: boolean } {
  const today = calendarDateInParis(now)
  const current = rows.filter((row) => row.status === "valide" && isDecennaleContractData(row.data) &&
    signedDecennaleStart(parseContractExcerpt(row.data) ?? {}, row.createdAt) <= today)
  return { contract: current.length === 1 ? current[0] : null, ambiguous: current.length > 1 }
}

type Db = Pick<Prisma.TransactionClient, "$queryRaw">
type StoredCoverage = {
  id: string
  reference: string
  userId: string | null
  ownerSiret: string | null
  siret: string | null
  data: string | null
  source: CompanyCoverage["source"]
  validFrom: Date | null
  validUntil: Date | null
  confirmedYear: number | null
  createdAt: Date
}

/** Reçoit les deux représentations historiques, sans charger le PDF signé ni modifier les dossiers. */
export async function listDecennaleCoverage(db: Db = prisma, siren?: string): Promise<CompanyCoverage[]> {
  const pattern = siren ? siren.split("").join("[[:space:].-]*") : null
  const rows = await db.$queryRaw<StoredCoverage[]>`
    SELECT c.id, c."contractNumber" AS reference, c."userId", u.siret AS "ownerSiret",
      c.siret, NULL::text AS data, 'platform'::text AS source, c."validFrom", c."validUntil", c."createdAt",
      (SELECT MAX(e.year) FROM "DecennaleAnnualEdition" e WHERE e."contractKey" = 'platform:' || c.id) AS "confirmedYear"
    FROM "InsuranceContract" c LEFT JOIN "User" u ON u.id = c."userId"
    WHERE c."productType" = 'decennale' AND c.status = 'active'
      ${pattern ? Prisma.sql`AND (c.siret ~ ${pattern} OR u.siret ~ ${pattern})` : Prisma.empty}
    UNION ALL
    SELECT d.id, d.numero, d."userId", u.siret, NULL::text, excerpt.data,
      'document'::text, a."effectiveDate", a."coverageUntil", d."createdAt", NULL::integer
    FROM "Document" d JOIN "User" u ON u.id = d."userId"
    LEFT JOIN "InsuranceContractManualActivation" a ON a."documentId" = d.id
    CROSS JOIN LATERAL (
      SELECT left(d.data, LEAST(NULLIF(strpos(d.data, '"localSignedPdfBase64"'), 0) - 1,
        NULLIF(strpos(d.data, '"fallbackPdfBase64"'), 0) - 1, 200000)) AS data
    ) excerpt
    WHERE d.type = 'contrat' AND d.status IN ('valide', 'suspendu')
      ${pattern ? Prisma.sql`AND (u.siret ~ ${pattern} OR excerpt.data ~ ${pattern})` : Prisma.empty}
  `
  return rows.flatMap((row) => {
    if (row.source === "document" && !isDecennaleContractData(row.data)) return []
    const data = parseContractExcerpt(row.data) || {}
    const key = companySiren(row.siret) || companySiren(data.siren) || companySiren(data.siret) || companySiren(row.ownerSiret)
    if (!key || (siren && key !== siren)) return []
    const recordedEnd = row.validUntil ? calendarDateInParis(row.validUntil) : null
    const annualEnd = row.confirmedYear ? `${row.confirmedYear}-12-31` : null
    return [{
      id: row.id, reference: row.reference, userId: row.userId, siren: key, source: row.source, createdAt: row.createdAt,
      start: row.validFrom ? calendarDateInParis(row.validFrom) :
        (data.reprisePasse === true ? dateOnly(data.dateReprisePasse) : null) || dateOnly(data.dateEffetIso) || dateOnly(data.dateEffet),
      // L’échéance annuelle d’un contrat signé n’est pas sa résiliation (reconduction).
      end: recordedEnd && annualEnd && annualEnd > recordedEnd ? annualEnd : recordedEnd,
    }]
  })
}

export function overlappingDecennaleCompanies(contracts: CompanyCoverage[]): CompanyCoverage[][] {
  const grouped = new Map<string, CompanyCoverage[]>()
  for (const contract of contracts) {
    const peers = grouped.get(contract.siren) ?? []
    peers.push(contract)
    grouped.set(contract.siren, peers)
  }
  return [...grouped.values()].flatMap((peers) => {
    const conflicting = peers.filter((contract) => peers.some((other) =>
      other.id !== contract.id &&
      !(other.source !== contract.source && other.userId === contract.userId && other.reference === contract.reference) &&
      coverageOverlaps(contract, other)))
    return conflicting.length ? [conflicting] : []
  })
}

export class DecennaleCompanyConflict extends Error {
  constructor(public readonly reference: string | null, readonly ownerId: string | null = null) {
    super(reference
      ? `Le contrat décennale ${reference} couvre déjà la société sur cette période. Demandez un avenant ou un renouvellement sans chevauchement.`
      : "Un SIREN ou SIRET valide est nécessaire pour vérifier le contrat décennale de la société.")
  }

  forClient(userId: string) {
    // Renseigner un SIRET dans une demande ne prouve pas l’accès au contrat d’un autre compte.
    const visible = Boolean(this.reference) && this.ownerId === userId
    return {
      error: !this.reference || visible ? this.message :
        "Un contrat décennale couvre déjà cette société sur cette période. Contactez Gestion pour un avenant ou un renouvellement sans chevauchement.",
      contractReference: visible ? this.reference : null,
      actionUrl: decennaleCompanyAction,
    }
  }
}

/** Toujours appelé dans la transaction qui écrit le nouveau contrat/statut, avec READ COMMITTED. */
export async function assertDecennaleCompanyCoverage(
  tx: Db,
  input: { siren: string | null; start: string; end?: string | null; exceptId?: string },
) {
  if (!input.siren) throw new DecennaleCompanyConflict(null)
  // Namespace distinct de celui des opérations de paiement.
  await tx.$queryRaw`SELECT 1::integer FROM pg_advisory_xact_lock(915214, ${Number(input.siren)}::integer)`
  const existing = (await listDecennaleCoverage(tx, input.siren)).find((candidate) =>
    candidate.id !== input.exceptId && coverageOverlaps(candidate, { start: input.start, end: input.end ?? null }))
  if (existing) throw new DecennaleCompanyConflict(existing.reference, existing.userId)
}
