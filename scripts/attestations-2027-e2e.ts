import { approveAnnualEdition, runAnnualDispatch } from "../lib/decennale-2027-service"
import type { sendEmail } from "../lib/email"
import { prisma } from "../lib/prisma"

// Exécuté par Playwright dans un processus serveur distinct, uniquement sur PostgreSQL local.
async function main() {
  const db = new URL(process.env.DATABASE_URL || "")
  if (!["localhost", "127.0.0.1", "[::1]"].includes(db.hostname)) throw new Error("Base de test locale requise")
  const [action, timestamp, parameter] = process.argv.slice(2)
  const now = new Date(timestamp)
  if (!Number.isFinite(now.getTime())) throw new Error("Date de test invalide")
  if (action === "approve") {
    console.log(JSON.stringify(await approveAnnualEdition(parameter, "gestion@example.test", now)))
  } else if (action === "dispatch") {
    const messages: Parameters<typeof sendEmail>[0][] = []
    const report = await runAnnualDispatch(now, async (message) => {
      messages.push(message)
      return parameter === "accept"
    })
    console.log(JSON.stringify({ report, messages }))
  } else throw new Error("Action de test inconnue")
}

void main().finally(() => prisma.$disconnect())
