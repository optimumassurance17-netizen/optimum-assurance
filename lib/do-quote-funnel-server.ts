import "server-only"
import { prisma } from "@/lib/prisma"
import { Prisma } from "@/lib/prisma-client"
import { DO_QUOTE_CHANNELS, type DoQuoteFunnelReport, type DoQuoteJourney, type DoQuoteStep } from "@/lib/do-quote-funnel"

const TARGET = "do_quote_journey"
const STEP_PREFIX = "conversion_do_quote_step_"
const RECORDED = "conversion_do_quote_recorded"

export async function saveDoQuoteEvent(journey: DoQuoteJourney, step: DoQuoteStep | "recorded") {
  const action = step === "recorded" ? RECORDED : `${STEP_PREFIX}${step}`
  const id = `${action}:${journey.id}`
  try {
    await prisma.adminActivityLog.create({
      data: {
        id,
        adminEmail: "conversion@system",
        action,
        targetType: TARGET,
        targetId: journey.id,
        details: JSON.stringify({ channel: journey.channel }),
      },
    })
  } catch (error) {
    // L’unique contrainte est l’identifiant du jalon : un rejeu est sans effet.
    if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") throw error
  }
}

export async function recordDoQuoteReceived(journey: DoQuoteJourney | null) {
  if (!journey) return
  try {
    await saveDoQuoteEvent(journey, "recorded")
  } catch (error) {
    // L’enregistrement de la demande est déjà confirmé ; une panne de mesure ne doit pas le transformer en échec.
    console.error("[suivi-devis-do] Conversion non journalisée", error instanceof Error ? error.name : "unknown")
  }
}

export async function readDoQuoteFunnel(since: Date): Promise<DoQuoteFunnelReport> {
  const [received, rows] = await Promise.all([
    prisma.devisDommageOuvrageLead.count({ where: { createdAt: { gte: since } } }),
    // Regroupement en base sur toute la fenêtre, sans le plafond des listes de Gestion.
    prisma.$queryRaw<{ details: string; step: number; converted: boolean; total: number }[]>`
      WITH journeys AS (
        SELECT min(details) AS details,
          max(CASE
            WHEN action = ${RECORDED} THEN 5
            WHEN action IN (${`${STEP_PREFIX}1`}, ${`${STEP_PREFIX}2`}, ${`${STEP_PREFIX}3`}, ${`${STEP_PREFIX}4`}, ${`${STEP_PREFIX}5`})
              THEN right(action, 1)::int
            ELSE 0
          END) AS step,
          bool_or(action = ${RECORDED}) AS converted
        FROM "AdminActivityLog"
        WHERE "targetType" = ${TARGET} AND "createdAt" >= ${since}
        GROUP BY "targetId"
      )
      SELECT details, step, converted, count(*)::int AS total
      FROM journeys
      WHERE step > 0
      GROUP BY details, step, converted
    `,
  ])
  const channels: DoQuoteFunnelReport["channels"] = {
    google_ads: { steps: [0, 0, 0, 0, 0], converted: 0 },
    organic: { steps: [0, 0, 0, 0, 0], converted: 0 },
    other: { steps: [0, 0, 0, 0, 0], converted: 0 },
  }
  const byDetails = new Map(DO_QUOTE_CHANNELS.map((channel) => [JSON.stringify({ channel }), channel]))
  for (const row of rows) {
    const channel = byDetails.get(row.details)
    if (!channel) continue
    for (let i = 0; i < row.step; i++) channels[channel].steps[i] += row.total
    if (row.converted) channels[channel].converted += row.total
  }
  return { received, channels }
}
