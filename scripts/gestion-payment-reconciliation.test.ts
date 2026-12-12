import assert from "node:assert/strict"
import { test } from "node:test"
import type { MollieClient } from "@mollie/api-client"
import { reconcilePayment, type ReconciliationObservation } from "../lib/gestion-payment-reconciliation"
import { inspectContractPaymentAttempts, type LifecyclePaymentCandidate } from "../lib/insurance-contract-payment-review"
import { canRectifyContractStatus } from "../lib/insurance-contract-status"

const row = (reference: string, status: ReconciliationObservation["status"], amount = 125): ReconciliationObservation =>
  ({ reference, status, amount, localStatus: "paid" })

test("un pointage payé à tort laisse le montant dû sans traiter le statut local comme un reçu", () => {
  const result = reconcilePayment("dossier", 125, [row("tr_ancien", "closed"), row("virement_errone", "manual-to-correct")])
  assert.equal(result.status, "ready")
  assert.equal(result.confirmed, 0)
  assert.equal(result.remaining, 125)
})

test("un paiement partiel et les règlements non affectés ne permettent pas une relance automatique", () => {
  const partial = reconcilePayment("dossier", 125.1, [row("tr_partiel", "paid", 20.25)])
  assert.equal(partial.status, "partial")
  assert.equal(partial.remaining, 104.85)
  assert.equal(reconcilePayment("dossier", 125.1, [row("tr_inconnu", "unknown", 20.25)]).remaining, null)
  assert.equal(reconcilePayment("dossier", 125.1, [row("tr_sepa", "open", 20.25)]).status, "pending")
})

test("un lien et sa transaction ne sont pas un doublon, deux transactions distinctes le sont", () => {
  const group = "pl_original"
  const parent = row(group, "paid")
  const first = { ...row("tr_un", "paid"), group }
  const second = { ...row("tr_deux", "paid"), group }
  assert.equal(reconcilePayment("dossier", 125, [parent, first]).confirmed, 125)
  assert.equal(reconcilePayment("dossier", 125, [parent, first]).status, "paid")
  assert.equal(reconcilePayment("dossier", 125, [parent, first, second]).status, "duplicate")
  assert.equal(reconcilePayment("dossier", 125, [parent, row("virement", "manual")]).status, "duplicate")
})

test("le rapprochement change si le dossier, la preuve ou le montant change", () => {
  const closed = row("tr_ref", "closed")
  const first = reconcilePayment("dossier/a", 125, [closed])
  assert.notEqual(first.snapshot, reconcilePayment("dossier/b", 125, [closed]).snapshot)
  assert.notEqual(first.snapshot, reconcilePayment("dossier/a", 125, [row("tr_ref", "paid")]).snapshot)
  assert.notEqual(first.snapshot, reconcilePayment("dossier/a", 126, [closed]).snapshot)
})

const attempt: LifecyclePaymentCandidate = { id: "local", molliePaymentId: "tr_paiement", amount: 125, status: "pending", paidAt: null }
function inspect(status: string, opts: { amount?: string; contractId?: string; attempts?: LifecyclePaymentCandidate[]; allocated?: Date } = {}) {
  const mollie = { payments: { get: async (id: string) => {
    if (status === "unknown") throw new Error("Mollie indisponible")
    return {
      id, status, amount: { currency: "EUR", value: opts.amount ?? "125.00" },
      _links: { checkout: { href: "https://checkout.example.test/" } },
      metadata: { type: "insurance_contract", insuranceContractId: opts.contractId ?? "contrat" },
    }
  } } } as unknown as MollieClient
  return inspectContractPaymentAttempts({ mollie, contractId: "contrat", amount: 125, attempts: opts.attempts ?? [attempt], previouslyAllocatedAt: opts.allocated })
}

test("sur un contrat, seule une tentative close sans incohérence autorise un nouveau paiement", async () => {
  assert.equal((await inspect("unknown")).kind, "uncertain")
  assert.equal((await inspect("paid")).kind, "paid")
  assert.equal((await inspect("open")).kind, "reuse")
  assert.equal((await inspect("pending", { contractId: "autre" })).kind, "uncertain")
  assert.equal((await inspect("paid", { amount: "20.00", attempts: [{ ...attempt, amount: 20 }] })).kind, "paid")
  assert.equal((await inspect("failed")).kind, "create")
  assert.equal((await inspect("failed", { attempts: [{ ...attempt, status: "paid" }] })).kind, "uncertain")
  assert.equal((await inspect("open", { attempts: [attempt, { ...attempt, molliePaymentId: "tr_autre" }] })).kind, "uncertain")
})

test("un virement direct pointé bloque un nouveau paiement, sauf prochaine échéance contractuelle distincte", async () => {
  const paidAt = new Date("2026-03-10T00:00:00.000Z")
  const attempts = [{ ...attempt, molliePaymentId: "manual-do-contrat", status: "paid", paidAt }]
  assert.equal((await inspect("unknown", { attempts })).kind, "paid")
  assert.equal((await inspect("unknown", { attempts, allocated: paidAt })).kind, "create")
})

test("la rectification générale ne déclare ni n’efface un encaissement ou une activation", () => {
  for (const status of ["paid", "active"]) {
    assert.equal(canRectifyContractStatus("approved", status, false), false)
    assert.equal(canRectifyContractStatus(status, "approved", false), false)
    assert.equal(canRectifyContractStatus(status, status, true), true)
  }
  assert.equal(canRectifyContractStatus("approved", "draft", true), false)
  assert.equal(canRectifyContractStatus("pending_validation", "approved", false), true)
})
