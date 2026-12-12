import { getServerSession } from "next-auth"
import { isAdmin } from "@/lib/admin"
import { authOptions } from "@/lib/auth"
import { gestionFinancialAnomaliesCsv } from "@/lib/gestion-financial-anomalies"
import { loadGestionFinancialAnomalies } from "@/lib/gestion-financial-anomalies-service"

export const dynamic = "force-dynamic"

const privateHeaders = { "Cache-Control": "private, no-store" }

export async function GET() {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user?.id || !isAdmin(session)) {
      return Response.json({ error: "Non autorisé" }, { status: 403, headers: privateHeaders })
    }

    return new Response(gestionFinancialAnomaliesCsv(await loadGestionFinancialAnomalies()), {
      headers: {
        ...privateHeaders,
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="gestion-anomalies.csv"',
        "X-Content-Type-Options": "nosniff",
      },
    })
  } catch (error) {
    console.error("[gestion/anomalies] export CSV", error)
    return Response.json({ error: "Impossible de préparer l’export des anomalies." }, { status: 500, headers: privateHeaders })
  }
}
