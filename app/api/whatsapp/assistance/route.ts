import { NextRequest, NextResponse } from "next/server"
import { isIncidentReference } from "@/lib/client-incident"
import { buildWhatsAppExternalUrl, getWhatsAppSupportNumber } from "@/lib/whatsapp"

export function GET(request: NextRequest) {
  const reference = request.nextUrl.searchParams.get("reference")
  const message = isIncidentReference(reference)
    ? `Bonjour, j’ai besoin d’aide. Mon code de suivi est ${reference}.`
    : "Bonjour, j’ai besoin d’aide avec mon dossier."

  return NextResponse.redirect(buildWhatsAppExternalUrl(getWhatsAppSupportNumber(), message), {
    status: 302,
    headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
  })
}
