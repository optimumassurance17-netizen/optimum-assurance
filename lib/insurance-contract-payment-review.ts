import type { MollieClient } from "@mollie/api-client"

export type LifecyclePaymentCandidate = {
  id: string
  molliePaymentId: string
  amount: number
  status: string
  paidAt: Date | null
}

const terminal = new Set(["canceled", "expired", "failed"])
const open = new Set(["open", "authorized", "pending"])
const mollieId = /^tr_[a-z0-9]+$/i
const inCents = (amount: number) => Math.round(amount * 100)

/** Une dette unique ne peut pas être redemandée si une tentative reste incertaine.
 * Pour un produit récurrent, seuls les paiements déjà affectés à des échéances passées
 * (date d’activation de l’échéance enregistrée) sont écartés. */
export async function inspectContractPaymentAttempts(params: {
  mollie: Pick<MollieClient, "payments">
  contractId: string
  amount: number
  previouslyAllocatedAt?: Date | null
  attempts: LifecyclePaymentCandidate[]
}) {
  const { mollie, contractId, amount, previouslyAllocatedAt, attempts } = params
  const candidates: { id: string; checkoutUrl: string }[] = []
  for (const row of attempts) {
    if (previouslyAllocatedAt && row.status === "paid" && row.paidAt && row.paidAt <= previouslyAllocatedAt) continue
    if (!mollieId.test(row.molliePaymentId)) {
      if (row.status === "paid") return { kind: "paid" as const }
      return { kind: "uncertain" as const }
    }
    try {
      const found = await mollie.payments.get(row.molliePaymentId)
      const metadata = found.metadata as { type?: string; insuranceContractId?: string } | null
      const value = Number(found.amount?.value)
      if (found.id !== row.molliePaymentId || metadata?.type !== "insurance_contract" || metadata.insuranceContractId !== contractId ||
          found.amount.currency !== "EUR" || !Number.isFinite(value) || inCents(value) !== inCents(row.amount)) {
        return { kind: "uncertain" as const }
      }
      if (found.status === "paid") return { kind: "paid" as const }
      if (terminal.has(found.status)) {
        // Ne pas effacer un statut historique contradictoire depuis le parcours client.
        if (row.status === "paid" || row.paidAt) return { kind: "uncertain" as const }
        continue
      }
      if (!open.has(found.status) || inCents(value) !== inCents(amount) || !found._links?.checkout?.href?.startsWith("https://")) {
        return { kind: "uncertain" as const }
      }
      candidates.push({ id: found.id, checkoutUrl: found._links.checkout.href })
    } catch {
      return { kind: "uncertain" as const }
    }
  }
  if (candidates.length > 1) return { kind: "uncertain" as const }
  if (candidates[0]) return { kind: "reuse" as const, ...candidates[0] }
  return { kind: "create" as const }
}
