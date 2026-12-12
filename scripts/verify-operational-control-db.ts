import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { test } from "node:test"
import { readOperationalControl, recordMollieWebhookIncident } from "../lib/operational-control"
import { prisma } from "../lib/prisma"

const url = new URL(process.env.DATABASE_URL || "")
assert.match(url.hostname, /^(127\.0\.0\.1|localhost)$/)
assert.match(url.pathname, /^\/optimum_(?:ci|test_[a-z0-9_]+)$/)

test("les incidents sont dédupliqués et comptés dans les bonnes fenêtres sans données clients", async () => {
  const paymentId = `tr_${randomUUID().replaceAll("-", "")}`
  const now = new Date("2042-06-01T12:05:00Z")
  const before = await readOperationalControl(now)
  try {
    await Promise.all([
      recordMollieWebhookIncident("amount", paymentId, new Date("2042-06-01T12:00:00Z")),
      recordMollieWebhookIncident("amount", paymentId, new Date("2042-06-01T12:01:00Z")),
    ])
    await recordMollieWebhookIncident("contract", paymentId, new Date("2042-05-30T12:00:00Z"))
    await recordMollieWebhookIncident("error", paymentId, new Date("2042-05-10T12:00:00Z"))
    await recordMollieWebhookIncident("finalization", paymentId, new Date("2042-06-02T12:00:00Z"))
    const after = await readOperationalControl(now)
    assert.deepEqual(after, {
      ...before,
      mollie: { h24: before.mollie.h24 + 1, d7: before.mollie.d7 + 2, d30: before.mollie.d30 + 3 },
    })
  } finally {
    await prisma.adminActivityLog.deleteMany({ where: { targetId: paymentId } })
    await prisma.$disconnect()
  }
})
