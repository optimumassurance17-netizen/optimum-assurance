import { createHash } from "node:crypto"

export type ReconciliationObservation = {
  reference: string
  amount: number
  status: "closed" | "paid" | "open" | "unknown" | "manual" | "manual-to-correct"
  localStatus: string
  /** Identifiant commun à un lien et à son unique tentative confirmée. */
  group?: string
  reusable?: true
}

export type PaymentReconciliation = {
  status: "ready" | "reuse" | "paid" | "partial" | "pending" | "uncertain" | "duplicate"
  amount: number
  confirmed: number
  remaining: number | null
  entries: ReconciliationObservation[]
  snapshot: string
}

const cents = (amount: number) => Math.round(amount * 100)

/** Un solde est un constat, pas une autorisation à débiter : les paiements fractionnés
 * doivent avoir une affectation comptable avant de pouvoir solder automatiquement une dette. */
export function reconcilePayment(
  scope: string,
  amount: number,
  observations: ReconciliationObservation[],
): PaymentReconciliation {
  const entries = [...observations].sort((a, b) => a.reference.localeCompare(b.reference))
  const snapshot = createHash("sha256").update(JSON.stringify([scope, cents(amount), entries])).digest("hex")
  const groups = new Map<string, ReconciliationObservation[]>()
  for (const entry of entries) {
    const key = entry.group || entry.reference
    groups.set(key, [...(groups.get(key) || []), entry])
  }
  let confirmed = 0
  let credits = 0
  let duplicate = false
  let uncertain = entries.length === 0 || !Number.isSafeInteger(cents(amount)) || cents(amount) <= 0 ||
    entries.some((entry) => entry.status === "unknown" || !Number.isSafeInteger(cents(entry.amount)) || cents(entry.amount) <= 0)
  let pending = false
  for (const [family, group] of groups) {
    const paid = group.filter((entry) => entry.status === "paid" || entry.status === "manual")
    pending ||= group.some((entry) => entry.status === "open")
    if (!paid.length) continue
    const paidTransactions = new Set(paid.filter((entry) => entry.reference !== family).map((entry) => entry.reference))
    duplicate ||= paidTransactions.size > 1
    uncertain ||= paid.some((entry) => cents(entry.amount) !== cents(paid[0]!.amount)) ||
      group.some((entry) => entry.status === "closed")
    confirmed += cents(paid[0]!.amount)
    credits++
  }
  const total = cents(amount)
  duplicate ||= credits > 1 || confirmed > total
  const pendingEntries = entries.filter((entry) => entry.status === "open")
  const canReuse = confirmed === 0 && pendingEntries.length === 1 && pendingEntries[0]?.reusable === true
  const status = duplicate ? "duplicate" : uncertain ? "uncertain" : pending ? (canReuse ? "reuse" : "pending") :
    confirmed >= total ? "paid" : confirmed > 0 ? "partial" : "ready"
  return {
    status, amount, confirmed: confirmed / 100,
    remaining: status === "uncertain" || status === "pending" || status === "duplicate" ? null : Math.max(0, total - confirmed) / 100,
    entries, snapshot,
  }
}
