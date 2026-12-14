import type { MollieClient } from "@mollie/api-client"
import { loadUncoveredContratExcerpts } from "@/lib/client-dossier-excerpt"
import { installmentFromPaymentMetadata, stringRecordFromMetadata } from "@/lib/client-echeances"
import { isDecennaleContractData, parseJsonObject } from "@/lib/decennale-contract-data"
import { accountsNeedingExplicitSepaReview, hasManualDecennaleOpening } from "@/lib/manual-activation-sepa"
import { registerDecennaleSepaMandate } from "@/lib/mollie-sepa"
import { prisma } from "@/lib/prisma"
import { nextInstallmentToCollect, readSepaIbanFromMetadata } from "@/lib/sepa-schedule"

const ENROLL_BATCH = 25

function positiveNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) return value
  if (typeof value === "string") {
    const parsed = Number(value.replace(",", ".").trim())
    if (Number.isFinite(parsed) && parsed > 0) return parsed
  }
  return null
}

/**
 * Crée le mandat Mollie des contrats déjà payés dont l'IBAN est dans le paiement,
 * quand aucun mandat n'est encore enregistré.
 */
export async function enrollDecennaleContractsWithStoredIban(
  mollie: MollieClient,
  now = new Date()
): Promise<{ enrolled: number; errors: string[] }> {
  const [covered, manualUsers] = await Promise.all([prisma.sepaSubscription.findMany({
    where: { mollieMandateId: { not: null }, NOT: { status: "cancelled" } },
    select: { userId: true, mollieMandateId: true },
  }), accountsNeedingExplicitSepaReview(now)])
  const coveredUsers = [...manualUsers, ...covered.flatMap((row) => (row.mollieMandateId?.trim() ? [row.userId] : []))]

  const documents = await loadUncoveredContratExcerpts(coveredUsers, 2000)

  const contratByUser = new Map<string, { numero: string; data: string; createdAt: Date }>()
  const oldestAt = new Map<string, number>()
  for (const document of documents) {
    if (!isDecennaleContractData(document.data)) continue
    const createdAt = document.createdAt.getTime()
    const known = oldestAt.get(document.userId)
    if (known == null || createdAt < known) oldestAt.set(document.userId, createdAt)
    contratByUser.set(document.userId, document)
  }
  const candidateIds = [...contratByUser.keys()].sort((a, b) => (oldestAt.get(a) ?? 0) - (oldestAt.get(b) ?? 0))
  if (candidateIds.length === 0) return { enrolled: 0, errors: [] }

  const payments = await prisma.payment.findMany({
    where: { userId: { in: candidateIds }, status: "paid", metadata: { contains: "iban" } },
    select: { userId: true, metadata: true, paidAt: true, createdAt: true },
    orderBy: { createdAt: "desc" },
  })

  const byUser = new Map<
    string,
    {
      iban: string
      titulaire: string
      primeAnnuelle: number | null
      periodicite: "mensuel" | "trimestriel"
      explicit: number[]
      firstPaidAt: Date | null
    }
  >()
  for (const payment of payments) {
    const declaredContract = stringRecordFromMetadata(payment.metadata).contractNumero?.trim()
    // Un ancien paiement ne vaut pas autorisation pour un autre contrat du client.
    if (declaredContract && declaredContract !== contratByUser.get(payment.userId)?.numero) continue
    const stored = readSepaIbanFromMetadata(payment.metadata)
    if (!stored) continue
    const installment = installmentFromPaymentMetadata(payment.metadata)
    const paidAt = payment.paidAt ?? payment.createdAt
    const current = byUser.get(payment.userId)
    if (!current) {
      byUser.set(payment.userId, {
        iban: stored.iban,
        titulaire: stored.titulaire,
        primeAnnuelle: stored.primeAnnuelle,
        periodicite: stored.periodicite,
        explicit: installment ? [installment] : [],
        firstPaidAt: installment === 1 ? paidAt : null,
      })
      continue
    }
    if (installment) current.explicit.push(installment)
    if (installment === 1 && !current.firstPaidAt) current.firstPaidAt = paidAt
    if (current.primeAnnuelle == null && stored.primeAnnuelle) current.primeAnnuelle = stored.primeAnnuelle
  }

  const userIds = candidateIds.filter((userId) => byUser.has(userId))
  if (userIds.length === 0) return { enrolled: 0, errors: [] }

  const [subscriptions, users] = await Promise.all([
    prisma.sepaSubscription.findMany({
      where: { userId: { in: userIds } },
      select: {
        userId: true,
        mollieMandateId: true,
        status: true,
        trimestresSepaPayes: true,
        firstTrimesterPaidAt: true,
        periodicite: true,
      },
    }),
    prisma.user.findMany({
      where: { id: { in: userIds } },
      select: { id: true, email: true, raisonSociale: true },
    }),
  ])

  const subscriptionByUser = new Map(subscriptions.map((row) => [row.userId, row]))
  const userById = new Map(users.map((row) => [row.id, row]))

  let enrolled = 0
  const errors: string[] = []
  for (const userId of userIds) {
    const stored = byUser.get(userId)
    if (!stored) continue
    if (enrolled >= ENROLL_BATCH) break
    const subscription = subscriptionByUser.get(userId)
    if (subscription?.mollieMandateId && subscription.status !== "cancelled") continue
    const contrat = contratByUser.get(userId)
    const user = userById.get(userId)
    if (!contrat || !user?.email) continue
    if (await hasManualDecennaleOpening(userId, contrat.numero)) continue
    const prime =
      stored.primeAnnuelle ?? positiveNumber(parseJsonObject(contrat.data).primeAnnuelle)
    if (!prime) {
      errors.push(`${userId}: prime manquante`)
      continue
    }
    const firstPaidAt = stored.firstPaidAt ?? subscription?.firstTrimesterPaidAt ?? contrat.createdAt
    const nextInstallmentNumber = nextInstallmentToCollect({
      openingSettled: true,
      sepaPaidCount: subscription?.trimestresSepaPayes ?? 0,
      explicitPaid: stored.explicit,
    })
    const result = await registerDecennaleSepaMandate(mollie, {
      userId,
      email: user.email,
      raisonSociale: user.raisonSociale?.trim() || stored.titulaire,
      iban: stored.iban,
      titulaireCompte: stored.titulaire,
      primeAnnuelle: prime,
      periodicite: subscription?.periodicite || stored.periodicite,
      anchor: firstPaidAt,
      nextInstallmentNumber,
      sepaPaidCount: Math.max(0, nextInstallmentNumber - 2),
      firstInstallmentPaidAt: firstPaidAt,
      now,
    })
    if (!result.ok) {
      errors.push(`${userId}: ${result.error}`)
      continue
    }
    enrolled += 1
  }

  return { enrolled, errors }
}
