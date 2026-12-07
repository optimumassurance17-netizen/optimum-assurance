import { NextRequest, NextResponse } from "next/server"
import { createMollieClient } from "@mollie/api-client"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { isMolliePaymentReference, proveMolliePayment } from "@/lib/mollie-payment-proof"
import { prisma } from "@/lib/prisma"

function failure(error: string, status: number) {
  return NextResponse.json({ error }, { status })
}

export async function POST(request: NextRequest) {
  try {
    const viewer = (await getServerSession(authOptions))?.user
    if (!viewer?.id) return failure("Non authentifié", 401)

    let body: unknown
    try {
      body = await request.json()
    } catch {
      return failure("Corps JSON invalide", 400)
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return failure("Objet JSON attendu", 400)
    }

    const raw = (body as { molliePaymentId?: unknown }).molliePaymentId
    const id = typeof raw === "string" ? raw.trim() : ""
    if (!isMolliePaymentReference(id)) return failure("molliePaymentId invalide", 400)

    const apiKey = process.env.MOLLIE_API_KEY
    if (!apiKey) return failure("Mollie non configuré", 503)
    const proof = await proveMolliePayment(createMollieClient({ apiKey }), id, viewer)
    if (proof.kind === "not-found") return failure("Paiement introuvable", 404)
    if (proof.kind !== "verified") return failure("Statut du paiement indisponible", 502)
    if (proof.payment.status !== "paid") return failure("Paiement non confirmé par Mollie", 409)

    // Marquer un paiement métier `paid` ici ferait ignorer les effets du webhook.
    // Ce point d'entrée historique ne peut écrire que le reçu d'un paiement générique.
    if (proof.canRecord) {
      const { amount } = proof.payment
      const created = await prisma.payment.createMany({
        data: { userId: viewer.id, molliePaymentId: id, amount, status: "paid", paidAt: proof.paidAt },
        skipDuplicates: true,
      })
      if (created.count === 0) {
        const updated = await prisma.payment.updateMany({
          where: { molliePaymentId: id, userId: viewer.id },
          data: { amount, status: "paid", ...(proof.paidAt && { paidAt: proof.paidAt }) },
        })
        if (updated.count !== 1) return failure("Paiement introuvable", 404)
      }
    }

    return NextResponse.json({ ok: true })
  } catch (error) {
    console.error("[payments/record] erreur interne", error instanceof Error ? error.name : "")
    return failure("Erreur lors de l'enregistrement", 500)
  }
}
