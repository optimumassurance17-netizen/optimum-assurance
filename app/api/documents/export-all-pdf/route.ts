import { NextRequest, NextResponse } from "next/server"
import { getServerSession } from "next-auth"
import { PDFDocument } from "pdf-lib"
import type { PdfDocumentItem } from "@/components/pdf/DocumentsCombinedPDF"
import { authOptions } from "@/lib/auth"
import { loadDocumentExcerpts } from "@/lib/client-dossier-excerpt"
import { readContractObject, stripSignatureBinaries } from "@/lib/esign/local-signature-fallback"
import { hasSignedContractEvidence, readSignedPdf, SignedPdfUnavailableError } from "@/lib/esign/read-signed-pdf"
import { prisma } from "@/lib/prisma"
import { qrCodePngDataUri } from "@/lib/qr-pdf"
import { sortBySubscriptionOrder } from "@/lib/subscription-order"
import { CertificateLayoutError } from "@/lib/pdf/decennale/checkCertificateLayout"
import { recordCertificateLayoutIncident } from "@/lib/pdf/decennale/certificateLayoutIncidents"
import { renderCheckedDocumentPdf } from "@/lib/pdf/decennale/renderCheckedCertificate"
import { isReplacedDecennaleQuote } from "@/lib/decennale-quote-replacement-rules"
import { isManualDocumentCoverageInForce } from "@/lib/manual-contract-activation-policy"

type AssuranceFilter = "decennale" | "do" | "rc_fabriquant" | "assurance_titre"

const DOC_TYPES_BY_ASSURANCE: Record<AssuranceFilter, Set<string>> = {
  decennale: new Set([
    "devis",
    "contrat",
    "attestation",
    "attestation_nominative",
    "attestation_non_sinistralite",
    "facture_decennale",
    "avenant",
  ]),
  do: new Set(["devis_do", "attestation_do", "facture_do"]),
  // RC Fabriquant passe principalement par les PDFs de contrats plateforme (/api/contracts/:id/pdf/*).
  rc_fabriquant: new Set(),
  // Assurance titre passe par les PDFs du contrat plateforme (/api/contracts/:id/pdf/*).
  assurance_titre: new Set(),
}

export async function GET(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Non authentifié" }, { status: 401 })
    }

    const { searchParams } = new URL(request.url)
    const assurance = searchParams.get("assurance")
    if (
      assurance !== "decennale" &&
      assurance !== "do" &&
      assurance !== "rc_fabriquant" &&
      assurance !== "assurance_titre"
    ) {
      return NextResponse.json(
        { error: "Paramètre assurance requis: decennale, do, rc_fabriquant ou assurance_titre" },
        { status: 400 }
      )
    }

    const documents = await loadDocumentExcerpts({ userId: session.user.id, limit: 200 })
    const manuallyIssued = await prisma.insuranceContractManualActivation.findMany({
      where: { certificateDocument: { userId: session.user.id } },
      select: {
        effectiveDate: true, coverageUntil: true, document: { select: { status: true } },
        certificateDocument: { select: { id: true, status: true } },
      },
    })
    const unavailable = new Set(manuallyIssued.flatMap((row) =>
      row.certificateDocument && !isManualDocumentCoverageInForce(row, row.certificateDocument.status) ? [row.certificateDocument.id] : []))

    const allowedTypes = DOC_TYPES_BY_ASSURANCE[assurance]
    const filteredDocuments = sortBySubscriptionOrder(documents.filter((doc) =>
      allowedTypes.has(doc.type) && !isReplacedDecennaleQuote(doc) && !unavailable.has(doc.id)))

    if (filteredDocuments.length === 0) {
      const message =
        assurance === "rc_fabriquant"
          ? "Aucun document exportable RC Fabriquant sur ce flux (utilisez les PDFs du contrat plateforme)."
          : assurance === "assurance_titre"
            ? "Aucun document exportable Assurance titre sur ce flux (utilisez les PDFs du contrat plateforme)."
          : "Aucun document à exporter pour cette assurance."
      return NextResponse.json({ error: message }, { status: 400 })
    }

    const baseUrl = (process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000").replace(/\/$/, "")

    const unsigned: PdfDocumentItem[] = []
    let combined: PDFDocument | undefined
    let singleArchive: Uint8Array | undefined
    const appendPages = async (target: PDFDocument, bytes: Uint8Array, fromArchive = false) => {
      let source: PDFDocument
      try {
        source = await PDFDocument.load(bytes)
        if (source.getPageCount() === 0) throw new Error("PDF vide")
      } catch (error) {
        if (fromArchive) throw new SignedPdfUnavailableError()
        throw error
      }
      for (const page of await target.copyPages(source, source.getPageIndices())) target.addPage(page)
    }

    for (const doc of filteredDocuments) {
      let source = readContractObject(doc.data)
      if (doc.type === "contrat") {
        // Les extraits ne contiennent pas le binaire et peuvent omettre la preuve. Relire le contrat exact.
        const stored = await prisma.document.findFirst({
          where: { id: doc.id, userId: session.user.id, type: "contrat" },
          select: { data: true },
        })
        source = readContractObject(stored?.data)
        if (!source) throw new SignedPdfUnavailableError()
        if (hasSignedContractEvidence(source)) {
          const archive = readSignedPdf(source)
          if (filteredDocuments.length === 1) {
            singleArchive = archive
            break
          }
          combined ??= await PDFDocument.create()
          if (unsigned.length) await appendPages(combined, await renderCheckedDocumentPdf(unsigned.splice(0)))
          // Dans l’assemblage, les pages viennent de l’archive vérifiée ; l’original reste disponible séparément.
          await appendPages(combined, archive, true)
          continue
        }
      }
      if (!source) {
        return NextResponse.json({ error: "Un document de l’export est invalide." }, { status: 422 })
      }
      const data = stripSignatureBinaries(source)
      if (
        (doc.type === "attestation" || doc.type === "attestation_nominative" || doc.type === "attestation_do") &&
        doc.verificationToken
      ) {
        const verificationUrl = `${baseUrl}/v/${doc.verificationToken}`
        data.verificationUrl = verificationUrl
        try {
          data.verificationQrDataUri = await qrCodePngDataUri(verificationUrl)
        } catch (e) {
          if (doc.type !== "attestation_do") throw new CertificateLayoutError("QR indisponible", undefined, e)
          console.warn("[export-all-pdf] Génération QR:", e)
        }
      }
      unsigned.push({ id: doc.id, type: doc.type, numero: doc.numero, data })
    }

    if (combined && unsigned.length) await appendPages(combined, await renderCheckedDocumentPdf(unsigned))
    const pdfBuffer = singleArchive ?? (combined ? await combined.save() : await renderCheckedDocumentPdf(unsigned))

    const filename = `documents-optimum-${assurance}-${new Date().toISOString().slice(0, 10)}.pdf`

    return new NextResponse(Buffer.from(pdfBuffer), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "private, no-store",
      },
    })
  } catch (error) {
    if (error instanceof SignedPdfUnavailableError) {
      return NextResponse.json({ error: error.message }, { status: 422, headers: { "Cache-Control": "private, no-store" } })
    }
    if (error instanceof CertificateLayoutError) {
      await recordCertificateLayoutIncident(error, "export groupé")
      return NextResponse.json({ error: error.message }, { status: 422 })
    }
    console.error("Erreur export PDF groupé:", error)
    return NextResponse.json(
      { error: "Erreur lors de l'export" },
      { status: 500 }
    )
  }
}
