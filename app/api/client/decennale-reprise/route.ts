import { NextResponse } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { loadContratExcerpts, loadPendingSignatureExcerpts, loadSignedContratPaymentData } from "@/lib/client-dossier-excerpt"
import { decideDecennaleReprise } from "@/lib/decennale-reprise"
import { readSignedDecennalePaymentTerms } from "@/lib/decennale-paid-attestation"
import { isDecennaleContractData, isDecennalePendingSignatureData, parseJsonObject } from "@/lib/decennale-contract-data"
import { selectDecennaleForPayment } from "@/lib/decennale-company-contracts"
import {
  hasCurrentDecennaleFirstPayment,
  isSepaSubscriptionForCurrentDecennale,
} from "@/lib/decennale-payment-progress"
import { resolveSignPreview } from "@/lib/esign/resolve-sign-preview"
import { prisma } from "@/lib/prisma"
import { quoteStillValidSince } from "@/lib/quote-validity"
import { hasManualDecennaleOpening } from "@/lib/manual-activation-sepa"

function asTrimmedString(value: unknown): string | null {
  if (typeof value !== "string") return null
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

function normalizeInternalPath(path: string | null | undefined, fallback: string): string {
  const trimmed = path?.trim() || ""
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return fallback
  return trimmed.slice(0, 512)
}

function signatureHref(row: { signatureRequestId: string; contractData: string }): string {
  const parsed = parseJsonObject(row.contractData)
  const nextPath = normalizeInternalPath(asTrimmedString(parsed.afterSignNextPath), "/mandat-sepa")
  return `/sign/${row.signatureRequestId}?next=${encodeURIComponent(nextPath)}`
}

export async function GET() {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Non authentifié" }, { status: 401 })
    }

    const userId = session.user.id
    const email = session.user.email?.trim().toLowerCase() || ""
    const [pendingRows, contrats, payments, sepa, user, doContract, drafts] = await Promise.all([
      loadPendingSignatureExcerpts(userId, { since: quoteStillValidSince() }),
      loadContratExcerpts(userId),
      prisma.payment.findMany({
        where: { userId, status: "paid" },
        select: { metadata: true, createdAt: true },
        orderBy: { createdAt: "desc" },
        take: 100,
      }),
      prisma.sepaSubscription.findUnique({
        where: { userId },
        select: { status: true, createdAt: true, firstTrimesterPaidAt: true },
      }),
      prisma.user.findUnique({
        where: { id: userId },
        select: { email: true, doInitialQuestionnaireJson: true },
      }),
      prisma.insuranceContract.findFirst({
        where: { userId, productType: "do" },
        select: { id: true },
      }),
      email
        ? prisma.devisDraft.findFirst({
            where: { email, produit: "decennale", expiresAt: { gte: new Date() } },
            orderBy: { createdAt: "desc" },
            select: { token: true },
          })
        : Promise.resolve(null),
    ])

    const { contract: contrat, ambiguous } = selectDecennaleForPayment(contrats)
    if (ambiguous) {
      return NextResponse.json({ step: "espace", href: "/espace-client", reason: "contrats_a_verifier" })
    }

    let pendingSignatureHref: string | null = null
    for (const row of pendingRows) {
      if (!isDecennalePendingSignatureData(row.contractData)) continue
      // L'extrait ne contient pas le PDF : réutiliser le contrôle de la page de signature.
      if ((await resolveSignPreview(row.signatureRequestId)).kind === "local") {
        pendingSignatureHref = signatureHref(row)
        break
      }
    }
    if (!pendingSignatureHref && contrat && await hasManualDecennaleOpening(userId, contrat.numero)) {
      return NextResponse.json({ step: "espace", href: "/espace-client", reason: "contrat_active_en_gestion" })
    }

    // Un ancien dossier reste consultable, mais ne peut pas ouvrir le mandat.
    const visibleContract = contrat ?? contrats.find((row) => isDecennaleContractData(row.data))
    const contratData = visibleContract ? parseJsonObject(visibleContract.data) : {}
    const contractDataUsable = Boolean(visibleContract && Object.keys(contratData).length > 0)
    const firstPaymentDone = contrat
      ? hasCurrentDecennaleFirstPayment(payments, { numero: contrat.numero, createdAt: contrat.createdAt }) ||
        isSepaSubscriptionForCurrentDecennale(sepa, { numero: contrat.numero, createdAt: contrat.createdAt })
      : false
    // Même preuve que le premier paiement, sans relire le PDF signé.
    const signedContract = contrat && contractDataUsable && !pendingSignatureHref && !firstPaymentDone
      ? await loadSignedContratPaymentData(userId, contrat.numero)
      : null

    const decision = decideDecennaleReprise({
      pendingSignatureHref,
      hasContract: Boolean(visibleContract),
      contractDataUsable,
      contractReadyForMandate: Boolean(signedContract && readSignedDecennalePaymentTerms(signedContract.data)),
      firstPaymentDone,
      draftResumeHref: drafts?.token ? `/devis/resume/${drafts.token}` : null,
      hasDoJourney: Boolean(user?.doInitialQuestionnaireJson?.trim() || doContract),
    })

    return NextResponse.json(decision)
  } catch (error) {
    console.error("[client/decennale-reprise]", error)
    return NextResponse.json({ error: "Erreur serveur" }, { status: 500 })
  }
}
