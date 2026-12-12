import { NextResponse } from "next/server"
import { probeCertificateLayouts } from "@/lib/pdf/decennale/certificateLayoutProbe"
import { hasRecentCertificateLayoutIncident } from "@/lib/pdf/decennale/certificateLayoutIncidents"

export const dynamic = "force-dynamic"

export async function GET() {
  try {
    const [modelsOk, recentIncident] = await Promise.all([
      probeCertificateLayouts(), hasRecentCertificateLayoutIncident(),
    ])
    const ok = modelsOk && !recentIncident
    // Statuts agrégés uniquement ; les dossiers et causes restent dans Gestion.
    return NextResponse.json({
      status: ok ? "ok" : "error",
      models: modelsOk ? "ok" : "error",
      incidents: recentIncident ? "detected" : "none",
    }, { status: ok ? 200 : 503, headers: { "Cache-Control": "no-store" } })
  } catch {
    console.error("[sonde d’alignement décennale] vérification indisponible")
    return NextResponse.json({ status: "unavailable" }, { status: 503, headers: { "Cache-Control": "no-store" } })
  }
}
