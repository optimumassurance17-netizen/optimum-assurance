import { PDFDocument } from "pdf-lib"
import { SITE_URL } from "@/lib/site-url"
import { contractBundleLegalParagraphs } from "@/lib/legal-branding"
import type { InsuranceData } from "../types"
import { formatEuro, formatGeneratedAt, validateDoQuote } from "../shared/pdfUtils"
import { embedStandardFonts } from "../shared/initPdf"
import { loadAccelerantLogoImage } from "../shared/accelerantLogo"
import { finalizeWithFooters } from "../shared/finalizePdf"
import { ANTI_FRAUD_LINE, PDF_COLORS } from "../shared/pdfLayout"
import { doConstructionAddressLine, doGuaranteeAmountLine } from "@/lib/do-attestation-facts"
import { DEVOIR_CONSEIL_DO } from "@/lib/devoir-conseil"
import {
  DO_QUOTE_VALIDITY_DAYS,
  doConditionsParticulieresLines,
  doPropositionDetailLines,
} from "@/lib/conditions-particulieres"
import { createPrintFlow } from "../shared/printFlow"
import { MANUAL_POLICY_COPY } from "@/lib/manual-contract-activation-presentation"

export type DoQuotePolicyBundleMode = "proposition" | "contrat"

/**
 * PDF unique : devis DO + conditions particulières.
 * Mode `contrat` : titres et mentions adaptés + page de mentions légales (contrat actif).
 */
export async function generateDOQuotePolicyBundle(
  data: InsuranceData,
  mode: DoQuotePolicyBundleMode,
  { manualCoverage = false }: { manualCoverage?: boolean } = {}
): Promise<Uint8Array> {
  validateDoQuote(data)

  const pdfDoc = await PDFDocument.create()
  const { font, fontBold } = await embedStandardFonts(pdfDoc)
  const accelerantLogo = await loadAccelerantLogoImage(pdfDoc)

  const layout = { pdf: pdfDoc, font, bold: fontBold, logo: accelerantLogo }
  const devisTitle =
    mode === "contrat"
      ? "CONTRAT D’ASSURANCE — Dommages-ouvrage"
      : "DEVIS — Assurance dommages-ouvrage"
  const devisSub =
    mode === "contrat"
      ? "Document unique : devis et conditions particulières"
      : "Construction / maître d’ouvrage"

  const devis = createPrintFlow({ ...layout, title: devisTitle, reference: devisSub })
  devis.text(`N° ${data.contractNumber}`, { bold: true })
  devis.text(`Émis le ${formatGeneratedAt(data.createdAt)}`, { size: 9, gap: 10, color: PDF_COLORS.muted })
  devis.text(
    "Assureur : Accelerant Insurance — Distribution : Optimum Courtage (ORIAS LPS 28931947).",
    { size: 9, gap: 12, color: PDF_COLORS.muted }
  )
  devis.heading("Maître d'ouvrage / client")
  devis.text(data.clientName, { bold: true })
  devis.text(data.address, { gap: 12 })
  devis.heading("Opération de construction")
  devis.text(data.projectName!, { bold: true })
  devis.text(doConstructionAddressLine(data.projectAddress))
  devis.text(doGuaranteeAmountLine(data.constructionCost, formatEuro), { size: 14, bold: true, gap: 10 })
  if (data.constructionNature) {
    devis.text(`Nature des travaux : ${data.constructionNature}`, { gap: 12 })
  }
  devis.heading("Prime TTC (indicative)")
  devis.text(formatEuro(data.premium), { size: 12, bold: true, color: PDF_COLORS.primary })
  devis.text("Franchise : aucune (garantie obligatoire DO).", { size: 9, color: PDF_COLORS.muted })
  devis.text(
    "Protection juridique : défense/recours selon les conditions contractuelles applicables.",
    { size: 9, gap: 12, color: PDF_COLORS.muted }
  )

  if (mode === "proposition") {
    devis.text(`Validité du devis : ${DO_QUOTE_VALIDITY_DAYS} jours à compter de la date d'émission.`, { size: 9, bold: true })
    devis.text("Devis non contractuel soumis à validation assureur.", { bold: true, gap: 12, color: PDF_COLORS.primary })
  } else {
    devis.text(
      manualCoverage ? MANUAL_POLICY_COPY
        : "Le présent document matérialise le contrat d’assurance souscrit ; il s’applique conjointement aux conditions générales, sous réserve de la prise d’effet et du paiement conforme aux modalités convenues.",
      { bold: true, gap: 12, color: PDF_COLORS.primary }
    )
  }

  devis.text(ANTI_FRAUD_LINE, { size: 9, color: PDF_COLORS.muted })
  devis.text(
    `CG dommage ouvrage : ${SITE_URL}/conditions-generales-dommage-ouvrage — CGV : ${SITE_URL}/cgv — attestations : ${SITE_URL}/conditions-attestations`,
    { size: 8, gap: 10, color: PDF_COLORS.muted }
  )
  devis.heading("Devoir de conseil")
  devis.text(DEVOIR_CONSEIL_DO.contenu, { size: 8, gap: 8, color: PDF_COLORS.muted })
  for (const clause of doPropositionDetailLines({ activities: data.activities, mode })) {
    if (clause.trim()) devis.text(clause, { size: 9, gap: 8 })
  }

  const cpTitle =
    mode === "contrat"
      ? "CONDITIONS PARTICULIÈRES — Dommages-ouvrage (contrat)"
      : "CONDITIONS PARTICULIÈRES — Dommages-ouvrage"
  const cpSub = mode === "contrat" ? "Intégrées au document unique avec le devis" : "Contrat DO"

  const conditions = createPrintFlow({ ...layout, title: cpTitle, reference: cpSub })
  conditions.text(`Contrat N° ${data.contractNumber}`, { size: 11, bold: true })
  conditions.text(`Document généré le ${formatGeneratedAt(data.createdAt)}`, { size: 9, gap: 10, color: PDF_COLORS.muted })

  const clauses: string[] = [
    "Assureur : Accelerant Insurance.",
    "Courtier : Optimum Courtage, ORIAS LPS 28931947.",
    "Optimum Courtage agit par délégation de Accelerant Insurance.",
    `Souscripteur : ${data.clientName}.`,
    `Adresse : ${data.address}.`,
    `Chantier / opération : ${data.projectName} — ${doConstructionAddressLine(data.projectAddress)}`,
    doGuaranteeAmountLine(data.constructionCost, formatEuro),
    data.constructionNature ? `Nature de la construction : ${data.constructionNature}.` : "",
    `Période couverte : du ${data.startDate} au ${data.endDate}.`,
    `Prime TTC : ${formatEuro(data.premium)}.`,
    "Franchise : aucune (garantie obligatoire dommages-ouvrage).",
    "Protection juridique : garantie défense/recours selon les conditions contractuelles applicables.",
    ...doConditionsParticulieresLines(),
    "Paiement : selon modalités contractuelles (virement ou prélèvement selon proposition).",
    `Devoir de conseil : ${DEVOIR_CONSEIL_DO.contenu}`,
    "Le souscripteur atteste l’exactitude des informations techniques. La garantie est subordonnée à l’étude du dossier et à l’acceptation du risque par l’assureur.",
    `Références : ${SITE_URL}/conditions-generales-dommage-ouvrage — ${SITE_URL}/cgv — ${SITE_URL}/conditions-attestations`,
  ]
  for (const clause of clauses) {
    if (clause.trim()) conditions.text(clause, { size: 9, gap: 8 })
  }

  if (mode === "contrat") {
    const mentions = createPrintFlow({
      ...layout, title: "MENTIONS LÉGALES ET CONTRACTUELLES",
      reference: manualCoverage ? "Document devis et conditions particulières" : "Document devis et conditions particulières — contrat en vigueur",
    })
    for (const para of contractBundleLegalParagraphs("do")) {
      mentions.text(para, { size: 9, gap: 12 })
    }
  }

  return finalizeWithFooters(pdfDoc, font, fontBold)
}
