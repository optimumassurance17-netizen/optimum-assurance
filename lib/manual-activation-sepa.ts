import "server-only"
import type { Prisma } from "@/lib/prisma-client"
import { prisma } from "@/lib/prisma"
import { parseJsonObject } from "@/lib/decennale-contract-data"

export type ManualActivationSepaDb = Pick<Prisma.TransactionClient, "insuranceContractManualActivation">
type CalendarReviewDb = ManualActivationSepaDb & Pick<Prisma.TransactionClient, "payment">

export const STANDALONE_SEPA_MANDATE_ACTION = "manual_activation_standalone_sepa_mandate"

/** Un calendrier historique est lié au compte et n'identifie pas le contrat débité. */
export function manualDecennaleAccountScope(now = new Date()): Prisma.InsuranceContractManualActivationWhereInput {
  return {
    coverageUntil: { gte: now },
    OR: [
      { contract: { is: { productType: "decennale" } } },
      // ActivationSource est réservée aux Documents de contrat décennale.
      { document: { is: { type: "contrat" } } },
    ],
  }
}

export async function accountNeedsExplicitSepaReview(
  userId: string,
  db: ManualActivationSepaDb = prisma,
): Promise<boolean> {
  return Boolean(await db.insuranceContractManualActivation.findFirst({
    where: {
      AND: [
        manualDecennaleAccountScope(),
        { OR: [{ contract: { is: { userId } } }, { document: { is: { userId } } }] },
      ],
    },
    select: { id: true },
  }))
}

/** A calendar opened by a confirmed card payment for another contract remains independent. */
export async function sepaCalendarNeedsReview(
  subscription: { userId: string; firstTrimesterPaidAt: Date | null },
  db: CalendarReviewDb = prisma,
): Promise<boolean> {
  if (!await accountNeedsExplicitSepaReview(subscription.userId, db)) return false
  if (!subscription.firstTrimesterPaidAt) return true
  const openings = await db.payment.findMany({
    where: { userId: subscription.userId, status: "paid", paidAt: subscription.firstTrimesterPaidAt },
    select: { metadata: true, molliePaymentId: true },
  })
  const references = new Set<string>()
  for (const payment of openings) {
    if (!payment.molliePaymentId?.startsWith("tr_")) continue
    const metadata = parseJsonObject(payment.metadata)
    if (metadata.type !== "decennale_premier_trimestre" &&
        metadata.premierPaiementCarte !== true && metadata.premierPaiementCarte !== "true") continue
    if (typeof metadata.contractNumero !== "string" || !metadata.contractNumero.trim()) return true
    references.add(metadata.contractNumero.trim())
  }
  if (references.size !== 1) return true
  return hasManualDecennaleOpening(subscription.userId, [...references][0], db)
}

export async function accountHasOverlappingManualDecennale(
  userId: string,
  periodStart: Date,
  periodEnd: Date,
  db: ManualActivationSepaDb = prisma,
): Promise<boolean> {
  return Boolean(await db.insuranceContractManualActivation.findFirst({
    where: {
      effectiveDate: { lte: periodEnd },
      coverageUntil: { gte: periodStart },
      OR: [
        { contract: { is: { userId, productType: "decennale" } } },
        { document: { is: { userId, type: "contrat" } } },
      ],
    },
    select: { id: true },
  }))
}

export async function accountsNeedingExplicitSepaReview(now = new Date()): Promise<string[]> {
  const rows = await prisma.insuranceContractManualActivation.findMany({
    where: manualDecennaleAccountScope(now),
    select: { contract: { select: { userId: true } }, document: { select: { userId: true } } },
  })
  return [...new Set(rows.flatMap(({ contract, document }) => {
    const userId = contract?.userId ?? document?.userId
    return userId ? [userId] : []
  }))]
}

/** Une correspondance exacte reste protégée lors des rejeux, même après expiration. */
export async function hasManualDecennaleOpening(
  userId: string,
  contractNumber: string,
  db: ManualActivationSepaDb = prisma,
): Promise<boolean> {
  if (!contractNumber) return accountNeedsExplicitSepaReview(userId, db)
  return Boolean(await db.insuranceContractManualActivation.findFirst({
    where: {
      OR: [
        { contract: { is: { userId, productType: "decennale", contractNumber } } },
        { document: { is: { userId, type: "contrat", numero: contractNumber } } },
      ],
    },
    select: { id: true },
  }))
}

export function standaloneSepaActivationScope(userId: string, now = new Date()) {
  return {
    coverageUntil: { gte: now },
    OR: [
      { contract: { is: { userId, status: "active" } } },
      {
        document: { is: { userId, type: "contrat", status: "valide" } },
        certificateDocument: { is: { status: "valide" } },
      },
    ],
  } satisfies Prisma.InsuranceContractManualActivationWhereInput
}
