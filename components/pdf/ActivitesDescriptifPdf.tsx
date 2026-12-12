import React from "react"
import { Page, Text, View } from "@react-pdf/renderer"
import { buildActivityDocumentDetails } from "@/lib/activity-document-details"
import { pdfTheme, PdfBrandHeader, wrapLongPdfField } from "@/lib/pdf/react-pdf-brand"

function isBodyLine(line: string): boolean {
  return line.startsWith("Descriptif :") || line.startsWith("Exclusions spécifiques") || line.startsWith("— ")
}

/** Pages de descriptif et d'exclusions pour le devis, le contrat et l'attestation. */
export function ActivitesDescriptifPages({
  numero,
  activities,
  title = "Descriptifs des activités",
}: {
  numero: string
  activities: string[]
  title?: string
}) {
  const details = buildActivityDocumentDetails(activities)
  if (details.length === 0) return null

  const lines: string[] = []
  for (const detail of details) {
    lines.push(detail.code ? `${detail.activityLabel} (code ${detail.code})` : detail.activityLabel)
    lines.push(`Descriptif : ${detail.definition}`)
    if (detail.exclusions.length > 0) {
      lines.push("Exclusions spécifiques :")
      for (const exclusion of detail.exclusions) lines.push(`— ${exclusion}`)
    }
  }

  // Le moteur connaît les hauteurs après retour à la ligne, contrairement à un
  // découpage au nombre de caractères. L’en-tête occupe la même place sur chaque page.
  return (
    <Page size="A4" style={pdfTheme.page}>
      <View fixed wrap={false}>
        <PdfBrandHeader tagline="Assurance décennale professionnelle" />
        <Text style={pdfTheme.h2} render={({ subPageNumber, subPageTotalPages }) =>
          subPageTotalPages > 1 ? `${title} — page ${subPageNumber}` : title
        } />
        <Text style={pdfTheme.p} hyphenationCallback={wrapLongPdfField}>Document n° {numero}</Text>
      </View>
      {lines.map((line, index) => {
        const activityTitle = !isBodyLine(line)
        return (
          <Text
            key={index}
            hyphenationCallback={wrapLongPdfField}
            minPresenceAhead={activityTitle || line === "Exclusions spécifiques :" ? 32 : undefined}
            style={activityTitle ? [pdfTheme.p, { fontFamily: "Helvetica-Bold", marginTop: 8 }] : pdfTheme.p}
          >
            {line}
          </Text>
        )
      })}
    </Page>
  )
}
