import { NextRequest, NextResponse } from "next/server"
import { assertCronAuthorized } from "@/lib/cron-auth"
import { annualDispatchOpen } from "@/lib/decennale-2027"
import { runAnnualDispatch } from "@/lib/decennale-2027-service"

export const maxDuration = 120

export async function GET(request: NextRequest) {
  const denied = assertCronAuthorized(request)
  if (denied) return denied
  const now = new Date()
  if (!annualDispatchOpen(now)) return NextResponse.json({ mode: "hors-campagne", sent: 0 })
  if (!process.env.RESEND_API_KEY?.trim()) {
    return NextResponse.json({ error: "Envoi indisponible : Resend non configuré." }, { status: 503 })
  }
  try {
    return NextResponse.json(await runAnnualDispatch(now))
  } catch (error) {
    console.error("[attestations-decennale-2027]", error)
    return NextResponse.json({ error: "Le traitement de la campagne a échoué." }, { status: 500 })
  }
}
