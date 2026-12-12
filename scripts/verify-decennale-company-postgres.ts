import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { after, test } from "node:test"
import { assertDecennaleCompanyCoverage, companySiren, DecennaleCompanyConflict, listDecennaleCoverage, overlappingDecennaleCompanies, selectDecennaleForPayment } from "../lib/decennale-company-contracts"
import { prisma } from "../lib/prisma"
import { mollieExpectedAmountForInsuranceContract, processInsuranceContractPaymentSuccess } from "../lib/insurance-contract-service"

const db = new URL(process.env.DATABASE_URL || "")
assert(["localhost", "127.0.0.1"].includes(db.hostname) && /^\/optimum_(?:ci|test_[a-z0-9_]+)$/.test(db.pathname),
  "Ce test exige une base PostgreSQL locale réservée aux tests.")

const key = randomUUID()
const siren = String(Math.floor(100000000 + Math.random() * 900000000))
const base = { productType: "decennale", clientName: "Entreprise fictive", address: "Rue de recette", premium: 1200, activitiesJson: '["Maçonnerie"]' }
async function fixtureUser(label: string, nic: string) {
  return prisma.user.create({ data: { email: `${label}-${key}@example.test`, passwordHash: "fixture-unused", siret: `${siren}${nic}` } })
}

after(async () => { await prisma.$disconnect() })

test("en PostgreSQL, une activation plateforme et une signature concurrentes ne couvrent pas deux fois le même SIREN", async () => {
  const first = await fixtureUser("plateforme", "00010")
  const second = await fixtureUser("signature", "00028")
  const platformRef = `PLATFORM-${key}`
  const signedRef = `SIGNED-${key}`
  const result = await Promise.allSettled([
    prisma.$transaction(async (tx) => {
      await assertDecennaleCompanyCoverage(tx, { siren: companySiren(first.siret), start: "2026-03-01", end: "2026-12-31" })
      await tx.insuranceContract.create({ data: {
        ...base, contractNumber: platformRef, userId: first.id, siret: first.siret, status: "active",
        validFrom: new Date("2026-03-01T10:00:00Z"), validUntil: new Date("2026-12-31T22:59:59Z"),
      } })
    }),
    prisma.$transaction(async (tx) => {
      await assertDecennaleCompanyCoverage(tx, { siren: companySiren(second.siret), start: "2026-04-01" })
      await tx.document.create({ data: {
        userId: second.id, type: "contrat", numero: signedRef,
        data: JSON.stringify({ insuranceProduct: "decennale", siret: second.siret, dateEffetIso: "2026-04-01", localSignedPdfBase64: "fictif" }),
      } })
    }),
  ])
  assert.equal(result.filter((row) => row.status === "fulfilled").length, 1)
  const failed = result.find((row) => row.status === "rejected")
  assert(failed?.reason instanceof DecennaleCompanyConflict)
  const covers = await listDecennaleCoverage(prisma, siren)
  assert.equal(covers.length, 1)
  assert.equal(failed.reason.reference, covers[0].reference)
  assert.equal(failed.reason.forClient(covers[0].userId!).contractReference, covers[0].reference)
  assert.equal(failed.reason.forClient("compte-tiers").contractReference, null)
})

test("deux retours paiements fictifs ne produisent qu’une activation, les deux encaissements sont conservés", async () => {
  const owner1 = await fixtureUser("webhook-a", "00041")
  const owner2 = await fixtureUser("webhook-b", "00057")
  const fakeSiren = String(Number(siren) === 999999999 ? 100000000 : Number(siren) + 1)
  const contracts = await Promise.all([owner1, owner2].map((owner, i) => prisma.insuranceContract.create({
    data: { ...base, userId: owner.id, contractNumber: `WEBHOOK-${key}-${i}`, siret: `${fakeSiren}0000${i}`, status: "approved" },
  })))
  const receipts = contracts.map((contract, i) => ({
    id: `test_${key}_${i}`, contract,
    amount: mollieExpectedAmountForInsuranceContract("decennale", contract.premium),
  }))
  const settle = (receipt: (typeof receipts)[number]) =>
    processInsuranceContractPaymentSuccess(receipt.contract.id, receipt.id, receipt.amount)
  const results = await Promise.all(receipts.map(settle))
  assert.equal(results.filter((result) => result.ok).length, 1)
  const active = await prisma.insuranceContract.findMany({
    where: { id: { in: contracts.map(({ id }) => id) }, status: "active" },
  })
  assert.equal(active.length, 1)
  assert.equal(await prisma.contractLifecyclePayment.count({
    where: { molliePaymentId: { in: receipts.map(({ id }) => id) }, status: "paid" },
  }), 2)
  const blocked = receipts.find(({ contract }) => contract.id !== active[0].id)!
  assert.deepEqual(await settle(blocked), { ok: false, error: "DECENNALE_COMPANY_CONFLICT" })
  assert.equal(await prisma.contractActionLog.count({
    where: { contractId: blocked.contract.id, action: "decennale_activation_needs_review" },
  }), 1)
})

test("un renouvellement après une période connue passe, le même jour chevauche et les doublons restent signalés", async () => {
  const owner = await fixtureUser("fin", "00031")
  const siren2 = String((Number(siren) + 1) % 900000000 + 90000000).padStart(9, "0")
  assert.notEqual(siren, siren2)
  const siret = `${siren2}00066`
  await prisma.insuranceContract.create({ data: {
    ...base, contractNumber: `FIN-${key}`, userId: owner.id, siret, status: "active",
    validFrom: new Date("2025-01-01T10:00:00Z"), validUntil: new Date("2026-12-31T22:59:59Z"),
  } })
  await assert.rejects(prisma.$transaction((tx) =>
    assertDecennaleCompanyCoverage(tx, { siren: siren2, start: "2026-12-31" })), DecennaleCompanyConflict)
  await prisma.$transaction(async (tx) => {
    await assertDecennaleCompanyCoverage(tx, { siren: siren2, start: "2027-01-01" })
    await tx.document.create({ data: {
      userId: owner.id, type: "contrat", numero: `RENOUVELLEMENT-${key}`,
      data: JSON.stringify({ siret, dateEffetIso: "2027-01-01" }),
    } })
  })
  assert.equal(overlappingDecennaleCompanies(await listDecennaleCoverage(prisma, siren2)).length, 0)
  await prisma.document.create({ data: {
    userId: owner.id, type: "contrat", numero: `DOUBLON-EXISTANT-${key}`,
    data: JSON.stringify({ siret, dateEffetIso: "2026-06-01" }),
  } })
  const read = await listDecennaleCoverage(prisma, siren2)
  assert.equal(overlappingDecennaleCompanies(read)[0]?.length, 3)
  assert.equal((await listDecennaleCoverage(prisma, siren2)).length, 3)
})

test("la reprise n’attribue pas un paiement au renouvellement futur ni à un doublon", () => {
  const now = new Date("2026-12-15T10:00:00Z")
  const record = (start: string, status = "valide") => ({
    status, createdAt: now, data: JSON.stringify({ insuranceProduct: "decennale", dateEffetIso: start }),
  })
  const current = record("2026-01-01")
  assert.equal(selectDecennaleForPayment([record("2027-01-01"), record("2025-01-01", "resilie"), current], now).contract, current)
  assert.deepEqual(selectDecennaleForPayment([record("2025-01-01"), current], now), { contract: null, ambiguous: true })
})
