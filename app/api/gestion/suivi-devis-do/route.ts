import { getServerSession } from "next-auth"
import { NextResponse } from "next/server"
import { isAdmin } from "@/lib/admin"
import { authOptions } from "@/lib/auth"
import { readDoQuoteFunnel } from "@/lib/do-quote-funnel-server"

export async function GET() {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id || !isAdmin(session)) return NextResponse.json({ error: "Accès refusé" }, { status: 403 })

  try {
    const report = await readDoQuoteFunnel(new Date(Date.now() - 30 * 24 * 60 * 60 * 1000))
    return NextResponse.json(report, { headers: { "Cache-Control": "private, no-store" } })
  } catch (error) {
    console.error("[suivi-devis-do] Lecture du rapport", error)
    return NextResponse.json({ error: "Suivi des devis indisponible" }, { status: 500 })
  }
}
