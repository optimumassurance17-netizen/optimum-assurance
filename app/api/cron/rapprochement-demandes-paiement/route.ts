import { NextRequest, NextResponse } from "next/server"
import { assertCronAuthorized } from "@/lib/cron-auth"
import { manualMollie, ManualPaymentError } from "@/lib/manual-payment"
import { reconcileDueManualPayments } from "@/lib/manual-payment-reconciliation"

export const maxDuration = 150

export async function GET(request: NextRequest) {
  const denied = assertCronAuthorized(request)
  if (denied) return denied

  try {
    const result = await reconcileDueManualPayments(manualMollie())
    if (result.errors) {
      console.error("[manual-payment-reconciliation] vérifications à rejouer", result)
    }
    return NextResponse.json(result, { status: result.errors ? 503 : 200 })
  } catch (error) {
    if (!(error instanceof ManualPaymentError)) console.error("[manual-payment-reconciliation] exécution indisponible")
    return NextResponse.json({ error: "Rapprochement des demandes de paiement indisponible." }, { status: 503 })
  }
}
