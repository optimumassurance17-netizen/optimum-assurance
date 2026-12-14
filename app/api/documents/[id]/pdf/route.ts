import { NextResponse } from "next/server"
import { getServerSession } from "next-auth"
import { isAdmin } from "@/lib/admin"
import { authOptions } from "@/lib/auth"
import { prisma } from "@/lib/prisma"
import {
  LOCAL_SIGNED_DOCUMENT_TYPE,
  stripSignatureBinaries,
} from "@/lib/esign/local-signature-fallback"
import { hasSignedContractEvidence, readSignedPdf, SignedPdfUnavailableError } from "@/lib/esign/read-signed-pdf"
import { pdfBytesResponse } from "@/lib/esign/pdf-bytes-response"
import { qrCodePngDataUri } from "@/lib/qr-pdf"
import { SITE_URL } from "@/lib/site-url"
import { CertificateLayoutError } from "@/lib/pdf/decennale/checkCertificateLayout"
import { recordCertificateLayoutIncident } from "@/lib/pdf/decennale/certificateLayoutIncidents"
import { prepareCheckedDecennaleCertificate, renderCheckedDocumentPdf } from "@/lib/pdf/decennale/renderCheckedCertificate"
import { isReplacedDecennaleQuote, REPLACED_DECENNALE_QUOTE_ERROR } from "@/lib/decennale-quote-replacement-rules"
import { isManualDocumentCoverageInForce } from "@/lib/manual-contract-activation-policy"

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Non authentifié" }, { status: 401 })
    }

    const { id } = await params
    if (!id) {
      return NextResponse.json({ error: "Identifiant document manquant" }, { status: 400 })
    }

    const document = await prisma.document.findFirst({
      where: { id },
      include: { manualCertificate: { select: { effectiveDate: true, coverageUntil: true, document: { select: { status: true } } } } },
    })
    if (!document || (document.userId !== session.user.id && !isAdmin(session))) {
      return NextResponse.json({ error: "Document introuvable" }, { status: 404 })
    }
    if (isReplacedDecennaleQuote(document) && !isAdmin(session)) {
      return NextResponse.json({ error: REPLACED_DECENNALE_QUOTE_ERROR }, { status: 410 })
    }
    if (document.manualCertificate && !isManualDocumentCoverageInForce(document.manualCertificate, document.status)) {
      return NextResponse.json({ error: "Attestation indisponible : la garantie n’est pas en vigueur." }, {
        status: 403, headers: { "Cache-Control": "private, no-store" },
      })
    }

    let data: Record<string, unknown>
    try {
      const parsed: unknown = JSON.parse(document.data)
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return NextResponse.json({ error: "Document invalide (JSON illisible)" }, { status: 422 })
      }
      data = parsed as Record<string, unknown>
    } catch {
      return NextResponse.json({ error: "Document invalide (JSON illisible)" }, { status: 422 })
    }

    const inline = new URL(request.url).searchParams.get("inline") === "1"
    if (document.type === LOCAL_SIGNED_DOCUMENT_TYPE ||
        (document.type === "contrat" && hasSignedContractEvidence(data))) {
      const signedBytes = readSignedPdf(data)
      const safeNumero = document.numero.replace(/[^A-Za-z0-9._-]/g, "") || "document-signe"
      return pdfBytesResponse(signedBytes, `${safeNumero}.pdf`, inline ? "inline" : "attachment")
    }

    data = stripSignatureBinaries(data)

    if (document.type === "attestation" || document.type === "attestation_nominative") {
      const pdf = await prepareCheckedDecennaleCertificate({
        numero: document.numero, data, verificationToken: document.verificationToken,
        nominative: document.type === "attestation_nominative",
      })
      const filename = `${document.numero.replace(/[^A-Za-z0-9._-]/g, "") || "attestation"}.pdf`
      return pdfBytesResponse(pdf, filename, inline ? "inline" : "attachment")
    }

    if (document.type === "attestation_do" && document.verificationToken) {
      const verificationUrl = `${SITE_URL.replace(/\/+$/, "")}/v/${document.verificationToken}`
      data.verificationUrl = verificationUrl
      try {
        data.verificationQrDataUri = await qrCodePngDataUri(verificationUrl)
      } catch (error) {
        console.warn("[documents/:id/pdf] QR indisponible:", error)
      }
    }

    const pdfBuffer = await renderCheckedDocumentPdf([{ id: document.id, type: document.type, numero: document.numero, data }])
    const filename = `${document.numero.replace(/[^A-Za-z0-9._-]/g, "") || "document"}.pdf`
    return new NextResponse(Buffer.from(pdfBuffer), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${filename}"`,
        "Cache-Control": "no-store",
      },
    })
  } catch (error) {
    if (error instanceof SignedPdfUnavailableError) {
      return NextResponse.json({ error: error.message }, { status: 422, headers: { "Cache-Control": "private, no-store" } })
    }
    if (error instanceof CertificateLayoutError) {
      await recordCertificateLayoutIncident(error, "téléchargement individuel", (await params).id)
      return NextResponse.json({ error: error.message }, { status: 422 })
    }
    console.error("[documents/:id/pdf] GET", error)
    return NextResponse.json({ error: "Erreur lors de la génération du PDF" }, { status: 500 })
  }
}
