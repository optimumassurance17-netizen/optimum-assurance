import assert from "node:assert/strict"
import { createHash, randomUUID } from "node:crypto"
import { createRequire } from "node:module"
import { after, test } from "node:test"
import { PDFDocument } from "pdf-lib"
import { testDatabaseUrl } from "./test-environment.mjs"

testDatabaseUrl(process.env.DATABASE_URL)
const requireForTest = createRequire(import.meta.url)
requireForTest("./allow-server-only-in-tests.cjs")
const { prisma } = requireForTest("../lib/prisma.ts") as typeof import("../lib/prisma")
const { activateContractWithoutSepa } = requireForTest("../lib/manual-contract-activation.ts") as typeof import("../lib/manual-contract-activation")
const { processInsuranceContractPaymentSuccess } = requireForTest("../lib/insurance-contract-service.ts") as typeof import("../lib/insurance-contract-service")
const { isManualDocumentCoverageInForce, manualActivationStart } = requireForTest("../lib/manual-contract-activation-policy.ts") as typeof import("../lib/manual-contract-activation-policy")
const { sepaCalendarNeedsReview } = requireForTest("../lib/manual-activation-sepa.ts") as typeof import("../lib/manual-activation-sepa")
const now = new Date("2026-03-29T11:00:00Z")
const actor = `recette-activation-${randomUUID()}@example.test`
const customers = new Set<string>()
const input = {
  source: "platform", effectiveDate: "2026-03-29", paymentMode: "pending", confirmed: true,
  reason: "Délai de règlement accepté par l’assureur", insurerApprovalReference: "RECETTE-ACCORD-001",
} as const

async function customer(siret?: string) {
  const user = await prisma.user.create({ data: {
    email: `${randomUUID()}@example.test`, passwordHash: "fixture",
    siret: siret ?? `${Math.floor(100_000_000 + Math.random() * 900_000_000)}00014`,
  } })
  customers.add(user.id)
  return user
}

async function proof(context: Record<string, unknown> = {}) {
  const pdf = await PDFDocument.create()
  pdf.addPage().drawText("Exemplaire signé fictif pour la recette")
  const bytes = Buffer.from(await pdf.save())
  const documentHash = createHash("sha256").update(bytes).digest("hex")
  return {
    ...context, localSignedPdfBase64: bytes.toString("base64"),
    localSignatureAudit: { documentHash, signedAt: "2026-03-28T15:00:00.000Z" },
  }
}

async function platform(productType: string, signed = true, status = "approved", siret?: string) {
  const user = await customer(siret)
  const contract = await prisma.insuranceContract.create({ data: {
    userId: user.id, contractNumber: `TEST-${randomUUID()}`, productType, status, siret: user.siret,
    clientName: "Entreprise fictive", address: "3 rue de la Recette, 75001 Paris",
    projectAddress: "7 rue du Chantier, 75003 Paris", premium: 1200, insurerValidatedAt: now,
    activitiesJson: JSON.stringify(["Maçonnerie", "Coût prévisionnel de l'opération : 420 000 EUR"]),
  } })
  if (signed) {
    const archive = await prisma.document.create({ data: {
      userId: user.id, numero: `${contract.contractNumber}-SIG`, type: "signature_locale",
      data: JSON.stringify(await proof(productType === "do" ? { insuranceContractId: contract.id }
        : { context: { contractNumber: contract.contractNumber } })),
    } })
    await prisma.insuranceContract.update({ where: { id: contract.id }, data: { signedQuoteStorageKey: `local-document:${archive.id}` } })
  }
  return { user, contract }
}

after(async () => {
  try {
    await prisma.adminActivityLog.deleteMany({ where: { adminEmail: actor } })
    await prisma.insuranceContract.deleteMany({ where: { userId: { in: [...customers] } } })
    await prisma.user.deleteMany({ where: { id: { in: [...customers] } } })
  } finally { await prisma.$disconnect() }
})

test("les quatre contrats plateforme prennent effet sans paiement ni mandat et le rejeu est atomique", async () => {
  for (const product of ["decennale", "do", "rc_fabriquant", "assurance_titre"]) {
    const { user, contract } = await platform(product)
    const results = await Promise.all([0, 1].map(() => activateContractWithoutSepa(user.id, contract.id, actor, input, now)))
    assert.equal(results[0].activation.id, results[1].activation.id)
    assert.equal(results.filter(({ alreadyActivated }) => alreadyActivated).length, 1)
    const updated = await prisma.insuranceContract.findUniqueOrThrow({
      where: { id: contract.id }, include: { storedDocuments: true, lifecyclePayments: true, actionLogs: true, manualActivation: true },
    })
    assert.equal(updated.status, "active")
    assert.equal(updated.validFrom?.toISOString(), "2026-03-28T23:00:00.000Z")
    assert.equal(updated.paidAt, null)
    assert.equal(updated.premium, contract.premium)
    assert.equal(updated.lifecyclePayments.length, 0)
    assert.equal(updated.storedDocuments.filter(({ type }) => type === "certificate").length, 1)
    assert.equal(updated.actionLogs.filter(({ action }) => action === "manual_activation_without_sepa").length, 1)
    assert.equal(updated.manualActivation?.insurerApprovalReference, input.insurerApprovalReference)
    assert.equal(await prisma.payment.count({ where: { userId: user.id } }), 0)
    assert.equal(await prisma.sepaSubscription.count({ where: { userId: user.id } }), 0)
    await assert.rejects(activateContractWithoutSepa(user.id, contract.id, actor, { ...input, paymentMode: "card" }, now), /déjà enregistrée/)
  }
})

test("sans signature, sur un autre compte, avec une date passée ou sur un simple devis, rien ne s’active", async () => {
  const unsigned = await platform("do", false)
  await assert.rejects(activateContractWithoutSepa(unsigned.user.id, unsigned.contract.id, actor, input, now), /signature/)
  const rejected = await platform("rc_fabriquant", true, "rejected")
  await assert.rejects(activateContractWithoutSepa(rejected.user.id, rejected.contract.id, actor, input, now), /statut/)
  const signed = await platform("do")
  await assert.rejects(activateContractWithoutSepa(unsigned.user.id, signed.contract.id, actor, input, now), /introuvable/)
  await assert.rejects(activateContractWithoutSepa(signed.user.id, signed.contract.id, actor,
    { ...input, effectiveDate: "2026-03-28" }, now), /précéder/)
  const quote = await prisma.document.create({
    data: { userId: signed.user.id, numero: `DEV-${randomUUID()}`, type: "devis", data: "{}" },
  })
  await assert.rejects(activateContractWithoutSepa(signed.user.id, quote.id, actor, { ...input, source: "document" }, now), /introuvable/)
  const unsupported = await platform("rc_pro")
  await assert.rejects(activateContractWithoutSepa(unsupported.user.id, unsupported.contract.id, actor, input, now), /statut/)
})

test("un vrai règlement reçu après activation est dédupliqué et ne réécrit pas la période ni la garantie", async () => {
  const { user, contract } = await platform("do")
  const { activation } = await activateContractWithoutSepa(user.id, contract.id, actor, input, now)
  const id = `tr_${randomUUID().replaceAll("-", "")}`
  assert.deepEqual(await processInsuranceContractPaymentSuccess(contract.id, id, 42), { ok: false, error: "AMOUNT_MISMATCH" })
  const collectedAt = new Date("2026-04-04T10:00:00Z")
  const results = await Promise.all([0, 1].map(() => processInsuranceContractPaymentSuccess(contract.id, id, contract.premium, collectedAt)))
  assert.equal(results.filter((item) => item.ok && !item.idempotent).length, 1)
  const updated = await prisma.insuranceContract.findUniqueOrThrow({ where: { id: contract.id }, include: { lifecyclePayments: true } })
  assert.equal(+updated.validFrom!, +activation.effectiveDate)
  assert.equal(+updated.validUntil!, +activation.coverageUntil)
  assert.equal(+updated.paidAt!, +collectedAt)
  assert.equal(updated.lifecyclePayments.length, 1)
  assert.equal(await prisma.sepaSubscription.count({ where: { userId: user.id } }), 0)
})

test("pas d’activation avec une archive altérée, un accord absent ou une couverture décennale concurrente", async () => {
  const doContract = await platform("do")
  const archive = await prisma.document.findFirstOrThrow({ where: { userId: doContract.user.id } })
  await prisma.document.update({ where: { id: archive.id }, data: {
    data: archive.data.replace(/"documentHash":"[a-f0-9]+"/, `"documentHash":"${"0".repeat(64)}"`),
  } })
  await assert.rejects(activateContractWithoutSepa(doContract.user.id, doContract.contract.id, actor, input, now), /signature/)
  const uninsured = await platform("assurance_titre")
  await prisma.insuranceContract.update({ where: { id: uninsured.contract.id }, data: { insurerValidatedAt: null } })
  await assert.rejects(activateContractWithoutSepa(uninsured.user.id, uninsured.contract.id, actor, input, now), /statut/)
  const first = await platform("decennale")
  const second = await platform("decennale", true, "approved", first.user.siret!)
  await activateContractWithoutSepa(first.user.id, first.contract.id, actor, input, now)
  await assert.rejects(activateContractWithoutSepa(second.user.id, second.contract.id, actor, input, now), /décennale/)
})

test("un calendrier SEPA existant et attribué à un autre contrat n’est pas assimilé à la prise d’effet manuelle", async () => {
  const { user, contract } = await platform("decennale")
  await activateContractWithoutSepa(user.id, contract.id, actor, {
    ...input, effectiveDate: "2040-06-15",
  }, now)
  const anchor = { userId: user.id, firstTrimesterPaidAt: now }
  assert.equal(await sepaCalendarNeedsReview(anchor), true)
  const payment = await prisma.payment.create({ data: {
    userId: user.id, molliePaymentId: `tr_${randomUUID().replaceAll("-", "")}`, status: "paid", amount: 300, paidAt: now,
    metadata: JSON.stringify({ type: "decennale_premier_trimestre", contractNumero: "ANCIEN-CONTRAT-CONFIRME" }),
  } })
  assert.equal(await sepaCalendarNeedsReview(anchor), false)
  await prisma.payment.update({ where: { id: payment.id }, data: {
    metadata: JSON.stringify({ type: "decennale_premier_trimestre", contractNumero: contract.contractNumber }),
  } })
  assert.equal(await sepaCalendarNeedsReview(anchor), true)
})

test("la décennale signée dans la GED obtient une seule attestation, sans modifier l’archive signée", async () => {
  const user = await customer()
  const contractData = JSON.stringify(await proof({
    insuranceProduct: "decennale", raisonSociale: "Entreprise fictive", siret: user.siret,
    adresse: "5 rue du Test", codePostal: "75001", ville: "Paris", activites: ["Maçonnerie"], primeAnnuelle: 1200,
    dateEffetIso: "2026-03-29",
  }))
  const document = await prisma.document.create({
    data: { userId: user.id, numero: `CTR-${randomUUID()}`, type: "contrat", data: contractData },
  })
  const legacyInput = { ...input, source: "document" } as const
  await Promise.all([0, 1].map(() => activateContractWithoutSepa(user.id, document.id, actor, legacyInput, now)))
  const persisted = await prisma.document.findUniqueOrThrow({
    where: { id: document.id }, include: { manualActivation: { include: { certificateDocument: true, document: true } } },
  })
  assert.equal(persisted.data, contractData)
  const activation = persisted.manualActivation!
  const attestation = activation.certificateDocument!
  assert.equal(await prisma.insuranceContract.count({ where: { userId: user.id } }), 0)
  assert.equal(await prisma.document.count({ where: { userId: user.id, type: "attestation" } }), 1)
  assert.equal(await prisma.payment.count({ where: { userId: user.id } }), 0)
  assert.ok(attestation.verificationToken)
  assert.equal(isManualDocumentCoverageInForce(activation, attestation.status, new Date("2026-03-28T22:59:59Z")), false)
  assert.equal(isManualDocumentCoverageInForce(activation, attestation.status, now), true)
  assert.equal(isManualDocumentCoverageInForce(activation, "suspendu", now), false)
  assert.equal(isManualDocumentCoverageInForce({ ...activation, document: { status: "resilie" } }, attestation.status, now), false)
  assert.equal(manualActivationStart("2026-10-25")?.toISOString(), "2026-10-24T22:00:00.000Z")
})
