import { PDFDocument } from "pdf-lib"
import { SITE_URL } from "@/lib/site-url"
import { contractBundleLegalParagraphs } from "@/lib/legal-branding"
import { DEVOIR_CONSEIL_DECENNALE_PDF } from "@/lib/devoir-conseil"
import type { InsuranceData } from "../types"
import { formatEuro, formatGeneratedAt, validateDecennaleQuote } from "../shared/pdfUtils"
import { embedStandardFonts } from "../shared/initPdf"
import { loadAccelerantLogoImage } from "../shared/accelerantLogo"
import { finalizeWithFooters } from "../shared/finalizePdf"
import { ANTI_FRAUD_LINE, PDF_COLORS } from "../shared/pdfLayout"
import { appendDecennaleActivityDetailsAnnex } from "./activityDetailsAnnex"
import { decennaleConditionsParticulieresLines } from "@/lib/conditions-particulieres"
import { createPrintFlow } from "../shared/printFlow"
import { QUOTE_VALIDITY_DAYS } from "@/lib/quote-validity"
import { MANUAL_POLICY_COPY } from "@/lib/manual-contract-activation-presentation"

export type DecennaleQuotePolicyBundleMode = "proposition" | "contrat" | "signature"

/**
 * PDF unique : devis décennale + conditions particulières.
 * Mode `contrat` : titres adaptés + page de mentions légales (contrat actif).
 */
export async function generateDecennaleQuotePolicyBundle(
  data: InsuranceData,
  mode: DecennaleQuotePolicyBundleMode,
  { manualCoverage = false }: { manualCoverage?: boolean } = {}
): Promise<Uint8Array> {
  validateDecennaleQuote(data)

  const pdfDoc = await PDFDocument.create()
  const { font, fontBold } = await embedStandardFonts(pdfDoc)
  const accelerantLogo = await loadAccelerantLogoImage(pdfDoc)

  const layout = { pdf: pdfDoc, font, bold: fontBold, logo: accelerantLogo }
  const toSign = mode === "signature"
  const contractDocument = mode !== "proposition"
  const devisTitle =
    contractDocument
      ? "CONTRAT D’ASSURANCE — Responsabilité civile décennale"
      : "DEVIS — Assurance responsabilité civile décennale"
  const devisSub =
    contractDocument
      ? "Document unique : devis et conditions particulières"
      : "Assurance décennale professionnelle"

  const devis = createPrintFlow({ ...layout, title: devisTitle, reference: devisSub })
  devis.text(`N° ${data.contractNumber}`, { bold: true })
  devis.text(`Émis le ${formatGeneratedAt(data.createdAt)}`, { size: 9, gap: 10, color: PDF_COLORS.muted })
  devis.text(
    "Assureur : Accelerant Insurance — Distribution : Optimum Courtage (ORIAS LPS 28931947).",
    { size: 9, gap: 12, color: PDF_COLORS.muted }
  )
  devis.heading("Client")
  devis.text(data.clientName, { bold: true })
  if (data.siret) devis.text(`SIRET : ${data.siret}`)
  devis.text(data.address, { gap: 12 })
  devis.heading("Activités déclarées")
  devis.text(data.activities!.join(", "), { gap: 12 })
  devis.heading(toSign ? "Prime annuelle TTC" : "Prime TTC (indicative)")
  devis.text(formatEuro(data.premium), { size: 12, bold: true, gap: 8, color: PDF_COLORS.primary })

  if (mode === "proposition") {
    devis.text(`Validité du devis : ${QUOTE_VALIDITY_DAYS} jours à compter de la date d'émission.`, { size: 9, bold: true })
    devis.text("Devis non contractuel soumis à validation assureur.", { bold: true, gap: 12, color: PDF_COLORS.primary })
  } else {
    devis.text(
      toSign ? "Contrat présenté à la signature. La signature seule ne vaut ni prise d’effet des garanties, ni encaissement, ni autorisation de prélèvement."
        : manualCoverage ? MANUAL_POLICY_COPY
        : "Le présent document matérialise le contrat d’assurance souscrit ; il s’applique conjointement aux conditions générales, sous réserve de la prise d’effet et du paiement conforme aux modalités convenues.",
      { bold: true, gap: 12, color: PDF_COLORS.primary }
    )
  }

  devis.text(ANTI_FRAUD_LINE, { size: 9, color: PDF_COLORS.muted })
  devis.text(
    `CGV et conditions d’émission des attestations : ${SITE_URL}/cgv — ${SITE_URL}/conditions-attestations`,
    { size: 8, color: PDF_COLORS.muted }
  )

  const cpTitle =
    contractDocument
      ? "CONDITIONS PARTICULIÈRES — Assurance décennale (contrat)"
      : "CONDITIONS PARTICULIÈRES — Assurance décennale"
  const cpSub = contractDocument ? "Intégrées au document unique avec le devis" : "Contrat RC décennale"

  const conditions = createPrintFlow({ ...layout, title: cpTitle, reference: cpSub })
  conditions.text(`Contrat N° ${data.contractNumber}`, { size: 11, bold: true })
  conditions.text(`Document généré le ${formatGeneratedAt(data.createdAt)}`, { size: 9, gap: 10, color: PDF_COLORS.muted })

  const clauses: string[] = [
    "Assureur : Accelerant Insurance.",
    "Courtier : Optimum Courtage, ORIAS LPS 28931947.",
    "Optimum Courtage agit par délégation de Accelerant Insurance.",
    `Assuré : ${data.clientName}${data.siret ? ` — SIRET ${data.siret}` : ""}.`,
    `Adresse : ${data.address}.`,
    ...(toSign ? [`Date de prise d’effet : ${data.startDate}.`, `Échéance : ${data.endDate}.`] : [`Période : du ${data.startDate} au ${data.endDate}.`]),
    `Activités garanties : ${data.activities!.join(", ")}.`,
    `Prime annuelle TTC : ${formatEuro(data.premium)}.`,
    manualCoverage || toSign ? "Paiement : selon les modalités convenues dans le dossier contractuel."
      : "Paiement : prélèvement SEPA selon mandat et échéances contractuelles.",
    ...decennaleConditionsParticulieresLines().filter((line) => !toSign || !line.startsWith("Paiement :")),
    `Devoir de conseil : ${DEVOIR_CONSEIL_DECENNALE_PDF}`,
    "Le souscripteur atteste l’exactitude de ses déclarations. Signature et paiement valent engagement sous réserve d’acceptation du risque par l’assureur.",
    `Conditions générales et attestations : ${SITE_URL}/cgv — ${SITE_URL}/conditions-attestations`,
  ]

  for (const clause of clauses) conditions.text(clause, { size: 9, gap: 8 })

  if (contractDocument) {
    const mentions = createPrintFlow({
      ...layout, title: "MENTIONS LÉGALES ET CONTRACTUELLES",
      reference: manualCoverage || toSign ? "Document devis et conditions particulières" : "Document devis et conditions particulières — contrat en vigueur",
    })
    for (const para of contractBundleLegalParagraphs("decennale")) {
      mentions.text(para, { size: 9, gap: 12 })
    }
  }

  appendDecennaleActivityDetailsAnnex({
    pdfDoc,
    font,
    fontBold,
    accelerantLogo,
    activities: data.activities ?? [],
    documentLabel: contractDocument ? "Contrat" : "Devis",
  })

  return finalizeWithFooters(pdfDoc, font, fontBold)
}
