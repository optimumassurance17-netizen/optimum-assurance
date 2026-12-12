import assert from "node:assert/strict"
import { createHash, randomUUID } from "node:crypto"
import { after, test } from "node:test"
import { PDFDocument } from "pdf-lib"
import { getNextNumero } from "../lib/documents"
import { applyPendingFinalize } from "../lib/pending-signature-finalize"
import { prisma } from "../lib/prisma"
import { testDatabaseUrl } from "./test-environment.mjs"

testDatabaseUrl(process.env.DATABASE_URL)
const users: string[] = []
const tag = randomUUID()

after(async () => {
  await prisma.pendingSignature.deleteMany({ where: { userId: { in: users } } })
  await prisma.user.deleteMany({ where: { id: { in: users } } })
  await prisma.$disconnect()
})

async function signature(n: number) {
  const siren = String(Math.floor(100000000 + Math.random() * 900000000))
  const user = await prisma.user.create({
    data: { email: `${tag}-${n}@example.invalid`, passwordHash: "fixture", siret: `${siren}00019` },
  })
  users.push(user.id)
  return prisma.pendingSignature.create({
    data: {
      userId: user.id, signatureRequestId: randomUUID(), contractNumero: `CTR-TEST-${tag}-${n}`,
      contractData: JSON.stringify({
        insuranceProduct: "decennale", siret: user.siret, activites: ["Maçonnerie"],
        localSignatureAudit: { documentHash: "a".repeat(64), sourceDocumentHash: "b".repeat(64) },
        localSignedPdfBase64: Buffer.from("%PDF signé de recette").toString("base64"),
      }),
    },
  })
}

test("deux projets de contrats non encore finalisés réservent deux numéros différents", async () => {
  const numbers = await Promise.all([getNextNumero("contrat"), getNextNumero("contrat")])
  assert.notEqual(numbers[0], numbers[1])
})

test("deux dossiers différents réservent deux numéros d’archive signée", async () => {
  const numbers = await Promise.all([getNextNumero("signature_locale"), getNextNumero("signature_locale")])
  assert.notEqual(numbers[0], numbers[1])
})

test("une signature simultanée ne peut réussir qu'une fois et garde le PDF correspondant", async () => {
  const pending = await signature(1)
  const alternate = {
    ...pending, contractData: pending.contractData.replace("a".repeat(64), "c".repeat(64)),
  }
  const inputs = [pending, alternate]
  const results = await Promise.allSettled(inputs.map((input) => applyPendingFinalize(input)))
  assert.equal(results.filter((item) => item.status === "fulfilled").length, 1)
  const winner = results.findIndex((item) => item.status === "fulfilled")
  const [stored] = await prisma.document.findMany({ where: { userId: pending.userId, type: "contrat" } })
  const proof = JSON.parse(stored.data)
  assert.equal(proof.localSignatureAudit.documentHash, JSON.parse(inputs[winner].contractData).localSignatureAudit.documentHash)
  assert.equal(proof.localSignatureAudit.sourceDocumentHash, "b".repeat(64))
  assert.equal(proof.localSignedPdfBase64, JSON.parse(pending.contractData).localSignedPdfBase64)
  assert.equal(await prisma.pendingSignature.count({ where: { signatureRequestId: pending.signatureRequestId } }), 0)
})

test("un numéro historique déjà occupé ne renumérote jamais le contrat après la signature", async () => {
  const pending = await signature(2)
  const unrelated = await signature(3)
  await prisma.document.create({
    data: { type: "contrat", userId: unrelated.userId, numero: pending.contractNumero, data: unrelated.contractData },
  })
  await assert.rejects(applyPendingFinalize(pending), /déjà attribuée/)
  assert.equal(await prisma.document.count({ where: { userId: pending.userId, type: "contrat" } }), 0)
  assert.equal(await prisma.pendingSignature.count({ where: { signatureRequestId: pending.signatureRequestId } }), 1)
})

test("une ancienne demande interrompue reprend uniquement les octets et l’empreinte archivés", async () => {
  const pending = await signature(4)
  const pdf = await PDFDocument.create()
  pdf.addPage().drawText("Archive de recette")
  const bytes = Buffer.from(await pdf.save())
  const digest = createHash("sha256").update(bytes).digest("hex")
  const data = JSON.stringify({
    ...JSON.parse(pending.contractData),
    decennaleSignatureRequestId: pending.signatureRequestId,
    localSignatureAudit: { documentHash: digest },
    localSignedPdfBase64: bytes.toString("base64"),
  })
  const existing = await prisma.document.create({
    data: { type: "contrat", userId: pending.userId, numero: pending.contractNumero, data, status: "valide" },
  })
  assert.deepEqual(await applyPendingFinalize(pending), { documentId: existing.id, archivedDocumentHash: digest })
  assert.equal((await prisma.document.findUniqueOrThrow({ where: { id: existing.id } })).data, data)
  assert.equal(await prisma.pendingSignature.count({ where: { signatureRequestId: pending.signatureRequestId } }), 0)
})

test("une ancienne demande sans PDF dont l’empreinte concorde exige une intervention", async () => {
  const pending = await signature(5)
  const pdf = await PDFDocument.create()
  pdf.addPage().drawText("Archive de recette avec une empreinte incorrecte")
  const data = JSON.stringify({
    ...JSON.parse(pending.contractData),
    decennaleSignatureRequestId: pending.signatureRequestId,
    localSignedPdfBase64: Buffer.from(await pdf.save()).toString("base64"),
  })
  await prisma.document.create({
    data: { type: "contrat", userId: pending.userId, numero: pending.contractNumero, data, status: "valide" },
  })
  await assert.rejects(applyPendingFinalize(pending), /intégrité du PDF signé/)
  assert.equal(await prisma.pendingSignature.count({ where: { signatureRequestId: pending.signatureRequestId } }), 1)
})
