import { PDFDocument } from "pdf-lib"
import { SITE_URL } from "@/lib/site-url"
import type { InsuranceData } from "../types"
import { validateDecennaleQuote } from "../shared/pdfUtils"
import { embedStandardFonts } from "../shared/initPdf"
import { loadAccelerantLogoImage } from "../shared/accelerantLogo"
import { finalizeWithFooters } from "../shared/finalizePdf"
import { drawOptimumHeader } from "../shared/drawHeader"
import { ANTI_FRAUD_LINE, PDF_COLORS, PDF_PAGE } from "../shared/pdfLayout"
import { drawTextPdf, formatEuro, formatGeneratedAt } from "../shared/pdfUtils"
import { createPrintFlow } from "../shared/printFlow"
import { DEVOIR_CONSEIL_USEFUL_LINKS_LINE, getDevoirConseilText } from "@/lib/devoir-conseil"
import { DECENNALE_CLAUSE_BLOCS } from "@/lib/decennale-legal-clauses"
import { extractOptimizedExclusionLines } from "@/lib/optimized-exclusions"
import { appendDecennaleActivityDetailsAnnex } from "@/lib/pdf/decennale/activityDetailsAnnex"
import { decennaleConditionsParticulieresLines } from "@/lib/conditions-particulieres"
import { drawClausesPaginated } from "../shared/drawClauses"
import { QUOTE_VALIDITY_DAYS } from "@/lib/quote-validity"

/**
 * Devis décennale — pdf-lib, mentions légales Accelerant / délégation (pied de page).
 */
export async function generateDecennaleQuote(data: InsuranceData): Promise<Uint8Array> {
  validateDecennaleQuote(data)
  const activities = (data.activitiesHierarchy && data.activitiesHierarchy.length > 0)
    ? data.activitiesHierarchy
    : (data.activities ?? [])
  const optimizedExclusions = extractOptimizedExclusionLines({
    activityExclusions: data.activityExclusions,
  })

  const pdfDoc = await PDFDocument.create()
  const { font, fontBold } = await embedStandardFonts(pdfDoc)
  const accelerantLogo = await loadAccelerantLogoImage(pdfDoc)
  const info = createPrintFlow({
    pdf: pdfDoc, font, bold: fontBold, logo: accelerantLogo,
    title: "DEVIS — Assurance responsabilité civile décennale",
    reference: "Assurance décennale professionnelle",
  })
  const small = { size: 9, lineHeight: 12, color: PDF_COLORS.muted }
  const legal = { size: 8, lineHeight: 11, color: PDF_COLORS.muted }
  info.text(`N° ${data.contractNumber}`, { bold: true, gap: 0 })
  info.text(`Émis le ${formatGeneratedAt(data.createdAt)}`, { ...small, gap: 10 })
  info.text("Assureur : Accelerant Insurance — Distribution : Optimum Courtage (ORIAS LPS 28931947).", { ...small, gap: 16 })
  info.heading("Client")
  info.text(data.clientName, { bold: true })
  if (data.siret) info.text(`SIRET : ${data.siret}`, { gap: 8 })
  info.text(data.address, { gap: 18 })
  info.heading("Activités déclarées")
  info.text(activities.join("\n"), { lineHeight: 13, gap: 18 })
  info.heading("Prime TTC (indicative)")
  info.text(formatEuro(data.premium), { size: 12, bold: true, color: PDF_COLORS.primary })
  info.text("Protection juridique : garantie défense/recours selon les conditions contractuelles.", { ...small, gap: 6 })
  info.text(`Validité du devis : ${QUOTE_VALIDITY_DAYS} jours à compter de la date d'émission.`, { size: 9, bold: true })
  info.text("Devis non contractuel soumis à validation assureur.", { bold: true, color: PDF_COLORS.primary, gap: 12 })
  info.text(ANTI_FRAUD_LINE, { ...small, gap: 14 })
  info.text(
    `CGV et conditions d’émission des attestations : ${SITE_URL}/cgv — ${SITE_URL}/conditions-attestations`,
    legal
  )

  // L’annexe informative commence sur une nouvelle page.
  const page2 = pdfDoc.addPage([PDF_PAGE.width, PDF_PAGE.height])
  let y2 = drawOptimumHeader(
    page2,
    font,
    fontBold,
    "DEVIS — Annexe informative",
    "Portée, obligations et étapes de souscription",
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

  const details: string[] = [
    "1) Portée de la proposition : ce devis est indicatif et établi sur la base des informations déclarées par le souscripteur.",
    "2) Activités couvertes : seules les activités mentionnées au devis sont prises en compte lors de l’émission du contrat.",
    "3) Exclusions : les activités non déclarées, exclusions techniques prévues aux conditions générales, et sinistres hors champ légal ne sont pas couverts.",
    "4) Garanties, franchises et plafonds : ceux indiqués ci-dessous, repris aux conditions particulières lors de l’émission du contrat après validation du risque.",
    "5) Paiement : le contrat n’est effectif qu’après signature électronique et encaissement selon le parcours de paiement prévu.",
    "6) Pièces et conformité : des justificatifs complémentaires peuvent être exigés avant l’émission définitive (Kbis, identité, antécédents, etc.).",
    "7) Déclaration du risque : toute information inexacte ou omission significative peut entraîner révision, exclusion, résiliation ou nullité selon le cadre contractuel.",
    `8) Validité : la proposition est valable ${QUOTE_VALIDITY_DAYS} jours, sauf évolution du risque déclaré ou des conditions techniques de souscription.`,
    "9) Protection juridique : garantie défense/recours incluse selon les conditions contractuelles applicables.",
  ]

  const continued = drawClausesPaginated({
    pdfDoc, page: page2, y: y2, font, fontBold, logo: accelerantLogo,
    clauses: [...details, ...decennaleConditionsParticulieresLines()],
    continuationTitle: "DEVIS — Annexe (suite)",
  })
  const tail = createPrintFlow({
    pdf: pdfDoc, font, bold: fontBold, logo: accelerantLogo,
    initial: continued, title: "DEVIS — Annexe", reference: data.contractNumber,
  })
  tail.text(`Devoir de conseil : ${getDevoirConseilText("decennale")}`, { size: 9, lineHeight: 12, gap: 8 })
  tail.text(
    `${DECENNALE_CLAUSE_BLOCS.exclusionsResponsabiliteCivileDecennaleTitre} ${DECENNALE_CLAUSE_BLOCS.exclusionsResponsabiliteCivileDecennaleContenu}`,
    { size: 8, lineHeight: 11, gap: 8 }
  )
  tail.text(
    `${DECENNALE_CLAUSE_BLOCS.decheanceGarantieTitre} ${DECENNALE_CLAUSE_BLOCS.decheanceGarantieContenu}`,
    { size: 8, lineHeight: 11, gap: 8 }
  )
  if (optimizedExclusions.length > 0) {
    tail.text(`Ne sont pas couverts : ${optimizedExclusions.join(" ; ")}`, { size: 8, lineHeight: 11, gap: 8 })
  }
  tail.text(DEVOIR_CONSEIL_USEFUL_LINKS_LINE, { ...legal, gap: 10 })
  tail.text(
    "Souscription : ce document ne vaut pas attestation. La couverture démarre uniquement après validation et émission des pièces contractuelles.",
    { size: 9, lineHeight: 12, bold: true, color: PDF_COLORS.primary, gap: 10 }
  )
  tail.text(`Références : ${SITE_URL}/cgv — ${SITE_URL}/conditions-attestations`, { ...legal, gap: 10 })
  tail.text(ANTI_FRAUD_LINE, legal)

  appendDecennaleActivityDetailsAnnex({
    pdfDoc,
    font,
    fontBold,
    accelerantLogo,
    activities,
    documentLabel: "devis",
  })

  return finalizeWithFooters(pdfDoc, font, fontBold)
}
