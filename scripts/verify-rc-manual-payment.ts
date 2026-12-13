import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import {
  clientDocumentTypeForStoredPdf,
  invoiceSettlementCopy,
} from "../lib/contract-client-documents"
import { INVOICE_PAYMENT_METHOD_PRIMARY } from "../lib/legal-branding"
import {
  findManualRcWireReplay, manualRcWireReferenceKey, nextManualRcPaymentReference, rcManualPaymentAction,
} from "../lib/rc-manual-payment"

const first = rcManualPaymentAction({
  productType: "rc_fabriquant",
  status: "approved",
  paidAt: null,
  hasCertificate: false,
})
assert.equal(first, "first")
assert.equal(nextManualRcPaymentReference("ctr_rc", 0, []), "manual-rc-ctr_rc-1")

const retry = rcManualPaymentAction({
  productType: "rc_fabriquant",
  status: "active",
  paidAt: "2026-11-03T10:00:00.000Z",
  hasCertificate: false,
})
assert.equal(retry, "retry")

const next = rcManualPaymentAction({
  productType: "rc_fabriquant",
  status: "active",
  paidAt: "2026-11-03T10:00:00.000Z",
  hasCertificate: true,
})
assert.equal(next, "next")

const blocked = rcManualPaymentAction({
  productType: "rc_fabriquant",
  status: "approved",
  paidAt: "2026-11-03T10:00:00.000Z",
  hasCertificate: true,
})
assert.equal(blocked, null)

const bankKey = manualRcWireReferenceKey("  Virement  REF E\u0301-123 ")
assert.equal(bankKey, "virement ref é-123")
assert.notEqual(bankKey, manualRcWireReferenceKey("virement ref é123"))
assert.equal(manualRcWireReferenceKey(" \n "), null)
const paidIds = new Set(["manual-rc-ctr_rc-1", "manual-rc-ctr_rc-3"])
const historical = (reference: string, virementReference: string) => ({
  details: JSON.stringify({ reference, virementReference }),
})
const audit = historical("manual-rc-ctr_rc-1", "VIREMENT REF É-123")
assert.deepEqual(findManualRcWireReplay(bankKey, paidIds, [audit, { details: "{" }, audit]),
  { kind: "match", paymentId: "manual-rc-ctr_rc-1" })
assert.deepEqual(findManualRcWireReplay(bankKey, paidIds, [historical("manual-rc-autre-1", bankKey)]), { kind: "ambiguous" })
assert.deepEqual(findManualRcWireReplay(bankKey, paidIds, [audit, historical("manual-rc-ctr_rc-3", bankKey)]), { kind: "ambiguous" })
assert.deepEqual(findManualRcWireReplay(bankKey, paidIds, [audit, historical("manual-rc-ctr_rc-1", "autre")]), { kind: "ambiguous" })
assert.deepEqual(findManualRcWireReplay(bankKey, paidIds, [{ details: null }]), { kind: "missing" })
assert.equal(nextManualRcPaymentReference("ctr_rc", 2, paidIds), "manual-rc-ctr_rc-4")

const service = readFileSync("lib/insurance-contract-service.ts", "utf8")
const route = readFileSync("app/api/gestion/insurance-contracts/[id]/validate-rc-payment/route.ts", "utf8")
const button = readFileSync("components/gestion/ValidateRcPaymentButton.tsx", "utf8")
const gestion = readFileSync("components/gestion/InsuranceContractsGestionBlock.tsx", "utf8")
const fiche = readFileSync("app/gestion/clients/[id]/page.tsx", "utf8")
const search = readFileSync("components/gestion/ClientQuickSearch.tsx", "utf8")
const email = readFileSync("lib/email.ts", "utf8")

assert(service.includes("current.productType !== \"rc_fabriquant\""), "seul le contrat RC est validé par cette action")
assert(service.includes("validateRcFabriquantPaymentManually"), "le service enregistre le virement")
assert(service.includes("processInsuranceContractPaymentSuccess"), "le virement actif le contrat et l'attestation")
assert(route.includes("isAdmin"), "seul un administrateur valide le virement")
assert(route.includes("normalizeVirementReference"), "le libellé du virement est nettoyé")
assert(route.includes("confirmationPaiementRcManuel"), "le client reçoit la confirmation")
assert(button.includes("Virement reçu"), "le bouton reprend le libellé de la décennale")
assert(button.includes("Générer l'attestation"), "l'attestation peut être relancée")
assert(gestion.includes("ValidateRcPaymentButton"), "le tableau des contrats propose le virement")
assert(fiche.includes("ValidateRcPaymentButton"), "la fiche client propose le virement")
assert(search.includes("ValidateRcPaymentButton"), "la recherche propose le virement")
assert(email.includes("confirmationPaiementRcManuel"), "l'email de virement RC existe")
assert(service.includes("current.productType !== \"do\""), "le paiement manuel du dommage ouvrage reste séparé")
assert(service.includes("upsertStoredContractPdf"), "la facture déjà présente est mise à jour")
const pdfWrites = [...service.matchAll(/contractStoredDocument\.createMany\(\{\s*data: (\[[^\]]+\])\.map/g)]
assert.equal(pdfWrites.length, (service.match(/contractStoredDocument\.createMany/g) ?? []).length, "aucun autre insert en lot non vérifié")
for (const [, types] of pdfWrites) {
  assert.deepEqual(JSON.parse(types), ["quote", "policy"], "seuls les documents initiaux sont insérés en lot, jamais la facture")
}
assert.match(service, /await upsertStoredContractPdf\(contractId, "invoice", /, "les factures passent par l'écriture idempotente")
assert(service.includes("commitPaymentOrDuplicate"), "un virement déjà enregistré ne renvoie pas une erreur")
assert.equal(clientDocumentTypeForStoredPdf("rc_fabriquant", "invoice"), "facture_rc")
assert.equal(clientDocumentTypeForStoredPdf("rc_fabriquant", "certificate"), "attestation_rc")
assert.equal(clientDocumentTypeForStoredPdf("do", "invoice"), "facture_do")
assert.equal(clientDocumentTypeForStoredPdf("decennale", "invoice"), "facture_decennale")
assert.equal(clientDocumentTypeForStoredPdf("decennale", "certificate"), "attestation")
assert.equal(invoiceSettlementCopy("rc_fabriquant").method, "Virement bancaire")
assert.equal(invoiceSettlementCopy("decennale").method, INVOICE_PAYMENT_METHOD_PRIMARY)
assert.doesNotMatch(invoiceSettlementCopy("rc_fabriquant").note, /SEPA|Mollie/)
assert(readFileSync("app/api/documents/list/route.ts", "utf8").includes("clientDocumentTypeForStoredPdf"), "la liste client distingue la facture RC")
assert(readFileSync("app/espace-client/page.tsx", "utf8").includes("Facture RC fabriquant"), "l'espace client nomme la facture RC")
assert(readFileSync("lib/insurance-contract-pdf.ts", "utf8").includes("invoiceSettlementCopy"), "la facture RC indique le virement")
assert(!route.includes("P2002"), "une erreur de contrainte inconnue ne confirme pas le virement")
assert(service.includes("invoiceMissing"), "une facture RC absente est recrée sans second insert")

console.log("verify-rc-manual-payment: ok")
