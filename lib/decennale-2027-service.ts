import { randomBytes } from "node:crypto"
import { extractStructuredActivities } from "@/lib/activity-hierarchy-format"
import { loadContratExcerpts, loadSignedContratPaymentData } from "@/lib/client-dossier-excerpt"
import { loadClientEcheances } from "@/lib/client-echeance-service"
import {
  installmentFromPaymentMetadata, legacyCardPointageId, manualPointageTarget,
  matchesPointageScope, paymentPointageTarget, stringRecordFromMetadata,
} from "@/lib/client-echeances"
import { annualCoverage, annualDate, annualDispatchOpen, annualInstallmentsUpToDate, annualSnapshot, ANNUAL_YEAR } from "@/lib/decennale-2027"
import { inferDocumentProduct, isDecennaleContractData, parseJsonObject } from "@/lib/decennale-contract-data"
import { assertDecennaleCompanyCoverage, companySiren, DecennaleCompanyConflict } from "@/lib/decennale-company-contracts"
import { sendEmail } from "@/lib/email"
import { prisma } from "@/lib/prisma"
import type { Prisma } from "@/lib/prisma-client"
import { SITE_URL } from "@/lib/site-url"
import { CertificateLayoutError } from "@/lib/pdf/decennale/checkCertificateLayout"
import { recordCertificateLayoutIncident } from "@/lib/pdf/decennale/certificateLayoutIncidents"
import { prepareCheckedDecennaleCertificate } from "@/lib/pdf/decennale/renderCheckedCertificate"
import { isManualContractCoverageInForce } from "@/lib/manual-contract-activation-policy"
import { manualCoverageSelect } from "@/lib/manual-contract-activation-presentation"
import { renewalPeriodError, type AnnualCertificatePeriod } from "@/lib/annual-certificate-period"

const blocked = (reason: string) => ({ kind: "blocked" as const, reason })
const text = (value: unknown) => typeof value === "string" ? value.trim() : ""
const isGeneralDecennale = (data: Record<string, unknown>) =>
  inferDocumentProduct(data) === "decennale" && data.customUploadedDevisFlow !== true &&
  Object.keys(data).length > 0 && extractStructuredActivities(data).length > 0

export const annualSourceSelect = {
  id: true, numero: true, data: true, userId: true, status: true,
  manualCertificate: { select: { id: true } },
  user: { select: { email: true, raisonSociale: true, siret: true } },
} satisfies Prisma.DocumentSelect

type Attestation = Prisma.DocumentGetPayload<{ select: typeof annualSourceSelect }>

export async function evaluateAnnualSource(
  document: Attestation, now: Date, db: Prisma.TransactionClient = prisma, period?: AnnualCertificatePeriod,
) {
  if (document.manualCertificate) return blocked("Attestation délivrée sur accord spécifique de l’assureur : renouvellement à vérifier.")
  const data = parseJsonObject(document.data)
  if (!isGeneralDecennale(data)) return blocked("Attestation décennale générale non identifiable.")
  if (document.status !== "valide") return blocked("Attestation suspendue, résiliée ou non valide.")
  if (!period && !/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(document.user.email.trim())) return blocked("Adresse e-mail manquante ou invalide.")

  const reference = text(data.contractNumero) || text(data.sourceContractNumero) ||
    text(data.sourceContractNumber) || text(data.alignedWithContractNumero)
  const referenceId = text(data.sourceContractId)
  if (!reference && !referenceId) return blocked("Aucun lien certain avec le contrat d’origine.")

  const [documents, platforms, subscription] = await Promise.all([
    loadContratExcerpts(document.userId, 200, db),
    db.insuranceContract.findMany({
      where: { userId: document.userId, productType: "decennale" },
      select: { id: true, contractNumber: true, status: true, paidAt: true, insurerValidatedAt: true, validFrom: true, validUntil: true, siret: true },
    }),
    db.sepaSubscription.findUnique({ where: { userId: document.userId }, select: { id: true, status: true, nextSepaDue: true } }),
  ])
  const legacyContracts = documents.filter((candidate) => isDecennaleContractData(candidate.data))
  const linkedDocument = legacyContracts.find((row) =>
    (!referenceId || row.id === referenceId) && (!reference || row.numero === reference))
  const linkedPlatform = platforms.find((row) =>
    (!referenceId || row.id === referenceId) && (!reference || row.contractNumber === reference))
  if (linkedDocument && linkedPlatform) return blocked("Deux contrats correspondent à cette référence.")
  if (!linkedDocument && !linkedPlatform) return blocked("Contrat d’origine introuvable.")
  // L’échéancier actuel est rattaché au compte, pas à chacun de ses contrats.
  if (legacyContracts.some((row) => row.id !== linkedDocument?.id && row.status === "valide") ||
    platforms.some((row) => row.id !== linkedPlatform?.id && ["active", "paid"].includes(row.status))) {
    return blocked("Plusieurs contrats décennale actifs : échéancier à vérifier.")
  }

  const contractKey = linkedDocument ? `doc:${linkedDocument.id}` : `platform:${linkedPlatform!.id}`
  if (linkedDocument && linkedDocument.status !== "valide") return blocked("Contrat d’origine non valide.")
  if (linkedPlatform && (linkedPlatform.status !== "active" || !linkedPlatform.insurerValidatedAt || !linkedPlatform.paidAt)) {
    return blocked("Activation, paiement ou validation assureur du contrat manquant.")
  }

  const request = await db.resiliationRequest.findFirst({
    where: { userId: document.userId, status: { in: ["pending", "approved"] },
      documentId: { in: [document.id, ...(linkedDocument ? [linkedDocument.id] : [])] } },
    select: { id: true },
  })
  if (request) return blocked("Résiliation demandée ou approuvée.")
  if (subscription?.status === "cancelled") return blocked("Abonnement de paiement annulé.")

  const contractData = linkedDocument
    ? parseJsonObject((await loadSignedContratPaymentData(document.userId, linkedDocument.numero, db))?.data)
    : null
  if (linkedDocument && (!contractData || !isGeneralDecennale(contractData))) return blocked("Garanties du contrat non identifiables.")
  const start = linkedPlatform ? annualDate(linkedPlatform.validFrom) : annualDate(contractData?.dateEffetIso) ?? annualDate(contractData?.dateEffet)
  const end = linkedPlatform ? annualDate(linkedPlatform.validUntil) : annualDate(contractData?.dateEcheanceIso) ?? annualDate(contractData?.dateEcheance)
  const coverage = annualCoverage(start, end)
  if (period) {
    const previousEnd = `${period.year - 1}-12-31`
    const previousEdition = end && end < previousEnd
      ? await db.decennaleAnnualEdition.findUnique({
        where: { contractKey_year: { contractKey, year: period.year - 1 } },
        select: { periodEnd: true, renewalEvidence: true, firstAttemptAt: true, snapshot: true, versions: {
          where: { supersededAt: null }, take: 1, select: { id: true },
        } },
      })
      : null
    const priorModern = previousEdition?.periodEnd === previousEnd &&
      !!previousEdition.renewalEvidence && previousEdition.versions.length > 0
    const priorLegacy = period.year === ANNUAL_YEAR + 1 && previousEdition &&
      !previousEdition.periodEnd && !!previousEdition.firstAttemptAt &&
      annualDate(parseJsonObject(previousEdition.snapshot).dateEcheanceIso) === previousEnd
    const error = renewalPeriodError({
      period, contractStart: start, contractEnd: priorModern || priorLegacy ? previousEnd : end, now,
    })
    if (error) return blocked(error)
  } else if (coverage === "blocked") {
    return blocked("Les dates du contrat ne permettent pas d’établir une couverture 2027.")
  }
  if (!start) return blocked("Date de prise d’effet du contrat introuvable.")

  const [rows, payments] = await Promise.all([
    loadClientEcheances(document.userId, db),
    db.payment.findMany({
      where: { userId: document.userId, status: "paid", paidAt: { lte: now } },
      select: { molliePaymentId: true, metadata: true, paidAt: true, status: true, amount: true },
    }),
  ])
  const first = rows.find((row) => row.kind === "decennale" && row.installmentNumber === 1)
  const contractNumber = linkedDocument?.numero ?? linkedPlatform?.contractNumber
  if (!contractNumber) return blocked("Numéro du contrat d’origine introuvable.")
  const paymentFloor = annualDate(linkedDocument?.createdAt) ?? start
  const due = rows.filter((row) => row.kind === "decennale" && row.dueDate &&
    (annualDate(new Date(row.dueDate)) ?? "9999") <= (annualDate(now) ?? "0000"))
  const settledInScope = due.every((row) => payments.some((payment) => {
    const meta = stringRecordFromMetadata(payment.metadata)
    if (period && (!Number.isFinite(row.amount) || row.amount <= 0 || !Number.isFinite(payment.amount) ||
      Math.round(payment.amount * 100) < Math.round(row.amount * 100))) return false
    if (meta.contractNumero && meta.contractNumero !== contractNumber) return false
    if (meta.sepaSubscriptionId && meta.sepaSubscriptionId !== subscription?.id) return false
    const confirmedAt = annualDate(payment.paidAt)
    if (!confirmedAt || legacyCardPointageId(payment)) return false
    const mollie = /^tr_[a-z0-9]+$/i.test(payment.molliePaymentId)
    if (row === first && mollie && payment.molliePaymentId === text(data.molliePaymentId)) return true
    if (paymentPointageTarget(payment.metadata) !== row.id) return false
    if (manualPointageTarget(payment) === row.id) {
      if (period && !text(meta.virementReference) && !text(meta.justificatif)) return false
      return confirmedAt >= paymentFloor && matchesPointageScope(payment.metadata, row)
    }
    if (row === first && mollie && meta.contractNumero === contractNumber &&
      installmentFromPaymentMetadata(payment.metadata) === 1) return true
    return mollie && (meta.type === "sepa_trimestre" || meta.type === "echeance_carte") &&
      matchesPointageScope(payment.metadata, row) && (!!subscription || meta.contractNumero === contractNumber)
  }))
  if (!first || !due.includes(first) || !settledInScope || !annualInstallmentsUpToDate(rows, now) ||
    (subscription?.nextSepaDue && annualDate(subscription.nextSepaDue)! <= annualDate(now)! &&
      !rows.some((row) => row.kind === "decennale" && row.paid && row.paidAt && row.dueDate === subscription.nextSepaDue?.toISOString()))) {
    return blocked("Échéances non réglées, à vérifier ou non rattachées au contrat.")
  }

  const siren = companySiren(linkedPlatform?.siret) || companySiren(contractData?.siren) ||
    companySiren(contractData?.siret) || companySiren(document.user.siret)
  return {
    kind: coverage === "blocked" ? "confirmable" as const : coverage,
    contractKey, data, siren, contractNumber, contractData,
  }
}

export async function listAnnualCandidates(after?: string, now = new Date()) {
  const candidates = await prisma.document.findMany({
    where: { type: "attestation", ...(after ? { id: { gt: after } } : {}) },
    orderBy: { id: "asc" }, take: 21,
    select: { ...annualSourceSelect, annualEditions: { where: { year: ANNUAL_YEAR },
      select: { sentAt: true, needsReview: true, firstAttemptAt: true, periodStart: true } } },
  })
  const page = candidates.slice(0, 20)
  const rows = await Promise.all(page.map(async (doc) => {
    const edition = doc.annualEditions[0]
    const result = await evaluateAnnualSource(doc, now)
    const status: typeof result.kind | "sent" | "review" | "pdfReview" | "sending" | "queued" | "renewal" =
      edition?.periodStart ? "renewal" : edition?.sentAt ? "sent" : edition?.needsReview ? edition.firstAttemptAt ? "review" : "pdfReview" : edition?.firstAttemptAt ? "sending"
      : edition ? "queued" : result.kind
    return {
      id: doc.id, numero: doc.numero, userId: doc.userId,
      label: doc.user.raisonSociale || doc.user.email, status,
      reason: result.kind === "blocked" ? result.reason : null,
    }
  }))
  return { rows, next: candidates.length > 20 ? page.at(-1)?.id : undefined }
}

export async function approveAnnualEdition(documentId: string, actor: string, now = new Date()): Promise<boolean> {
  if (annualDate(now)! > "2027-12-31") return false
  return prisma.$transaction(async (tx) => {
    const doc = await tx.document.findFirst({ where: { id: documentId, type: "attestation" }, select: annualSourceSelect })
    if (!doc) return false
    const result = await evaluateAnnualSource(doc, now, tx)
    if (result.kind === "blocked") return false
    try {
      await assertDecennaleCompanyCoverage(tx, {
        siren: result.siren, start: `${ANNUAL_YEAR}-01-01`, end: `${ANNUAL_YEAR}-12-31`,
        exceptId: result.contractKey.split(":")[1],
      })
    } catch (error) {
      if (error instanceof DecennaleCompanyConflict) return false
      throw error
    }
    const verificationToken = `ann-${randomBytes(20).toString("hex")}`
    await prepareCheckedDecennaleCertificate({
      numero: doc.numero, data: annualSnapshot(result.data, now), verificationToken,
    })
    const inserted = await tx.decennaleAnnualEdition.createMany({
      data: { documentId, year: ANNUAL_YEAR, contractKey: result.contractKey,
        verificationToken, confirmedBy: actor, confirmedAt: now, nextAttemptAt: now },
      skipDuplicates: true,
    })
    return inserted.count === 1
  }, { isolationLevel: "ReadCommitted", timeout: 15_000 })
}

const retryInterval = 30 * 60 * 1000
const retryWindow = 23 * 60 * 60 * 1000 // La déduplication de Resend dure 24 h.

export async function runAnnualDispatch(now = new Date(), sender = sendEmail) {
  if (!annualDispatchOpen(now)) return { sent: 0, deferred: 0, review: 0 }
  const due = await prisma.decennaleAnnualEdition.findMany({
    where: { year: ANNUAL_YEAR, periodStart: null, sentAt: null, needsReview: false, nextAttemptAt: { lte: now } },
    orderBy: [{ nextAttemptAt: "asc" }, { id: "asc" }], take: 10, select: { id: true },
  })
  let sent = 0, deferred = 0, review = 0
  for (const { id } of due) {
    const claimed = await prisma.$transaction(async (tx) => {
      const row = await tx.decennaleAnnualEdition.findUnique({ where: { id }, include: { document: { select: annualSourceSelect } } })
      if (!row || row.periodStart || row.sentAt || row.needsReview || row.nextAttemptAt > now) return null
      const locked = await tx.decennaleAnnualEdition.updateMany({
        where: { id, sentAt: null, needsReview: false, nextAttemptAt: { lte: now } },
        data: { nextAttemptAt: new Date(now.getTime() + retryInterval) },
      })
      if (!locked.count) return null
      if (row.firstAttemptAt && (now.getTime() - row.firstAttemptAt.getTime() >= retryWindow ||
        row.recipient !== row.document.user.email.trim())) {
        await tx.decennaleAnnualEdition.update({ where: { id }, data: { needsReview: true } })
        return "review" as const
      }
      const result = await evaluateAnnualSource(row.document, now, tx)
      if (result.kind === "blocked" || result.contractKey !== row.contractKey) return null
      const snapshot = row.snapshot ?? JSON.stringify(annualSnapshot(result.data, now))
      try {
        await prepareCheckedDecennaleCertificate({
          numero: row.document.numero, data: parseJsonObject(snapshot), verificationToken: row.verificationToken,
        })
      } catch (error) {
        if (!(error instanceof CertificateLayoutError)) throw error
        // Ne pas déclarer de première tentative si le PDF n’a pas passé le contrôle.
        // Après une tentative Resend, on conserve le mécanisme de reprise existant.
        if (!row.firstAttemptAt) await tx.decennaleAnnualEdition.update({ where: { id }, data: { needsReview: true } })
        return { layoutError: error, documentId: row.documentId, reviewLayout: !row.firstAttemptAt }
      }
      return tx.decennaleAnnualEdition.update({ where: { id }, data: {
        firstAttemptAt: row.firstAttemptAt ?? now,
        snapshot,
        recipient: row.recipient ?? row.document.user.email.trim(),
      }, select: { id: true, recipient: true, document: { select: { numero: true } } } })
    }, { timeout: 15_000 })
    if (claimed === "review") { review++; continue }
    if (claimed && "layoutError" in claimed) {
      await recordCertificateLayoutIncident(claimed.layoutError, "envoi annuel", claimed.documentId)
      if (claimed.reviewLayout) review++
      else deferred++
      continue
    }
    if (!claimed?.recipient) { deferred++; continue }
    const link = `${SITE_URL}/espace-client/attestations-annuelles/${claimed.id}`
    try {
      const accepted = await sender({
        to: claimed.recipient,
        subject: `Votre attestation décennale 2027 – ${claimed.document.numero}`,
        text: `Bonjour,\n\nTéléchargez votre attestation décennale 2027, valable du 1er janvier au 31 décembre 2027. Son numéro ${claimed.document.numero} reste inchangé.\n\nAccès sécurisé : ${link}\n\nCordialement,\nOptimum Assurance`,
        idempotencyKey: `decennale-2027/${claimed.id}`,
      })
      if (!accepted) { deferred++; continue }
      await prisma.decennaleAnnualEdition.update({ where: { id }, data: { sentAt: new Date() } })
      sent++
    } catch {
      // Rejeu avec la même clé et le même destinataire, dans la fenêtre du fournisseur.
      deferred++
    }
  }
  return { sent, deferred, review }
}

/** Une suspension/résiliation ultérieure doit aussi invalider l’édition annuelle. */
export async function annualEditionIsActive(row: {
  contractKey: string
  document: { userId: string; status: string }
}) {
  if (row.document.status !== "valide") return false
  const [kind, id] = row.contractKey.split(":")
  if (!id) return false
  if (kind === "doc") {
    return !!(await prisma.document.findFirst({
      where: { id, userId: row.document.userId, type: "contrat", status: "valide" }, select: { id: true },
    }))
  }
  if (kind !== "platform") return false
  const platform = await prisma.insuranceContract.findFirst({
    where: { id, userId: row.document.userId, status: "active", productType: "decennale" },
    select: { status: true, ...manualCoverageSelect },
  })
  return Boolean(platform && (!platform.manualActivation || isManualContractCoverageInForce(platform)))
}
