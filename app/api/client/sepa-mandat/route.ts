import { NextRequest, NextResponse } from "next/server"
import { getServerSession } from "next-auth"
import { createMollieClient } from "@mollie/api-client"
import { authOptions } from "@/lib/auth"
import { installmentFromPaymentMetadata } from "@/lib/client-echeances"
import { loadContratExcerpts, loadPendingSignatureExcerpts } from "@/lib/client-dossier-excerpt"
import { isDecennaleContractData, isDecennalePendingSignatureData, parseJsonObject } from "@/lib/decennale-contract-data"
import { isDecennaleAttestationType } from "@/lib/decennale-impaye"
import { hasCurrentDecennaleFirstPayment } from "@/lib/decennale-payment-progress"
import { getIbanValidationMessage, normalizeIban } from "@/lib/iban"
import { hasManualDecennaleOpening } from "@/lib/manual-activation-sepa"
import { registerDecennaleSepaMandate } from "@/lib/mollie-sepa"
import { prisma } from "@/lib/prisma"
import { decennaleCanStartFollowingDebit, nextInstallmentToCollect, sepaMandateIsUsable } from "@/lib/sepa-schedule"

function positiveNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) return value
  if (typeof value === "string") {
    const parsed = Number(value.replace(",", ".").trim())
    if (Number.isFinite(parsed) && parsed > 0) return parsed
  }
  return null
}

/** Enregistre l'IBAN d'un contrat déjà en cours et programme le prochain prélèvement Mollie. */
export async function POST(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Non authentifié" }, { status: 401 })
    }

    const body = (await request.json().catch(() => null)) as {
      iban?: unknown
      titulaireCompte?: unknown
      accepteMandat?: unknown
    } | null
    const iban = normalizeIban(typeof body?.iban === "string" ? body.iban : "")
    const ibanError = getIbanValidationMessage(iban)
    if (ibanError) return NextResponse.json({ error: ibanError }, { status: 400 })
    const titulaire = typeof body?.titulaireCompte === "string" ? body.titulaireCompte.trim() : ""
    if (!titulaire || titulaire.length > 128) {
      return NextResponse.json({ error: "Le titulaire du compte est requis (128 caractères maximum)." }, { status: 400 })
    }
    if (body?.accepteMandat !== true) {
      return NextResponse.json({ error: "Vous devez accepter le mandat SEPA" }, { status: 400 })
    }

    const apiKey = process.env.MOLLIE_API_KEY?.trim()
    if (!apiKey) {
      return NextResponse.json({ error: "Le prélèvement Mollie n'est pas configuré." }, { status: 503 })
    }

    const userId = session.user.id
    const [user, contrats, payments, sepa, attestations, pendingSignatures] = await Promise.all([
      prisma.user.findUnique({
        where: { id: userId },
        select: { email: true, raisonSociale: true },
      }),
      loadContratExcerpts(userId),
      prisma.payment.findMany({
        where: { userId, status: "paid" },
        select: { metadata: true, paidAt: true, createdAt: true },
        orderBy: { createdAt: "desc" },
        take: 100,
      }),
      prisma.sepaSubscription.findUnique({
        where: { userId },
        select: {
          mollieMandateId: true,
          trimestresSepaPayes: true,
          periodicite: true,
          firstTrimesterPaidAt: true,
          lastError: true,
          status: true,
        },
      }),
      prisma.document.findMany({
        where: { userId, type: { in: ["attestation", "attestation_nominative"] }, status: { not: "suspendu" } },
        select: { type: true },
        take: 20,
      }),
      loadPendingSignatureExcerpts(userId),
    ])
    if (!user?.email) {
      return NextResponse.json({ error: "Compte introuvable" }, { status: 404 })
    }

    const contrat = contrats.find((row) => row.status !== "resilie" && isDecennaleContractData(row.data))
    if (!contrat) {
      return NextResponse.json({ error: "Aucun contrat décennale en cours." }, { status: 409 })
    }
    if (await hasManualDecennaleOpening(userId, contrat.numero)) {
      return NextResponse.json({ error: "Ce contrat peut signer un mandat indépendant depuis l’espace client, sans programmer de prélèvement." }, { status: 409 })
    }
    const currentContract = { numero: contrat.numero, createdAt: contrat.createdAt }
    const firstPaymentDone = hasCurrentDecennaleFirstPayment(payments, currentContract)
    const certificateAvailable = attestations.some((row) => isDecennaleAttestationType(row.type))
    const allowed = decennaleCanStartFollowingDebit({
      hasContract: true,
      pendingSignature: pendingSignatures.some((row) => isDecennalePendingSignatureData(row.contractData)),
      mandatePresent: sepaMandateIsUsable(sepa?.mollieMandateId, sepa?.lastError, sepa?.status),
      firstPaymentDone,
      certificateAvailable,
      contractCreatedAt: contrat.createdAt,
      now: new Date(),
    })
    if (!allowed) {
      return NextResponse.json(
        { error: sepaMandateIsUsable(sepa?.mollieMandateId, sepa?.lastError, sepa?.status)
          ? "Un mandat SEPA est déjà enregistré pour ce dossier."
          : "La première échéance se règle par carte avant les prélèvements suivants." },
        { status: 409 }
      )
    }

    const data = parseJsonObject(contrat.data)
    let prime = positiveNumber(data.primeAnnuelle)
    if (!prime) {
      const insurance = await prisma.insuranceContract.findFirst({
        where: { userId, productType: "decennale", premium: { gt: 0 } },
        orderBy: { createdAt: "desc" },
        select: { premium: true },
      })
      prime = insurance?.premium ?? null
    }
    if (!prime) {
      return NextResponse.json({ error: "Prime annuelle introuvable sur le contrat." }, { status: 409 })
    }

    const explicitPaid = payments.flatMap((payment) => {
      const installment = installmentFromPaymentMetadata(payment.metadata)
      return installment ? [installment] : []
    })
    const firstPaidAt =
      payments.find((payment) => installmentFromPaymentMetadata(payment.metadata) === 1)?.paidAt ??
      sepa?.firstTrimesterPaidAt ??
      contrat.createdAt

    const nextInstallmentNumber = nextInstallmentToCollect({
      openingSettled: true,
      sepaPaidCount: sepa?.trimestresSepaPayes ?? 0,
      explicitPaid,
    })
    const result = await registerDecennaleSepaMandate(createMollieClient({ apiKey }), {
      userId,
      email: user.email,
      raisonSociale: user.raisonSociale?.trim() || titulaire,
      iban,
      titulaireCompte: titulaire,
      primeAnnuelle: prime,
      periodicite: sepa?.periodicite ?? (typeof data.periodicitePrelevement === "string" ? data.periodicitePrelevement : null),
      anchor: firstPaidAt,
      nextInstallmentNumber,
      sepaPaidCount: Math.max(0, nextInstallmentNumber - 2),
      firstInstallmentPaidAt: firstPaidAt,
    })
    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: result.status ?? 502 })
    }

    return NextResponse.json({ ok: true, nextSepaDue: result.nextSepaDue, status: result.status })
  } catch (error) {
    console.error("[sepa-mandat]", error)
    return NextResponse.json({ error: "Impossible d'enregistrer le mandat." }, { status: 500 })
  }
}
