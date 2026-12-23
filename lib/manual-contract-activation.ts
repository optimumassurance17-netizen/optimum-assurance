import { randomBytes } from "node:crypto"
import { prisma } from "@/lib/prisma"
import { Prisma, type InsuranceContract, type InsuranceContractManualActivation } from "@/lib/prisma-client"
import { CONTRACT_STATUS } from "@/lib/insurance-contract-status"
import { loadRemoteSignedQuotePdf } from "@/lib/insurance-contract-pdf"
import { isInsurancePlatformProductType } from "@/lib/insurance-product"
import { assertDecennaleCompanyCoverage, companySiren, signedDecennaleStart } from "@/lib/decennale-company-contracts"
import { addCalendarMonths, calendarDateInParis, isoToFrenchDate } from "@/lib/decennale-reprise-passe"
import { finValiditeDecennale } from "@/lib/decennale-validite"
import { readAssuranceTitreCoverageDurationYears } from "@/lib/assurance-titre-contract-config"
import { readRcFabDossierConfig } from "@/lib/rc-fabriquant-dossier-config"
import { LOCAL_DOCUMENT_KEY_PREFIX, LOCAL_SIGNED_DOCUMENT_TYPE, readContractObject } from "@/lib/esign/local-signature-fallback"
import { readSignedPdf } from "@/lib/esign/read-signed-pdf"
import { nextSerialNumero } from "@/lib/document-numero"
import { extractStructuredActivities } from "@/lib/activity-hierarchy-format"
import { readSignedDecennalePaymentTerms } from "@/lib/decennale-paid-attestation"
import { prepareCheckedDecennaleCertificate } from "@/lib/pdf/decennale/renderCheckedCertificate"
import { manualActivationStart, type ManualContractActivationInput } from "@/lib/manual-contract-activation-policy"
import { SITE_URL } from "@/lib/site-url"

export class ManualContractActivationError extends Error {
  constructor(readonly status: number, message: string) { super(message) }
}

const noSignature = () => new ManualContractActivationError(409, "La signature du contrat n’a pas pu être confirmée. Finalisez-la avant d’activer la garantie.")
const currentState = () => new ManualContractActivationError(409, "Ce statut ne permet pas une première activation manuelle.")
const absent = () => new ManualContractActivationError(404, "Contrat introuvable sur cette fiche client.")

function assertArchive(data: Record<string, unknown> | null) {
  try { readSignedPdf(data) } catch { throw noSignature() }
}

async function assertPlatformSignature(tx: Prisma.TransactionClient, contract: InsuranceContract, userId: string) {
  const key = contract.signedQuoteStorageKey?.trim()
  if (!key) throw noSignature()
  // La clé GED est persistée par la signature, jamais par la demande d’activation.
  if (!key.startsWith(LOCAL_DOCUMENT_KEY_PREFIX)) {
    try { await loadRemoteSignedQuotePdf(key) } catch { throw noSignature() }
    return
  }
  const archive = await tx.document.findFirst({
    where: { id: key.slice(LOCAL_DOCUMENT_KEY_PREFIX.length), userId, type: LOCAL_SIGNED_DOCUMENT_TYPE, status: "valide" },
    select: { data: true },
  })
  const proof = readContractObject(archive?.data)
  const context = proof?.context as { contractNumber?: unknown } | undefined
  if (contract.productType === "do" ? proof?.insuranceContractId !== contract.id :
    context?.contractNumber !== contract.contractNumber) throw noSignature()
  assertArchive(proof)
}

function periodEnd(contract: InsuranceContract, start: Date): Date {
  if (contract.validUntil) return contract.validUntil
  if (contract.productType === "decennale") return finValiditeDecennale(start)
  const months = contract.productType === "do" ? 120
    : contract.productType === "assurance_titre"
      ? 12 * readAssuranceTitreCoverageDurationYears(contract.exclusionsJson, 10)
      : readRcFabDossierConfig(contract.exclusionsJson, contract.premium, contract.contractNumber).monthsStep
  const next = addCalendarMonths(calendarDateInParis(start), months)
  const end = next && manualActivationStart(next)
  if (!end) throw currentState()
  return new Date(+end - 1)
}

function replay(previous: InsuranceContractManualActivation, input: ManualContractActivationInput) {
  if (calendarDateInParis(previous.effectiveDate) !== input.effectiveDate || previous.paymentMode !== input.paymentMode ||
    previous.reason !== input.reason || previous.insurerApprovalReference !== input.insurerApprovalReference ||
    previous.retroactiveApprovalDate?.toISOString().slice(0, 10) !== input.retroactiveApprovalDate) {
    throw new ManualContractActivationError(409, "Une activation est déjà enregistrée. Aucun changement n’a été effectué.")
  }
  return { activation: previous, alreadyActivated: true }
}

async function audit(tx: Prisma.TransactionClient, userId: string, activation: InsuranceContractManualActivation, previousStatus: string) {
  const action = activation.retroactiveApprovalDate ? "retroactive_decennale_activation" : "manual_activation_without_sepa"
  const details = JSON.stringify({
    activationId: activation.id, clientId: userId, previousStatus,
    effectiveDate: calendarDateInParis(activation.effectiveDate), coverageUntil: calendarDateInParis(activation.coverageUntil),
    paymentMode: activation.paymentMode, reason: activation.reason, insurerApprovalReference: activation.insurerApprovalReference,
    ...(activation.retroactiveApprovalDate && { insurerApprovalDate: activation.retroactiveApprovalDate.toISOString().slice(0, 10) }),
  })
  if (activation.contractId) {
    await tx.contractActionLog.create({ data: {
      contractId: activation.contractId, action, details, actorEmail: activation.actorEmail,
    } })
  }
  await tx.adminActivityLog.create({ data: {
    targetType: activation.contractId ? "insurance_contract" : "document",
    targetId: activation.contractId ?? activation.documentId, action,
    adminEmail: activation.actorEmail, details,
  } })
}

async function activatePlatform(tx: Prisma.TransactionClient, userId: string, contractId: string,
  input: ManualContractActivationInput, actorEmail: string, start: Date, now: Date) {
  const locked = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "InsuranceContract"
    WHERE id = ${contractId} AND "userId" = ${userId} FOR NO KEY UPDATE`
  if (!locked.length) throw absent()
  const contract = await tx.insuranceContract.findUniqueOrThrow({
    where: { id: contractId },
    include: { manualActivation: true, user: { select: { siret: true } } },
  })
  if (contract.manualActivation) return replay(contract.manualActivation, input)
  if (!isInsurancePlatformProductType(contract.productType) || !contract.insurerValidatedAt ||
    ![CONTRACT_STATUS.approved, CONTRACT_STATUS.paid].some((status) => status === contract.status)) throw currentState()
  const today = calendarDateInParis(now)
  const retroactive = input.retroactiveApprovalDate
  if (retroactive && (contract.productType !== "decennale" || input.effectiveDate >= today || retroactive > today)) {
    throw new ManualContractActivationError(409, "La régularisation est réservée à un contrat décennal avec une date d’effet passée et un accord assureur déjà obtenu.")
  }
  if ((contract.validFrom && calendarDateInParis(contract.validFrom) !== input.effectiveDate) ||
    (!retroactive && input.effectiveDate < today)) {
    throw new ManualContractActivationError(409, "La date d’effet ne peut ni précéder aujourd’hui ni modifier une date contractuelle déjà enregistrée.")
  }
  await assertPlatformSignature(tx, contract, userId)
  const coverageUntil = periodEnd(contract, start)
  if (+coverageUntil <= +start) throw currentState()
  if (retroactive && +coverageUntil < +now) {
    throw new ManualContractActivationError(409, "La période de garantie est terminée. Cette action ne peut pas réactiver le contrat.")
  }
  if (contract.productType === "decennale") {
    await assertDecennaleCompanyCoverage(tx, {
      siren: companySiren(contract.siret) || companySiren(contract.user?.siret),
      exceptId: contractId, start: input.effectiveDate, end: calendarDateInParis(coverageUntil),
    })
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(402701, 2752)`
    const alreadyIssued = await tx.document.findFirst({
      where: { userId, type: "attestation", OR: [
        { data: { contains: `"sourceContractNumero":${JSON.stringify(contract.contractNumber)}` } },
        { data: { contains: `"contractNumero":${JSON.stringify(contract.contractNumber)}` } },
      ] }, select: { id: true },
    })
    if (alreadyIssued) throw new ManualContractActivationError(409, "Une attestation existe déjà pour ce numéro dans la GED. Contrôlez le dossier avant une nouvelle activation.")
  }
  const { paymentMode, reason, insurerApprovalReference } = input
  const activation = await tx.insuranceContractManualActivation.create({ data: {
    contractId, effectiveDate: start, coverageUntil, paymentMode, reason, insurerApprovalReference, actorEmail,
    ...(retroactive && { retroactiveApprovalDate: new Date(`${retroactive}T00:00:00.000Z`) }),
  } })
  await tx.insuranceContract.update({ where: { id: contractId }, data: {
    status: CONTRACT_STATUS.active, validFrom: start, validUntil: coverageUntil,
  } })
  await tx.contractStoredDocument.upsert({
    where: { contractId_type: { contractId, type: "certificate" } },
    create: { contractId, type: "certificate", url: `${SITE_URL}/api/contracts/${contractId}/pdf/certificate` },
    update: {},
  })
  await audit(tx, userId, activation, contract.status)
  return { activation, alreadyActivated: false }
}

async function activateDocument(tx: Prisma.TransactionClient, userId: string, documentId: string,
  input: ManualContractActivationInput, actorEmail: string, start: Date, now: Date) {
  const locked = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "Document"
    WHERE id = ${documentId} AND "userId" = ${userId} AND type = 'contrat' FOR NO KEY UPDATE`
  if (!locked.length) throw absent()
  const document = await tx.document.findUniqueOrThrow({
    where: { id: documentId }, include: { manualActivation: true, user: { select: { siret: true } } },
  })
  if (document.manualActivation) return replay(document.manualActivation, input)
  if (document.status !== "valide") throw currentState()
  const terms = readSignedDecennalePaymentTerms(document.data)
  if (!terms || terms.signedAt > +now) throw noSignature()
  const { data } = terms
  assertArchive(data)
  const activities = extractStructuredActivities(data)
  if (!activities.length) throw new ManualContractActivationError(409, "Aucune activité assurée n’est renseignée dans le contrat signé.")
  const signedStart = signedDecennaleStart(data, document.createdAt)
  if (input.effectiveDate < calendarDateInParis(now) || input.effectiveDate < signedStart ||
    (signedStart > calendarDateInParis(now) && signedStart !== input.effectiveDate)) {
    throw new ManualContractActivationError(409, "Respectez la date à venir du contrat signé ; aucune rétroactivité n’est appliquée ici.")
  }
  const coverageUntil = finValiditeDecennale(start)
  await assertDecennaleCompanyCoverage(tx, {
    siren: companySiren(data.siret) || companySiren(data.siren) || companySiren(document.user.siret),
    exceptId: documentId, start: input.effectiveDate, end: calendarDateInParis(coverageUntil),
  })
  // Même verrou que la délivrance de l’attestation issue d’un encaissement Mollie.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(402701, 2752)`
  const existing = await tx.document.findFirst({
    where: { userId, type: "attestation", OR: [
      { data: { contains: `"sourceContractId":${JSON.stringify(documentId)}` } },
      { data: { contains: `"sourceContractNumero":${JSON.stringify(document.numero)}` } },
      { data: { contains: `"contractNumero":${JSON.stringify(document.numero)}` } },
    ] }, select: { id: true },
  })
  if (existing) throw new ManualContractActivationError(409, "Ce contrat possède déjà une attestation. Vérifiez son statut au lieu de créer un doublon.")
  const { paymentMode, reason, insurerApprovalReference } = input
  // Liste blanche : ne jamais recopier dans l’attestation le PDF signé, le mode
  // SEPA contractuel ni un marqueur déclarant le paiement de la première échéance.
  const snapshot = {
    raisonSociale: data.raisonSociale, siret: data.siret, adresse: data.adresse, codePostal: data.codePostal,
    ville: data.ville, activites: activities, activityExclusions: data.activityExclusions, exclusions: data.exclusions,
    exclusionsOptimisees: data.exclusionsOptimisees, franchise: data.franchise, plafond: data.plafond,
    insuranceProduct: "decennale", sourceContractId: documentId, contractNumero: document.numero,
    dateEffet: isoToFrenchDate(input.effectiveDate), dateEcheance: isoToFrenchDate(calendarDateInParis(coverageUntil)),
  }
  const prefix = `ATT-${input.effectiveDate.slice(0, 4)}-`
  const docs = await tx.document.findMany({ where: { numero: { startsWith: prefix } }, select: { numero: true } })
  const numero = nextSerialNumero(prefix, docs.map((doc) => doc.numero))
  const verificationToken = randomBytes(16).toString("hex")
  await prepareCheckedDecennaleCertificate({ numero, data: snapshot, verificationToken })
  const certificate = await tx.document.create({ data: {
    userId, type: "attestation", numero, data: JSON.stringify(snapshot), status: "valide", verificationToken,
  } })
  const activation = await tx.insuranceContractManualActivation.create({ data: {
    documentId, certificateDocumentId: certificate.id, effectiveDate: start, coverageUntil, paymentMode, reason,
    insurerApprovalReference, actorEmail,
  } })
  await audit(tx, userId, activation, document.status)
  return { activation, alreadyActivated: false }
}

export async function activateContractWithoutSepa(userId: string, id: string, actorEmail: string,
  input: ManualContractActivationInput, now = new Date()) {
  if (input.source === "document" && input.retroactiveApprovalDate) {
    throw new ManualContractActivationError(409, "La régularisation est réservée aux contrats décennaux de la plateforme.")
  }
  const start = manualActivationStart(input.effectiveDate)
  if (!start) throw new ManualContractActivationError(400, "Date de prise d’effet invalide.")
  return prisma.$transaction((tx) => input.source === "document"
    ? activateDocument(tx, userId, id, input, actorEmail, start, now)
    : activatePlatform(tx, userId, id, input, actorEmail, start, now),
  { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted, timeout: 20_000 })
}
