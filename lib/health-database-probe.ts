import { setTimeout as delay } from "node:timers/promises"

function isPoolTimeout(error: unknown): boolean {
  if (!(error instanceof Error)) return false
  if (("code" in error && error.code === "P2024") || ("errorCode" in error && error.errorCode === "P2024")) {
    return true
  }
  // Prisma 5.22 peut renvoyer ce message sans code lors de l’initialisation du pool.
  return error.name === "PrismaClientInitializationError" &&
    error.message.includes("Timed out fetching a new connection from the connection pool")
}

/** Un seul rejeu pour une sonde SQL en lecture seule, sans ouvrir de nouveau pool. */
export async function readDatabaseHealth(readSchema: () => Promise<"ok" | "missing">) {
  let retried = false
  try {
    try {
      return { titleQuestionnaireColumns: await readSchema(), retried } as const
    } catch (error) {
      if (!isPoolTimeout(error)) throw error
      retried = true
      await delay(250)
      return { titleQuestionnaireColumns: await readSchema(), retried } as const
    }
  } catch (error) {
    return { error, reason: isPoolTimeout(error) ? "pool-timeout" : "query-failed", retried } as const
  }
}
