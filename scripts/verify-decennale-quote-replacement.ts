import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { after, test } from "node:test"
import {
  assertActiveDecennaleSignature,
  assertSignableDecennaleQuote,
  DecennaleQuoteError,
  platformDecennalePaymentHasReplacedQuote,
  replaceDecennaleQuote,
  withDecennaleQuoteLock,
} from "../lib/decennale-quote-replacement.server"
import { isReplacedDecennaleQuote } from "../lib/decennale-quote-replacement-rules"
import { describeClientActivity } from "../lib/admin-activity-label"
import { applyPendingFinalize } from "../lib/pending-signature-finalize"
import { frenchStatusLabel } from "../lib/status-labels"
import { prisma } from "../lib/prisma"

const db = new URL(process.env.DATABASE_URL || "")
assert(["localhost", "127.0.0.1"].includes(db.hostname) && /^\/optimum_(?:ci|test_[a-z0-9_]+)$/.test(db.pathname),
  "Une base locale réservée aux tests est requise.")

const users: string[] = []
const tag = randomUUID()
const adminEmail = `gestion-${tag}@example.test`
const fixtureData = {
  raisonSociale: "Entreprise fictive",
  email: "contact@example.test",
  representantLegal: "Personne fictive",
  activites: ["Maçonnerie"],
  primeAnnuelle: 1200,
  primeMensuelle: 100,
}

async function fixture() {
  const user = await prisma.user.create({ data: { email: `${randomUUID()}@example.test`, passwordHash: "fixture-unused" } })
  users.push(user.id)
  const quote = await prisma.document.create({
    data: { userId: user.id, numero: `FICTIF-${randomUUID()}`, type: "devis", data: JSON.stringify(fixtureData) },
  })
  const replace = (data: unknown = { primeAnnuelle: 2400 }) =>
    replaceDecennaleQuote({ oldId: quote.id, userId: user.id, adminEmail, data })
  const addPending = (source?: { id: string; numero: string }) =>
    prisma.pendingSignature.create({
      data: {
        userId: user.id,
        contractNumero: `CTR-FICTIF-${randomUUID()}`,
        signatureRequestId: randomUUID(),
        contractData: JSON.stringify({
          activites: fixtureData.activites,
          siret: `${String(700000000 + Math.floor(Math.random() * 100000000))}00010`,
          fallbackPdfBase64: "PDF-fictif-non-utilise",
          ...(source ? { sourceDevisId: source.id, sourceDevisNumero: source.numero } : {}),
        }),
      },
    })
  return { quote, replace, addPending, userId: user.id }
}

after(async () => {
  await prisma.adminActivityLog.deleteMany({ where: { adminEmail } })
  // InsuranceContract has onDelete: SetNull, not Cascade.
  await prisma.insuranceContract.deleteMany({ where: { userId: { in: users } } })
  await prisma.user.deleteMany({ where: { id: { in: users } } })
  await prisma.$disconnect()
})

test("archive le devis et ses liens seulement, conserve le journal et bloque le rejeu", async () => {
  const f = await fixture()
  const oldPending = await f.addPending(f.quote)
  const unrelated = await prisma.document.create({
    data: { userId: f.userId, numero: `AUTRE-${randomUUID()}`, type: "devis", data: f.quote.data },
  })
  const keptPending = await f.addPending(unrelated)
  const failedPayment = await prisma.payment.create({
    data: { userId: f.userId, molliePaymentId: `tr_${randomUUID()}`, amount: 10, status: "expired",
      metadata: JSON.stringify({ documentId: f.quote.id }) },
  })
  const created = await f.replace()
  const [old, successor, payment] = await Promise.all([
    prisma.document.findUniqueOrThrow({ where: { id: f.quote.id } }),
    prisma.document.findUniqueOrThrow({ where: { id: created.id } }),
    prisma.payment.findUniqueOrThrow({ where: { id: failedPayment.id } }),
  ])
  assert(isReplacedDecennaleQuote(old))
  assert.equal(frenchStatusLabel(old.status), "Remplacé")
  assert.deepEqual(JSON.parse(old.data).quoteReplacement.id, created.id)
  assert.equal(JSON.parse(old.data).primeAnnuelle, 1200)
  assert.equal(JSON.parse(successor.data).primeAnnuelle, 2400)
  assert.equal(JSON.parse(successor.data).primeMensuelle, undefined)
  assert.equal(successor.userId, f.userId)
  assert.equal(payment.status, "expired")
  assert.equal(await prisma.pendingSignature.count({ where: { id: oldPending.id } }), 0)
  assert.equal(await prisma.pendingSignature.count({ where: { id: keptPending.id } }), 1)
  const journal = await prisma.adminActivityLog.findFirstOrThrow({ where: { action: "decennale_quote_replaced", targetId: f.userId } })
  assert.deepEqual(JSON.parse(journal.details!).signatureRequestIds, [oldPending.signatureRequestId])
  assert.equal(describeClientActivity([journal])[0]?.actionLabel, `Devis décennale ${old.numero} remplacé par ${created.numero}`)
  await assert.rejects(withDecennaleQuoteLock(f.userId, (tx) => assertSignableDecennaleQuote(tx, f.userId, old.id)),
    (error) => error instanceof DecennaleQuoteError && error.status === 410)
  await assert.rejects(withDecennaleQuoteLock(f.userId, (tx) =>
    assertActiveDecennaleSignature(tx, f.userId, oldPending.signatureRequestId, old.id)),
  (error) => error instanceof DecennaleQuoteError && error.status === 410)
  await assert.rejects(applyPendingFinalize(oldPending),
    (error) => error instanceof DecennaleQuoteError && error.status === 410)
  await assert.rejects(f.replace(), /a été remplacé/)
})

test("refuse un contrat lié signé et les règlements directs ouverts, autorisés ou encaissés", async () => {
  const signed = await fixture()
  const { documentId } = await applyPendingFinalize(await signed.addPending(signed.quote))
  assert(documentId)
  await assert.rejects(signed.replace(), /signé/)
  for (const status of ["open", "pending", "authorized", "paid"]) {
    const f = await fixture()
    const p = await f.addPending(f.quote)
    await prisma.payment.create({
      data: {
        userId: f.userId, molliePaymentId: `tr_${randomUUID()}`, amount: 10, status,
        metadata: JSON.stringify({ contractNumero: p.contractNumero }),
      },
    })
    await assert.rejects(f.replace(), /paiement en cours ou déjà encaissé/)
    assert.equal(await prisma.document.count({ where: { userId: f.userId, type: "devis", status: "valide" } }), 1)
    assert.equal(await prisma.pendingSignature.count({ where: { id: p.id } }), 1)
  }
})

test("refuse le paiement plateforme en cours et ferme ensuite son point d'entrée historique", async () => {
  const f = await fixture()
  const platform = await prisma.insuranceContract.create({
    data: {
      userId: f.userId, contractNumber: `PLAT-${randomUUID()}`, productType: "decennale",
      clientName: "Entreprise fictive", address: "Rue de test", premium: 1200, status: "approved",
    },
  })
  const payment = await prisma.contractLifecyclePayment.create({
    data: { contractId: platform.id, molliePaymentId: `tr_${randomUUID()}`, amount: 10, status: "open" },
  })
  await assert.rejects(f.replace(), /paiement en cours ou déjà encaissé/)
  await prisma.contractLifecyclePayment.update({ where: { id: payment.id }, data: { status: "expired" } })
  await f.replace()
  assert.equal(await withDecennaleQuoteLock(f.userId, (tx) => platformDecennalePaymentHasReplacedQuote(tx, f.userId, platform)), true)
})

test("historique : seul un lien sans référence non ambigu peut être retiré", async () => {
  const single = await fixture()
  const oldPending = await single.addPending()
  await single.replace()
  assert.equal(await prisma.pendingSignature.count({ where: { id: oldPending.id } }), 0)

  const ambiguous = await fixture()
  await prisma.document.create({
    data: { userId: ambiguous.userId, numero: `AUTRE-${randomUUID()}`, type: "devis", data: ambiguous.quote.data },
  })
  const pending = await ambiguous.addPending()
  await assert.rejects(ambiguous.replace(), /n.identifie pas son devis/)
  assert.equal(await prisma.pendingSignature.count({ where: { id: pending.id } }), 1)
})

test("un échec réel à l'insertion du nouveau laisse l'ancien devis et la signature intacts", async () => {
  const f = await fixture()
  const pending = await f.addPending(f.quote)
  // Trigger de recette uniquement. Aucun appel de signature ni de paiement externe.
  await prisma.$executeRawUnsafe(`CREATE FUNCTION fail_fixture_quote_insert() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN IF NEW.type = 'devis' AND (NEW.data::jsonb->>'primeAnnuelle') = '999999987' THEN
      RAISE EXCEPTION 'insertion du devis fictif refusée'; END IF; RETURN NEW; END $$`)
  try {
    await prisma.$executeRawUnsafe(`CREATE TRIGGER fail_fixture_quote_insert BEFORE INSERT ON "Document"
      FOR EACH ROW EXECUTE FUNCTION fail_fixture_quote_insert()`)
    await assert.rejects(f.replace({ primeAnnuelle: 999999987 }), /insertion du devis fictif refusée/)
    assert.deepEqual(await prisma.document.findUnique({ where: { id: f.quote.id } }), f.quote)
    assert.equal(await prisma.document.count({ where: { userId: f.userId, type: "devis" } }), 1)
    assert.equal(await prisma.pendingSignature.count({ where: { id: pending.id } }), 1)
  } finally {
    await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS fail_fixture_quote_insert ON "Document"`)
    await prisma.$executeRawUnsafe(`DROP FUNCTION fail_fixture_quote_insert()`)
  }
})

test("un seul nouveau devis existe après deux remplacements concurrents", async () => {
  const f = await fixture()
  const result = await Promise.allSettled([f.replace(), f.replace()])
  assert.equal(result.filter((row) => row.status === "fulfilled").length, 1)
  assert.equal(await prisma.document.count({ where: { userId: f.userId, status: "valide" } }), 1)
  assert.equal(await prisma.document.count({ where: { userId: f.userId, status: "remplace" } }), 1)
})

test("une signature déjà entrée dans la transaction gagne la course contre l’archivage", async () => {
  const f = await fixture()
  const pending = await f.addPending(f.quote)
  const signatureAdmitted = Promise.withResolvers<void>()
  const finishSignature = Promise.withResolvers<void>()
  const signed = withDecennaleQuoteLock(f.userId, async (tx) => {
    await assertActiveDecennaleSignature(tx, f.userId, pending.signatureRequestId, f.quote.id)
    signatureAdmitted.resolve()
    await finishSignature.promise
    await tx.document.create({
      data: { userId: f.userId, type: "contrat", numero: pending.contractNumero, data: JSON.stringify({ sourceDevisId: f.quote.id }) },
    })
    await tx.pendingSignature.delete({ where: { id: pending.id } })
  })
  await Promise.race([signatureAdmitted.promise, signed])
  const replacement = assert.rejects(f.replace(), /signé/)
  finishSignature.resolve()
  await Promise.all([signed, replacement])
  assert.equal(await prisma.document.count({ where: { userId: f.userId, type: "devis", status: "valide" } }), 1)
})
