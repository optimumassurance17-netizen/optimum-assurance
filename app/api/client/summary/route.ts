import { NextResponse } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { prisma } from "@/lib/prisma"
import { isDecennaleAttestationType } from "@/lib/decennale-impaye"
import { collapseSettledCardLinkPayments } from "@/lib/client-echeances"
import { LOCAL_SIGNED_DOCUMENT_TYPE } from "@/lib/esign/local-signature-fallback"
import { REPLACED_DECENNALE_QUOTE_STATUS } from "@/lib/decennale-quote-replacement-rules"
import { clientPlatformDocumentTypes } from "@/lib/client-platform-documents"
import { manualCertificateSelect, manualCoverageSelect } from "@/lib/manual-contract-activation-presentation"
import { isManualDocumentCoverageInForce } from "@/lib/manual-contract-activation-policy"

export async function GET() {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Non authentifié" }, { status: 401 })
    }


    const [
      documents,
      payments,
      contractPayments,
      platformContracts,
    ] = await Promise.all([
      prisma.document.findMany({
        where: {
          userId: session.user.id,
          type: { not: LOCAL_SIGNED_DOCUMENT_TYPE },
          NOT: { type: "devis", status: REPLACED_DECENNALE_QUOTE_STATUS },
        },
        select: { type: true, status: true, manualCertificate: manualCertificateSelect },
        orderBy: { createdAt: "desc" },
      }),
      prisma.payment.findMany({
        where: { userId: session.user.id },
        select: { amount: true, status: true, paidAt: true, metadata: true, molliePaymentId: true },
        orderBy: { createdAt: "desc" },
      }),
      prisma.contractLifecyclePayment.findMany({
        where: {
          contract: { userId: session.user.id },
        },
        select: { amount: true, status: true, paidAt: true, createdAt: true },
        orderBy: { createdAt: "desc" },
      }),
      prisma.insuranceContract.findMany({
        where: { userId: session.user.id },
        select: {
          productType: true,
          status: true,
          paidAt: true,
          ...manualCoverageSelect,
          storedDocuments: { select: { type: true } },
        },
      }),
    ])

    const now = new Date()
    const visibleDocuments = documents.filter((doc) =>
      !doc.manualCertificate || isManualDocumentCoverageInForce(doc.manualCertificate, doc.status, now))
    const attestations = visibleDocuments.filter(
      (d) =>
        d.type === "attestation" ||
        d.type === "attestation_do" ||
        d.type === "attestation_nominative"
    )
    /** Impayé / régularisation : uniquement attestations décennale (le DO est payé avant délivrance). */
    const suspendedCount = documents.filter(
      (d) => isDecennaleAttestationType(d.type) && d.status === "suspendu"
    ).length
    const visiblePayments = collapseSettledCardLinkPayments(payments)
    const allPayments = [
      ...visiblePayments.map((payment) => ({
        amount: payment.amount,
        status: payment.status,
        paidAt: payment.paidAt,
        createdAt: payment.paidAt ?? null,
      })),
      ...contractPayments.map((payment) => ({
        amount: payment.amount,
        status: payment.status,
        paidAt: payment.paidAt,
        createdAt: payment.createdAt,
      })),
    ]
    const paidRows = allPayments.filter((payment) => payment.status === "paid")
    const paidTotal = paidRows.reduce((acc, payment) => acc + payment.amount, 0)
    const lastPayment =
      paidRows
        .slice()
        .sort((a, b) => {
          const aTime = new Date(a.paidAt ?? a.createdAt ?? 0).getTime()
          const bTime = new Date(b.paidAt ?? b.createdAt ?? 0).getTime()
          return bTime - aTime
        })[0] ?? null
    let generatedDocumentsCount = 0
    let activeContractsWithCertificate = 0
    for (const contract of platformContracts) {
      if (contract.manualActivation) {
        const types = clientPlatformDocumentTypes(contract, now)
        generatedDocumentsCount += types.length
        if (types.includes("certificate")) activeContractsWithCertificate++
      } else {
        const existing = new Set(contract.storedDocuments.map((doc) => doc.type))
        generatedDocumentsCount += existing.size
        if (contract.status === "active" && existing.has("certificate")) activeContractsWithCertificate++
        if (contract.productType === "do") {
          generatedDocumentsCount += ["quote", "policy", "certificate", "invoice"].filter((type) => !existing.has(type)).length
        }
      }
    }

    return NextResponse.json({
      documentsCount: visibleDocuments.length + generatedDocumentsCount,
      attestationsCount: attestations.length + activeContractsWithCertificate,
      suspendedCount,
      paymentsCount: visiblePayments.length + contractPayments.length,
      paidTotal,
      lastPayment,
    })
  } catch (error) {
    console.error("Erreur summary client:", error)
    return NextResponse.json(
      { error: "Erreur lors de la récupération" },
      { status: 500 }
    )
  }
}
