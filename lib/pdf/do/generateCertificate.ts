import { PDFDocument } from "pdf-lib"
import { MANUAL_ATTESTATION_COPY } from "@/lib/manual-contract-activation-presentation"
import { SITE_URL } from "@/lib/site-url"
import type { InsuranceCertificateData } from "../types"
import { formatEuro, formatGeneratedAt, validateCertificateData } from "../shared/pdfUtils"
import { embedStandardFonts } from "../shared/initPdf"
import { loadAccelerantLogoImage } from "../shared/accelerantLogo"
import { finalizeWithFooters } from "../shared/finalizePdf"
import { ANTI_FRAUD_LINE, ATTESTATION_WARNING, PDF_COLORS } from "../shared/pdfLayout"
import { drawAttestationQrRow, embedVerificationQr } from "../shared/qrCode"
import { doConstructionAddressLine, doGuaranteeAmountLine } from "@/lib/do-attestation-facts"
import { DO_GARANTIES_LEGALES } from "@/lib/nomenclature-activites"
import { doCadreCompletLines } from "@/lib/conditions-particulieres"
import { createPrintFlow } from "../shared/printFlow"
import { texteIndiqueClosCouvert } from "@/lib/do-options-lots"

/**
 * Attestation DO — projet, adresse, nature construction, QR.
 */
export async function generateDOCertificate(
  data: InsuranceCertificateData,
  { manualCoverage = false }: { manualCoverage?: boolean } = {}
): Promise<Uint8Array> {
  if (data.productType !== "do") {
    throw new Error("generateDOCertificate : productType doit être do")
  }
  validateCertificateData(data)
  const certificateActive = manualCoverage || (data.paymentConfirmed && data.insurerValidated)

  const pdfDoc = await PDFDocument.create()
  const { font, fontBold } = await embedStandardFonts(pdfDoc)
  const verifyUrl = `${SITE_URL}/verify/${encodeURIComponent(data.contractNumber)}`
  const qrImage = await embedVerificationQr(pdfDoc, verifyUrl)
  const accelerantLogo = await loadAccelerantLogoImage(pdfDoc)

  const flow = createPrintFlow({
    pdf: pdfDoc,
    font,
    bold: fontBold,
    title: certificateActive ? "ATTESTATION D’ASSURANCE — Dommages-ouvrage" : "DOCUMENT DE SUIVI — Dommages-ouvrage",
    reference: certificateActive ? "Document officiel" : "Non payé / non actif",
    logo: accelerantLogo,
    firstPageIntro: (page, y) => drawAttestationQrRow(page, qrImage, font, fontBold, y, verifyUrl),
  })
  if (!certificateActive) {
    flow.text(
      "STATUT : NON PAYE / NON ACTIF — ce document ne vaut pas attestation définitive. L’attestation DO devient valable uniquement après encaissement, contrôle du dossier et acceptation du risque.",
      { bold: true, gap: 8, color: PDF_COLORS.primary }
    )
  }

  flow.text(`N° ${data.contractNumber}`, { size: 11, bold: true })
  flow.text(`Émis le ${formatGeneratedAt(data.createdAt)}`, { size: 9, gap: 10, color: PDF_COLORS.muted })
  flow.text(
    "La présente attestation est établie pour justifier de l’assurance obligatoire prévue aux articles L. 242-1 et L. 242-2 du Code des assurances.",
    { size: 9, gap: 12 }
  )
  flow.heading("Assuré")
  flow.text(data.clientName, { bold: true })
  flow.text(data.address, { gap: 12 })
  flow.heading("Projet de construction")
  flow.text(data.projectName!, { bold: true })
  flow.text(doConstructionAddressLine(data.projectAddress))
  flow.text(doGuaranteeAmountLine(data.constructionCost, formatEuro), { size: 14, bold: true })
  flow.text(
    "La garantie dommages-ouvrage couvre le coût de réparation des dommages, dans la limite de ce montant.",
    { size: 9, gap: 8, color: PDF_COLORS.muted }
  )
  if (data.constructionNature) {
    flow.text(`Nature : ${data.constructionNature}`)
  }
  if (data.activityExclusions?.length) {
    flow.heading("Exclusion(s) d'activité :")
    for (const clause of data.activityExclusions) flow.text(clause, { size: 9 })
  }
  if (data.activities?.length) {
    flow.heading("Caractéristiques de l'opération déclarées au contrat :")
    for (const clause of data.activities) flow.text(clause, { size: 9 })
  }
  flow.text(
    `Validité affichée : du ${data.startDate} au ${data.endDate}. La garantie obligatoire court dix ans à compter de la réception et n'est pas résiliable.`
  )
  if (data.activities?.some((line) => texteIndiqueClosCouvert(line))) {
    flow.text("Garantie limitée au clos et couvert. Cette limitation est indiquée aux acquéreurs et figure sur les actes.")
  }
  flow.text(`Prime TTC : ${formatEuro(data.premium)}.`, { gap: 12 })
  flow.heading("Garanties")
  for (const row of [DO_GARANTIES_LEGALES.I1, DO_GARANTIES_LEGALES.I2, DO_GARANTIES_LEGALES.I3]) {
    flow.heading(`${row.libelle} — ${row.duree}`)
    flow.text(row.description, { gap: 8 })
  }
  flow.text("Franchise : aucune (garantie obligatoire dommages-ouvrage).", { size: 9, gap: 12, color: PDF_COLORS.muted })
  for (const clause of doCadreCompletLines()) {
    if (clause.trim()) flow.text(clause, { size: 9, gap: 8 })
  }
  flow.heading("Conditions d'effet")
  flow.text(
    manualCoverage ? MANUAL_ATTESTATION_COPY
      : certificateActive ? "Paiement reçu — risque accepté par l’assureur — dossier technique conforme."
        : "Paiement non reçu ou validation non finalisée — document non actif.",
    { size: 9, gap: 12 }
  )
  flow.text(ANTI_FRAUD_LINE, { size: 9, bold: true, gap: 10, color: PDF_COLORS.primary })
  flow.text(ATTESTATION_WARNING, { size: 9, bold: true })

  return finalizeWithFooters(pdfDoc, font, fontBold)
}
