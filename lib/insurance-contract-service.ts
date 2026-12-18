import { Prisma, type InsuranceContract } from "@/lib/prisma-client"
import { prisma } from "@/lib/prisma"
import { allocateNextContractNumber } from "@/lib/pdf/shared/contractNumber"
import { CONTRACT_STATUS } from "@/lib/insurance-contract-status"
import { calculateRiskScore, requiresManualReview } from "@/lib/risk-scoring"
import { renderContractPdf } from "@/lib/insurance-contract-pdf"
import { prepareDoContractForPdf } from "@/lib/do-attestation-source"
import { SITE_URL } from "@/lib/site-url"
import { primeMensuelle, primeTrimestrielle } from "@/lib/premium"
import {
  insuranceProductAllowsActiveInstallmentPayments,
  insuranceProductHasSchedule,
} from "@/lib/insurance-product"
import { readAssuranceTitreCoverageDurationYears } from "@/lib/assurance-titre-contract-config"
import { readRcFabDossierConfig, rcFabAttestationWindow } from "@/lib/rc-fabriquant-dossier-config"
import { normalizeVirementReference } from "@/lib/client-echeances"
import {
  findManualRcWireReplay, manualRcPaymentKind, manualRcWireReferenceKey, nextManualRcPaymentReference,
  readManualRcWireAudit, type ManualRcPaymentKind,
} from "@/lib/rc-manual-payment"
import { assertDecennaleCompanyCoverage, companySiren, DecennaleCompanyConflict } from "@/lib/decennale-company-contracts"
import { calendarDateInParis } from "@/lib/decennale-reprise-passe"
import { finValiditeDecennale } from "@/lib/decennale-validite"
import { doQuotePaymentAllowed } from "@/lib/do-quote-signature-rules"
import { isManualContractCoverageInForce } from "@/lib/manual-contract-activation-policy"
import { manualCoverageSelect } from "@/lib/manual-contract-activation-presentation"

export type CreateContractInput = {
  productType: "decennale" | "do"
  clientName: string
  siret?: string
  address: string
  activities?: string[]
  /** Activités / travaux explicitement exclus du contrat (décennale surtout) */
  exclusions?: string[]
  projectName?: string
  projectAddress?: string
  constructionNature?: string
  doProjectId?: string
  premium: number
  userId?: string
  missingDocuments?: boolean
  companyAgeMonths?: number | null
}

export async function logContractAction(
  contractId: string,
  action: string,
  details?: Record<string, unknown>,
  actorEmail?: string
) {
  await prisma.contractActionLog.create({
    data: {
      contractId,
      action,
      details: details ? JSON.stringify(details) : undefined,
      actorEmail,
    },
  })
}

const REUSABLE_DO_STATUSES = [
  CONTRACT_STATUS.pending_validation,
  CONTRACT_STATUS.approved,
  CONTRACT_STATUS.paid,
  CONTRACT_STATUS.active,
] as const

/** Évite un second contrat DO si le client reprend le même chantier. */
export async function findReusableDoContract(userId: string, projectAddress: string) {
  const address = projectAddress.trim()
  if (!userId || !address) return null
  return prisma.insuranceContract.findFirst({
    where: {
      userId,
      productType: "do",
      projectAddress: address,
      doProjectId: null,
      status: { in: [...REUSABLE_DO_STATUSES] },
    },
    orderBy: { createdAt: "desc" },
  })
}

export async function createInsuranceContract(input: CreateContractInput) {
  const risk = calculateRiskScore({
    siret: input.siret,
    activities: input.activities,
    missingDocuments: input.missingDocuments,
    companyAgeMonths: input.companyAgeMonths,
    allowMissingSiret: input.productType === "do",
  })

  const contractNumber = await allocateNextContractNumber(input.productType)
  // Politique produit: aucun refus automatique, validation humaine prioritaire si risque élevé.
  const status = (risk.reject || requiresManualReview(risk.score))
    ? CONTRACT_STATUS.pending_validation
    : CONTRACT_STATUS.approved

  const data = {
      contractNumber,
      userId: input.userId,
      productType: input.productType,
      clientName: input.clientName,
      siret: input.siret ?? undefined,
      address: input.address,
      activitiesJson: input.activities?.length ? JSON.stringify(input.activities) : undefined,
      exclusionsJson: input.exclusions?.length ? JSON.stringify(input.exclusions) : undefined,
      projectName: input.projectName,
      projectAddress: input.projectAddress,
      constructionNature: input.constructionNature,
      premium: input.premium,
      status,
      riskScore: risk.score,
      insurerValidatedAt: status === CONTRACT_STATUS.approved ? new Date() : null,
  }
  const createdDetails = {
    status,
    riskScore: risk.score,
    manualValidationRequired: risk.reject || requiresManualReview(risk.score),
    riskReasons: risk.reasons,
  }

  if (input.productType === "do" && input.doProjectId) {
    const contract = await prisma.$transaction(async (tx) => {
      const created = await tx.insuranceContract.create({ data: { ...data, doProjectId: input.doProjectId } })
      await tx.contractActionLog.create({
        data: { contractId: created.id, action: "created", details: JSON.stringify(createdDetails) },
      })
      await tx.contractStoredDocument.createMany({
        data: ["quote", "policy"].map((type) => ({
          contractId: created.id, type, url: `${SITE_URL}/api/contracts/${created.id}/pdf/${type}`,
        })),
      })
      return created
    })
    return { contract, risk }
  }

  const c = await prisma.insuranceContract.create({ data })
  await logContractAction(c.id, "created", createdDetails)

  const baseUrl = `${SITE_URL}/api/contracts/${c.id}/pdf`
  const initialTypes = ["quote", "policy"] as const
  for (const type of initialTypes) {
    await prisma.contractStoredDocument.upsert({
      where: {
        contractId_type: { contractId: c.id, type },
      },
      create: { contractId: c.id, type, url: `${baseUrl}/${type}` },
      update: { url: `${baseUrl}/${type}` },
    })
  }

  return { contract: c, risk }
}

export async function approveInsuranceContract(contractId: string, actorEmail: string) {
  const c = await prisma.insuranceContract.findUnique({ where: { id: contractId } })
  if (!c) throw new Error("NOT_FOUND")
  if (c.status !== CONTRACT_STATUS.pending_validation) {
    throw new Error("INVALID_STATE")
  }
  const updated = await prisma.insuranceContract.update({
    where: { id: contractId },
    data: {
      status: CONTRACT_STATUS.approved,
      insurerValidatedAt: new Date(),
    },
  })
  await logContractAction(contractId, "approved", {}, actorEmail)
  return updated
}

export async function rejectInsuranceContract(contractId: string, reason: string, actorEmail: string) {
  const c = await prisma.insuranceContract.findUnique({ where: { id: contractId } })
  if (!c) throw new Error("NOT_FOUND")
  if (c.status === CONTRACT_STATUS.active) {
    throw new Error("INVALID_STATE")
  }
  const updated = await prisma.insuranceContract.update({
    where: { id: contractId },
    data: {
      status: CONTRACT_STATUS.rejected,
      rejectedReason: reason,
    },
  })
  await logContractAction(contractId, "rejected", { reason }, actorEmail)
  return updated
}

function addYears(d: Date, years: number): Date {
  const x = new Date(d)
  x.setFullYear(x.getFullYear() + years)
  return x
}

/** Tolérance ~1 centime pour arrondis Mollie / float. */
const PREMIUM_PAYMENT_EPS = 0.02

export function premiumMatchesMollieAmount(contractPremium: number, paidAmount: number): boolean {
  const exp = Math.round(contractPremium * 100) / 100
  const got = Math.round(paidAmount * 100) / 100
  return Math.abs(exp - got) <= PREMIUM_PAYMENT_EPS
}

/**
 * Montant attendu pour un paiement Mollie `insurance_contract` (virement).
 * - **Décennale** : `premium` en base = prime **annuelle** TTC → chaque virement = 1 mois (hors 1er mois CB + SEPA).
 * - **DO** : `premium` = montant unique du contrat.
 * - **Assurance titre** : `premium` = montant unique du dossier.
 * - **RC Fabriquant** : `premium` = montant de l’échéance courante (saisi en gestion).
 */
export function mollieExpectedAmountForInsuranceContract(productType: string, premiumAnnualOrInstallment: number): number {
  const p = Math.round(premiumAnnualOrInstallment * 100) / 100
  if (productType === "decennale") {
    return primeMensuelle(premiumAnnualOrInstallment)
  }
  return p
}

/** Comparaison paiement ↔ contrat. Un virement trimestriel déjà lancé reste accepté. */
export function insuranceContractPaymentAmountMatches(
  productType: string,
  contractPremium: number,
  paidAmount: number
): boolean {
  const expected = mollieExpectedAmountForInsuranceContract(productType, contractPremium)
  if (premiumMatchesMollieAmount(expected, paidAmount)) return true
  if (productType === "decennale") {
    return premiumMatchesMollieAmount(primeTrimestrielle(contractPremium), paidAmount)
  }
  return false
}

function isUniqueConstraint(error: unknown): boolean {
  return (
    (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") ||
    (typeof error === "object" && error !== null && "code" in error && error.code === "P2002")
  )
}

/** Une facture déjà enregistrée est mise à jour. Un second insert du même type ne doit pas échouer. */
async function upsertStoredContractPdf(contractId: string, type: string, url: string): Promise<void> {
  const where = { contractId_type: { contractId, type } }
  try {
    await prisma.contractStoredDocument.upsert({
      where,
      create: { contractId, type, url },
      update: { url },
    })
  } catch (error) {
    if (!isUniqueConstraint(error)) throw error
    await prisma.contractStoredDocument.update({ where, data: { url } })
  }
}

async function commitPaymentOrDuplicate(work: () => Promise<void>): Promise<"ok" | "duplicate"> {
  try {
    await work()
    return "ok"
  } catch (error) {
    if (!isUniqueConstraint(error)) throw error
    return "duplicate"
  }
}

async function generatePostPaymentPdfs(contractId: string, fresh: InsuranceContract): Promise<void> {
  const manualActivation = await prisma.insuranceContractManualActivation.findUnique({
    where: { contractId }, select: { effectiveDate: true },
  })
  const ready = await prepareDoContractForPdf({ ...fresh, manualActivation })
  const certBytes = !manualActivation || isManualContractCoverageInForce(ready)
    ? await renderContractPdf(ready, "certificate")
    : null
  let invBytes: Uint8Array | null = null
  let invoiceSkipped = false
  try {
    invBytes = await renderContractPdf(ready, "invoice")
  } catch (error) {
    if (fresh.productType !== "rc_fabriquant") throw error
    invoiceSkipped = true
    console.error("[generatePostPaymentPdfs] facture RC:", error)
  }
  let scheduleBytes: Uint8Array | null = null
  if (!manualActivation && insuranceProductHasSchedule(fresh.productType)) {
    try {
      scheduleBytes = await renderContractPdf(ready, "schedule")
    } catch (e) {
      console.error("[generatePostPaymentPdfs] schedule:", e)
    }
  }
  const baseUrl = `${SITE_URL}/api/contracts/${contractId}/pdf`
  if (certBytes) await upsertStoredContractPdf(contractId, "certificate", `${baseUrl}/certificate`)
  if (invBytes) {
    try {
      await upsertStoredContractPdf(contractId, "invoice", `${baseUrl}/invoice`)
    } catch (error) {
      if (fresh.productType !== "rc_fabriquant") throw error
      invoiceSkipped = true
      console.error("[generatePostPaymentPdfs] facture RC déjà présente:", error)
    }
  }
  if (scheduleBytes) {
    await upsertStoredContractPdf(contractId, "schedule", `/api/contracts/${contractId}/pdf/schedule`)
  }
  await logContractAction(contractId, "pdfs_generated", {
    ...(certBytes ? { certificateBytes: certBytes.byteLength } : { certificateSkipped: true }),
    ...(invBytes ? { invoiceBytes: invBytes.byteLength } : { invoiceSkipped: true }),
    ...(scheduleBytes ? { scheduleBytes: scheduleBytes.byteLength } : {}),
  })
  if (invoiceSkipped) {
    await logContractAction(contractId, "pdf_generation_failed", {
      context: "rc_fabriquant_invoice_kept",
      message: "La facture RC fabriquant existante est conservée. L'attestation a été générée.",
    })
  }
}

/** Si paiement enregistré mais PDF attestation/facture absents (retry webhook ou panne). */
export async function ensurePostPaymentPdfsIfMissing(contractId: string): Promise<void> {
  const c = await prisma.insuranceContract.findUnique({
    where: { id: contractId },
    include: { manualActivation: manualCoverageSelect.manualActivation },
  })
  if (!c || c.status !== CONTRACT_STATUS.active || !c.paidAt) return
  const [hasCert, hasInvoice, hasSchedule] = await Promise.all([
    prisma.contractStoredDocument.findFirst({
      where: { contractId, type: "certificate" },
    }),
    prisma.contractStoredDocument.findFirst({
      where: { contractId, type: "invoice" },
      select: { id: true },
    }),
    !c.manualActivation && insuranceProductHasSchedule(c.productType)
      ? prisma.contractStoredDocument.findFirst({
          where: { contractId, type: "schedule" },
          select: { id: true },
        })
      : Promise.resolve({ id: "unused" }),
  ])
  const invoiceMissing = (c.productType === "rc_fabriquant" || c.manualActivation) && !hasInvoice
  if (hasCert && !invoiceMissing && hasSchedule) return
  const fresh = await prisma.insuranceContract.findUniqueOrThrow({ where: { id: contractId } })
  try {
    await generatePostPaymentPdfs(contractId, fresh)
  } catch (e) {
    console.error("[ensurePostPaymentPdfsIfMissing]", e)
    await logContractAction(contractId, "pdf_generation_failed", {
      message: e instanceof Error ? e.message : String(e),
    })
  }
}

export type ProcessInsurancePaymentResult =
  | { ok: true; contract: InsuranceContract; idempotent: boolean }
  | {
      ok: false
      error:
        | "NOT_FOUND"
        | "INVALID_STATE_FOR_PAYMENT"
        | "AMOUNT_MISMATCH"
        | "PDF_GENERATION_FAILED"
        | "DECENNALE_COMPANY_CONFLICT"
    }

export async function processInsuranceContractPaymentSuccess(
  contractId: string,
  molliePaymentId: string,
  amount: number,
  collectedAt?: Date | null,
): Promise<ProcessInsurancePaymentResult> {
  const existing = await prisma.contractLifecyclePayment.findUnique({
    where: { molliePaymentId },
  })
  if (existing && existing.contractId !== contractId) return { ok: false, error: "INVALID_STATE_FOR_PAYMENT" }
  if (existing?.status === "paid") {
    const c = await prisma.insuranceContract.findUnique({ where: { id: existing.contractId } })
    if (c) {
      if (c.productType === "decennale" && c.status !== CONTRACT_STATUS.active &&
          !await prisma.insuranceContractManualActivation.findUnique({ where: { contractId }, select: { id: true } })) {
        return { ok: false, error: "DECENNALE_COMPANY_CONFLICT" }
      }
      await ensurePostPaymentPdfsIfMissing(c.id)
      return { ok: true, contract: c, idempotent: true }
    }
  }

  const c = await prisma.insuranceContract.findUnique({ where: { id: contractId } })
  if (!c) return { ok: false, error: "NOT_FOUND" }

  // La décision de garantie signée par Gestion ne dépend pas du retour Mollie.
  // Un règlement confirmé reste comptabilisé, sans déplacer cette période.
  const recordAfterManualActivation = async (tx: Prisma.TransactionClient) => {
    const activation = await tx.insuranceContractManualActivation.findUnique({
      where: { contractId }, select: { id: true },
    })
    if (!activation) return null
    const current = await tx.insuranceContract.findUniqueOrThrow({ where: { id: contractId } })
    if (!insuranceContractPaymentAmountMatches(current.productType, current.premium, amount)) {
      return { ok: false, error: "AMOUNT_MISMATCH" } as const
    }
    const saved = await tx.contractLifecyclePayment.findUnique({ where: { molliePaymentId } })
    if (saved && saved.contractId !== current.id) return { ok: false, error: "INVALID_STATE_FOR_PAYMENT" } as const
    if (saved?.status === "paid") return { ok: true, contract: current, idempotent: true } as const
    const paidAt = collectedAt && Number.isFinite(+collectedAt) ? collectedAt : new Date()
    if (saved) {
      await tx.contractLifecyclePayment.update({ where: { id: saved.id }, data: { amount, status: "paid", paidAt } })
    } else {
      await tx.contractLifecyclePayment.create({ data: { contractId, molliePaymentId, amount, status: "paid", paidAt } })
    }
    const contract = current.paidAt ? current : await tx.insuranceContract.update({ where: { id: contractId }, data: { paidAt } })
    await tx.contractActionLog.create({ data: {
      contractId, action: "payment_paid", details: JSON.stringify({ molliePaymentId, amount, manualActivationId: activation.id }),
    } })
    return { ok: true, contract, idempotent: false } as const
  }
  const lockContract = (tx: Prisma.TransactionClient) =>
    tx.$queryRaw`SELECT id FROM "InsuranceContract" WHERE id = ${contractId} FOR NO KEY UPDATE`
  if (await prisma.insuranceContractManualActivation.findUnique({ where: { contractId }, select: { id: true } })) {
    const settled = await prisma.$transaction(async (tx) => {
      await lockContract(tx)
      return recordAfterManualActivation(tx)
    })
    if (settled) return settled
  }
  let manualSettlement: Awaited<ReturnType<typeof recordAfterManualActivation>> = null

  /**
   * RC Fabriquant : cotisation par échéances (virement Mollie). Une fois le contrat actif, les paiements suivants
   * avec un **nouvel** id Mollie doivent être enregistrés (trimestre suivant), pas ignorés comme doublon.
   */
  if (c.status === CONTRACT_STATUS.active && c.paidAt && insuranceProductAllowsActiveInstallmentPayments(c.productType)) {
    if (!premiumMatchesMollieAmount(c.premium, amount)) {
      await logContractAction(contractId, "payment_amount_mismatch", {
        molliePaymentId,
        expectedPremium: c.premium,
        paidAmount: amount,
        context: "rc_fabriquant_installment",
      })
      return { ok: false, error: "AMOUNT_MISMATCH" }
    }
    const paidAt = new Date()
    const coverage = rcFabAttestationWindow({
      paidAt,
      validFrom: c.validFrom,
      validUntil: c.validUntil,
      monthsStep: readRcFabDossierConfig(c.exclusionsJson, c.premium, c.contractNumber).monthsStep,
    })
    const installmentWrite = await commitPaymentOrDuplicate(() =>
      prisma.$transaction(async (tx) => {
        await lockContract(tx)
        manualSettlement = await recordAfterManualActivation(tx)
        if (manualSettlement) return
        await tx.contractLifecyclePayment.upsert({
          where: { molliePaymentId },
          create: {
            contractId,
            molliePaymentId,
            amount,
            status: "paid",
            paidAt,
          },
          update: { status: "paid", paidAt },
        })
        await tx.insuranceContract.update({
          where: { id: contractId },
          data: { paidAt, validFrom: coverage.validFrom, validUntil: coverage.validUntil },
        })
        await tx.contractActionLog.create({
          data: {
            contractId,
            action: "installment_paid",
            details: JSON.stringify({
              molliePaymentId,
              amount,
              productType: c.productType,
              validUntil: coverage.validUntil.toISOString(),
            }),
          },
        })
      })
    )
    if (manualSettlement) return manualSettlement
    if (installmentWrite === "duplicate") {
      const current = await prisma.insuranceContract.findUnique({ where: { id: contractId } })
      if (!current) return { ok: false, error: "NOT_FOUND" }
      await ensurePostPaymentPdfsIfMissing(current.id)
      return { ok: true, contract: current, idempotent: true }
    }
    const fresh = await prisma.insuranceContract.findUniqueOrThrow({ where: { id: contractId } })
    try {
      await generatePostPaymentPdfs(contractId, fresh)
    } catch (e) {
      console.error("[insurance-contract] attestation échéance:", e)
      await logContractAction(contractId, "pdf_generation_failed", {
        message: e instanceof Error ? e.message : String(e),
        context: "rc_fabriquant_installment",
      })
      return { ok: false, error: "PDF_GENERATION_FAILED" }
    }
    return { ok: true, contract: fresh, idempotent: false }
  }

  if (c.productType !== "decennale" && c.status === CONTRACT_STATUS.active && c.paidAt) {
    await ensurePostPaymentPdfsIfMissing(c.id)
    return { ok: true, contract: c, idempotent: true }
  }

  if (c.status !== CONTRACT_STATUS.approved && !(c.productType === "decennale" && c.status === CONTRACT_STATUS.active)) {
    return { ok: false, error: "INVALID_STATE_FOR_PAYMENT" }
  }

  if (!insuranceContractPaymentAmountMatches(c.productType, c.premium, amount)) {
    await logContractAction(contractId, "payment_amount_mismatch", {
      molliePaymentId,
      expectedPremium: c.premium,
      expectedMollieSlice: mollieExpectedAmountForInsuranceContract(c.productType, c.premium),
      paidAmount: amount,
    })
    return { ok: false, error: "AMOUNT_MISMATCH" }
  }

  const paidAt = new Date()
  const validFrom = paidAt
  const validUntil =
    c.productType === "do"
      ? addYears(paidAt, 10)
      : c.productType === "assurance_titre"
        ? addYears(
            paidAt,
            readAssuranceTitreCoverageDurationYears(c.exclusionsJson, 10)
          )
        : c.productType === "rc_fabriquant"
          ? rcFabAttestationWindow({
              paidAt,
              validFrom: null,
              validUntil: null,
              monthsStep: readRcFabDossierConfig(c.exclusionsJson, c.premium, c.contractNumber).monthsStep,
            }).validUntil
          : c.productType === "decennale"
            ? finValiditeDecennale(paidAt)
            : addYears(paidAt, 1)

  let blockedActivation = false
  let replayed = false
  const paymentWrite = await commitPaymentOrDuplicate(() =>
    prisma.$transaction(async (tx) => {
      await lockContract(tx)
      manualSettlement = await recordAfterManualActivation(tx)
      if (manualSettlement) return
      if (c.productType === "decennale") {
        const [current] = await tx.$queryRaw<{ siret: string | null; status: string }[]>`
          SELECT siret, status FROM "InsuranceContract" WHERE id = ${contractId} FOR NO KEY UPDATE
        `
        const recorded = await tx.contractLifecyclePayment.findUnique({ where: { molliePaymentId } })
        if (recorded?.status === "paid" && recorded.contractId === contractId) {
          replayed = true
          blockedActivation = current?.status !== CONTRACT_STATUS.active
          return
        }
        try {
          await assertDecennaleCompanyCoverage(tx, {
            siren: current?.status === CONTRACT_STATUS.approved ? companySiren(current.siret) : null, exceptId: c.id,
            start: calendarDateInParis(validFrom), end: calendarDateInParis(validUntil),
          })
        } catch (error) {
          if (!(error instanceof DecennaleCompanyConflict)) throw error
          blockedActivation = true
          await tx.contractActionLog.create({ data: {
            contractId, action: "decennale_activation_needs_review",
            details: JSON.stringify({ molliePaymentId, existingReference: error.reference, amount, currentStatus: current?.status }),
          } })
        }
      }
      await tx.contractLifecyclePayment.upsert({
        where: { molliePaymentId, contractId },
        create: {
          contractId,
          molliePaymentId,
          amount,
          status: "paid",
          paidAt,
        },
        update: {
          status: "paid",
          paidAt,
        },
      })

      if (blockedActivation) return
      await tx.insuranceContract.update({
        where: { id: contractId },
        data: {
          status: CONTRACT_STATUS.active,
          paidAt,
          validFrom,
          validUntil,
        },
      })

      await tx.contractActionLog.create({
        data: {
          contractId,
          action: "payment_paid",
          details: JSON.stringify({ molliePaymentId, amount }),
        },
      })
    })
  )
  if (manualSettlement) return manualSettlement
  if (blockedActivation) return { ok: false, error: "DECENNALE_COMPANY_CONFLICT" }
  if (replayed || paymentWrite === "duplicate") {
    const current = await prisma.insuranceContract.findUnique({ where: { id: contractId } })
    if (!current) return { ok: false, error: "NOT_FOUND" }
    await ensurePostPaymentPdfsIfMissing(current.id)
    return { ok: true, contract: current, idempotent: true }
  }

  const fresh = await prisma.insuranceContract.findUniqueOrThrow({ where: { id: contractId } })

  try {
    await generatePostPaymentPdfs(contractId, fresh)
  } catch (e) {
    console.error("[insurance-contract] PDF generation:", e)
    await logContractAction(contractId, "pdf_generation_failed", {
      message: e instanceof Error ? e.message : String(e),
    })
    return { ok: false, error: "PDF_GENERATION_FAILED" }
  }

  return { ok: true, contract: fresh, idempotent: false }
}

/** Référence stable d'un encaissement DO saisi en gestion, distincte d'un paiement Mollie. */
export function manualDoPaymentReference(contractId: string): string {
  return `manual-do-${contractId}`
}

export type ManualDoPaymentResult =
  | {
      ok: true
      contract: InsuranceContract
      idempotent: boolean
      amount: number
      certificateReady?: boolean
    }
  | { ok: false; error: "NOT_FOUND" | "NOT_DO" | "NOT_APPROVED" | "QUOTE_UNSIGNED" | "PDF_GENERATION_FAILED" }

/**
 * Enregistre le règlement d'un contrat dommage ouvrage approuvé sans attendre Mollie.
 * Active le contrat pour 10 ans et délivre l'attestation et la facture.
 */
export async function validateDoPaymentManually(
  contractId: string,
  actorEmail: string
): Promise<ManualDoPaymentResult> {
  const current = await prisma.insuranceContract.findUnique({ where: { id: contractId }, include: { manualActivation: { select: { id: true } } } })
  if (!current) return { ok: false, error: "NOT_FOUND" }
  if (current.productType !== "do") return { ok: false, error: "NOT_DO" }

  const amount = mollieExpectedAmountForInsuranceContract(current.productType, current.premium)
  if (current.status === CONTRACT_STATUS.active && current.paidAt) {
    await ensurePostPaymentPdfsIfMissing(current.id)
    const certificate = await prisma.contractStoredDocument.findFirst({
      where: { contractId: current.id, type: "certificate" },
    })
    return {
      ok: true,
      contract: current,
      idempotent: true,
      amount,
      certificateReady: Boolean(certificate),
    }
  }
  if (current.status !== CONTRACT_STATUS.approved && !(current.status === CONTRACT_STATUS.active && current.manualActivation)) {
    return { ok: false, error: "NOT_APPROVED" }
  }
  if (!doQuotePaymentAllowed(current.productType, current.signedQuoteStorageKey)) {
    return { ok: false, error: "QUOTE_UNSIGNED" }
  }

  const result = await processInsuranceContractPaymentSuccess(
    contractId,
    manualDoPaymentReference(contractId),
    amount
  )
  if (!result.ok) {
    if (result.error === "PDF_GENERATION_FAILED") {
      await ensurePostPaymentPdfsIfMissing(contractId)
      const certificate = await prisma.contractStoredDocument.findFirst({
        where: { contractId, type: "certificate" },
      })
      const paid = await prisma.insuranceContract.findUnique({ where: { id: contractId } })
      if (certificate && paid) {
        await logContractAction(
          contractId,
          "payment_validated_manually",
          { amount, reference: manualDoPaymentReference(contractId) },
          actorEmail
        )
        return { ok: true, contract: paid, idempotent: false, amount }
      }
      await logContractAction(
        contractId,
        "payment_validated_manually",
        { amount, pdf: "failed" },
        actorEmail
      )
      return { ok: false, error: "PDF_GENERATION_FAILED" }
    }
    return { ok: false, error: result.error === "NOT_FOUND" ? "NOT_FOUND" : "NOT_APPROVED" }
  }

  if (!result.idempotent) {
    await logContractAction(
      contractId,
      "payment_validated_manually",
      { amount, reference: manualDoPaymentReference(contractId) },
      actorEmail
    )
  }
  return { ok: true, contract: result.contract, idempotent: result.idempotent, amount }
}

export type ManualRcPaymentResult =
  | {
      ok: true
      contract: InsuranceContract
      idempotent: boolean
      amount: number
      certificateReady: boolean
      kind: ManualRcPaymentKind
    }
  | {
      ok: false
      error:
        | "NOT_FOUND"
        | "NOT_RC"
        | "NOT_PAYABLE"
        | "REFERENCE_REQUIRED"
        | "REFERENCE_AMBIGUOUS"
        | "INVALID_AMOUNT"
    }

/**
 * Enregistre une échéance RC fabriquant reçue sur le compte, sans appel Mollie.
 * Le premier encaissement active le contrat et délivre l'attestation.
 * Chaque échéance suivante allonge la période et réimprime l'attestation.
 */
export async function validateRcFabriquantPaymentManually(
  contractId: string,
  actorEmail: string,
  virementReference: string | null
): Promise<ManualRcPaymentResult> {
  const bankReference = normalizeVirementReference(virementReference)
  const bankKey = manualRcWireReferenceKey(bankReference)
  type Settlement = Exclude<ManualRcPaymentResult, { ok: true }> |
    Omit<Extract<ManualRcPaymentResult, { ok: true }>, "certificateReady">

  const result = await prisma.$transaction<Settlement>(async (tx) => {
    // Verrou commun à tous les pointages manuels du contrat. Les lectures qui suivent
    // voient le paiement ET son journal une fois la transaction précédente validée.
    const [locked] = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM "InsuranceContract" WHERE id = ${contractId} FOR NO KEY UPDATE
    `
    if (!locked) return { ok: false, error: "NOT_FOUND" }
    const current = await tx.insuranceContract.findUniqueOrThrow({
      where: { id: contractId }, include: { manualActivation: { select: { id: true } } },
    })
    if (current.productType !== "rc_fabriquant") return { ok: false, error: "NOT_RC" }

    const payments = await tx.contractLifecyclePayment.findMany({
      where: { contractId },
      orderBy: [{ paidAt: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }, { id: "desc" }],
      select: { molliePaymentId: true, status: true, amount: true },
    })
    const paid = payments.filter((row) => row.status === "paid")
    const replay = (amount: number): Settlement =>
      ({ ok: true, contract: current, idempotent: true, amount, kind: "retry" })

    if (bankKey) {
      const manualPaid = new Map(
        paid.filter((row) => row.molliePaymentId.startsWith("manual-rc-"))
          .map((row) => [row.molliePaymentId, row]),
      )
      const audit = await tx.contractActionLog.findMany({
        where: { contractId, action: "payment_validated_manually" },
        select: { details: true },
      })
      const known = findManualRcWireReplay(bankKey, new Set(manualPaid.keys()), audit)
      if (known.kind === "match") return replay(manualPaid.get(known.paymentId)!.amount)
      if (known.kind === "ambiguous") return { ok: false, error: "REFERENCE_AMBIGUOUS" }
      if (manualPaid.size) {
        // L'ancien journal administrateur ne contient pas l'identifiant du paiement.
        // Un rejeu ancien pouvait y porter un autre libellé : seules les validations
        // non idempotentes constituent un indice de pointage à vérifier.
        const adminAudit = await tx.adminActivityLog.findMany({
          where: { action: "rc_payment_validated_manually", targetType: "insurance_contract", targetId: contractId },
          select: { details: true },
        })
        if (adminAudit.some(({ details }) => {
          const entry = readManualRcWireAudit(details)
          return entry?.idempotent === false && manualRcWireReferenceKey(entry.virementReference) === bankKey
        })) return { ok: false, error: "REFERENCE_AMBIGUOUS" }
      }
    }

    const firstAfterManualActivation = current.status === CONTRACT_STATUS.active && Boolean(current.manualActivation) && !current.paidAt
    const kind = firstAfterManualActivation ? "first" : manualRcPaymentKind(current)
    if (!kind) return { ok: false, error: "NOT_PAYABLE" }

    // La requête sans référence sert uniquement à régénérer les pièces, jamais à pointer.
    if (!bankKey) return kind === "next" && paid[0] ? replay(paid[0].amount) : { ok: false, error: "REFERENCE_REQUIRED" }

    const amount = mollieExpectedAmountForInsuranceContract(current.productType, current.premium)
    if (!Number.isFinite(amount) || amount <= 0) return { ok: false, error: "INVALID_AMOUNT" }
    const reference = nextManualRcPaymentReference(contractId, paid.length, payments.map((row) => row.molliePaymentId))
    const paidAt = new Date()
    const coverage = firstAfterManualActivation ? { validFrom: current.validFrom, validUntil: current.validUntil } : rcFabAttestationWindow({
      paidAt,
      validFrom: kind === "first" ? null : current.validFrom,
      validUntil: kind === "first" ? null : current.validUntil,
      monthsStep: readRcFabDossierConfig(current.exclusionsJson, current.premium, current.contractNumber).monthsStep,
    })
    await tx.contractLifecyclePayment.create({
      data: { contractId, molliePaymentId: reference, amount, status: "paid", paidAt },
    })
    const contract = await tx.insuranceContract.update({
      where: { id: contractId },
      data: { status: CONTRACT_STATUS.active, paidAt, ...coverage },
    })
    await tx.contractActionLog.create({
      data: {
        contractId,
        action: kind === "first" ? "payment_paid" : "installment_paid",
        details: JSON.stringify({ molliePaymentId: reference, amount, productType: current.productType, validUntil: coverage.validUntil }),
      },
    })
    await tx.contractActionLog.create({
      data: {
        contractId,
        action: "payment_validated_manually",
        details: JSON.stringify({ productType: current.productType, amount, reference, virementReference: bankReference, kind }),
        actorEmail,
      },
    })
    return { ok: true, contract, idempotent: false, amount, kind }
  }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted })

  if (!result.ok) return result
  // Les PDF ne font pas partie de la transaction financière. Un échec ne permet pas
  // de repointer le même virement et un rejeu peut recréer les pièces manquantes.
  try {
    if (result.idempotent) {
      await ensurePostPaymentPdfsIfMissing(contractId)
    } else {
      const fresh = await prisma.insuranceContract.findUniqueOrThrow({ where: { id: contractId } })
      await generatePostPaymentPdfs(contractId, fresh)
    }
    const certificate = await prisma.contractStoredDocument.findUnique({
      where: { contractId_type: { contractId, type: "certificate" } },
      select: { id: true },
    })
    return { ...result, certificateReady: Boolean(certificate) }
  } catch (error) {
    console.error("[insurance-contract] PDF virement RC:", error)
    if (!result.idempotent) {
      await logContractAction(contractId, "pdf_generation_failed", {
        context: "rc_fabriquant_manual",
        message: error instanceof Error ? error.message : String(error),
      }).catch((auditError) => console.error("[insurance-contract] journal PDF virement RC:", auditError))
    }
    return { ...result, certificateReady: false }
  }
}

/**
 * Contrôle que les PDF se génèrent (modèles OK). Ne met pas à jour `ContractStoredDocument`
 * ni les fichiers distants — pour un vrai rafraîchissement stocké, compléter avec la même
 * logique que `generatePostPaymentPdfs` / devis–CP.
 */
export async function regenerateContractPdfs(contractId: string, actorEmail: string) {
  const c = await prisma.insuranceContract.findUnique({
    where: { id: contractId },
    include: { manualActivation: manualCoverageSelect.manualActivation },
  })
  if (!c) throw new Error("NOT_FOUND")
  const ready = await prepareDoContractForPdf(c)
  for (const t of ["quote", "policy", "certificate", "invoice", "schedule"] as const) {
    try {
      await renderContractPdf(ready, t)
    } catch {
      /* cert / invoice / échéancier selon statut ou produit */
    }
  }
  await logContractAction(contractId, "pdfs_regenerated", {}, actorEmail)
}
