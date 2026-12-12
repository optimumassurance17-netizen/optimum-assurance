import { randomBytes } from "node:crypto"
import { getNextNumero } from "@/lib/documents"
import { prisma } from "@/lib/prisma"

type PaidDocument = {
  type: "attestation_do" | "facture_do" | "facture_decennale"
  data: Record<string, unknown>
}

/**
 * L'encaissement et ses pièces sont écrits ensemble. Un rejeu ne peut ni
 * créer un deuxième jeu de pièces, ni marquer payé un lot incomplet.
 */
export async function persistMolliePaidDocuments(input: {
  userId: string
  paymentId: string
  cardLinkId: string | null
  amount: number
  paidAt: Date
  metadata: Record<string, string>
  documents: PaidDocument[]
}): Promise<Partial<Record<PaidDocument["type"], string>> | null> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`mollie-paid-docs:${input.paymentId}`}))`
        const existing = await tx.payment.findUnique({
          where: { molliePaymentId: input.paymentId },
          select: { userId: true, status: true },
        })
        if (existing && existing.userId !== input.userId) throw new Error("Compte de l'encaissement incohérent")
        if (existing?.status === "paid") return null

        const numbers: Partial<Record<PaidDocument["type"], string>> = {}
        for (const { type, data } of input.documents) {
          const numero = await getNextNumero(type, tx)
          await tx.document.create({
            data: {
              userId: input.userId,
              type,
              numero,
              data: JSON.stringify({ ...data, molliePaymentId: input.paymentId }),
              status: "valide",
              ...(type === "attestation_do" ? { verificationToken: randomBytes(16).toString("hex") } : {}),
            },
          })
          numbers[type] = numero
        }
        const linkedPaymentId = input.cardLinkId === input.paymentId ? null : input.cardLinkId
        const data = {
          status: "paid",
          amount: input.amount,
          paidAt: input.paidAt,
          metadata: JSON.stringify({
            ...input.metadata,
            ...(linkedPaymentId ? { paymentLinkId: linkedPaymentId, effectsApplied: "true" } : {}),
          }),
        }
        const moved = linkedPaymentId && !existing
          ? await tx.payment.updateMany({
              where: { molliePaymentId: linkedPaymentId, userId: input.userId },
              data: { ...data, molliePaymentId: input.paymentId },
            })
          : null
        if (moved?.count !== 1) {
          await tx.payment.upsert({
            where: { molliePaymentId: input.paymentId, userId: input.userId },
            create: { ...data, molliePaymentId: input.paymentId, userId: input.userId },
            update: data,
          })
        }
        if (linkedPaymentId && existing) {
          await tx.payment.deleteMany({ where: { molliePaymentId: linkedPaymentId, userId: input.userId } })
        }
        return numbers
      })
    } catch (error) {
      if (attempt >= 2 || !(error && typeof error === "object" && "code" in error && error.code === "P2002")) {
        throw error
      }
    }
  }
}
