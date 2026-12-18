import { NextResponse } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { loadContratExcerpts } from "@/lib/client-dossier-excerpt"
import { clientDocumentTypeForStoredPdf } from "@/lib/contract-client-documents"
import { isDecennaleContractData } from "@/lib/decennale-contract-data"
import { insuranceContractScheduleDownloadable } from "@/lib/insurance-product"
import { prisma } from "@/lib/prisma"
import { LOCAL_SIGNED_DOCUMENT_TYPE } from "@/lib/esign/local-signature-fallback"
import { sortBySubscriptionOrder } from "@/lib/subscription-order"
import { REPLACED_DECENNALE_QUOTE_STATUS } from "@/lib/decennale-quote-replacement-rules"
import { canIssueRcFabCertificate } from "@/lib/insurance-contract-status"
import { annualCertificateDownloadPath, annualCertificateVersionSelect, annualRenewalVerificationStatus } from "@/lib/annual-certificate-service"

export async function GET() {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Non authentifié" }, { status: 401 })
    }


    const [documents, contrats, contracts, annualVersions] = await Promise.all([
      prisma.document.findMany({
        where: {
          userId: session.user.id,
          type: { not: LOCAL_SIGNED_DOCUMENT_TYPE },
          NOT: { type: "devis", status: REPLACED_DECENNALE_QUOTE_STATUS },
        },
        select: { id: true, type: true, numero: true, status: true, createdAt: true },
        orderBy: { createdAt: "desc" },
      }),
      loadContratExcerpts(session.user.id, 50),
      prisma.insuranceContract.findMany({
        where: { userId: session.user.id },
        select: {
          id: true,
          contractNumber: true,
          productType: true,
          status: true,
          createdAt: true,
          paidAt: true,
          insurerValidatedAt: true,
          storedDocuments: {
            select: { id: true, type: true, url: true, createdAt: true },
            orderBy: { createdAt: "desc" },
          },
        },
        orderBy: { createdAt: "desc" },
        take: 100,
      }),
      prisma.decennaleAnnualVersion.findMany({
        where: { edition: { document: { userId: session.user.id } }, publishedAt: { not: null }, supersededAt: null },
        orderBy: { issuedAt: "desc" },
        select: annualCertificateVersionSelect,
      }).catch((error: unknown) => {
        if (error && typeof error === "object" && "code" in error && ["P2021", "P2022"].includes(String(error.code))) return []
        throw error
      }),
    ])

    const generatedDocuments = contracts.flatMap((contract) => {
      const baseUrl = `/api/contracts/${contract.id}/pdf`
      const existingByType = new Map(contract.storedDocuments.map((doc) => [doc.type, doc] as const))
      const requiredTypes = requiredGeneratedDocTypes(contract.productType, contract.status)
      const rcCertificateAllowed = contract.productType !== "rc_fabriquant" || canIssueRcFabCertificate(contract.status, contract.paidAt)
      const materialized = contract.storedDocuments.filter((doc) => doc.type !== "certificate" || rcCertificateAllowed).map((doc) => ({
        id: `contract:${doc.id}`,
        type: clientDocumentTypeForStoredPdf(contract.productType, doc.type),
        numero: `${contract.contractNumber} — ${labelContractDoc(doc.type)}`,
        status: contract.status,
        createdAt: doc.createdAt,
          href: doc.type === "schedule" ? `/api/contracts/${contract.id}/pdf/schedule` : doc.url,
        generated: true,
        contractId: contract.id,
        productType: contract.productType,
        paymentStatus: buildGeneratedPaymentStatus(contract.productType, doc.type, contract.status, contract.paidAt, contract.insurerValidatedAt),
      }))
      const virtual = requiredTypes
        .filter((type) => !existingByType.has(type))
        .map((type) => ({
          id: `contract-virtual:${contract.id}:${type}`,
          type: clientDocumentTypeForStoredPdf(contract.productType, type),
          numero: `${contract.contractNumber} — ${labelContractDoc(type)}`,
          status: contract.status,
          createdAt: contract.createdAt,
          href: `${baseUrl}/${type}`,
          generated: true,
          contractId: contract.id,
          productType: contract.productType,
          paymentStatus: buildGeneratedPaymentStatus(contract.productType, type, contract.status, contract.paidAt, contract.insurerValidatedAt),
        }))
      return [...materialized, ...virtual]
    })

    const decennaleNumeros = new Set(
      contrats
        .filter((row) => row.status !== "resilie" && isDecennaleContractData(row.data))
        .map((row) => row.numero)
    )
    const dossierDocuments = documents.flatMap((doc) => {
      if (doc.type !== "contrat" || doc.status === "resilie" || !decennaleNumeros.has(doc.numero)) {
        return [doc]
      }
      return [
        doc,
        {
          id: `echeancier:${doc.id}`,
          type: "echeancier",
          numero: doc.numero,
          status: doc.status,
          createdAt: doc.createdAt,
          href: `/api/documents/${doc.id}/echeancier`,
          generated: true,
        },
      ]
    })

    const annualDocuments = (await Promise.all(annualVersions.map(async (version) => {
      const state = await annualRenewalVerificationStatus(version)
      if (!version.edition || !["Attestation valide", "Attestation à effet futur", "Attestation périmée"].includes(state)) return null
      return {
        id: `annual:${version.id}`,
        type: "attestation_annuelle",
        numero: `${version.edition.year} — ${version.reference}`,
        status: state === "Attestation périmée" ? "perimee" : state === "Attestation à effet futur" ? "À effet futur" : "valide",
        createdAt: version.issuedAt,
        href: annualCertificateDownloadPath(version.id),
      }
    }))).filter((version) => version !== null)
    const merged = sortBySubscriptionOrder([...dossierDocuments, ...generatedDocuments, ...annualDocuments])

    return NextResponse.json(merged)
  } catch (error) {
    console.error("Erreur liste documents:", error)
    return NextResponse.json(
      { error: "Erreur lors de la récupération" },
      { status: 500 }
    )
  }
}

function requiredGeneratedDocTypes(productType: string, status: string): string[] {
  if (productType === "do") return ["quote", "policy", "certificate", "invoice"]
  if (insuranceContractScheduleDownloadable(productType, status)) return ["schedule"]
  return []
}

function buildGeneratedPaymentStatus(
  productType: string,
  docType: string,
  contractStatus: string,
  paidAt: Date | null,
  insurerValidatedAt: Date | null
): string {
  if (docType === "invoice") return paidAt ? "paid" : "unpaid"
  if (docType === "certificate") {
    if (productType === "rc_fabriquant") return canIssueRcFabCertificate(contractStatus, paidAt) ? "active" : "inactive"
    if (paidAt && insurerValidatedAt && contractStatus === "active") return "active"
    return "inactive"
  }
  if (productType === "do" && (docType === "quote" || docType === "policy")) {
    return contractStatus === "approved" || contractStatus === "active" ? "ready" : "pending_validation"
  }
  return contractStatus
}

function labelContractDoc(type: string): string {
  if (type === "quote") return "Devis et conditions"
  if (type === "policy") return "Conditions particulières"
  if (type === "certificate") return "Attestation"
  if (type === "invoice") return "Facture"
  if (type === "schedule") return "Échéancier"
  if (type === "fic") return "FIC"
  return type
}
