import type { MollieClient } from "@mollie/api-client"
import { reconcileManualPaymentRequest } from "@/lib/manual-payment"
import { prisma } from "@/lib/prisma"
import type { Prisma } from "@/lib/prisma-client"

const hour = 60 * 60 * 1000
const batchSize = 16
const parallelism = 4

/** Un webhook peut être perdu, y compris pour un paiement confirmé juste avant la fermeture du lien. */
export async function reconcileDueManualPayments(mollie: MollieClient, now = new Date()) {
  // Tolère une légère avance du planificateur entre deux passages horaires.
  const cutoff = new Date(now.getTime() - 50 * 60 * 1000)
  const recent = new Date(now.getTime() - 30 * 24 * hour)
  const due: Prisma.ManualPaymentRequestWhereInput = {
    mollieLinkId: { not: null },
    status: { not: "paid" },
    AND: [
      { OR: [
        { processing: true },
        { archivedAt: { gte: recent } },
        { archivedAt: null, expiresAt: { gte: recent } },
      ] },
      { OR: [
        { lastMollieReconciliationAt: null },
        { lastMollieReconciliationAt: { lt: cutoff } },
      ] },
    ],
  }
  const candidates = await prisma.manualPaymentRequest.findMany({
    where: due,
    select: { id: true },
    orderBy: [{ lastMollieReconciliationAt: { sort: "asc", nulls: "first" } }, { createdAt: "asc" }, { id: "asc" }],
    take: batchSize,
  })
  const counts = { scanned: candidates.length, checked: 0, paid: 0, errors: 0 }

  for (let i = 0; i < candidates.length; i += parallelism) {
    await Promise.all(candidates.slice(i, i + parallelism).map(async ({ id }) => {
      try {
        // Réserver la tentative même en cas d'erreur pour ne pas bloquer les autres lots.
        // Le verrou du pointage reste partagé avec les webhooks et la vérification Gestion.
        const claimed = await prisma.manualPaymentRequest.updateMany({
          where: { ...due, id },
          data: { lastMollieReconciliationAt: now },
        })
        if (!claimed.count) return
        const result = await reconcileManualPaymentRequest(mollie, id)
        if (!result) return
        counts.checked++
        if (result.status === "paid") counts.paid++
      } catch {
        counts.errors++
      }
    }))
  }
  return counts
}
