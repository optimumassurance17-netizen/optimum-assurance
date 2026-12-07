import type { PDFDocument, PDFImage, PDFFont } from "pdf-lib"
import { buildActivityDocumentDetails } from "@/lib/activity-document-details"
import { PDF_COLORS } from "@/lib/pdf/shared/pdfLayout"
import { createPrintFlow } from "@/lib/pdf/shared/printFlow"

type ActivityDetailsAnnexOptions = {
  pdfDoc: PDFDocument
  font: PDFFont
  fontBold: PDFFont
  accelerantLogo?: PDFImage | null
  activities: string[]
  documentLabel: string
}

export function appendDecennaleActivityDetailsAnnex(
  options: ActivityDetailsAnnexOptions
): void {
  const { pdfDoc, font, fontBold, accelerantLogo, activities, documentLabel } =
    options
  const details = buildActivityDocumentDetails(activities)
  if (details.length === 0) return

  const flow = createPrintFlow({
    pdf: pdfDoc, font, bold: fontBold, logo: accelerantLogo ?? null,
    title: `ANNEXE ${documentLabel.toUpperCase()}`,
    reference: "Définitions et exclusions par activité déclarée",
  })
  flow.text(
    "Cette annexe reproduit le descriptif et les exclusions spécifiques de chaque activité déclarée.",
    { size: 9, gap: 10, color: PDF_COLORS.muted }
  )

  for (const detail of details) {
    flow.heading(`${detail.activityLabel}${detail.code ? ` (Code ${detail.code})` : ""}`)
    flow.text(`Descriptif : ${detail.definition}`, { size: 9 })
    flow.heading("Exclusions spécifiques :")
    for (const [index, exclusion] of detail.exclusions.entries()) {
      flow.text(`- ${exclusion}`, { size: 8.5, gap: index === detail.exclusions.length - 1 ? 10 : 2 })
    }
  }
}
