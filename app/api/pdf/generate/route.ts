import { NextRequest, NextResponse } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { isAdmin } from "@/lib/admin"
import { prisma } from "@/lib/prisma"
import { renderContractPdf, type DocPdfType } from "@/lib/insurance-contract-pdf"
import { prepareDoContractForPdf } from "@/lib/do-attestation-source"
import { PdfValidationError } from "@/lib/pdf/errors"
import { CertificateLayoutError } from "@/lib/pdf/decennale/checkCertificateLayout"
import { handlePdfError } from "@/lib/pdf/api-helpers"
import { asJsonObject } from "@/lib/json-object"
import { manualCoverageSelect } from "@/lib/manual-contract-activation-presentation"
import { SignedPdfUnavailableError } from "@/lib/esign/read-signed-pdf"

const ALLOWED_DOC_TYPES: DocPdfType[] = ["quote", "fic", "policy", "certificate", "invoice", "schedule"]

/**
 * Génère un PDF pour un InsuranceContract (admin ou propriétaire du contrat).
 */
export async function POST(request: NextRequest) {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 })
  }

  try {
    const body = asJsonObject<{ contractId?: string; docType?: DocPdfType }>(await request.json())
    if (!body.contractId || !body.docType) {
      return NextResponse.json({ error: "contractId et docType requis" }, { status: 400 })
    }
    if (!ALLOWED_DOC_TYPES.includes(body.docType)) {
      return NextResponse.json({ error: "Type inconnu" }, { status: 400 })
    }

    const contract = await prisma.insuranceContract.findUnique({
      where: { id: body.contractId },
      include: { manualActivation: manualCoverageSelect.manualActivation },
    })
    if (!contract) {
      return NextResponse.json({ error: "Contrat introuvable" }, { status: 404 })
    }

    const admin = isAdmin(session)
    if (!admin && contract.userId !== session.user.id) {
      return NextResponse.json({ error: "Interdit" }, { status: 403 })
    }

    if (
      body.docType === "fic" &&
      contract.productType === "rc_fabriquant" &&
      contract.status !== "approved" &&
      contract.status !== "active"
    ) {
      return NextResponse.json(
        { error: "FIC indisponible (contrat RC Fabriquant en étude uniquement)." },
        { status: 403 }
      )
    }

    const ready = await prepareDoContractForPdf(contract)
    const bytes = await renderContractPdf(ready, body.docType)
    return new NextResponse(Buffer.from(bytes), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Cache-Control": "private, no-store",
        "Content-Disposition": `attachment; filename="${contract.contractNumber}-${body.docType}.pdf"`,
      },
    })
  } catch (e) {
    if (e instanceof SignedPdfUnavailableError) {
      return NextResponse.json({ error: e.message }, { status: 422, headers: { "Cache-Control": "private, no-store" } })
    }
    const msg = e instanceof Error ? e.message : ""
    if (
      msg === "CERTIFICATE_NOT_ALLOWED" ||
      msg === "QR_CODE_GENERATION_FAILED" ||
      msg === "DOC_NOT_AVAILABLE_FOR_PRODUCT" ||
      msg === "INSURANCE_DATA_UNSUPPORTED_PRODUCT" ||
      msg === "UNKNOWN_PRODUCT_TYPE" ||
      msg === "UNKNOWN_DOC_TYPE"
    ) {
      const isQr = msg === "QR_CODE_GENERATION_FAILED"
      const isCert = msg === "CERTIFICATE_NOT_ALLOWED"
      return NextResponse.json(
        {
          error: isQr
            ? "Génération du QR de vérification impossible."
            : isCert
              ? "Attestation non disponible (paiement ou validation assureur requis)"
              : "Document indisponible pour ce produit d'assurance.",
        },
        { status: isQr ? 503 : isCert ? 403 : 400 }
      )
    }
    if (e instanceof PdfValidationError || e instanceof CertificateLayoutError) return handlePdfError(e)
    console.error(e)
    return NextResponse.json({ error: "Erreur génération" }, { status: 500 })
  }
}
