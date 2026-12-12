import type { InsuranceContract, Prisma } from "@/lib/prisma-client"

/** Sérialise l'ouverture, l'annulation et la signature d'un devis DO. */
export async function lockDoQuoteForSignature(tx: Pick<Prisma.TransactionClient, "$queryRaw">, contractId: string) {
  const [contract] = await tx.$queryRaw<Array<Pick<InsuranceContract, "userId" | "status" | "signedQuoteStorageKey">>>`
    SELECT "userId", status, "signedQuoteStorageKey"
    FROM "InsuranceContract"
    WHERE id = ${contractId} AND "productType" = 'do'
    FOR UPDATE
  `
  return contract
}
