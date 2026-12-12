import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { test } from "node:test"
import { persistMolliePaidDocuments } from "../lib/mollie-paid-documents"
import { prisma } from "../lib/prisma"

// Le test n'écrit que sur une base PostgreSQL de test locale explicitement choisie.
const url = new URL(process.env.DATABASE_URL || "")
assert.match(url.hostname, /^(127\.0\.0\.1|localhost)$/)
assert.match(url.pathname, /^\/optimum_(?:ci|test_[a-z0-9_]+)$/)
test("un rejeu concurrent n'enregistre qu'une fois le règlement, l'attestation et la facture", async () => {
  const suffix = randomUUID().replaceAll("-", "")
  const user = await prisma.user.create({ data: { email: `${suffix}@example.test`, passwordHash: "fixture" } })
  const paymentId = `tr_${suffix}`
  const cardLinkId = `pl_${suffix}`
  try {
    const pending = await prisma.payment.create({ data: { userId: user.id, molliePaymentId: cardLinkId, status: "pending", amount: 240 } })
    const request = {
      userId: user.id, paymentId, cardLinkId, amount: 240, paidAt: new Date("2026-01-02T03:04:05Z"),
      metadata: { type: "devis_do" },
      documents: [
        { type: "attestation_do" as const, data: { raisonSociale: "Chantier fictif" } },
        { type: "facture_do" as const, data: { totalTTC: 240 } },
      ],
    }

    // Une erreur en cours de transaction ne laisse aucune pièce orpheline.
    const invalid: Record<string, unknown> = {}
    invalid.circular = invalid
    await assert.rejects(persistMolliePaidDocuments({
      ...request,
      documents: [request.documents[0], { type: "facture_do", data: invalid }],
    }), /circular/)
    assert.equal(await prisma.document.count({ where: { userId: user.id } }), 0)
    assert.equal(await prisma.payment.count({ where: { userId: user.id, status: "paid" } }), 0)

    const results = await Promise.all(Array.from({ length: 4 }, () => persistMolliePaidDocuments(request)))
    assert.equal(results.filter(Boolean).length, 1)
    const documents = await prisma.document.findMany({ where: { userId: user.id }, orderBy: { type: "asc" } })
    assert.deepEqual(documents.map(({ type }) => type), ["attestation_do", "facture_do"])
    assert.ok(documents[0].verificationToken)
    assert.ok(documents.every(({ data }) => JSON.parse(data).molliePaymentId === paymentId))
    const payments = await prisma.payment.findMany({ where: { userId: user.id } })
    assert.equal(payments.length, 1)
    assert.equal(payments[0].id, pending.id)
    assert.equal(payments[0].molliePaymentId, paymentId)
    assert.equal(payments[0].status, "paid")
    assert.deepEqual(payments[0].paidAt, request.paidAt)
  } finally {
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  }
})
