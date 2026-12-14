import { PDFDocument } from "pdf-lib"
import { SITE_URL } from "@/lib/site-url"
import { DEVOIR_CONSEIL_TEXT_BY_PRODUCT, getDevoirConseilLinksLine } from "@/lib/devoir-conseil"
import { ANTI_FRAUD_LINE, PDF_PAGE } from "@/lib/pdf/shared/pdfLayout"
import { formatEuro } from "@/lib/pdf/shared/pdfUtils"
import { drawPrintParagraph } from "@/lib/pdf/shared/printFlow"
import { drawOptimumHeader } from "@/lib/pdf/shared/drawHeader"
import { embedStandardFonts } from "@/lib/pdf/shared/initPdf"
import { finalizeWithFooters } from "@/lib/pdf/shared/finalizePdf"
import { loadAccelerantLogoImage } from "@/lib/pdf/shared/accelerantLogo"
import { drawClausesPaginated } from "@/lib/pdf/shared/drawClauses"
import { assuranceTitreRegimeLines } from "@/lib/conditions-particulieres"
import type { AssuranceTitreContractConfig } from "@/lib/assurance-titre-contract-config"
import { MANUAL_ATTESTATION_COPY, MANUAL_POLICY_COPY } from "@/lib/manual-contract-activation-presentation"
import { drawAttestationQrRow, embedVerificationQr } from "@/lib/pdf/shared/qrCode"

export type AssuranceTitreDocumentData = {
  clientName: string
  siret?: string
  address: string
  validFrom: string
  validUntil: string
  referenceContrat: string
  config: AssuranceTitreContractConfig
}

type DrawPosition = {
  page: import("pdf-lib").PDFPage
  y: number
}

type DrawState = DrawPosition & { nextPage: () => DrawPosition }

function assureSpace(
  state: DrawState,
  minY: number
): DrawState {
  if (state.y <= minY) return { ...state, ...state.nextPage() }
  return state
}

function drawSectionTitle(
  state: DrawState,
  title: string,
  fontBold: import("pdf-lib").PDFFont
): DrawState {
  const ready = assureSpace(state, PDF_PAGE.marginBottom + 40)
  return { ...ready, ...drawPrintParagraph(ready, ready.nextPage, title, {
    font: fontBold, size: 10.5, lineHeight: 14, gap: 2,
  }) }
}

function drawParagraph(
  state: DrawState,
  text: string,
  font: import("pdf-lib").PDFFont,
  size = 9,
  lineHeight = 12
): DrawState {
  return { ...state, ...drawPrintParagraph(state, state.nextPage, text, { font, size, lineHeight, gap: 7 }) }
}

function drawRegime(
  pdfDoc: PDFDocument,
  state: DrawState,
  font: import("pdf-lib").PDFFont,
  fontBold: import("pdf-lib").PDFFont,
  logo: Awaited<ReturnType<typeof loadAccelerantLogoImage>>,
  continuationTitle: string
) {
  drawClausesPaginated({
    pdfDoc,
    page: state.page,
    y: state.y,
    font,
    fontBold,
    logo,
    clauses: assuranceTitreRegimeLines(),
    continuationTitle,
  })
}

function drawBullets(
  state: DrawState,
  items: readonly string[],
  font: import("pdf-lib").PDFFont
): DrawState {
  let next = state
  for (const item of items) {
    if (!item.trim()) continue
    next = drawParagraph(next, `• ${item}`, font, 9, 12)
  }
  return next
}

function buildCoveragePeriodLabel(config: AssuranceTitreContractConfig): string {
  return config.coverageDurationYears <= 1
    ? "Validité initiale : 1 an à compter de la prise d'effet."
    : `Validité initiale : ${config.coverageDurationYears} ans à compter de la prise d'effet.`
}

function buildRiskSummary(config: AssuranceTitreContractConfig): string[] {
  const items: string[] = []
  if (config.dossier.operationLabel) {
    items.push(`Opération : ${config.dossier.operationLabel}.`)
  }
  if (config.dossier.propertyTypeLabel) {
    items.push(`Type de bien : ${config.dossier.propertyTypeLabel}.`)
  }
  if (config.dossier.needLabel) {
    items.push(`Besoin principal : ${config.dossier.needLabel}.`)
  }
  if (config.dossier.capitalAmount) {
    items.push(`Montant déclaré de l'opération : ${formatEuro(config.dossier.capitalAmount)}.`)
  }
  if (config.dossier.riskLabels.length > 0) {
    items.push(`Points analysés : ${config.dossier.riskLabels.join(", ")}.`)
  }
  if (config.dossier.details) {
    items.push(`Précisions dossier : ${config.dossier.details}.`)
  }
  return items
}

function buildIdentityLines(data: AssuranceTitreDocumentData): string[] {
  const lines = [`Souscripteur : ${data.clientName}.`, `Adresse de facturation : ${data.address}.`]
  if (data.siret?.trim()) {
    lines.push(`SIRET : ${data.siret.trim()}.`)
  }
  if (data.config.dossier.contactName && data.config.dossier.contactName !== data.clientName) {
    lines.push(`Contact dossier : ${data.config.dossier.contactName}.`)
  }
  if (data.config.dossier.structureName && data.config.dossier.structureName !== data.clientName) {
    lines.push(`Structure : ${data.config.dossier.structureName}.`)
  }
  return lines
}

function buildPropertyLines(config: AssuranceTitreContractConfig): string[] {
  const lines: string[] = []
  const propertyLine = [
    config.dossier.propertyAddress,
    [config.dossier.propertyPostalCode, config.dossier.propertyCity].filter(Boolean).join(" "),
  ]
    .filter(Boolean)
    .join(", ")
  if (propertyLine) {
    lines.push(`Bien / actif : ${propertyLine}.`)
  }
  if (config.dossier.parties.length > 0) {
    lines.push(`Parties / conseils : ${config.dossier.parties.join(" · ")}.`)
  }
  if (config.dossier.availableDocuments.length > 0) {
    lines.push(`Pièces déclarées : ${config.dossier.availableDocuments.join(", ")}.`)
  }
  return lines
}

function buildGuaranteeLines(config: AssuranceTitreContractConfig, manualCoverage: boolean): string[] {
  return [
    "Garantie étudiée sur la base des déclarations du souscripteur et des pièces transmises.",
    "Couverture selon les conditions particulières, limites et exclusions prévues au dossier signé.",
    manualCoverage ? MANUAL_POLICY_COPY : "Activation après validation assureur et encaissement du règlement correspondant.",
    buildCoveragePeriodLabel(config),
  ]
}

export async function generateAssuranceTitrePolicyPdf(
  data: AssuranceTitreDocumentData,
  { manualCoverage = false }: { manualCoverage?: boolean } = {}
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create()
  const { font, fontBold } = await embedStandardFonts(pdfDoc)
  const accelerantLogo = await loadAccelerantLogoImage(pdfDoc)

  const makePage = (continuation = false) => {
    const page = pdfDoc.addPage([PDF_PAGE.width, PDF_PAGE.height])
    return {
      page,
      y: drawOptimumHeader(
        page,
        font,
        fontBold,
        "CONDITIONS PARTICULIERES — Assurance titre",
        continuation ? "Suite des conditions particulières" : "Parcours digital — proposition signee et contractualisee",
        accelerantLogo
      ),
    }
  }

  let state: DrawState = { ...makePage(), nextPage: () => makePage(true) }
  state = drawParagraph(state, `Référence contrat : ${data.referenceContrat}`, fontBold, 10, 13)
  state = drawParagraph(
    state,
    `Période déclarée : du ${data.validFrom} au ${data.validUntil}.`,
    font,
    9,
    12
  )

  state = assureSpace(state, 190)
  state = drawSectionTitle(state, "Identité du dossier", fontBold)
  state = drawBullets(state, buildIdentityLines(data), font)

  state = assureSpace(state, 190)
  state = drawSectionTitle(state, "Actif immobilier et contexte", fontBold)
  state = drawBullets(state, buildPropertyLines(data.config), font)
  state = drawBullets(state, buildRiskSummary(data.config), font)

  state = assureSpace(state, 190)
  state = drawSectionTitle(state, "Garantie et conditions", fontBold)
  state = drawBullets(state, buildGuaranteeLines(data.config, manualCoverage), font)

  state = assureSpace(state, 170)
  state = drawSectionTitle(state, "Prime et règlement", fontBold)
  state = drawBullets(
    state,
    [
      `Prime HT : ${formatEuro(data.config.primeAnnuelleHt)}.`,
      `Prime TTC : ${formatEuro(data.config.primeAnnuelleTtc)}.`,
      manualCoverage ? "Règlement selon les modalités convenues dans le dossier contractuel."
        : "Règlement prévu en une seule échéance via virement bancaire sécurisé (Mollie).",
    ],
    font
  )

  state = assureSpace(state, 150)
  state = drawParagraph(
    state,
    `Devoir de conseil : ${DEVOIR_CONSEIL_TEXT_BY_PRODUCT.assurance_titre.contenu}`,
    font,
    8.8,
    11
  )
  state = drawParagraph(state, getDevoirConseilLinksLine("assurance_titre"), font, 8, 10)
  state = drawParagraph(
    state,
    `Ressources utiles : ${SITE_URL}/espace-client — ${SITE_URL}/assurance-titre`,
    font,
    8,
    10
  )
  state = drawParagraph(state, ANTI_FRAUD_LINE, font, 8, 10)
  drawRegime(pdfDoc, state, font, fontBold, accelerantLogo, "ASSURANCE TITRE — régime juridique (suite)")

  return finalizeWithFooters(pdfDoc, font, fontBold)
}

export async function generateAssuranceTitreCertificatePdf(
  data: AssuranceTitreDocumentData,
  { manualCoverage = false }: { manualCoverage?: boolean } = {}
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create()
  const { font, fontBold } = await embedStandardFonts(pdfDoc)
  const accelerantLogo = await loadAccelerantLogoImage(pdfDoc)
  const makePage = (continuation = false): DrawPosition => {
    const page = pdfDoc.addPage([PDF_PAGE.width, PDF_PAGE.height])
    return {
      page,
      y: drawOptimumHeader(page, font, fontBold, "ATTESTATION DE GARANTIE — Assurance titre",
        continuation ? "Suite de l’attestation"
          : manualCoverage ? "Document officiel" : "Document émis après signature et enregistrement du paiement",
        accelerantLogo),
    }
  }

  let state: DrawState = { ...makePage(), nextPage: () => makePage(true) }
  if (manualCoverage) {
    const url = `${SITE_URL}/verify/${encodeURIComponent(data.referenceContrat)}`
    const qr = await embedVerificationQr(pdfDoc, url)
    state.y = drawAttestationQrRow(state.page, qr, font, fontBold, state.y, url)
  }
  state = drawParagraph(state, `Contrat : ${data.referenceContrat}`, fontBold, 10, 13)
  state = drawParagraph(state, `Souscripteur : ${data.clientName}`, font, 9, 12)
  state = drawParagraph(
    state,
    `Validité : du ${data.validFrom} au ${data.validUntil}.`,
    font,
    9,
    12
  )

  state = drawSectionTitle(state, "Dossier couvert", fontBold)
  state = drawBullets(
    state,
    [
      buildPropertyLines(data.config)[0] ?? "",
      data.config.dossier.operationLabel
        ? `Opération assurée : ${data.config.dossier.operationLabel}.`
        : "",
      data.config.dossier.propertyTypeLabel
        ? `Type d'actif : ${data.config.dossier.propertyTypeLabel}.`
        : "",
      data.config.dossier.capitalAmount
        ? `Montant de référence : ${formatEuro(data.config.dossier.capitalAmount)}.`
        : "",
    ],
    font
  )

  state = drawSectionTitle(state, "Synthèse de garantie", fontBold)
  state = drawBullets(
    state,
    [
      "Garantie activée sous réserve du strict respect des conditions particulières signées.",
      "Les limitations, exclusions, plafonds et franchises figurent dans le dossier contractuel remis au client.",
      buildCoveragePeriodLabel(data.config),
      manualCoverage ? MANUAL_ATTESTATION_COPY : `Prime acquittée : ${formatEuro(data.config.primeAnnuelleTtc)} TTC.`,
    ],
    font
  )

  if (data.config.dossier.riskLabels.length > 0) {
    state = drawSectionTitle(state, "Points suivis au dossier", fontBold)
    state = drawBullets(
      state,
      data.config.dossier.riskLabels.map((risk) => `${risk}.`),
      font
    )
  }

  state = drawParagraph(
    state,
    `Devoir de conseil : ${DEVOIR_CONSEIL_TEXT_BY_PRODUCT.assurance_titre.contenu}`,
    font,
    8.8,
    11
  )
  state = drawParagraph(state, getDevoirConseilLinksLine("assurance_titre"), font, 8, 10)
  state = drawParagraph(state, ANTI_FRAUD_LINE, font, 8, 10)
  drawRegime(pdfDoc, state, font, fontBold, accelerantLogo, "ATTESTATION TITRE — régime juridique (suite)")

  return finalizeWithFooters(pdfDoc, font, fontBold)
}
