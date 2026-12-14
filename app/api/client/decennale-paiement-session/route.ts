import { NextResponse } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import {
  hasCurrentDecennaleFirstPayment,
  isSepaSubscriptionForCurrentDecennale,
} from "@/lib/decennale-payment-progress"
import { loadContratExcerpts, loadSignedContratPaymentData } from "@/lib/client-dossier-excerpt"
import { readSignedDecennalePaymentTerms } from "@/lib/decennale-paid-attestation"
import { parseJsonObject } from "@/lib/decennale-contract-data"
import { selectDecennaleForPayment } from "@/lib/decennale-company-contracts"
import { prisma } from "@/lib/prisma"
import { buildSignatureSessionFromContrat } from "@/lib/decennale-session-from-contrat"
import { hasManualDecennaleOpening } from "@/lib/manual-activation-sepa"

/**
 * Indique si le client connecté peut poursuivre mandat SEPA + 1er paiement CB (décennale)
 * sans sessionStorage (ex. lien de signature envoyé depuis la gestion).
 */
export async function GET() {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Non authentifié" }, { status: 401 })
    }

    const userId = session.user.id

    const contrats = await loadContratExcerpts(userId)
    const { contract: contrat, ambiguous } = selectDecennaleForPayment(contrats)
    if (!contrat) {
      return NextResponse.json({ available: false, reason: ambiguous ? "contrats_a_verifier" : "pas_de_contrat_decennale" })
    }
    if (await hasManualDecennaleOpening(userId, contrat.numero)) {
      return NextResponse.json({ available: false, reason: "contrat_active_en_gestion" })
    }

    const contratData = parseJsonObject(contrat.data)
    if (Object.keys(contratData).length === 0 && contrat.data?.trim()) {
      return NextResponse.json({ available: false, reason: "donnees_invalides" })
    }

    const [payments, sepa] = await Promise.all([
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
          createdAt: true,
          firstTrimesterPaidAt: true,
        },
      }),
    ])

    const currentContract = {
      numero: contrat.numero,
      createdAt: contrat.createdAt,
    }
    const aPayePremierTrimestre =
      hasCurrentDecennaleFirstPayment(payments, currentContract) ||
      isSepaSubscriptionForCurrentDecennale(sepa, currentContract)
    if (aPayePremierTrimestre) {
      return NextResponse.json({ available: false, reason: "deja_paye" })
    }

    const signedContract = await loadSignedContratPaymentData(userId, contrat.numero)
    if (!signedContract || !readSignedDecennalePaymentTerms(signedContract.data)) {
      return NextResponse.json({ available: false, reason: "signature_indisponible" })
    }

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        email: true,
        raisonSociale: true,
        siret: true,
        adresse: true,
        codePostal: true,
        ville: true,
        telephone: true,
      },
    })
    if (!user) {
      return NextResponse.json({ available: false, reason: "utilisateur_introuvable" })
    }

    const signaturePayload = buildSignatureSessionFromContrat(contratData, contrat.numero, user)

    return NextResponse.json({
      available: true,
      signaturePayload,
      contratNumero: contrat.numero,
    })
  } catch (e) {
    console.error("[decennale-paiement-session]", e)
    return NextResponse.json({ error: "Erreur serveur" }, { status: 500 })
  }
}
