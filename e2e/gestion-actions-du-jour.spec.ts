import { randomUUID } from "node:crypto"
import { expect, test } from "@playwright/test"
import { PrismaClient } from "../lib/prisma-client"

const route = "/api/gestion/actions-du-jour/dismiss"
const rejectedAction = "recette-audit-indisponible"

test("Marquer traité exige une session admin et journalise un seul clic concurrent", async ({ request }) => {
  const prisma = new PrismaClient()
  const actionId = `recette-${randomUUID()}`
  const email = process.env.E2E_ADMIN_EMAIL
  const password = process.env.E2E_ADMIN_PASSWORD
  expect(email).toBeTruthy()
  expect(password).toBeTruthy()
  const audit = { targetId: actionId, action: "dashboard_action_dismissed" }
  try {
    expect((await request.post(route, { data: { actionId } })).status()).toBe(403)
    const csrf = await request.get("/api/auth/csrf")
    const { csrfToken } = await csrf.json()
    await request.post("/api/auth/callback/credentials", {
      form: { csrfToken, email: email!, password: password!, json: "true" },
    })
    expect((await (await request.get("/api/auth/session")).json()).user?.email).toBe(email)

    // Provoquer un échec d’écriture pour une seule référence fictive, sans modifier les autres lignes.
    await prisma.$executeRaw`
      ALTER TABLE "AdminActivityLog" ADD CONSTRAINT "recette_dismiss_audit_check"
      CHECK ("targetId" <> 'recette-audit-indisponible') NOT VALID
    `
    const failed = await request.post(route, { data: { actionId: rejectedAction } })

    const calls = await prisma.$transaction(async (tx) => {
      // Prouver le chevauchement de deux requêtes suffit : elles attendent toutes deux
      // l’écriture avant la correction ; après, l’une attend l’écriture et l’autre le verrou.
      // Les six requêtes partent ensemble, mais le pool peut traiter les autres en file.
      await tx.$executeRaw`LOCK TABLE "AdminActivityLog" IN SHARE MODE`
      const responses = Promise.all(Array.from({ length: 6 }, () => request.post(route, { data: { actionId } })))
      await expect.poll(async () => {
        const [row] = await tx.$queryRaw<{ waiting: number }[]>`
          SELECT count(*)::int AS waiting FROM pg_locks
          WHERE NOT granted AND database = (SELECT oid FROM pg_database WHERE datname = current_database())
          AND ((relation = '"AdminActivityLog"'::regclass AND mode = 'RowExclusiveLock') OR locktype = 'advisory')
        `
        return row.waiting
      }, { timeout: 8000 }).toBeGreaterThanOrEqual(2)
      return { responses }
    }, { timeout: 12_000 })
    const replies = await calls.responses
    const responses = await Promise.all(replies.map((reply) => reply.json()))
    expect(replies.every((reply) => reply.ok())).toBe(true)
    expect.soft(responses.filter((reply) => reply.dismissed === true)).toHaveLength(1)
    expect.soft(responses.filter((reply) => reply.alreadyDismissed === true)).toHaveLength(5)
    expect.soft(await prisma.adminActivityLog.count({ where: audit })).toBe(1)
    expect.soft(await prisma.adminActivityLog.findFirst({ where: audit, select: { adminEmail: true } }))
      .toEqual({ adminEmail: email })
    expect.soft(failed.status(), "l’échec d’écriture du journal ne peut pas renvoyer succès").toBe(500)
    expect(await prisma.adminActivityLog.count({ where: { ...audit, targetId: rejectedAction } })).toBe(0)
  } finally {
    await prisma.$executeRaw`ALTER TABLE "AdminActivityLog" DROP CONSTRAINT IF EXISTS "recette_dismiss_audit_check"`
    await prisma.adminActivityLog.deleteMany({ where: audit })
    await prisma.$disconnect()
  }
})
