import { NextResponse } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { prisma } from "@/lib/prisma"
import { isDecennaleAttestationType } from "@/lib/decennale-impaye"
import { collapseSettledCardLinkPayments } from "@/lib/client-echeances"
import { LOCAL_SIGNED_DOCUMENT_TYPE } from "@/lib/esign/local-signature-fallback"
import { REPLACED_DECENNALE_QUOTE_STATUS } from "@/lib/decennale-quote-replacement-rules"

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
      activeContractsWithCertificate,
      generatedDocumentsCount,
      doContractsForVirtualDocs,
    ] = await Promise.all([
      prisma.document.findMany({
        where: {
          userId: session.user.id,
          type: { not: LOCAL_SIGNED_DOCUMENT_TYPE },
          NOT: { type: "devis", status: REPLACED_DECENNALE_QUOTE_STATUS },
        },
        select: { type: true, status: true },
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
      prisma.insuranceContract.count({
        where: {
          userId: session.user.id,
          status: "active",
          storedDocuments: {
            some: { type: "certificate" },
          },
        },
      }),
      prisma.contractStoredDocument.count({
        where: {
          contract: { userId: session.user.id },
        },
      }),
      prisma.insuranceContract.findMany({
        where: {
          userId: session.user.id,
          productType: "do",
        },
        select: {
          storedDocuments: { select: { type: true } },
        },
      }),
    ])

    const attestations = documents.filter(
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
    const virtualGeneratedDocsCount = doContractsForVirtualDocs.reduce((total, contract) => {
      const existing = new Set(contract.storedDocuments.map((doc) => doc.type))
      return total + ["quote", "policy", "certificate", "invoice"].filter((type) => !existing.has(type)).length
    }, 0)

    return NextResponse.json({
      documentsCount: documents.length + generatedDocumentsCount + virtualGeneratedDocsCount,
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
