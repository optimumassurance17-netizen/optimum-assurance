import { NextResponse } from "next/server"
import { getServerSession } from "next-auth"
import { renderToBuffer } from "@react-pdf/renderer"
import React from "react"
import { isAdmin } from "@/lib/admin"
import { authOptions } from "@/lib/auth"
import { prisma } from "@/lib/prisma"
import { DocumentsCombinedPDF } from "@/components/pdf/DocumentsCombinedPDF"
import {
  LOCAL_SIGNED_PDF_KEY,
  MAX_LOCAL_SIGNED_PDF_BYTES,
  decodeStoredPdfBase64,
  stripSignatureBinaries,
} from "@/lib/esign/local-signature-fallback"
import { loadLocalSignedPdf } from "@/lib/esign/store-signed-pdf"
import { pdfBytesResponse } from "@/lib/esign/pdf-bytes-response"
import { qrCodePngDataUri } from "@/lib/qr-pdf"
import { SITE_URL } from "@/lib/site-url"

const QR_ENABLED_TYPES = new Set(["attestation", "attestation_nominative", "attestation_do"])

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
    })
    if (!document || (document.userId !== session.user.id && !isAdmin(session))) {
      return NextResponse.json({ error: "Document introuvable" }, { status: 404 })
    }

    let data: Record<string, unknown>
    try {
      data = JSON.parse(document.data) as Record<string, unknown>
    } catch {
      return NextResponse.json({ error: "Document invalide (JSON illisible)" }, { status: 422 })
    }

    if (document.type === "contrat") {
      const safeNumero = document.numero.replace(/[^A-Za-z0-9._-]/g, "") || "contrat"
      const signedBytes = decodeStoredPdfBase64(data[LOCAL_SIGNED_PDF_KEY], MAX_LOCAL_SIGNED_PDF_BYTES)
      if (signedBytes) {
        return pdfBytesResponse(signedBytes, `${safeNumero}.pdf`, "attachment")
      }
      const archiveId = typeof data.signedPdfDocumentId === "string" ? data.signedPdfDocumentId.trim() : ""
      if (archiveId) {
        const archived = await loadLocalSignedPdf(archiveId)
        if (archived) return pdfBytesResponse(archived, `${safeNumero}.pdf`, "attachment")
      }
    }

    data = stripSignatureBinaries(data)

    if (QR_ENABLED_TYPES.has(document.type) && document.verificationToken) {
      const verificationUrl = `${SITE_URL.replace(/\/+$/, "")}/v/${document.verificationToken}`
      data.verificationUrl = verificationUrl
      try {
        data.verificationQrDataUri = await qrCodePngDataUri(verificationUrl)
      } catch (error) {
        console.warn("[documents/:id/pdf] QR indisponible:", error)
      }
    }

    const pdfElement = React.createElement(DocumentsCombinedPDF, {
      documents: [{ id: document.id, type: document.type, numero: document.numero, data }],
    })
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- renderToBuffer attend un Document react-pdf
    const pdfBuffer = await renderToBuffer(pdfElement as any)
    const filename = `${document.numero.replace(/[^A-Za-z0-9._-]/g, "") || "document"}.pdf`
    const inline = new URL(request.url).searchParams.get("inline") === "1"

    return new NextResponse(Buffer.from(pdfBuffer), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${filename}"`,
        "Cache-Control": "no-store",
      },
    })
  } catch (error) {
    console.error("[documents/:id/pdf] GET", error)
    return NextResponse.json({ error: "Erreur lors de la génération du PDF" }, { status: 500 })
  }
}
