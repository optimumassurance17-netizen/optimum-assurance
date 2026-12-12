import { PDFDocument } from "pdf-lib"
import { SITE_URL } from "@/lib/site-url"
import type { InsuranceData } from "../types"
import { validateDoQuote } from "../shared/pdfUtils"
import { embedStandardFonts } from "../shared/initPdf"
import { loadAccelerantLogoImage } from "../shared/accelerantLogo"
import { finalizeWithFooters } from "../shared/finalizePdf"
import { drawOptimumHeader } from "../shared/drawHeader"
import { ANTI_FRAUD_LINE, PDF_COLORS, PDF_PAGE } from "../shared/pdfLayout"
import { drawTextPdf, formatEuro, formatGeneratedAt } from "../shared/pdfUtils"
import { createPrintFlow } from "../shared/printFlow"
import { doConstructionAddressLine, doGuaranteeAmountLine } from "@/lib/do-attestation-facts"
import {
  DEVOIR_CONSEIL_TITLE,
  DEVOIR_CONSEIL_DO_TEXT,
  DEVOIR_CONSEIL_LINKS_LINE,
} from "@/lib/devoir-conseil"
import {
  DO_QUOTE_VALIDITY_DAYS,
  doConditionsParticulieresLines,
  doPropositionDetailLines,
} from "@/lib/conditions-particulieres"
import { drawClausesPaginated } from "../shared/drawClauses"

export async function generateDOQuote(data: InsuranceData): Promise<Uint8Array> {
  validateDoQuote(data)

  const pdfDoc = await PDFDocument.create()
  const { font, fontBold } = await embedStandardFonts(pdfDoc)
  const accelerantLogo = await loadAccelerantLogoImage(pdfDoc)

  const info = createPrintFlow({
    pdf: pdfDoc, font, bold: fontBold, logo: accelerantLogo,
    title: "DEVIS — Assurance dommages-ouvrage", reference: "Construction / maître d’ouvrage",
  })
  const small = { size: 9, lineHeight: 12, color: PDF_COLORS.muted }
  const legal = { size: 8, lineHeight: 11, color: PDF_COLORS.muted }
  info.text(`N° ${data.contractNumber}`, { bold: true, gap: 0 })
  info.text(`Émis le ${formatGeneratedAt(data.createdAt)}`, { ...small, gap: 10 })
  info.text("Assureur : Accelerant Insurance — Distribution : Optimum Courtage (ORIAS LPS 28931947).", { ...small, gap: 16 })
  info.heading("Maître d'ouvrage / client")
  info.text(data.clientName, { bold: true, gap: 8 })
  info.text(data.address, { gap: 18 })
  info.heading("Opération de construction")
  info.text(data.projectName!, { bold: true, gap: 8 })
  info.text(doConstructionAddressLine(data.projectAddress), { gap: 8 })
  info.text(doGuaranteeAmountLine(data.constructionCost, formatEuro), { size: 14, bold: true, gap: 8 })
  if (data.constructionNature) {
    info.text(`Nature des travaux : ${data.constructionNature}`, { gap: 18 })
  }
  info.heading("Prime TTC (indicative)")
  info.text(formatEuro(data.premium), { size: 12, bold: true, color: PDF_COLORS.primary })
  info.text("Franchise : aucune (garantie obligatoire DO).", small)
  info.text("Protection juridique : défense/recours selon les conditions contractuelles applicables.", { ...small, gap: 8 })
  info.text(`Validité du devis : ${DO_QUOTE_VALIDITY_DAYS} jours à compter de la date d'émission.`, { size: 9, bold: true })
  info.text("Devis non contractuel soumis à validation assureur.", { bold: true, color: PDF_COLORS.primary, gap: 12 })
  info.text(ANTI_FRAUD_LINE, { ...small, gap: 14 })
  info.text(
    `CG dommage ouvrage : ${SITE_URL}/conditions-generales-dommage-ouvrage — CGV : ${SITE_URL}/cgv — attestations : ${SITE_URL}/conditions-attestations`,
    legal
  )

  // L’annexe informative commence sur une nouvelle page.
  const page2 = pdfDoc.addPage([PDF_PAGE.width, PDF_PAGE.height])
  let y2 = drawOptimumHeader(
    page2,
    font,
    fontBold,
    "DEVIS DO — Annexe informative",
    "Portée de la garantie et obligations du souscripteur",
    accelerantLogo
  )

  drawTextPdf(page2, `Référence devis : ${data.contractNumber}`, {
    x: PDF_PAGE.marginX,
    y: y2,
    size: 10,
    font: fontBold,
    color: PDF_COLORS.text,
  })
  y2 -= 18

  const details = drawClausesPaginated({
    pdfDoc,
    page: page2,
    y: y2,
    font,
    fontBold,
    logo: accelerantLogo,
    clauses: doPropositionDetailLines({ activities: data.activities, mode: "proposition" }),
    continuationTitle: "DEVIS DO — opération (suite)",
  })
  const tail = createPrintFlow({
    pdf: pdfDoc, font, bold: fontBold, logo: accelerantLogo,
    initial: details, title: "DEVIS DO — opération", reference: data.contractNumber,
  })
  tail.heading(DEVOIR_CONSEIL_TITLE)
  tail.text(DEVOIR_CONSEIL_DO_TEXT, { size: 9, lineHeight: 12, gap: 6 })
  tail.text(DEVOIR_CONSEIL_LINKS_LINE, { ...legal, gap: 10 })
  tail.text(
    "Important : ce devis ne vaut pas contrat ni attestation. La couverture débute après validation du risque et émission des pièces contractuelles.",
    { size: 9, lineHeight: 12, bold: true, color: PDF_COLORS.primary, gap: 10 }
  )
  tail.text(
    `Références : ${SITE_URL}/conditions-generales-dommage-ouvrage — ${SITE_URL}/cgv — ${SITE_URL}/conditions-attestations`,
    { ...legal, gap: 10 }
  )
  tail.text(ANTI_FRAUD_LINE, legal)

  const cpPage = pdfDoc.addPage([PDF_PAGE.width, PDF_PAGE.height])
  const cpY = drawOptimumHeader(
    cpPage,
    font,
    fontBold,
    "CONDITIONS PARTICULIÈRES INDICATIVES",
    "Reprises au contrat après acceptation de la proposition",
    accelerantLogo
  )
  drawClausesPaginated({
    pdfDoc,
    page: cpPage,
    y: cpY,
    font,
    fontBold,
    logo: accelerantLogo,
    clauses: [
      "Ces conditions particulières figureront au contrat. Elles ne valent pas police tant que la proposition n'est pas acceptée et la prime encaissée.",
      ...doConditionsParticulieresLines(),
    ],
    continuationTitle: "CONDITIONS PARTICULIÈRES (suite)",
  })

  return finalizeWithFooters(pdfDoc, font, fontBold)
}
