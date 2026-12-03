import { periodiciteDecennale, type PeriodiciteCotisationDecennale } from "@/lib/premium"

/** Lecture au moment du PDF, sans importer Prisma au chargement du module. */
export async function periodiciteSepaDecennale(
  userId: string | null | undefined,
  fallback?: string | null
): Promise<PeriodiciteCotisationDecennale> {
  const fallbackValue = periodiciteDecennale(fallback)
  if (!userId) return fallback ? fallbackValue : "mensuel"
  try {
    const { prisma } = await import("@/lib/prisma")
    const sub = await prisma.sepaSubscription.findUnique({
      where: { userId },
      select: { periodicite: true },
    })
    if (sub) return periodiciteDecennale(sub.periodicite)
  } catch (error) {
    console.error("[periodiciteSepaDecennale]", error instanceof Error ? error.message : error)
  }
  return fallback ? fallbackValue : "mensuel"
}
