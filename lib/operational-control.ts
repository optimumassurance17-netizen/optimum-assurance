import { createHash } from "node:crypto"
import { prisma } from "@/lib/prisma"
import { CERTIFICATE_LAYOUT_INCIDENT } from "@/lib/pdf/decennale/certificateLayoutIncidents"

export const MOLLIE_WEBHOOK_INCIDENT = "mollie_webhook_incomplete"
const hour = 60 * 60 * 1000

export async function recordMollieWebhookIncident(
  reason: "lookup" | "reference" | "amount" | "contract" | "finalization" | "error",
  paymentId: string | null,
  now = new Date(),
) {
  const reference = paymentId && /^(tr|pl)_[a-z0-9]{1,125}$/i.test(paymentId) ? paymentId : null
  const bucket = Math.floor(now.getTime() / (hour / 2))
  const key = createHash("sha256").update(JSON.stringify([reason, reference, bucket])).digest("hex")
  try {
    await prisma.adminActivityLog.createMany({
      data: [{
        id: `mollie-webhook-${key}`,
        adminEmail: "Contrôle automatique Mollie",
        action: MOLLIE_WEBHOOK_INCIDENT,
        targetType: reference ? "payment" : null,
        targetId: reference,
        details: JSON.stringify({ reason }),
        createdAt: now,
      }],
      skipDuplicates: true,
    })
  } catch {
    console.error("[mollie] journal technique indisponible", { reason })
  }
}

type Counts = { h24: number; d7: number; d30: number }
type Pending = { signatures: number; payments: number; contracts: number }

/** Uniquement des agrégats locaux. Ce tableau ne sonde pas Mollie ou les boîtes de réception. */
export async function readOperationalControl(now = new Date()) {
  const since = (hours: number) => new Date(now.getTime() - hours * hour)
  const [incidents, [pending]] = await Promise.all([
    prisma.$queryRaw<(Counts & { action: string })[]>`
      SELECT action,
        COUNT(*) FILTER (WHERE "createdAt" >= ${since(24)})::int AS "h24",
        COUNT(*) FILTER (WHERE "createdAt" >= ${since(7 * 24)})::int AS "d7",
        COUNT(*)::int AS "d30"
      FROM "AdminActivityLog"
      WHERE action IN (${CERTIFICATE_LAYOUT_INCIDENT}, ${MOLLIE_WEBHOOK_INCIDENT})
        AND "createdAt" BETWEEN ${since(30 * 24)} AND ${now}
      GROUP BY action
    `,
    prisma.$queryRaw<Pending[]>`
      SELECT
        (SELECT COUNT(*)::int FROM "PendingSignature" WHERE "createdAt" BETWEEN ${since(30 * 24)} AND ${since(24)}) AS signatures,
        (SELECT COUNT(*)::int FROM "Payment" WHERE status = 'pending'
          AND left("molliePaymentId", 3) IN ('tr_', 'pl_')
          AND "createdAt" BETWEEN ${since(30 * 24)} AND ${since(24)}) AS payments,
        (SELECT COUNT(*)::int FROM "InsuranceContract" WHERE status = 'paid'
          AND "paidAt" BETWEEN ${since(30 * 24)} AND ${since(24)}) AS contracts
    `,
  ])
  const get = (action: string): Counts => {
    const row = incidents.find((row) => row.action === action)
    return { h24: row?.h24 ?? 0, d7: row?.d7 ?? 0, d30: row?.d30 ?? 0 }
  }
  return { pdf: get(CERTIFICATE_LAYOUT_INCIDENT), mollie: get(MOLLIE_WEBHOOK_INCIDENT), pending }
}
