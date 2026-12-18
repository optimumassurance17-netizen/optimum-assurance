import assert from "node:assert/strict"
import test from "node:test"
import { readDatabaseHealth } from "../lib/health-database-probe"

const poolError = () => Object.assign(new Error(
  "Timed out fetching a new connection from the connection pool.",
), { name: "PrismaClientInitializationError" })

test("la sonde récupère une erreur d’initialisation Prisma sans code", async () => {
  let attempts = 0
  const result = await readDatabaseHealth(async () => {
    if (++attempts === 1) throw poolError()
    return "ok"
  })
  assert.deepEqual(result, { titleQuestionnaireColumns: "ok", retried: true })
  assert.equal(attempts, 2)
})

test("une erreur de pool persistante remonte après exactement deux lectures", async () => {
  const error = Object.assign(new Error("Pool saturé"), { code: "P2024" })
  let attempts = 0
  const result = await readDatabaseHealth(async () => {
    attempts += 1
    throw error
  })
  assert.deepEqual(result, { error, reason: "pool-timeout", retried: true })
  assert.equal(attempts, 2)
})

test("une erreur SQL différente et un schéma incomplet ne sont pas rejoués", async () => {
  const error = Object.assign(new Error("Accès au catalogue refusé"), { code: "P2010" })
  let attempts = 0
  const result = await readDatabaseHealth(async () => {
    attempts += 1
    throw error
  })
  assert.deepEqual(result, { error, reason: "query-failed", retried: false })
  assert.equal(attempts, 1)

  const missing = await readDatabaseHealth(async () => "missing")
  assert.deepEqual(missing, { titleQuestionnaireColumns: "missing", retried: false })
})
