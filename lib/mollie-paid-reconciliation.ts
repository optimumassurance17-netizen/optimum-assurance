import { createMollieClient } from "@mollie/api-client"
import { applyEcheancePaidEffects } from "@/lib/client-echeance-service"
import { paymentPointageTarget, stringRecordFromMetadata } from "@/lib/client-echeances"
import { sendEcheancePaidReceipt } from "@/lib/echeance-receipt"
import { isPaymentLinkId } from "@/lib/card-link-lifetime"
import { readRemoteCardLink } from "@/lib/gestion-card-link"
import { recordCollectedSepaDebit } from "@/lib/mollie-sepa"
import { prisma } from "@/lib/prisma"

function isMollieChargeId(id: string): boolean {
  return isPaymentLinkId(id) || /^tr_[A-Za-z0-9]+$/.test(id)
}

function recordsEcheance(metadata: Record<string, string>): boolean {
  return metadata.type === "echeance_carte" || metadata.type === "regularisation"
}

/**
 * Relit chez Mollie les paiements encore « en attente ».
 * Un encaissement déjà fait est enregistré ici si le webhook n'est pas passé.
 * Aucun nouvel encaissement n'est demandé à Mollie.
 */
export async function reconcilePaidMolliePayments(userId: string): Promise<number> {
  const apiKey = process.env.MOLLIE_API_KEY
  if (!apiKey) return 0
  const mollie = createMollieClient({ apiKey })

  const [user, pending, subscription] = await Promise.all([
    prisma.user.findUnique({
      where: { id: userId },
      select: { email: true, raisonSociale: true },
    }),
    prisma.payment.findMany({
      where: { userId, status: "pending" },
      orderBy: { createdAt: "desc" },
      select: { id: true, molliePaymentId: true, metadata: true, amount: true },
    }),
    prisma.sepaSubscription.findUnique({
      where: { userId },
      select: { sepaPendingPaymentId: true },
    }),
  ])

  let settled = 0
  const pendingDebit = subscription?.sepaPendingPaymentId?.trim() || ""
  if (/^tr_[A-Za-z0-9]+$/.test(pendingDebit)) {
    try {
      const payment = await mollie.payments.get(pendingDebit)
      if (payment.id === pendingDebit && await recordCollectedSepaDebit(payment, userId)) settled += 1
    } catch (error) {
      console.warn("[mollie] vérification du prélèvement impossible", pendingDebit, error)
    }
  }

  for (const row of pending) {
    const mollieId = row.molliePaymentId?.trim() || ""
    if (!isMollieChargeId(mollieId)) continue
    const metadata = stringRecordFromMetadata(row.metadata)
    // Ces parcours ont une finalisation métier qui ne peut pas être remplacée
    // par un simple changement de statut (pièces, contrat ou mandat).
    if (["sepa_trimestre", "devis_do", "insurance_contract", "decennale_premier_trimestre"].includes(metadata.type)) continue
    let remote
    try {
      remote = await readRemoteCardLink(mollie, mollieId, metadata.checkoutUrl)
    } catch (error) {
      console.warn("[mollie] vérification d'un paiement en attente impossible", mollieId, error)
      continue
    }
    if (remote.kind !== "paid") continue

    const tracksEcheance = recordsEcheance(metadata)
    const echeanceId = metadata.echeanceId || metadata.cardLinkEcheanceId || metadata.attestationId || ""
    if (tracksEcheance && echeanceId) {
      const candidates = await prisma.payment.findMany({
        where: {
          userId,
          status: "paid",
          id: { not: row.id },
          metadata: { contains: echeanceId },
        },
        select: { metadata: true },
      })
      const target = paymentPointageTarget(row.metadata)
      const alreadyRecorded = target !== null && candidates.some((candidate) => {
        if (paymentPointageTarget(candidate.metadata) !== target) return false
        const scope = stringRecordFromMetadata(candidate.metadata)
        // Le filtre SQL sert à retenir des candidats, pas à prouver leur affectation.
        return (["sepaSubscriptionId", "avenantFeeId", "attestationId"] as const)
          .every((key) => (metadata[key] || "") === (scope[key] || ""))
      })
      if (alreadyRecorded) {
        const closed = await prisma.payment.updateMany({
          where: { id: row.id, status: "pending" },
          data: {
            status: "paid",
            paidAt: new Date(),
            metadata: JSON.stringify({ ...metadata, effectsApplied: "true" }),
          },
        })
        if (closed.count === 1) settled += 1
        continue
      }
    }
    const claimed = await prisma.payment.updateMany({
      where: { id: row.id, status: "pending" },
      data: {
        status: "paid",
        paidAt: new Date(),
        ...(tracksEcheance
          ? { metadata: JSON.stringify({ ...metadata, effectsApplied: "true" }) }
          : {}),
      },
    })
    if (claimed.count !== 1) continue
    settled += 1
    if (!tracksEcheance) continue
    try {
      await applyEcheancePaidEffects(metadata)
      await sendEcheancePaidReceipt({
        email: metadata.email || user?.email || "",
        raisonSociale: metadata.raisonSociale || user?.raisonSociale || user?.email || "",
        metadata,
        amount: row.amount,
      })
    } catch (error) {
      console.warn("[mollie] encaissement enregistré, suite de l'échéance incomplète", mollieId, error)
    }
  }
  return settled
}
