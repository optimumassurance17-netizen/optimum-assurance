import { NextResponse } from "next/server"
import { getServerSession } from "next-auth"
import { createMollieClient } from "@mollie/api-client"
import { authOptions } from "@/lib/auth"
import { isAdmin } from "@/lib/admin"
import { prisma } from "@/lib/prisma"
import { isMolliePaymentReference, proveMolliePayment } from "@/lib/mollie-payment-proof"

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const json = (body: object, status = 200) =>
    NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } })
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user?.email || !isAdmin(session)) return json({ error: "Accès refusé" }, 403)
    const { id } = await params
    const existing = await prisma.payment.findUnique({
      where: { id },
      select: { molliePaymentId: true, userId: true, user: { select: { email: true } } },
    })
    if (!existing) return json({ error: "Paiement introuvable" }, 404)
    if (!isMolliePaymentReference(existing.molliePaymentId)) return json({ status: "unlinked" })
    const apiKey = process.env.MOLLIE_API_KEY
    if (!apiKey) return json({ status: "unavailable" })
    const proof = await proveMolliePayment(createMollieClient({ apiKey }), existing.molliePaymentId, {
      id: existing.userId, email: existing.user.email,
    })
    if (proof.kind !== "verified") return json({ status: "unavailable" })
    return json({
      status: proof.payment.status, amount: proof.payment.amount, paidAt: proof.paidAt,
      reference: proof.payment.paymentId ?? proof.payment.id,
    })
  } catch (error) {
    console.error("[gestion/payments GET]", error)
    return json({ error: "Vérification indisponible" }, 503)
  }
}

/** Une écriture historique se corrige depuis sa dette, pas par l’édition de ses champs. */
export async function PATCH() {
  const session = await getServerSession(authOptions)
  if (!session?.user?.email || !isAdmin(session)) return NextResponse.json({ error: "Accès refusé" }, { status: 403 })
  return NextResponse.json({ error: "Utilisez le rapprochement de la fiche client pour corriger ce pointage sans réécrire l’historique." }, { status: 409 })
}
