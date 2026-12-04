import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { isDecennaleContractData, parseContractExcerpt } from "../lib/decennale-contract-data"
import { isDoQuoteSignatureData } from "../lib/do-quote-signature-rules"
import { slimStoredSignature } from "../lib/signature-session-storage"

const pdf = "A".repeat(2_000_000)
const signed = JSON.stringify({
  insuranceProduct: "decennale",
  raisonSociale: "Renovarya",
  representantLegal: "Jean Martin",
  primeAnnuelle: 1480,
  activites: ["Plomberie sanitaire"],
  localSignedPdfBase64: pdf,
})
const parsed = parseContractExcerpt(signed)
assert.equal(parsed?.primeAnnuelle, 1480)
assert.equal(parsed?.raisonSociale, "Renovarya")
assert.equal("localSignedPdfBase64" in (parsed ?? {}), false)
assert.equal(isDecennaleContractData(signed), true)
assert.ok(signed.length > 1_000_000)
assert.ok(JSON.stringify(parsed).length < 5_000)

const pendingDo = JSON.stringify({
  doQuoteFlow: true,
  insuranceContractId: "do_1",
  productType: "do",
  afterSignNextPath: "/espace-client?suite=do",
  fallbackPdfBase64: pdf,
})
const doParsed = parseContractExcerpt(pendingDo)
assert.equal(isDoQuoteSignatureData(doParsed), true)
assert.equal(isDecennaleContractData(pendingDo), false)
assert.equal(parseContractExcerpt("{"), null)
assert.equal(isDecennaleContractData(""), false)

const slim = slimStoredSignature({
  raisonSociale: "Renovarya",
  signedContractData: { primeAnnuelle: 1480, localSignedPdfBase64: pdf, fallbackPdfBase64: pdf },
})
assert.equal("localSignedPdfBase64" in (slim.signedContractData as object), false)
assert.equal((slim.signedContractData as { primeAnnuelle: number }).primeAnnuelle, 1480)

const session = readFileSync("app/api/client/decennale-paiement-session/route.ts", "utf8")
const reprise = readFileSync("app/api/client/decennale-reprise/route.ts", "utf8")
const list = readFileSync("app/api/documents/list/route.ts", "utf8")
const sepa = readFileSync("app/api/client/sepa-mandat/route.ts", "utf8")
const pending = readFileSync("app/api/client/pending-signatures/route.ts", "utf8")
const autonomy = readFileSync("app/api/client/autonomy-status/route.ts", "utf8")
const doQuote = readFileSync("lib/do-quote-signature.ts", "utf8")
const page = readFileSync("app/mandat-sepa/page.tsx", "utf8")
const paiement = readFileSync("app/paiement/page.tsx", "utf8")
const reader = readFileSync("lib/client-dossier-excerpt.ts", "utf8")

assert.match(session, /loadContratExcerpts/)
assert.doesNotMatch(session, /document\.findMany/)
assert.match(reprise, /loadPendingSignatureExcerpts/)
assert.doesNotMatch(reprise, /document\.findMany/)
assert.doesNotMatch(reprise, /pendingSignature\.findMany/)
assert.match(list, /loadContratExcerpts/)
assert.doesNotMatch(list, /[{,]\s*data:\s*true/)
assert.match(sepa, /loadContratExcerpts/)
assert.match(pending, /loadPendingSignatureExcerpts/)
assert.match(autonomy, /loadContratExcerpts/)
assert.match(doQuote, /loadPendingSignatureExcerpts/)
assert.match(reader, /strpos\(data, '"localSignedPdfBase64"'\)/)
assert.match(reader, /strpos\("contractData", '"fallbackPdfBase64"'\)/)
const createRequest = readFileSync("app/api/sign/create-request/route.ts", "utf8")
const echeances = readFileSync("lib/client-echeance-service.ts", "utf8")
const dashboard = readFileSync("app/api/gestion/dashboard/route.ts", "utf8")
assert.match(createRequest, /loadPendingSignatureExcerpts/)
assert.doesNotMatch(createRequest, /pendingSignature\.findMany/)
assert.match(echeances, /loadContratExcerpts/)
assert.match(dashboard, /loadRecentPendingSignatureExcerpts/)
assert.match(dashboard, /loadDocumentExcerpts/)
const relance = readFileSync("app/api/gestion/clients/[id]/relance-signature/route.ts", "utf8")
const avenant = readFileSync("app/api/gestion/avenants/route.ts", "utf8")
const identity = readFileSync("lib/sync-user-document-identity.ts", "utf8")
const rule = readFileSync(".cursor/rules/optimum-assurance.mdc", "utf8")
assert.match(relance, /loadPendingSignatureExcerptByRequest/)
assert.doesNotMatch(relance, /pendingSignature\.find/)
assert.match(avenant, /stripSignatureBinaries/)
assert.match(identity, /jsonb_build_object/)
assert.doesNotMatch(identity, /select: \{ id: true, data: true \}/)
assert.match(rule, /client-dossier-excerpt/)
assert.match(rule, /Le mandat SEPA n'a pas pu être ouvert/)
assert.match(rule, /resumed: true/)
assert.match(rule, /60 jours/)
assert.match(rule, /Pompe à chaleur/)
assert.match(rule, /reply_to/)
assert.match(rule, /fast-forward/)
assert.match(reader, /loadDocumentExcerptById/)
assert.match(page, /Le mandat SEPA n'a pas pu être ouvert/)
assert.match(page, /slimStoredSignature/)
assert.doesNotMatch(page, /router\.replace\("\/devis"\)/)
assert.match(paiement, /Array\.isArray\(data\.activites\)/)

console.log("Mandat SEPA décennale : OK")
