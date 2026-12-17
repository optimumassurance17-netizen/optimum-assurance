import { randomBytes } from "node:crypto"
import { annualCertificatePeriod, annualRenewalSnapshot, type AnnualCertificatePeriod } from "@/lib/annual-certificate-period"
import { annualSourceSelect, evaluateAnnualSource, annualEditionIsActive } from "@/lib/decennale-2027-service"
import { assertDecennaleCompanyCoverage, DecennaleCompanyConflict } from "@/lib/decennale-company-contracts"
import { calendarDateInParis } from "@/lib/decennale-reprise-passe"
import { sendEmail } from "@/lib/email"
import { prepareCheckedDecennaleCertificate } from "@/lib/pdf/decennale/renderCheckedCertificate"
import { prisma } from "@/lib/prisma"
import type { Prisma } from "@/lib/prisma-client"
import { SITE_URL } from "@/lib/site-url"

export class AnnualCertificateBlocked extends Error {}

const block = (message: string): never => { throw new AnnualCertificateBlocked(message) }
const transactionOptions = { isolationLevel: "Serializable", timeout: 15_000 } as const
const text = (value: unknown) => typeof value === "string" ? value.trim() : ""
const token = () => `renew-${randomBytes(24).toString("hex")}`
const reference = (year: number) => `ATT-${year}-${randomBytes(8).toString("hex").toUpperCase()}`

export function annualCertificateDownloadPath(id: string) {
  return `/api/documents/renouvellements/${encodeURIComponent(id)}`
}

async function audit(db: Prisma.TransactionClient, actor: string, userId: string, action: string, details: object) {
  await db.adminActivityLog.create({
    data: { adminEmail: actor, targetType: "user", targetId: userId, action: `attestation_annuelle_${action}`, details: JSON.stringify(details) },
  })
}

async function checkAnnualSource(id: string, period: AnnualCertificatePeriod, now: Date, db: Prisma.TransactionClient = prisma) {
  const document = await db.document.findFirst({ where: { id, type: "attestation" }, select: annualSourceSelect })
  if (!document) return block("Attestation décennale d’origine introuvable.")
  const source = await evaluateAnnualSource(document, now, db, period)
  if (source.kind === "blocked") return block(source.reason)
  // Les informations de la police priment sur l’attestation d’origine.
  const data = annualRenewalSnapshot({ ...source.data, ...source.contractData }, period, source.contractNumber, now)
  if (!text(data.raisonSociale) || !/^\d{14}$/.test(text(data.siret).replace(/\s/g, "")) || !text(data.adresse)) {
    return block("Identité, SIRET ou adresse manquants dans les pièces du contrat.")
  }
  return { ...source, document, snapshot: { ...data, annualContractNumber: source.contractNumber } }
}

async function assertNoCoverConflict(
  tx: Prisma.TransactionClient, source: Awaited<ReturnType<typeof checkAnnualSource>>, period: AnnualCertificatePeriod,
) {
  try {
    await assertDecennaleCompanyCoverage(tx, {
      siren: source.siren, start: period.start, end: period.end, exceptId: source.contractKey.split(":")[1],
    })
  } catch (error) {
    if (error instanceof DecennaleCompanyConflict) return block("Autre contrat décennal en conflit avec la période demandée.")
    throw error
  }
}

export async function listAnnualRenewals(input: { year: number; userId?: string; after?: string; now?: Date }) {
  const now = input.now ?? new Date()
  const period = annualCertificatePeriod(input.year)
  const limit = 12
  const documents = await prisma.document.findMany({
    where: { type: "attestation", ...(input.userId ? { userId: input.userId } : {}), ...(input.after ? { id: { gt: input.after } } : {}) },
    select: {
      ...annualSourceSelect,
      annualEditions: {
        where: { year: period.year },
        select: {
          periodStart: true, periodEnd: true, renewalEvidence: true, confirmedAt: true, confirmedBy: true,
          versions: { orderBy: { revision: "desc" }, select: {
            id: true, reference: true, revision: true, issuedAt: true, publishedAt: true, sentAt: true, correctionReason: true,
          } },
        },
      },
    },
    orderBy: { id: "asc" }, take: limit + 1,
  })
  const rows = await Promise.all(documents.slice(0, limit).map(async (document) => {
    const edition = document.annualEditions[0]
    const eligibility = await checkAnnualSource(document.id, period, now).then(async (source) => {
      await assertNoCoverConflict(prisma, source, period)
      return source
    }).catch((error: unknown) => {
      if (error instanceof AnnualCertificateBlocked) return { error: error.message }
      throw error
    })
    return {
      id: document.id, clientId: document.userId, client: document.user.raisonSociale || document.user.email,
      number: "contractNumber" in eligibility ? eligibility.contractNumber : document.numero,
      blocked: edition && !edition.periodStart ? "Une édition de la campagne historique existe déjà pour cette période."
        : "error" in eligibility ? eligibility.error : null,
      confirmed: !!edition?.renewalEvidence,
      versions: edition?.versions ?? [],
    }
  }))
  return { period, rows, next: documents.length > limit ? rows.at(-1)?.id : undefined }
}

export async function confirmAnnualRenewal(input: {
  documentId: string; period: AnnualCertificatePeriod; evidence: string; actor: string; now?: Date
}) {
  const evidence = input.evidence.trim()
  if (evidence.length < 5 || evidence.length > 500) return block("Indiquez la référence de la confirmation de renouvellement de l’assureur (5 à 500 caractères).")
  const now = input.now ?? new Date()
  return prisma.$transaction(async (tx) => {
    const source = await checkAnnualSource(input.documentId, input.period, now, tx)
    await assertNoCoverConflict(tx, source, input.period)
    const existing = await tx.decennaleAnnualEdition.findUnique({
      where: { contractKey_year: { contractKey: source.contractKey, year: input.period.year } },
      select: { documentId: true, renewalEvidence: true, periodStart: true, periodEnd: true },
    })
    if (existing) {
      if (existing.documentId === input.documentId && existing.renewalEvidence === evidence &&
        existing.periodStart === input.period.start && existing.periodEnd === input.period.end) return
      return block("Une confirmation ou une édition existe déjà pour cette police et cette période.")
    }
    await tx.decennaleAnnualEdition.create({
      data: {
        documentId: input.documentId, year: input.period.year, contractKey: source.contractKey,
        contractNumber: source.contractNumber, verificationToken: token(), confirmedBy: input.actor, confirmedAt: now,
        periodStart: input.period.start, periodEnd: input.period.end, renewalEvidence: evidence,
      },
    })
    await audit(tx, input.actor, source.document.userId, "confirmation", { ...input.period, contract: source.contractNumber, evidence })
  }, transactionOptions)
}

export async function previewAnnualRenewal(documentId: string, period: AnnualCertificatePeriod, actor: string, now = new Date()) {
  const source = await checkAnnualSource(documentId, period, now)
  const pdf = await prepareCheckedDecennaleCertificate({
    numero: "APERÇU", data: { ...source.snapshot, annualPreview: true }, verificationToken: `preview-${randomBytes(12).toString("hex")}`,
  })
  await audit(prisma, actor, source.document.userId, "apercu", { ...period, contract: source.contractNumber })
  return pdf
}

async function checkConfirmedAnnualSource(
  documentId: string, period: AnnualCertificatePeriod, now: Date, db: Prisma.TransactionClient = prisma,
) {
  const source = await checkAnnualSource(documentId, period, now, db)
  const edition = await db.decennaleAnnualEdition.findUnique({
    where: { documentId_year: { documentId, year: period.year } },
    select: {
      id: true, contractKey: true, contractNumber: true, periodStart: true, periodEnd: true, renewalEvidence: true,
      versions: { orderBy: { revision: "desc" }, take: 1, select: { id: true, revision: true, publishedAt: true, lastSendAttemptAt: true, sentAt: true } },
    },
  })
  if (!edition?.renewalEvidence || edition.contractKey !== source.contractKey || edition.periodStart !== period.start ||
      edition.periodEnd !== period.end || edition.contractNumber !== source.contractNumber) {
    return block("Confirmation de l’assureur manquante pour cette police et cette période.")
  }
  return { source, edition, latest: edition.versions[0] }
}

export async function issueAnnualRenewal(input: {
  documentId: string; period: AnnualCertificatePeriod; actor: string; replaceId?: string; reason?: string; now?: Date
}) {
  const now = input.now ?? new Date()
  const initial = await checkConfirmedAnnualSource(input.documentId, input.period, now)
  const reason = input.reason?.trim()
  if (initial.latest && !input.replaceId) return { id: initial.latest.id, created: false }
  if (input.replaceId && (initial.latest?.id !== input.replaceId || !reason || reason.length < 5 || reason.length > 500)) {
    return block("Sélectionnez la dernière version et indiquez le motif de correction (5 à 500 caractères).")
  }
  const snapshot = JSON.stringify(initial.source.snapshot)
  const verificationToken = token()
  const publicReference = reference(input.period.year)
  // Le rendu est contrôlé avant toute écriture ; la source est revérifiée juste avant l’archivage.
  const pdf = await prepareCheckedDecennaleCertificate({
    numero: publicReference, data: initial.source.snapshot, verificationToken,
  })
  return prisma.$transaction(async (tx) => {
    const { source, edition, latest } = await checkConfirmedAnnualSource(input.documentId, input.period, now, tx)
    await assertNoCoverConflict(tx, source, input.period)
    if (!input.replaceId && latest) return { id: latest.id, created: false }
    if (edition.id !== initial.edition.id || latest?.id !== initial.latest?.id || JSON.stringify(source.snapshot) !== snapshot) {
      return block("Le dossier a changé depuis le rendu : rechargez puis réessayez.")
    }
    if (latest) {
      if (latest.lastSendAttemptAt && !latest.sentAt && now.getTime() - latest.lastSendAttemptAt.getTime() < 5 * 60_000) {
        return block("Envoi en cours de vérification : réessayez après sa résolution.")
      }
      await tx.decennaleAnnualVersion.update({ where: { id: latest.id }, data: { supersededAt: now } })
    }
    const version = await tx.decennaleAnnualVersion.create({
      data: {
        editionId: edition.id, revision: (latest?.revision ?? 0) + 1, reference: publicReference, verificationToken,
        pdf, issuedAt: now, issuedBy: input.actor, correctionReason: reason,
        publishedAt: latest?.publishedAt ? now : undefined,
      },
      select: { id: true, revision: true },
    })
    await audit(tx, input.actor, source.document.userId, latest ? "correction" : "generation", {
      ...input.period, reference: publicReference, revision: version.revision, reason, previousVersionId: latest?.id,
    })
    return { id: version.id, created: true }
  }, transactionOptions)
}

const versionSelect = {
  id: true, reference: true, supersededAt: true, issuedAt: true, publishedAt: true, sentAt: true,
  sendFirstAttemptAt: true, lastSendAttemptAt: true, recipient: true,
  edition: { select: {
    documentId: true, year: true, periodStart: true, periodEnd: true, contractKey: true, contractNumber: true,
    document: { select: { userId: true, status: true, user: { select: { email: true } } } },
  } },
} satisfies Prisma.DecennaleAnnualVersionSelect

async function currentVersion(id: string, now: Date, db: Prisma.TransactionClient) {
  const version = await db.decennaleAnnualVersion.findUnique({ where: { id }, select: versionSelect })
  const edition = version?.edition
  if (!version || !edition?.periodStart || !edition.periodEnd || version.supersededAt) {
    return block("Version introuvable ou remplacée.")
  }
  const period = { year: edition.year, start: edition.periodStart, end: edition.periodEnd }
  const validated = await checkConfirmedAnnualSource(edition.documentId, period, now, db)
  if (validated.latest?.id !== id) return block("Cette version n’est pas la dernière du dossier.")
  await assertNoCoverConflict(db, validated.source, period)
  return { version, edition }
}

export async function publishAnnualRenewal(id: string, actor: string, now = new Date()) {
  return prisma.$transaction(async (tx) => {
    const { version, edition } = await currentVersion(id, now, tx)
    if (version.publishedAt) return
    await tx.decennaleAnnualVersion.update({ where: { id }, data: { publishedAt: now } })
    await audit(tx, actor, edition.document.userId, "publication", { reference: version.reference })
  }, transactionOptions)
}

export async function sendAnnualRenewal(id: string, actor: string, now = new Date(), sender = sendEmail) {
  const claim = await prisma.$transaction(async (tx) => {
    const { version, edition } = await currentVersion(id, now, tx)
    if (version.sentAt) return null
    const recipient = edition.document.user.email.trim()
    if (!/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(recipient)) return block("Adresse e-mail du client invalide.")
    if (version.recipient && version.recipient !== recipient) return block("Destinataire modifié depuis la première tentative : vérifiez l’envoi dans Resend.")
    if (version.lastSendAttemptAt && now.getTime() - version.lastSendAttemptAt.getTime() < 5 * 60_000) {
      return block("Un envoi est déjà en cours ou vient d’être tenté.")
    }
    if (version.sendFirstAttemptAt && now.getTime() - version.sendFirstAttemptAt.getTime() >= 23 * 60 * 60_000) {
      return block("Résultat de l’envoi à contrôler dans Resend avant toute réexpédition.")
    }
    await tx.decennaleAnnualVersion.update({
      where: { id }, data: {
        publishedAt: version.publishedAt ?? now, lastSendAttemptAt: now,
        sendFirstAttemptAt: version.sendFirstAttemptAt ?? now, recipient,
      },
    })
    if (!version.publishedAt) await audit(tx, actor, edition.document.userId, "publication", { reference: version.reference })
    await audit(tx, actor, edition.document.userId, "tentative_envoi", { reference: version.reference, recipient })
    return { recipient, edition, reference: version.reference }
  }, transactionOptions)
  if (!claim) return false
  const { recipient, edition } = claim
  let accepted = false
  try {
    accepted = await sender({
      to: recipient,
      subject: `Votre attestation décennale ${edition.year} – ${claim.reference}`,
      text: `Bonjour,\n\nVotre attestation décennale pour la période du ${edition.periodStart} au ${edition.periodEnd} est disponible dans votre espace client :\n${SITE_URL}${annualCertificateDownloadPath(id)}\n\nCordialement,\nOptimum Assurance`,
      idempotencyKey: `attestation-annuelle/${id}`,
    })
  } finally {
    await prisma.$transaction(async (tx) => {
      if (accepted) await tx.decennaleAnnualVersion.update({ where: { id }, data: { sentAt: now } })
      await audit(tx, actor, edition.document.userId, accepted ? "envoi_accepte" : "envoi_a_verifier", { reference: claim.reference, recipient })
    })
  }
  if (!accepted) return block("Envoi non confirmé par Resend. Le PDF généré reste disponible dans l’espace client.")
  return true
}

/** Après échéance, le QR reste lisible et ne présente jamais un ancien PDF comme valable. */
export async function annualRenewalVerificationStatus(
  version: {
    supersededAt: Date | null
    edition: {
      documentId: string
      periodStart: string | null
      periodEnd: string | null
      contractKey: string
      document: { userId: string; status: string }
    } | null
  },
  now = new Date(),
) {
  if (version.supersededAt) return "Attestation remplacée"
  const edition = version.edition
  if (!edition?.periodStart || !edition.periodEnd) return "Attestation archivée — contrat indisponible"
  const today = calendarDateInParis(now)
  if (today > edition.periodEnd) return "Attestation périmée"
  if (!(await annualEditionIsActive(edition))) return "Attestation non valide"
  const [kind, contractId] = edition.contractKey.split(":")
  const termination = await prisma.resiliationRequest.findFirst({
    where: {
      userId: edition.document.userId, status: "approved",
      documentId: { in: [edition.documentId, ...(kind === "doc" && contractId ? [contractId] : [])] },
    },
    select: { id: true },
  })
  if (termination) return "Attestation non valide"
  if (today < edition.periodStart) return "Attestation à effet futur"
  return "Attestation valide"
}

export { versionSelect as annualCertificateVersionSelect }
