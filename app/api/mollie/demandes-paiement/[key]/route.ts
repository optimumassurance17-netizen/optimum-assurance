import { NextResponse } from "next/server"
import { syncManualPaymentWebhook } from "@/lib/manual-payment"

export const maxDuration = 35

export async function POST(_request: Request, { params }: { params: Promise<{ key: string }> }) {
  const { key } = await params
  if (!/^[A-Za-z0-9_-]{43}$/.test(key)) return new NextResponse(null, { status: 404 })
  try {
    if (!await syncManualPaymentWebhook(key)) return new NextResponse(null, { status: 404 })
    return new NextResponse(null, { status: 200 })
  } catch {
    console.error("[manual-payment] vérification Mollie à rejouer")
    return new NextResponse(null, { status: 503 })
  }
}
