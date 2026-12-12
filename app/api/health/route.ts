import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { inspectUserTitleQuestionnaireColumns } from "@/lib/ensure-user-title-columns"
import { getSireneEnvStatus } from "@/lib/sirene"
import vercelConfig from "@/vercel.json"

/** Toujours à jour (monitoring / Vercel), pas de cache edge statique. */
export const dynamic = "force-dynamic"

function resendConfigured(): boolean {
  const k = process.env.RESEND_API_KEY
  return Boolean(k && k.trim().length > 0)
}

function emailFromConfigured(): boolean {
  const f = process.env.EMAIL_FROM
  return Boolean(f && f.trim().length > 0)
}

function cronSecretConfigured(): boolean {
  const s = process.env.CRON_SECRET
  return Boolean(s && s.trim().length > 0)
}

const CRON_ROUTES = vercelConfig.crons.map(({ path }) => path)

/** Clés Supabase de la GED et des anciens PDF. La signature intégrée n’en dépend pas. */
function gedEnv() {
  const supabaseUrl = Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL?.trim())
  const serviceRole = Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY?.trim())
  return {
    supabaseUrl: supabaseUrl ? ("configured" as const) : ("missing" as const),
    serviceRole: serviceRole ? ("configured" as const) : ("missing" as const),
    ready: supabaseUrl && serviceRole,
  }
}

/**
 * Health check pour monitoring (UptimeRobot, Vercel, etc.)
 * GET /api/health
 * Ne teste pas l’API Resend (pas d’email envoyé) — indique seulement si les variables sont présentes.
 * Les crons `/api/cron/*` refusent les appels en prod sans `CRON_SECRET` (503) ; Vercel envoie `Authorization: Bearer …` si la variable est définie.
 * `ged` : présence de NEXT_PUBLIC_SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY (stockage des documents et anciens PDF). La signature est intégrée à l’application et n’utilise pas ces clés.
 * `sirene` : présence des clés INSEE pour `/api/siret` (préremplissage SIRET) — pas d’appel API ici.
 * `titleQuestionnaireColumns` : état des colonnes du questionnaire assurance titre, sans écriture.
 */
export async function GET() {
  const crons = {
    secret: cronSecretConfigured() ? "configured" : "missing",
    routes: CRON_ROUTES,
    count: CRON_ROUTES.length,
  }
  const ged = gedEnv()
  const sirene = getSireneEnvStatus()
  try {
    await prisma.$queryRaw`SELECT 1`
    const titleQuestionnaireColumns = await inspectUserTitleQuestionnaireColumns()
    const schemaReady = titleQuestionnaireColumns === "ok"
    return NextResponse.json({
      status: schemaReady ? "ok" : "error",
      timestamp: new Date().toISOString(),
      database: "connected",
      titleQuestionnaireColumns,
      email: {
        resend: resendConfigured() ? "configured" : "missing",
        from: emailFromConfigured() ? "configured" : "missing",
      },
      crons,
      ged,
      sirene,
    }, { status: schemaReady ? 200 : 503 })
  } catch (error) {
    console.error("Health check failed:", error)
    return NextResponse.json(
      {
        status: "error",
        timestamp: new Date().toISOString(),
        database: "disconnected",
        email: {
          resend: resendConfigured() ? "configured" : "missing",
          from: emailFromConfigured() ? "configured" : "missing",
        },
        crons,
        ged,
        sirene,
      },
      { status: 503 }
    )
  }
}
