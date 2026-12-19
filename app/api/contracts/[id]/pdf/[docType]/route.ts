import { NextRequest, NextResponse } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { isAdmin } from "@/lib/admin"
import { prisma } from "@/lib/prisma"
import { existingDecennaleSignedPdfUrl, signedContractLoginUrl } from "@/lib/esign/existing-decennale-signature-data"
import { pdfBytesResponse } from "@/lib/esign/pdf-bytes-response"
import { SignedPdfUnavailableError } from "@/lib/esign/read-signed-pdf"
import { LOCAL_DOCUMENT_KEY_PREFIX } from "@/lib/esign/local-signature-fallback"
import { renderContractPdf, type DocPdfType } from "@/lib/insurance-contract-pdf"
import { generateQuarterlyScheduleInsurancePdf } from "@/lib/insurance-contract-schedule-pdf"
import { prepareDoContractForPdf } from "@/lib/do-attestation-source"
import { PdfValidationError } from "@/lib/pdf/errors"
import { CertificateLayoutError } from "@/lib/pdf/decennale/checkCertificateLayout"
import { handlePdfError } from "@/lib/pdf/api-helpers"
import { insuranceProductHasBundledQuotePolicy, insuranceProductHasSchedule } from "@/lib/insurance-product"
import type { InsuranceContract } from "@/lib/prisma-client"
import { manualCoverageSelect } from "@/lib/manual-contract-activation-presentation"

function pdfAttachment(bytes: Uint8Array, filename: string) {
  const body = new Uint8Array(bytes.byteLength)
  body.set(bytes)
  return new NextResponse(body, {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Content-Length": String(body.byteLength),
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  })
}

async function scheduleBytes(contract: InsuranceContract): Promise<Uint8Array> {
  const ready = await prepareDoContractForPdf(contract)
  try {
    return await renderContractPdf(ready, "schedule")
  } catch (error) {
    if (!insuranceProductHasSchedule(contract.productType)) throw error
    console.error("[contracts/pdf/schedule]", error instanceof Error ? error.message : error)
    const anchor = ready.validFrom ?? ready.paidAt ?? ready.createdAt ?? new Date()
    const safeAnchor = anchor instanceof Date && !Number.isNaN(anchor.getTime()) ? anchor : new Date()
    const premium = Number(ready.premium)
    if (!Number.isFinite(premium) || premium <= 0) throw error
    return generateQuarterlyScheduleInsurancePdf({
      ...ready,
      productType: ready.productType === "rc_fabriquant" ? "rc_fabriquant" : "decennale",
      premium,
      clientName: ready.clientName || "Assuré",
      address: ready.address || "Adresse non renseignée",
      contractNumber: ready.contractNumber || "contrat",
      validFrom: safeAnchor,
      createdAt: safeAnchor,
    })
  }
}

const ALLOWED: DocPdfType[] = ["quote", "fic", "policy", "certificate", "invoice", "schedule"]

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; docType: string }> }
) {
  try {
    const { id, docType } = await params
    const signatureDownload = docType === "quote" && request.nextUrl.searchParams.get("connexion") === "1"
    // Rester sur le domaine du navigateur : l’URL interne derrière le proxy peut avoir un autre hôte.
    const requireClientLogin = () => new NextResponse(null, {
      status: 307,
      headers: {
        Location: signedContractLoginUrl(existingDecennaleSignedPdfUrl(id)),
        "Cache-Control": "private, no-store",
      },
    })
    const session = await getServerSession(authOptions)
    if (!session?.user?.id) {
      if (signatureDownload) return requireClientLogin()
      return NextResponse.json({ error: "Non authentifié" }, { status: 401 })
    }

    if (!ALLOWED.includes(docType as DocPdfType)) {
      return NextResponse.json({ error: "Type inconnu" }, { status: 400 })
    }

    const contract = await prisma.insuranceContract.findUnique({
      where: { id },
      include: { manualActivation: manualCoverageSelect.manualActivation },
    })
    if (!contract) {
      return NextResponse.json({ error: "Introuvable" }, { status: 404 })
    }

    const admin = isAdmin(session)
    if (!admin && contract.userId !== session.user.id) {
      if (signatureDownload) return requireClientLogin()
      return NextResponse.json({ error: "Accès refusé" }, { status: 403 })
    }

    const bundleDevisCp =
      insuranceProductHasBundledQuotePolicy(contract.productType) &&
      (docType === "quote" || docType === "policy")
    const signedKey = contract.signedQuoteStorageKey?.trim()
    const signedQuote = docType === "quote" && signedKey &&
      (contract.productType === "do" || contract.manualActivation ||
        (contract.productType === "decennale" && signedKey.startsWith(LOCAL_DOCUMENT_KEY_PREFIX)))
    const filename = signedQuote
      ? `${contract.contractNumber}-${contract.productType === "decennale" ? "contrat" : "devis"}-signe.pdf`
      : bundleDevisCp
      ? `${contract.contractNumber}-devis-et-cp.pdf`
      : docType === "fic"
        ? `${contract.contractNumber}-fic.pdf`
        : `${contract.contractNumber}-${docType}.pdf`
    const safeName = filename.replace(/["\r\n]/g, "_")
    if (docType === "schedule" && !contract.manualActivation) {
      return pdfAttachment(await scheduleBytes(contract), safeName)
    }
    const ready = await prepareDoContractForPdf(contract)
    const bytes = await renderContractPdf(ready, docType as DocPdfType)
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
    return pdfBytesResponse(u8, safeName, request.nextUrl.searchParams.get("download") === "1" ? "attachment" : "inline")
  } catch (e) {
    if (e instanceof SignedPdfUnavailableError) {
      return NextResponse.json({ error: e.message }, { status: 422, headers: { "Cache-Control": "private, no-store" } })
    }
    const msg = e instanceof Error ? e.message : "Erreur"
    if (
      msg === "CERTIFICATE_NOT_ALLOWED" ||
      msg === "QR_CODE_GENERATION_FAILED" ||
      msg === "DOC_NOT_AVAILABLE_FOR_PRODUCT" ||
      msg === "INSURANCE_DATA_UNSUPPORTED_PRODUCT" ||
      msg === "UNKNOWN_PRODUCT_TYPE" ||
      msg === "UNKNOWN_DOC_TYPE"
    ) {
      const body =
        msg === "QR_CODE_GENERATION_FAILED"
          ? "Génération du QR de vérification impossible. Réessayez ou contactez le support."
          : msg === "CERTIFICATE_NOT_ALLOWED"
            ? "Attestation non disponible (paiement ou validation assureur requis)"
            : "Document indisponible pour ce produit d'assurance."
      const status =
        msg === "QR_CODE_GENERATION_FAILED"
          ? 503
          : msg === "CERTIFICATE_NOT_ALLOWED"
            ? 403
            : 400
      return NextResponse.json({ error: body }, { status })
    }
    if (e instanceof PdfValidationError || e instanceof CertificateLayoutError) return handlePdfError(e)
    console.error(e)
    return NextResponse.json({ error: "Génération PDF impossible" }, { status: 500 })
  }
}
