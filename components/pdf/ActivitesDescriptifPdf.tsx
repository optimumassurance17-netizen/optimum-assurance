import React from "react"
import { Page, Text } from "@react-pdf/renderer"
import { buildActivityDocumentDetails } from "@/lib/activity-document-details"
import { pdfTheme, PdfBrandHeader, wrapLongPdfField } from "@/lib/pdf/react-pdf-brand"

function chunkLines(lines: readonly string[], maxChars: number): string[][] {
  const chunks: string[][] = []
  let current: string[] = []
  let size = 0
  for (const line of lines) {
    if (current.length > 0 && size + line.length > maxChars) {
      chunks.push(current)
      current = []
      size = 0
    }
    current.push(line)
    size += line.length
  }
  if (current.length > 0) chunks.push(current)
  return chunks
}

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

  const pages = chunkLines(lines, 1200)
  return (
    <>
      {pages.map((chunk, index) => (
        <Page key={`descriptif-activites-${index}`} size="A4" style={pdfTheme.page}>
          <PdfBrandHeader tagline="Assurance décennale professionnelle" />
          <Text style={pdfTheme.h2}>
            {title}
            {pages.length > 1 ? ` — page ${index + 1}` : ""}
          </Text>
          <Text style={pdfTheme.p} hyphenationCallback={wrapLongPdfField}>Document n° {numero}</Text>
          {chunk.map((line, lineIndex) => (
            <Text
              key={`${index}-${lineIndex}`}
              hyphenationCallback={wrapLongPdfField}
              style={
                isBodyLine(line)
                  ? pdfTheme.p
                  : [pdfTheme.p, { fontFamily: "Helvetica-Bold", marginTop: 8 }]
              }
            >
              {line}
            </Text>
          ))}
        </Page>
      ))}
    </>
  )
}
