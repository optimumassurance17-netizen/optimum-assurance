import { PDFDocument, rgb } from "pdf-lib"
import { MANUAL_ATTESTATION_COPY } from "@/lib/manual-contract-activation-presentation"
import { SITE_URL } from "@/lib/site-url"
import type { InsuranceCertificateData } from "../types"
import { validateCertificateData } from "../shared/pdfUtils"
import { embedStandardFonts } from "../shared/initPdf"
import { loadAccelerantLogoImage } from "../shared/accelerantLogo"
import { finalizeWithFooters } from "../shared/finalizePdf"
import { drawOptimumHeader } from "../shared/drawHeader"
import { ANTI_FRAUD_LINE, ATTESTATION_WARNING, PDF_COLORS, PDF_PAGE } from "../shared/pdfLayout"
import { drawAttestationQrRow, embedVerificationQr } from "../shared/qrCode"
import { sanitizeForPdfLib } from "../shared/sanitizePdfText"
import { drawTextPdf, drawWrappedText, formatEuro, formatGeneratedAt, wrapLines } from "../shared/pdfUtils"
import { extractOptimizedExclusionLines } from "@/lib/optimized-exclusions"
import { decennaleGarantieRows } from "@/lib/decennale-garanties-affichage"
import { DECENNALE_SOUS_TRAITANCE_ATTESTATION, decennaleCadreCompletLines } from "@/lib/conditions-particulieres"
import { drawClausesPaginated } from "../shared/drawClauses"
import { appendDecennaleActivityDetailsAnnex } from "./activityDetailsAnnex"
import { afficherValiditeDecennale } from "@/lib/decennale-validite"
import { assertDecennaleCertificateLayout } from "./checkCertificateLayout"
import { DECENNALE_STAMP } from "./stamp"

/**
 * Attestation décennale — RC décennale, articles 1792, QR vérification.
 */
export async function generateDecennaleCertificate(
  data: InsuranceCertificateData,
  { manualCoverage = false }: { manualCoverage?: boolean } = {}
): Promise<Uint8Array> {
  if (data.productType !== "decennale") {
    throw new Error("generateDecennaleCertificate : productType doit être decennale")
  }
  validateCertificateData(data)
  const certificateActive = manualCoverage || (data.paymentConfirmed && data.insurerValidated)
  const activities =
    data.activitiesHierarchy && data.activitiesHierarchy.length > 0
      ? data.activitiesHierarchy
      : (data.activities ?? [])
  const activityLines = activities.length > 0 ? activities : ["Activité déclarée au contrat"]
  const optimizedExclusions = extractOptimizedExclusionLines({
    activityExclusions: data.activityExclusions,
  })

  const pdfDoc = await PDFDocument.create()
  const { font, fontBold } = await embedStandardFonts(pdfDoc)
  let page = pdfDoc.addPage([PDF_PAGE.width, PDF_PAGE.height])

  const verifyUrl = `${SITE_URL}/verify/${encodeURIComponent(data.contractNumber)}`
  const qrImage = await embedVerificationQr(pdfDoc, verifyUrl)
  const accelerantLogo = await loadAccelerantLogoImage(pdfDoc)

  let y = drawOptimumHeader(
    page,
    font,
    fontBold,
    certificateActive
      ? "ATTESTATION D’ASSURANCE — Responsabilité civile décennale"
      : "DOCUMENT DE SUIVI — Responsabilité civile décennale",
    certificateActive ? "Document officiel" : "Non payé / non actif",
    accelerantLogo
  )
  y = drawAttestationQrRow(page, qrImage, font, fontBold, y, verifyUrl)
  if (!certificateActive) {
    y = drawWrappedText(
      page,
      "STATUT : NON PAYE / NON ACTIF — ce document ne vaut pas attestation définitive. L’attestation décennale devient valable uniquement après paiement, contrôle du dossier et acceptation du risque.",
      PDF_PAGE.marginX,
      y,
      PDF_PAGE.contentWidth,
      fontBold,
      10,
      13,
      PDF_COLORS.primary
    )
    y -= 8
  }

  drawTextPdf(page, `N° ${data.contractNumber}`, {
    x: PDF_PAGE.marginX,
    y,
    size: 11,
    font: fontBold,
    color: PDF_COLORS.text,
  })
  y -= 14
  drawTextPdf(page, `Émis le ${formatGeneratedAt(data.createdAt)}`, {
    x: PDF_PAGE.marginX,
    y,
    size: 9,
    font,
    color: PDF_COLORS.muted,
  })
  y -= 22

  y = drawWrappedText(
    page,
    "La présente attestation est établie pour justifier de l’assurance obligatoire prévue à l’article L. 241-1 du Code des assurances, au titre des articles 1792 à 1792-2 du Code civil.",
    PDF_PAGE.marginX,
    y,
    PDF_PAGE.contentWidth,
    font,
    9,
    12
  )
  y -= 14

  drawTextPdf(page, "Assuré", { x: PDF_PAGE.marginX, y, size: 11, font: fontBold, color: PDF_COLORS.text })
  y -= 14
  /** Hauteur du bloc tampon, du titre jusqu'au-dessus du pied de page. */
  const SIGNATURE_BLOCK_HEIGHT = 90
  const continueAttestation = (subtitle: string) => {
    page = pdfDoc.addPage([PDF_PAGE.width, PDF_PAGE.height])
    y = drawOptimumHeader(page, font, fontBold, "ATTESTATION — suite", subtitle, accelerantLogo)
  }
  const drawFlow = (
    text: string,
    usedFont: typeof font,
    size: number,
    lineHeight: number,
    color = PDF_COLORS.text,
    subtitle = "Suite",
    x = PDF_PAGE.marginX,
    maxWidth = PDF_PAGE.contentWidth
  ) => {
    const lines = wrapLines(sanitizeForPdfLib(text.replace(/\u20AC/g, " EUR")), maxWidth, usedFont, size)
    for (const line of lines) {
      if (y < PDF_PAGE.marginBottom + lineHeight) continueAttestation(subtitle)
      drawTextPdf(page, line, { x, y, size, font: usedFont, color, maxWidth })
      y -= lineHeight
    }
  }

  drawFlow(data.clientName, fontBold, 10, 13, PDF_COLORS.text, "Assuré")
  if (data.siret) {
    y -= 4
    drawFlow(`SIRET : ${data.siret}`, font, 10, 13, PDF_COLORS.text, "Assuré")
  }
  y -= 8
  drawFlow(data.address, font, 10, 13, PDF_COLORS.text, "Assuré")
  y -= 16

  if (y < PDF_PAGE.marginBottom + 48) continueAttestation("Activités")
  drawTextPdf(page, "Couverture : RC décennale", {
    x: PDF_PAGE.marginX,
    y,
    size: 11,
    font: fontBold,
    color: PDF_COLORS.text,
  })
  y -= 14
  if (y < PDF_PAGE.marginBottom + 28) continueAttestation("Activités")
  drawTextPdf(page, "Activités assurées :", {
    x: PDF_PAGE.marginX,
    y,
    size: 10,
    font: fontBold,
    color: PDF_COLORS.text,
  })
  y -= 14
  for (const activity of activityLines) {
    drawFlow(`• ${activity}`, font, 10, 13, PDF_COLORS.text, "Activités")
    y -= 4
  }
  y -= 6
  drawFlow(DECENNALE_SOUS_TRAITANCE_ATTESTATION, fontBold, 10, 13, PDF_COLORS.text, "Activités")
  y -= 10
  if (optimizedExclusions.length > 0) {
    drawFlow(
      `Ne sont pas couverts : ${optimizedExclusions.join(" ; ")}.`,
      font,
      10,
      13,
      PDF_COLORS.text,
      "Activités"
    )
    y -= 14
  }
  const validite = afficherValiditeDecennale({ dateEffet: data.startDate, dateEcheance: data.endDate })
  drawFlow(
    `Période de validité : du ${validite.dateEffet} au ${validite.dateEcheance}.`,
    font,
    10,
    13,
    PDF_COLORS.text,
    "Activités"
  )
  drawFlow(
    "Renouvelable automatiquement du 01/01 au 31/12 des années suivantes.",
    font,
    10,
    13,
    PDF_COLORS.text,
    "Activités"
  )
  y -= 12
  drawFlow(`Prime annuelle TTC : ${formatEuro(data.premium)}.`, font, 10, 13, PDF_COLORS.text, "Activités")
  y -= 14
  if (y < PDF_PAGE.marginBottom + 140) continueAttestation("Garanties")
  drawTextPdf(page, "Garanties, montants et franchise", {
    x: PDF_PAGE.marginX,
    y,
    size: 14,
    font: fontBold,
    color: PDF_COLORS.text,
  })
  y -= 18
  const nameWidth = PDF_PAGE.contentWidth * 0.46
  const plafondWidth = PDF_PAGE.contentWidth * 0.3
  const franchiseWidth = PDF_PAGE.contentWidth * 0.24
  const xPlafond = PDF_PAGE.marginX + nameWidth
  const xFranchise = xPlafond + plafondWidth
  const innerWidth = (width: number) => width - 8
  const linesOf = (text: string, usedFont: typeof font, size: number, width: number) =>
    wrapLines(sanitizeForPdfLib(text), innerWidth(width), usedFont, size)
  const paintLines = (
    lines: string[],
    x: number,
    top: number,
    usedFont: typeof font,
    size: number,
    lineHeight: number,
    width: number,
    align: "left" | "right"
  ) => {
    let lineY = top
    for (const line of lines) {
      const textWidth = usedFont.widthOfTextAtSize(line, size)
      const drawX = align === "right" ? x + innerWidth(width) - textWidth : x
      drawTextPdf(page, line, { x: drawX, y: lineY, size, font: usedFont, color: PDF_COLORS.text })
      lineY -= lineHeight
    }
    return lines.length * lineHeight
  }
  if (y < PDF_PAGE.marginBottom + 28) continueAttestation("Garanties")
  paintLines(["Garantie"], PDF_PAGE.marginX, y, fontBold, 9, 12, nameWidth, "left")
  paintLines(linesOf("Plafond", fontBold, 9, plafondWidth), xPlafond, y, fontBold, 9, 12, plafondWidth, "right")
  paintLines(linesOf("Franchise", fontBold, 9, franchiseWidth), xFranchise, y, fontBold, 9, 12, franchiseWidth, "right")
  y -= 16
  for (const row of decennaleGarantieRows({ activites: activities })) {
    const nameLines = linesOf(row.nom, fontBold, 9, nameWidth)
    const descriptionLines = linesOf(row.description, font, 8, nameWidth)
    const ouvrageLines = (row.ouvrages ?? []).flatMap((ouvrage) => linesOf(`- ${ouvrage}`, font, 8, nameWidth))
    const leftHeight = (nameLines.length + descriptionLines.length + ouvrageLines.length) * 11
    const plafondLines = linesOf(row.plafond.replace(/\u20AC/g, "EUR"), fontBold, 8, plafondWidth)
    const franchiseLines = linesOf(row.franchise.replace(/\u20AC/g, "EUR"), fontBold, 8, franchiseWidth)
    const rightHeight = Math.max(plafondLines.length, franchiseLines.length) * 11
    const rowHeight = Math.max(leftHeight, rightHeight) + 8
    if (y < PDF_PAGE.marginBottom + rowHeight) continueAttestation("Garanties")
    const top = y
    let leftY = top
    leftY -= paintLines(nameLines, PDF_PAGE.marginX, leftY, fontBold, 9, 11, nameWidth, "left")
    leftY -= paintLines(descriptionLines, PDF_PAGE.marginX, leftY, font, 8, 11, nameWidth, "left")
    paintLines(ouvrageLines, PDF_PAGE.marginX, leftY, font, 8, 11, nameWidth, "left")
    paintLines(plafondLines, xPlafond, top, fontBold, 8, 11, plafondWidth, "right")
    paintLines(franchiseLines, xFranchise, top, fontBold, 8, 11, franchiseWidth, "right")
    y -= rowHeight
  }
  {
    const continued = drawClausesPaginated({
      pdfDoc,
      page,
      y,
      font,
      fontBold,
      logo: accelerantLogo,
      clauses: decennaleCadreCompletLines(),
      continuationTitle: "ATTESTATION — conditions particulières (suite)",
    })
    page = continued.page
    y = continued.y
  }
  y -= 10

  const closingHeight = 14 + 36 + 12 + 36 + 10 + 24 + 12 + SIGNATURE_BLOCK_HEIGHT
  if (y < PDF_PAGE.marginBottom + closingHeight) continueAttestation("Conditions d'effet")

  drawTextPdf(page, "Conditions d'effet", {
    x: PDF_PAGE.marginX,
    y,
    size: 11,
    font: fontBold,
    color: PDF_COLORS.text,
  })
  y -= 14
  drawFlow(
    manualCoverage
      ? MANUAL_ATTESTATION_COPY
      : certificateActive
      ? "Paiement reçu — risque accepté par l’assureur — pièces conformes."
      : "Paiement non reçu ou validation non finalisée — document non actif.",
    font,
    9,
    12,
    PDF_COLORS.text,
    "Conditions d'effet"
  )
  y -= 12
  drawFlow(ANTI_FRAUD_LINE, fontBold, 9, 12, PDF_COLORS.primary, "Conditions d'effet")
  y -= 10
  drawFlow(ATTESTATION_WARNING, fontBold, 9, 12, PDF_COLORS.text, "Conditions d'effet")
  y -= 12

  if (y < PDF_PAGE.marginBottom + SIGNATURE_BLOCK_HEIGHT) continueAttestation("Signature")
  const signatureTopY = y
  const signatureX = PDF_PAGE.width - PDF_PAGE.marginX - 180
  drawTextPdf(page, "Signature autorisée", {
    x: signatureX,
    y: signatureTopY,
    size: 9,
    font: fontBold,
    color: PDF_COLORS.text,
  })
  drawTextPdf(page, "Service émission attestations", {
    x: signatureX,
    y: signatureTopY - 14,
    size: 8,
    font,
    color: PDF_COLORS.muted,
  })
  drawTextPdf(page, "Optimum Assurance", {
    x: signatureX,
    y: signatureTopY - 25,
    size: 8,
    font,
    color: PDF_COLORS.muted,
  })
  const { width, outerStroke, innerStroke, borderGap, title, broker, orias, delegation, insurer, inkRgb } = DECENNALE_STAMP
  const ink = rgb(...inkRgb)
  const stampX = PDF_PAGE.marginX + outerStroke / 2
  const stampY = signatureTopY - 55
  const height = 68
  const inset = borderGap + (outerStroke + innerStroke) / 2
  page.drawRectangle({
    x: stampX, y: stampY, width, height, borderWidth: outerStroke, borderColor: ink,
  })
  page.drawRectangle({
    x: stampX + inset, y: stampY + inset,
    width: width - 2 * inset, height: height - 2 * inset, borderWidth: innerStroke, borderColor: ink,
  })
  const ruleY = signatureTopY - 29
  page.drawLine({
    start: { x: stampX + 11, y: ruleY }, end: { x: stampX + width - 11, y: ruleY },
    thickness: 0.6, color: ink,
  })
  const stampLine = (text: string, offset: number, size: number, face = font) => {
    drawTextPdf(page, text, {
      x: stampX + (width - face.widthOfTextAtSize(text, size)) / 2,
      y: signatureTopY - offset, font: face, size, color: ink,
    })
  }
  stampLine(title, 0, 8, fontBold)
  stampLine(broker, 14, 12, fontBold)
  stampLine(orias, 24, 8)
  stampLine(delegation, 38, 8)
  stampLine(insurer, 49, 9, fontBold)

  appendDecennaleActivityDetailsAnnex({
    pdfDoc,
    font,
    fontBold,
    accelerantLogo,
    activities,
    documentLabel: "attestation",
  })

  const bytes = await finalizeWithFooters(pdfDoc, font, fontBold)
  await assertDecennaleCertificateLayout(bytes, [{ layout: "platform" }])
  return bytes
}
