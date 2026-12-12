import { NextRequest, NextResponse } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { loadDocumentExcerpts } from "@/lib/client-dossier-excerpt"
import { stripSignatureBinaries } from "@/lib/esign/local-signature-fallback"
import { qrCodePngDataUri } from "@/lib/qr-pdf"
import { sortBySubscriptionOrder } from "@/lib/subscription-order"
import { CertificateLayoutError } from "@/lib/pdf/decennale/checkCertificateLayout"
import { recordCertificateLayoutIncident } from "@/lib/pdf/decennale/certificateLayoutIncidents"
import { renderCheckedDocumentPdf } from "@/lib/pdf/decennale/renderCheckedCertificate"
import { isReplacedDecennaleQuote } from "@/lib/decennale-quote-replacement-rules"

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

    const allowedTypes = DOC_TYPES_BY_ASSURANCE[assurance]
    const filteredDocuments = sortBySubscriptionOrder(documents.filter((doc) => allowedTypes.has(doc.type) && !isReplacedDecennaleQuote(doc)))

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

    const docsWithData = await Promise.all(
      filteredDocuments.map(async (doc) => {
        const data = stripSignatureBinaries(JSON.parse(doc.data) as Record<string, unknown>)
        if (
          (doc.type === "attestation" ||
            doc.type === "attestation_nominative" ||
            doc.type === "attestation_do") &&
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
        return {
          id: doc.id,
          type: doc.type,
          numero: doc.numero,
          data,
        }
      })
    )

    const pdfBuffer = await renderCheckedDocumentPdf(docsWithData)

    const filename = `documents-optimum-${assurance}-${new Date().toISOString().slice(0, 10)}.pdf`

    return new NextResponse(Buffer.from(pdfBuffer), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${filename}"`,
      },
    })
  } catch (error) {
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
