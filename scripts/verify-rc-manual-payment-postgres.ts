import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import Module, { createRequire } from "node:module"
import { after, test } from "node:test"
import { NextRequest } from "next/server"
import { rcFabAttestationWindow } from "../lib/rc-fabriquant-dossier-config"
import { testDatabaseUrl } from "./test-environment.mjs"

// DATABASE_URL=postgresql://…/optimum_test_rc… npx tsx scripts/verify-rc-manual-payment-postgres.ts
testDatabaseUrl(process.env.DATABASE_URL)

const suffix = randomUUID()
const adminEmail = `rc-admin-${suffix}@example.test`
const customerEmail = `rc-client-${suffix}@example.test`
process.env.ADMIN_EMAILS = adminEmail

const requireForTest = createRequire(import.meta.url)
requireForTest("./allow-server-only-in-tests.cjs")
function stub(moduleName: string, exports: object) {
  const path = requireForTest.resolve(moduleName)
  const previous = requireForTest.cache[path]
  const mocked = new Module(path)
  mocked.exports = exports
  mocked.loaded = true
  requireForTest.cache[path] = mocked
  after(() => { requireForTest.cache[path] = previous })
}

let actor = adminEmail
let sessionUserId: string | undefined
const failedCertificates = new Set<string>()
const actualPdfs = new Set<string>()
const notifications: string[] = []
stub("next-auth", { getServerSession: async () => ({ user: { email: actor, id: sessionUserId } }) })
stub("../lib/auth.ts", { authOptions: {} })
const { renderContractPdf } = requireForTest("../lib/insurance-contract-pdf.ts") as typeof import("../lib/insurance-contract-pdf")
stub("../lib/insurance-contract-pdf.ts", {
  renderContractPdf: async (...[contract, type]: Parameters<typeof renderContractPdf>) => {
    if (actualPdfs.has(contract.id)) return renderContractPdf(contract, type)
    if (type === "certificate" && failedCertificates.has(contract.id)) throw new Error("Échec PDF simulé")
    return new Uint8Array([1])
  },
})
stub("../lib/email.ts", {
  EMAIL_TEMPLATES: {
    confirmationPaiementRcManuel: () => ({ subject: "RC", text: "RC", html: "<p>RC</p>" }),
  },
  sendEmail: async ({ to }: { to: string }) => {
    notifications.push(to)
    return true
  },
})

const { prisma } = requireForTest("../lib/prisma.ts") as typeof import("../lib/prisma")
const { POST } = requireForTest("../app/api/gestion/insurance-contracts/[id]/validate-rc-payment/route.ts") as
  typeof import("../app/api/gestion/insurance-contracts/[id]/validate-rc-payment/route")
const pdfRoute = requireForTest("../app/api/contracts/[id]/pdf/[docType]/route.ts") as
  typeof import("../app/api/contracts/[id]/pdf/[docType]/route")
const publicVerification = requireForTest("../app/api/verify/[contractNumber]/route.ts") as
  typeof import("../app/api/verify/[contractNumber]/route")

const ids: string[] = []
async function fixture(name: string, active = false) {
  const contract = await prisma.insuranceContract.create({
    data: {
      contractNumber: `RC-${name}-${suffix}`, productType: "rc_fabriquant",
      clientName: "Entreprise fictive", address: "Rue de la recette", premium: 144,
      status: active ? "active" : "approved",
      ...(active ? {
        paidAt: new Date("2026-01-15T12:00Z"),
        validFrom: new Date("2026-01-15T12:00Z"),
        validUntil: new Date(Date.now() + 90 * 86_400_000),
      } : {}),
      user: {
        connectOrCreate: { where: { email: customerEmail }, create: { email: customerEmail, passwordHash: "fixture" } },
      },
    },
  })
  ids.push(contract.id)
  return contract
}

async function submit(id: string, virementReference?: string) {
  const response = await POST(new NextRequest(`http://localhost/api/gestion/insurance-contracts/${id}/validate-rc-payment`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ virementReference }),
  }), { params: Promise.resolve({ id }) })
  return { status: response.status, body: await response.json() }
}

function state(id: string) {
  return prisma.insuranceContract.findUniqueOrThrow({
    where: { id },
    include: {
      lifecyclePayments: { orderBy: { molliePaymentId: "asc" } },
      actionLogs: { where: { action: "payment_validated_manually" }, orderBy: { id: "asc" } },
      storedDocuments: { orderBy: { type: "asc" } },
    },
  })
}

after(async () => {
  try {
    await prisma.adminActivityLog.deleteMany({ where: { adminEmail, targetId: { in: ids } } })
    await prisma.insuranceContract.deleteMany({ where: { id: { in: ids } } })
    await prisma.user.deleteMany({ where: { email: customerEmail } })
  } finally {
    await prisma.$disconnect()
  }
})

test("l’attestation PDF RC et le QR nécessitent une activation avec encaissement confirmé", async () => {
  const { id, userId, contractNumber } = await fixture("certificate")
  assert.ok(userId)
  actualPdfs.add(id)
  const path = `http://localhost/api/contracts/${id}/pdf/certificate`
  const pdf = () => pdfRoute.GET(new NextRequest(path), { params: Promise.resolve({ id, docType: "certificate" }) })
  const verify = async () => (await publicVerification.GET(new NextRequest(`http://localhost/api/verify/${contractNumber}`),
    { params: Promise.resolve({ contractNumber }) })).json()
  sessionUserId = "autre-client"
  actor = customerEmail
  try {
    assert.equal((await pdf()).status, 403)
    sessionUserId = userId
    assert.equal((await pdf()).status, 403)
    assert.equal((await verify()).valid, false)
    await prisma.insuranceContract.update({
      where: { id }, data: { status: "active", validUntil: new Date(Date.now() + 90 * 86_400_000) },
    })
    assert.equal((await pdf()).status, 403)
    assert.equal((await verify()).valid, false)
    await prisma.insuranceContract.update({ where: { id }, data: { paidAt: new Date(), validFrom: new Date() } })
    const response = await pdf()
    assert.equal(response.status, 200)
    assert.equal(response.headers.get("content-type"), "application/pdf")
    assert.equal(Buffer.from(await response.arrayBuffer()).subarray(0, 5).toString(), "%PDF-")
    assert.equal((await verify()).valid, true)
  } finally {
    actor = adminEmail
    sessionUserId = undefined
  }
})

test("deux pointages simultanés du même virement ne paient qu'une échéance et envoient un seul email", async () => {
  const { id } = await fixture("race")
  actor = "interdit@example.test"
  try {
    assert.equal((await submit(id, "REF 001")).status, 403)
  } finally {
    actor = adminEmail
  }
  assert.equal((await submit(id)).status, 400)
  const sentBefore = notifications.length
  const outcomes = await Promise.all([submit(id, "REF   É-001"), submit(id, " ref e\u0301-001 ")])
  assert(outcomes.every(({ status }) => status === 200), JSON.stringify(outcomes))
  assert.equal(outcomes.filter(({ body }) => body.alreadyPaid === false).length, 1)
  assert.equal(outcomes.filter(({ body }) => body.emailSent === true).length, 1)
  assert.deepEqual(notifications.slice(sentBefore), [customerEmail])
  const initial = await state(id)
  assert.equal(initial.status, "active")
  assert.equal(initial.lifecyclePayments.length, 1)
  assert.equal(initial.actionLogs.length, 1)
  assert.equal(initial.actionLogs[0].actorEmail, adminEmail)
  assert.equal(JSON.parse(initial.actionLogs[0].details!).reference, initial.lifecyclePayments[0].molliePaymentId)
  assert.equal(await prisma.adminActivityLog.count({ where: { targetId: id } }), 1)
  assert.deepEqual(initial.storedDocuments.map(({ type }) => type), ["certificate", "invoice", "schedule"])

  const outcomesNext = await Promise.all([submit(id, "REF 002"), submit(id, " ref   002 "), submit(id, "REF 003")])
  assert(outcomesNext.every(({ status }) => status === 200))
  assert.equal(outcomesNext.filter(({ body }) => body.kind === "next" && !body.alreadyPaid).length, 2)
  assert.equal(outcomesNext.filter(({ body }) => body.alreadyPaid && !body.emailSent).length, 1)
  const extended = await state(id)
  assert.equal(extended.lifecyclePayments.length, 3)
  assert.equal(extended.actionLogs.length, 3)
  assert.deepEqual(extended.validFrom, initial.validFrom)
  let validUntil = initial.validUntil
  for (const payment of extended.lifecyclePayments.slice(1)) {
    validUntil = rcFabAttestationWindow({ paidAt: payment.paidAt!, validFrom: initial.validFrom, validUntil, monthsStep: 3 }).validUntil
  }
  assert.deepEqual(extended.validUntil, validUntil)
  const replay = await submit(id, "ref é-001")
  assert.equal(replay.body.alreadyPaid, true)
  assert.equal(replay.body.emailSent, false)
  assert.deepEqual(await state(id), extended)

  const other = await fixture("other-contract")
  assert.equal((await submit(other.id, "REF É-001")).body.alreadyPaid, false)
})

test("un échec PDF ne perd ni le paiement ni sa référence ; le rejeu répare les pièces sans repointer", async (t) => {
  const { id } = await fixture("pdf")
  const sentBefore = notifications.length
  failedCertificates.add(id)
  t.mock.method(console, "error", () => {})
  const initial = await submit(id, "VIR 11-02")
  assert.equal(initial.status, 200)
  assert.equal(initial.body.alreadyPaid, false)
  assert.match(initial.body.warning, /attestation n'a pas pu être générée/)
  const settled = await state(id)
  assert.equal(settled.lifecyclePayments.length, 1)
  assert.equal(settled.actionLogs.length, 1)
  assert.equal(settled.storedDocuments.length, 0)
  failedCertificates.delete(id)

  const replay = await submit(id, "  vir 11-02  ")
  assert.equal(replay.body.alreadyPaid, true)
  assert.equal(replay.body.emailSent, false)
  assert.equal(replay.body.warning, undefined)
  const repaired = await state(id)
  assert.deepEqual(repaired.lifecyclePayments, settled.lifecyclePayments)
  assert.deepEqual(repaired.actionLogs, settled.actionLogs)
  assert.deepEqual(repaired.validUntil, settled.validUntil)
  assert.deepEqual(repaired.storedDocuments.map(({ type }) => type), ["certificate", "invoice", "schedule"])
  assert.equal(notifications.length, sentBefore)

  await prisma.contractStoredDocument.delete({ where: { contractId_type: { contractId: id, type: "certificate" } } })
  assert.equal((await submit(id)).body.alreadyPaid, true)
  const retryWithoutRef = await state(id)
  assert.deepEqual(retryWithoutRef.storedDocuments.map(({ type }) => type), ["certificate", "invoice", "schedule"])
  assert.deepEqual(retryWithoutRef.lifecyclePayments, settled.lifecyclePayments)
})

test("le journal ancien est relu sans réattribuer les références ambiguës", async () => {
  const { id, paidAt } = await fixture("legacy", true)
  const reference = `manual-rc-${id}-3`
  await prisma.contractLifecyclePayment.create({
    data: { contractId: id, molliePaymentId: reference, amount: 125, status: "paid", paidAt },
  })
  await prisma.contractActionLog.create({
    data: { contractId: id, action: "payment_validated_manually", details: JSON.stringify({ reference, virementReference: "   VIR LEGACY   123" }) },
  })
  await prisma.adminActivityLog.create({
    data: { adminEmail, action: "rc_payment_validated_manually", targetType: "insurance_contract", targetId: id,
      details: JSON.stringify({ virementReference: "RC ADMIN SEUL", idempotent: false }) },
  })
  const before = await state(id)
  const old = await submit(id, "vir legacy 123")
  assert.equal(old.body.alreadyPaid, true)
  assert.equal(old.body.amount, 125, "le rejeu reprend le montant historique et non la prime actuelle")
  assert.equal((await submit(id, " rc admin seul ")).status, 409)
  await prisma.contractActionLog.create({
    data: { contractId: id, action: "payment_validated_manually", details: JSON.stringify({ reference, virementReference: "Autre libellé" }) },
  })
  assert.equal((await submit(id, "vir legacy 123")).status, 409)
  const unchanged = await state(id)
  assert.deepEqual(unchanged.lifecyclePayments, before.lifecyclePayments)
  assert.deepEqual(unchanged.validUntil, before.validUntil)
  assert.equal((await submit(id, "VIR VERIFIE 456")).body.alreadyPaid, false)
  assert((await state(id)).lifecyclePayments.some(({ molliePaymentId }) => molliePaymentId === `manual-rc-${id}-4`))
})

test("si l'écriture du journal échoue, PostgreSQL annule le paiement et la prolongation", async (t) => {
  const { id } = await fixture("rollback")
  t.mock.method(console, "error", () => {})
  assert.equal((await submit(id, "RC-TEST-INITIAL")).body.alreadyPaid, false)
  const before = await state(id)
  const sentBefore = notifications.length
  await prisma.$executeRaw`
    ALTER TABLE "ContractActionLog" ADD CONSTRAINT rc_test_reject_wire_audit
    CHECK (details NOT LIKE '%RC-TEST-ROLLBACK%') NOT VALID
  `
  try {
    assert.equal((await submit(id, "RC-TEST-ROLLBACK")).status, 500)
    assert.deepEqual(await state(id), before)
    assert.equal(notifications.length, sentBefore)
    assert.equal(await prisma.adminActivityLog.count({ where: { targetId: id } }), 1)
  } finally {
    await prisma.$executeRaw`ALTER TABLE "ContractActionLog" DROP CONSTRAINT rc_test_reject_wire_audit`
  }
  assert.equal((await submit(id, "RC-TEST-ROLLBACK")).body.alreadyPaid, false)
  assert.equal((await state(id)).lifecyclePayments.length, 2)
})
