import { NextResponse } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import {
  isDecennaleContractData,
  isDecennalePendingSignatureData,
} from "@/lib/decennale-contract-data"
import {
  hasCurrentDecennaleFirstPayment,
  isSepaSubscriptionForCurrentDecennale,
} from "@/lib/decennale-payment-progress"
import { decennaleCanStartFollowingDebit, sepaMandateIsUsable } from "@/lib/sepa-schedule"
import { isDecennaleAttestationType } from "@/lib/decennale-impaye"
import { prisma } from "@/lib/prisma"
import { quoteStillValidSince } from "@/lib/quote-validity"

type PendingContractData = {
  customUploadedDevisFlow?: unknown
  afterSignNextPath?: unknown
}

function asTrimmedString(value: unknown): string | null {
  if (typeof value !== "string") return null
  const normalized = value.trim()
  return normalized.length > 0 ? normalized : null
}

function normalizeInternalPath(path: string | null | undefined, fallback: string): string {
  const normalized = path?.trim() || ""
  if (!normalized.startsWith("/") || normalized.startsWith("//")) return fallback
  return normalized.slice(0, 512)
}

function parseJsonObject(raw: string | null | undefined): Record<string, unknown> {
  if (!raw) return {}
  try {
    const parsed = JSON.parse(raw)
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>
    }
    return {}
  } catch {
    return {}
  }
}

type AutonomyAction = {
  id: string
  title: string
  description: string
  href: string
  priority: "high" | "medium" | "low"
}

export async function GET() {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Non authentifié" }, { status: 401 })
    }

    const userId = session.user.id
    const [
      pendingRows,
      latestDecennaleContractRows,
      activeDecennaleContract,
      paidPayments,
      sepa,
      approvedUnpaidContracts,
      decennaleApprovedUnpaid,
      docs,
    ] =
      await Promise.all([
        prisma.pendingSignature.findMany({
          where: { userId, createdAt: { gt: quoteStillValidSince() } },
          orderBy: { createdAt: "desc" },
          take: 20,
          select: {
            signatureRequestId: true,
            contractData: true,
          },
        }),
        prisma.document.findMany({
          where: { userId, type: "contrat" },
          orderBy: { createdAt: "desc" },
          take: 20,
          select: { id: true, numero: true, data: true, createdAt: true },
        }),
        prisma.insuranceContract.findFirst({
          where: {
            userId,
            productType: "decennale",
            status: "active",
            paidAt: { not: null },
            insurerValidatedAt: { not: null },
          },
          orderBy: { updatedAt: "desc" },
          select: { id: true },
        }),
        prisma.payment.findMany({
          where: { userId, status: "paid" },
          select: { metadata: true, createdAt: true },
          orderBy: { createdAt: "desc" },
          take: 100,
        }),
        prisma.sepaSubscription.findUnique({
          where: { userId },
          select: {
            status: true,
            nextSepaDue: true,
            trimestresSepaPayes: true,
            lastError: true,
            createdAt: true,
            firstTrimesterPaidAt: true,
            mollieMandateId: true,
          },
        }),
        prisma.insuranceContract.count({
          where: { userId, status: "approved", paidAt: null },
        }),
        prisma.insuranceContract.count({
          where: { userId, productType: "decennale", status: "approved", paidAt: null },
        }),
        prisma.document.findMany({
          where: { userId },
          select: { type: true, status: true },
          take: 500,
          orderBy: { createdAt: "desc" },
        }),
      ])

    const latestDecennaleContract = latestDecennaleContractRows.find((row) => isDecennaleContractData(row.data)) ?? null

    const pendingDecennale = pendingRows
      .map((row) => {
        if (!isDecennalePendingSignatureData(row.contractData)) return null
        const parsed = parseJsonObject(row.contractData) as PendingContractData
        const customUploadedDevisFlow = parsed.customUploadedDevisFlow === true
        if (customUploadedDevisFlow) return null
        const nextPath = normalizeInternalPath(asTrimmedString(parsed.afterSignNextPath), "/mandat-sepa")
        return {
          signatureRequestId: row.signatureRequestId,
          signatureLink: `/sign/${row.signatureRequestId}?next=${encodeURIComponent(nextPath)}`,
        }
      })
      .filter((row): row is { signatureRequestId: string; signatureLink: string } => Boolean(row))

    const decennaleFirstPaymentLogged = paidPayments.some((payment) => {
      const m = parseJsonObject(payment.metadata)
      return (
        m.premierPaiementCarte === true ||
        m.premierPaiementCarte === "true" ||
        m.type === "decennale_premier_trimestre"
      )
    })

    const suspendedDecennaleAttestationsCount = docs.filter(
      (doc) => isDecennaleAttestationType(doc.type) && doc.status === "suspendu"
    ).length
    const validLegacyDecennaleAttestation = docs.some(
      (doc) => isDecennaleAttestationType(doc.type) && doc.status !== "suspendu"
    )
    const decennaleCertificateAvailable = Boolean(activeDecennaleContract || validLegacyDecennaleAttestation)
    const currentContract = latestDecennaleContract
      ? { numero: latestDecennaleContract.numero, createdAt: latestDecennaleContract.createdAt }
      : null
    const decennaleFirstPaymentDone = currentContract
      ? hasCurrentDecennaleFirstPayment(paidPayments, currentContract) ||
        isSepaSubscriptionForCurrentDecennale(sepa, currentContract)
      : Boolean(activeDecennaleContract || decennaleFirstPaymentLogged)

    const hasDecennaleContract = Boolean(
      latestDecennaleContract || activeDecennaleContract || decennaleApprovedUnpaid > 0
    )
    const actions: AutonomyAction[] = []
    const advisories: string[] = []

    if (pendingDecennale.length > 0) {
      actions.push({
        id: "resume-signature-decennale",
        title: "Finaliser votre signature électronique",
        description:
          "Votre devis/contrat décennale attend votre signature. Cette étape débloque le mandat SEPA puis le paiement.",
        href: pendingDecennale[0].signatureLink,
        priority: "high",
      })
    }

    const mandatePresent = sepaMandateIsUsable(sepa?.mollieMandateId, sepa?.lastError)
    const sepaMandateRequired = decennaleCanStartFollowingDebit({
      hasContract: hasDecennaleContract,
      pendingSignature: pendingDecennale.length > 0,
      mandatePresent,
      firstPaymentDone: decennaleFirstPaymentDone,
      certificateAvailable: decennaleCertificateAvailable,
      contractCreatedAt: latestDecennaleContract?.createdAt ?? null,
      now: new Date(),
    })

    if (hasDecennaleContract && !decennaleFirstPaymentDone && pendingDecennale.length === 0 && !sepaMandateRequired) {
      actions.push({
        id: "continue-sepa-and-payment",
        title: "Continuer le parcours mandat SEPA + paiement",
        description:
          "Votre contrat est signé. Renseignez votre mandat SEPA puis lancez le premier paiement pour activer le dossier.",
        href: "/mandat-sepa",
        priority: "high",
      })
    }

    if (sepaMandateRequired) {
      actions.push({
        id: "open-sepa-mandate",
        title: "Activer les prélèvements suivants",
        description: "Enregistrez l’IBAN. Mollie prélève chaque échéance arrivée à date.",
        href: "#mandat-prelevement",
        priority: "high",
      })
    }

    if (suspendedDecennaleAttestationsCount > 0) {
      actions.push({
        id: "regularize-suspended-attestation",
        title: "Régulariser vos attestations suspendues",
        description:
          "Des attestations décennale sont suspendues pour impayé. Vous pouvez les régulariser immédiatement en ligne.",
        href: "/espace-client/regularisation",
        priority: "high",
      })
    }

    if (approvedUnpaidContracts > 0) {
      actions.push({
        id: "pay-approved-contracts",
        title: "Payer vos contrats plateforme approuvés",
        description:
          "Un ou plusieurs contrats sont approuvés mais encore impayés. Utilisez les boutons de paiement dans la section contrats.",
        href: "#contrats-plateforme",
        priority: "medium",
      })
    }

    if (sepaMandateRequired) {
      advisories.push(
        "Les prélèvements suivants ne partent pas encore. Enregistrez l’IBAN du mandat : Mollie reçoit alors chaque échéance arrivée à date."
      )
    } else if (decennaleFirstPaymentDone && sepa?.status === "failed") {
      advisories.push("Le dernier prélèvement n’a pas abouti. Le passage quotidien réessaie le mandat Mollie.")
    }
    if (decennaleFirstPaymentDone && !decennaleCertificateAvailable) {
      advisories.push(
        "Votre paiement est enregistré. L’attestation sera disponible après contrôle du dossier et acceptation du risque."
      )
    }

    if (actions.length === 0) {
      actions.push({
        id: "autonomy-ok",
        title: "Aucune action urgente",
        description:
          "Votre dossier est à jour. Vous pouvez télécharger vos documents, gérer votre profil et lancer de nouveaux devis en autonomie.",
        href: "/espace-client",
        priority: "low",
      })
    }

    return NextResponse.json({
      pendingSignaturesTotal: pendingRows.length,
      pendingSignaturesDecennale: pendingDecennale.length,
      hasDecennaleContract,
      firstDecennalePaymentDone: decennaleFirstPaymentDone,
      decennaleCertificateAvailable,
      approvedUnpaidContractsCount: approvedUnpaidContracts,
      suspendedAttestationsCount: suspendedDecennaleAttestationsCount,
      sepaMandateRequired,
      sepaSubscription: sepa
        ? {
            status: sepa.status,
            nextSepaDue: sepa.nextSepaDue?.toISOString() ?? null,
            trimestresSepaPayes: sepa.trimestresSepaPayes,
            lastError: sepa.lastError ?? null,
            mandatePresent,
          }
        : null,
      advisories,
      actions,
    })
  } catch (error) {
    console.error("Erreur autonomy-status client:", error)
    return NextResponse.json({ error: "Erreur lors de la récupération du statut d'autonomie" }, { status: 500 })
  }
}
