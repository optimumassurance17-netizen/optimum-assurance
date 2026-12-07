import { NextRequest, NextResponse } from "next/server"
import { createMollieClient } from "@mollie/api-client"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { isMolliePaymentReference, proveMolliePayment } from "@/lib/mollie-payment-proof"

const headers = { "Cache-Control": "private, no-store" }

function failure(error: string, status: number) {
  return NextResponse.json({ error }, { status, headers })
}

export async function GET(request: NextRequest) {
  try {
    const viewer = (await getServerSession(authOptions))?.user
    if (!viewer?.id) return failure("Non authentifié", 401)

    const id = request.nextUrl.searchParams.get("id")?.trim() ?? ""
    if (!isMolliePaymentReference(id)) return failure("Identifiant de paiement invalide", 400)

    const apiKey = process.env.MOLLIE_API_KEY
    if (!apiKey) return failure("Mollie non configuré", 503)

    const proof = await proveMolliePayment(createMollieClient({ apiKey }), id, viewer)
    if (proof.kind === "not-found") return failure("Paiement introuvable", 404)
    if (proof.kind !== "verified") return failure("Statut du paiement indisponible", 502)
    return NextResponse.json(proof.payment, { headers })
  } catch (error) {
    console.error("[payment-status] erreur interne", error instanceof Error ? error.name : "")
    return failure("Erreur lors de la vérification", 500)
  }
}
