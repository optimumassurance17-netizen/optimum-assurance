import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import test from "node:test"
import { PDFDocument } from "pdf-lib"
import { annualCertificatePeriod, renewalPeriodError } from "@/lib/annual-certificate-period"
import {
  annualRenewalVerificationStatus, confirmAnnualRenewal, issueAnnualRenewal,
  previewAnnualRenewal, publishAnnualRenewal, sendAnnualRenewal,
} from "@/lib/annual-certificate-service"
import { approveAnnualEdition, runAnnualDispatch } from "@/lib/decennale-2027-service"
import type { sendEmail } from "@/lib/email"
import { prisma } from "@/lib/prisma"
import { testDatabaseUrl } from "./test-environment.mjs"

const period = annualCertificatePeriod(2027)
const now = new Date("2026-12-10T12:00:00Z")
const actor = "gestion-fictive@example.test"
const evidence = "Confirmation assureur fictive REF-2027"

async function firstPagePdfContents(bytes: Uint8Array) {
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs")
  const loading = getDocument({ data: new Uint8Array(bytes), useSystemFonts: true })
  try {
    const page = await (await loading.promise).getPage(1)
    const { items } = await page.getTextContent()
    return {
      text: items.flatMap((item) => "str" in item ? [item.str] : []).join(" ").replace(/\s+/g, " "),
      links: (await page.getAnnotations()).flatMap(({ url }) => url ? [String(url)] : []),
    }
  } finally {
    await loading.destroy()
  }
}

test("les dates contractuelles et l’ouverture de décembre sont contrôlées à Paris", () => {
  const dateInput = { period, contractStart: "2026-11-01", contractEnd: "2026-12-31" }
  assert.match(renewalPeriodError({ ...dateInput, now: new Date("2026-11-30T22:59:59Z") })!, /décembre/)
  assert.equal(renewalPeriodError({ ...dateInput, now: new Date("2026-11-30T23:00:00Z") }), null)
  assert.match(renewalPeriodError({ ...dateInput, contractEnd: "2026-11-30", now })!, /Dates contractuelles/)
  assert.match(renewalPeriodError({ ...dateInput, period: { ...period, end: "2027-11-30" }, now })!, /31 décembre/)
  assert.match(renewalPeriodError({ ...dateInput, period: annualCertificatePeriod(2028), now })!, /année suivante/)
})

test("confirmation, archivage PDF, correction, QR, encaissement et envoi rejouable", async () => {
  testDatabaseUrl(process.env.DATABASE_URL)
  const suffix = randomUUID()
  const paidAt = new Date("2026-12-05T10:00:00Z")
  const data = {
    insuranceProduct: "decennale", activites: ["Maçonnerie"], raisonSociale: "Entreprise fictive",
    siret: "65100278100027", adresse: "10 rue Fictive", ville: "Lyon", codePostal: "69001",
    primeAnnuelle: 1200, franchise: 1700, plafond: 3000000, dateEffet: "05/12/2026", dateEcheance: "31/12/2026",
    periodicitePrelevement: "mensuel", reprisePasse: true, dateReprisePasse: "01/11/2026",
  }
  const user = await prisma.user.create({ data: { email: `${suffix}@example.test`, passwordHash: "fixture" } })
  const history: string[] = []
  try {
    const contract = await prisma.document.create({ data: {
      userId: user.id, numero: `CTR-${suffix}`, type: "contrat", createdAt: paidAt, data: JSON.stringify(data),
    } })
    const original = JSON.stringify({ ...data, sourceContractId: contract.id, contractNumero: contract.numero })
    const document = await prisma.document.create({ data: {
      userId: user.id, numero: `ATT-${suffix}`, type: "attestation", createdAt: paidAt, data: original,
    } })
    const input = { documentId: document.id, period, actor, evidence, now }
    const pointage = { type: "virement_externe", echeanceId: "decennale:1", installmentNumber: "1", contractNumero: contract.numero }
    const paiement = await prisma.payment.create({ data: {
      userId: user.id, molliePaymentId: `virement_${suffix}`, amount: 20, status: "paid", paidAt, createdAt: paidAt,
      metadata: JSON.stringify({ ...pointage, virementReference: "RECETTE-BANQUE-01" }),
    } })
    await assert.rejects(confirmAnnualRenewal(input), /Échéances non réglées/)
    await prisma.payment.update({ where: { id: paiement.id }, data: { amount: 100, metadata: JSON.stringify(pointage) } })
    await assert.rejects(confirmAnnualRenewal(input), /Échéances non réglées/)
    await prisma.payment.update({ where: { id: paiement.id }, data: {
      metadata: JSON.stringify({ ...pointage, virementReference: "RECETTE-BANQUE-01" }),
    } })
    await assert.rejects(issueAnnualRenewal(input), /Confirmation de l’assureur manquante/)
    await assert.rejects(confirmAnnualRenewal({ ...input, evidence: "" }), /référence/)
    const preview = await previewAnnualRenewal(document.id, period, actor, now)
    assert.ok((await PDFDocument.load(preview)).getPageCount() >= 1)
    assert.match((await firstPagePdfContents(preview)).text, /APERÇU — NON VALABLE COMME ATTESTATION/)
    const cancellation = await prisma.resiliationRequest.create({ data: { userId: user.id, documentId: contract.id } })
    await assert.rejects(confirmAnnualRenewal(input), /Résiliation/)
    await prisma.resiliationRequest.update({ where: { id: cancellation.id }, data: { status: "rejected" } })
    await confirmAnnualRenewal(input)
    await confirmAnnualRenewal(input)
    assert.equal(await approveAnnualEdition(document.id, actor, now), false)
    const first = await issueAnnualRenewal(input)
    history.push(first.id)
    assert.deepEqual(await issueAnnualRenewal(input), { id: first.id, created: false })
    const old = await prisma.decennaleAnnualVersion.findUniqueOrThrow({ where: { id: first.id }, include: {
      edition: { include: { document: true } },
    } })
    assert.equal(old.publishedAt, null)
    assert.equal(old.edition?.contractNumber, contract.numero)
    assert.equal(old.edition?.periodEnd, period.end)
    assert.equal((await PDFDocument.load(old.pdf)).getPages()[0].getWidth().toFixed(1), "595.3")
    const rendered = await firstPagePdfContents(old.pdf)
    assert.ok(rendered.text.includes(contract.numero))
    assert.ok(rendered.text.includes(old.reference))
    assert.match(rendered.text, /du 01\/01\/2027 au 31\/12\/2027/)
    assert.match(rendered.text, /1 700/)
    assert.ok(rendered.links.some((url) => new URL(url).pathname === `/v/${old.verificationToken}`))
    assert.equal(await annualRenewalVerificationStatus(old, now), "Attestation à effet futur")
    await prisma.document.update({ where: { id: contract.id }, data: { status: "suspendu" } })
    await assert.rejects(publishAnnualRenewal(first.id, actor, now), /Contrat d’origine non valide/)
    assert.equal(await annualRenewalVerificationStatus(old, now), "Attestation non valide")
    await prisma.document.update({ where: { id: contract.id }, data: { status: "valide" } })
    await publishAnnualRenewal(first.id, actor, now)

    const messages: Parameters<typeof sendEmail>[0][] = []
    await assert.rejects(sendAnnualRenewal(first.id, actor, now, async (msg) => {
      messages.push(msg)
      return false
    }), /Envoi non confirmé/)
    await assert.rejects(sendAnnualRenewal(first.id, actor, now, async () => {
      assert.fail("pas de deuxième envoi immédiat")
    }), /déjà en cours/)
    const retry = new Date(now.getTime() + 6 * 60_000)
    assert.equal(await sendAnnualRenewal(first.id, actor, retry, async (msg) => {
      messages.push(msg)
      return true
    }), true)
    assert.deepEqual(messages[0], messages[1])
    assert.equal(await sendAnnualRenewal(first.id, actor, retry, async () => {
      assert.fail("pas de deuxième e-mail accepté")
    }), false)
    assert.equal((await runAnnualDispatch(new Date("2026-12-16T10:00:00Z"), async () => {
      assert.fail("l’ancien cron ne doit pas traiter la nouvelle édition")
    })).sent, 0)

    await assert.rejects(issueAnnualRenewal({ ...input, replaceId: first.id }), /motif de correction/)
    await prisma.document.update({ where: { id: contract.id }, data: {
      data: JSON.stringify({ ...data, adresse: "12 rue Fictive" }),
    } })
    const corrected = await issueAnnualRenewal({ ...input, now: retry, replaceId: first.id, reason: "Adresse rectifiée sur la police" })
    history.push(corrected.id)
    const previous = await prisma.decennaleAnnualVersion.findUniqueOrThrow({ where: { id: first.id }, include: {
      edition: { include: { document: true } },
    } })
    const replacement = await prisma.decennaleAnnualVersion.findUniqueOrThrow({ where: { id: corrected.id }, include: {
      edition: { include: { document: true } },
    } })
    assert.deepEqual(previous.pdf, old.pdf)
    assert.notEqual(replacement.reference, old.reference)
    assert.notEqual(replacement.verificationToken, old.verificationToken)
    assert.equal(replacement.revision, 2)
    assert.ok(replacement.publishedAt)
    assert.equal(await annualRenewalVerificationStatus(previous, now), "Attestation remplacée")
    assert.equal(await annualRenewalVerificationStatus(replacement, new Date("2037-01-01T10:00:00Z")), "Attestation périmée")
    assert.equal(await prisma.document.count({ where: { userId: user.id, type: "contrat" } }), 1)
    assert.equal((await prisma.document.findUniqueOrThrow({ where: { id: document.id } })).data, original)
    const audit = await prisma.adminActivityLog.findMany({ where: { targetId: user.id }, select: { action: true } })
    for (const action of ["confirmation", "apercu", "generation", "publication", "tentative_envoi", "envoi_accepte", "correction"]) {
      assert.ok(audit.some((event) => event.action === `attestation_annuelle_${action}`), action)
    }
  } finally {
    await prisma.decennaleAnnualVersion.deleteMany({ where: { OR: [{ id: { in: history } }, { edition: { document: { userId: user.id } } }] } })
    await prisma.adminActivityLog.deleteMany({ where: { targetId: user.id } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  }
})
