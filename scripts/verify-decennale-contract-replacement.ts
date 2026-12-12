import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { companySiren, coverageOverlaps } from "../lib/decennale-company-rules"

assert.equal(companySiren("123 456 789 00012"), "123456789")
assert.equal(companySiren("123 456 789 00030"), "123456789")
assert.equal(companySiren("entreprise@example.test"), null)
assert.equal(companySiren("00000000000000"), null)
assert.equal(coverageOverlaps({ start: null, end: "2026-12-31" }, { start: "2027-01-01", end: null }), false)
assert.equal(coverageOverlaps({ start: null, end: "2026-12-31" }, { start: "2026-12-31", end: null }), true)
assert.equal(coverageOverlaps({ start: "2024-01-01", end: null }, { start: "2027-01-01", end: null }), true)

const service = readFileSync("lib/insurance-contract-service.ts", "utf8")
const signature = readFileSync("lib/pending-signature-finalize.ts", "utf8")
const clientContracts = readFileSync("app/api/client/insurance-contracts/route.ts", "utf8")
const documentsList = readFileSync("app/api/documents/list/route.ts", "utf8")
const dashboard = readFileSync("app/api/gestion/dashboard/route.ts", "utf8")
const doCreate = readFileSync("app/api/contracts/create/route.ts", "utf8")

assert.match(service, /assertDecennaleCompanyCoverage\(tx/)
assert.match(signature, /assertDecennaleCompanyCoverage\(tx/)
for (const source of [service, signature, clientContracts, documentsList, dashboard]) {
  assert.doesNotMatch(source, /collapseDecennaleContractDuplicates/)
}
assert.match(doCreate, /findReusableDoContract/)
assert.doesNotMatch(doCreate, /collapseDecennaleContractDuplicates/)

console.log("Conservation des contrats, identification par SIREN et périodes décennales : OK")
