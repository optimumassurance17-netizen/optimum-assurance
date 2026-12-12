import { nextSerialNumero } from "./document-numero"
import { prisma } from "./prisma"

export { nextSerialNumero } from "./document-numero"

const PREFIXES = {
  devis: "DEV",
  devis_do: "DO",
  contrat: "CTR",
  attestation: "ATT",
  attestation_nominative: "ATT-NOM",
  attestation_do: "ATT-DO",
  attestation_non_sinistralite: "ANS",
  avenant: "AVN",
  facture_do: "FAC-DO",
  /** Facture acquittée — 1er trimestre décennale (parcours CB), distinct de facture_do */
  facture_decennale: "FAC-DEC",
  /** Archive du PDF signé sans Supabase — absente des listes client */
  signature_locale: "SIG-LOC",
} as const

/** Reserve the reference before rendering or archiving a signed PDF. */
async function reserveSigningNumero(year: number, code: "CTR" | "SIG-LOC", prefix: string): Promise<string> {
  const rows = await prisma.$queryRaw<Array<{ lastSeq: number }>>`
    INSERT INTO "ContractCounter" ("year", "product", "lastSeq")
    SELECT ${year}, ${code}, COALESCE(MAX(substring(numbers.numero FROM '[0-9]+$')::integer), 0) + 1
    FROM (
      SELECT "numero" FROM "Document" WHERE "numero" LIKE ${prefix + "%"}
      UNION ALL
      -- Existing invitations already display their references, even before a contract is created.
      SELECT "contractNumero" FROM "PendingSignature" WHERE "contractNumero" LIKE ${prefix + "%"}
    ) numbers
    WHERE numbers.numero ~ ${"^" + prefix + "[0-9]{1,9}$"}
    ON CONFLICT ("year", "product") DO UPDATE
    SET "lastSeq" = GREATEST("ContractCounter"."lastSeq" + 1, EXCLUDED."lastSeq")
    RETURNING "lastSeq"
  `
  if (!rows[0]) throw new Error("Réservation de la référence de signature impossible.")
  return `${prefix}${String(rows[0].lastSeq).padStart(4, "0")}`
}

export async function getNextNumero(
  type: keyof typeof PREFIXES | string,
  db: Pick<typeof prisma, "document"> = prisma,
): Promise<string> {
  const year = new Date().getFullYear()
  const prefixKey = type in PREFIXES ? (type as keyof typeof PREFIXES) : null
  const prefix = prefixKey ? `${PREFIXES[prefixKey]}-${year}-` : `${String(type).toUpperCase().slice(0, 3)}-${year}-`
  if (type === "contrat" || type === "signature_locale") {
    return reserveSigningNumero(year, PREFIXES[type], prefix)
  }
  const rows = await db.document.findMany({
    where: { numero: { startsWith: prefix } },
    select: { numero: true },
  })
  return nextSerialNumero(
    prefix,
    rows.map((row) => row.numero)
  )
}

export interface DocumentData {
  raisonSociale: string
  siret: string
  adresse?: string
  codePostal?: string
  ville?: string
  email: string
  telephone?: string
  representantLegal?: string
  civilite?: string
  activites: string[]
  exclusionsOptimisees?: string[]
  exclusionScore?: {
    restrictiveness: number
    competitiveness: number
  }
  chiffreAffaires: number
  primeAnnuelle?: number
  primeMensuelle?: number
  franchise?: number
  plafond?: number
  dateEffet?: string
  dateEcheance?: string
}
