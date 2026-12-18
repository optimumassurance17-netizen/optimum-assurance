import { PDFDocument, StandardFonts } from "pdf-lib"
import type { InsuranceContract } from "@/lib/prisma-client"
import { createSupabaseServiceClient } from "@/lib/supabase"
import { ESIGN_BUCKET_SIGNED } from "@/lib/esign/buckets"
import { generateDecennaleCertificate } from "@/lib/pdf/decennale/generateCertificate"
import { generateDecennaleQuotePolicyBundle } from "@/lib/pdf/decennale/generateQuotePolicyBundle"
import { generateDOCertificate } from "@/lib/pdf/do/generateCertificate"
import { generateDOQuotePolicyBundle } from "@/lib/pdf/do/generateQuotePolicyBundle"
import { canIssueRcFabCertificate, CONTRACT_STATUS } from "@/lib/insurance-contract-status"
import type { InsuranceCertificateData, InsuranceData } from "@/lib/pdf/types"
import { invoiceSettlementCopy } from "@/lib/contract-client-documents"
import { factureDecennaleLignes } from "@/lib/facture-montants"
import { FRAIS_GESTION_PRELEVEMENT } from "@/lib/types"
import { SITE_URL } from "@/lib/site-url"
import { parseActivitiesJson, parseExclusionsJson } from "@/lib/insurance-contract-activities"
import { parseDoConstructionCost } from "@/lib/do-attestation-facts"
import { loadAccelerantLogoImage } from "@/lib/pdf/shared/accelerantLogo"
import { formatEuro } from "@/lib/pdf/shared/pdfUtils"
import { createPrintFlow } from "@/lib/pdf/shared/printFlow"
import { finalizeWithFooters } from "@/lib/pdf/shared/finalizePdf"
import { generateQuarterlyScheduleInsurancePdf } from "@/lib/insurance-contract-schedule-pdf"
import { periodiciteSepaDecennale } from "@/lib/decennale-sepa-periodicite"
import { primeEcheanceDecennale } from "@/lib/premium"
import { doConditionsParticulieresLines } from "@/lib/conditions-particulieres"
import { drawClausesPaginated } from "@/lib/pdf/shared/drawClauses"
import { drawOptimumHeader } from "@/lib/pdf/shared/drawHeader"
import { PDF_PAGE } from "@/lib/pdf/shared/pdfLayout"
import { extractStructuredActivities } from "@/lib/activity-hierarchy-format"
import { extractOptimizedExclusionLines } from "@/lib/optimized-exclusions"
import {
  generateRcFabBatteriesCertificatePdf,
  generateRcFabBatteriesFicPdf,
  generateRcFabBatteriesPolicyPdf,
  generateRcFabBatteriesQuotePdf,
} from "@/lib/pdf/rc-fabriquant/generateDossier"
import { readRcFabDossierConfig } from "@/lib/rc-fabriquant-dossier-config"
import {
  generateAssuranceTitreCertificatePdf,
  generateAssuranceTitrePolicyPdf,
} from "@/lib/pdf/assurance-titre/generateDossier"
import { readAssuranceTitreContractConfig } from "@/lib/assurance-titre-contract-config"
import {
  getInsuranceProductLabel,
  insuranceProductHasSchedule,
} from "@/lib/insurance-product"
import { afficherValiditeDecennale } from "@/lib/decennale-validite"
import { calendarDateInParis, isoToFrenchDate } from "@/lib/decennale-reprise-passe"
import { isManualContractCoverageInForce } from "@/lib/manual-contract-activation-policy"
import { MANUAL_ATTESTATION_UNAVAILABLE } from "@/lib/manual-contract-activation-presentation"
import { PdfValidationError } from "@/lib/pdf/errors"
import { SignedPdfUnavailableError } from "@/lib/esign/read-signed-pdf"
import { asJsonObject } from "@/lib/json-object"
import { LOCAL_DOCUMENT_KEY_PREFIX, LOCAL_SIGNED_DOCUMENT_TYPE, readContractObject } from "@/lib/esign/local-signature-fallback"

type ContractForPdf = InsuranceContract & { manualActivation?: { effectiveDate: Date } | null }

/** Une mise en effet ne modifie pas le devis signé ni la nature des CP/CG, même après suspension. */
function platformQuotePolicyBundleMode(c: ContractForPdf): "proposition" | "contrat" {
  return c.manualActivation || c.status === CONTRACT_STATUS.active ? "contrat" : "proposition"
}

function coverageDate(c: ContractForPdf, date: Date): string {
  return c.manualActivation
    ? isoToFrenchDate(calendarDateInParis(date))
    : date.toLocaleDateString("fr-FR")
}

function contractToInsuranceData(c: ContractForPdf): InsuranceData {
  if (c.productType !== "decennale" && c.productType !== "do") {
    throw new Error("INSURANCE_DATA_UNSUPPORTED_PRODUCT")
  }
  const activities = parseActivitiesJson(c.activitiesJson)
  const exclusions = parseExclusionsJson(c.exclusionsJson)
  const vf = c.validFrom ?? c.paidAt ?? c.createdAt
  const vu = c.validUntil ?? c.createdAt
  const decennale =
    c.productType === "decennale"
      ? afficherValiditeDecennale({
          dateEffet: isoToFrenchDate(calendarDateInParis(vf)),
          dateEcheance: c.validUntil ? isoToFrenchDate(calendarDateInParis(c.validUntil)) : "",
        })
      : null
  const optimizedExclusions = extractOptimizedExclusionLines({
    activityExclusions: exclusions,
  })
  return {
    productType: c.productType,
    clientName: c.clientName,
    siret: c.siret ?? undefined,
    address: c.address,
    activities: activities.length ? activities : undefined,
    activitiesHierarchy: extractStructuredActivities({
      activities: activities,
      activitiesHierarchy: activities,
    }),
    activityExclusions:
      optimizedExclusions.length > 0
        ? optimizedExclusions
        : exclusions.length
          ? exclusions
          : undefined,
    projectName: c.projectName ?? undefined,
    projectAddress: c.projectAddress ?? undefined,
    constructionNature: c.constructionNature ?? undefined,
    constructionCost: parseDoConstructionCost(activities) ?? undefined,
    startDate: decennale?.dateEffet ?? coverageDate(c, vf),
    endDate: decennale?.dateEcheance ?? coverageDate(c, vu),
    premium: c.premium,
    contractNumber: c.contractNumber,
    createdAt: c.createdAt.toISOString(),
  }
}

function toCertificateData(c: ContractForPdf): InsuranceCertificateData {
  const base = contractToInsuranceData(c)
  return {
    ...base,
    createdAt: c.manualActivation ? new Date().toISOString() : base.createdAt,
    paymentConfirmed: !!c.paidAt,
    insurerValidated: !!c.insurerValidatedAt,
  }
}

async function generateSimpleInvoicePdf(c: ContractForPdf): Promise<Uint8Array> {
  const manualPayment = c.manualActivation && c.paidAt
    ? await (await import("@/lib/prisma")).prisma.contractLifecyclePayment.findFirst({
        where: { contractId: c.id, status: "paid", paidAt: { not: null } },
        orderBy: [{ paidAt: "desc" }, { id: "desc" }],
        select: { amount: true, paidAt: true },
      })
    : null
  if (c.manualActivation && !manualPayment?.paidAt) {
    throw new Error("DOC_NOT_AVAILABLE_FOR_PRODUCT")
  }
  const paidAt = manualPayment?.paidAt ?? c.paidAt
  const pdf = await PDFDocument.create()
  const font = await pdf.embedFont(StandardFonts.Helvetica)
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold)
  const accelLogo = await loadAccelerantLogoImage(pdf)
  const invoicePaid = Boolean(paidAt)
  const flow = createPrintFlow({
    pdf, font, bold, logo: accelLogo,
    title: manualPayment ? "REÇU DE RÈGLEMENT" : invoicePaid ? "FACTURE ACQUITTÉE" : "FACTURE",
    reference: `Contrat ${c.contractNumber}`,
  })
  const produitLib =
    c.productType === "rc_fabriquant"
      ? "RC Fabriquant (devis signé)"
      : c.productType === "assurance_titre"
        ? "Assurance titre"
        : getInsuranceProductLabel(c.productType)
  flow.text(manualPayment ? "Montant encaissé (règlement ci-dessous)" : invoicePaid ? "Statut : PAYÉ / ACQUITTÉ" : "Statut : NON PAYÉ / À RÉGLER", { size: 11, bold: true })
  flow.text(`Produit : ${produitLib}`)
  flow.text(`Client : ${c.clientName}`)
  if (c.address) flow.text(`Adresse : ${c.address}`)
  const decennalePeriodicite =
    c.productType === "decennale" && !c.manualActivation ? await periodiciteSepaDecennale(c.userId) : null
  const lignesDecennale =
    decennalePeriodicite != null
      ? factureDecennaleLignes({
          primeAnnuelle: c.premium,
          fraisGestion: FRAIS_GESTION_PRELEVEMENT,
          montantPaye:
            primeEcheanceDecennale(c.premium, decennalePeriodicite) + FRAIS_GESTION_PRELEVEMENT,
          periodicite: decennalePeriodicite,
        })
      : null
  if (lignesDecennale) {
    flow.table(["Désignation", "Montant TTC"], [
      [lignesDecennale.libelleEcheance, formatEuro(lignesDecennale.montantEcheance)],
      ["Frais de gestion prélèvement", formatEuro(lignesDecennale.fraisGestion)],
      [invoicePaid ? "Total TTC réglé" : "Total TTC à régler", formatEuro(lignesDecennale.montantTotalPaye)],
    ], 2)
    flow.text(`${lignesDecennale.libelleSuite}. Prime annuelle de référence ${formatEuro(c.premium)} TTC.`, { size: 9 })
  } else {
    flow.table(["Désignation", "Montant TTC"], [[produitLib, formatEuro(manualPayment?.amount ?? c.premium)]], 0)
  }
  const settlement = c.manualActivation
    ? { method: "Selon les modalités convenues", note: "Ce reçu atteste uniquement le règlement indiqué." }
    : lignesDecennale
    ? {
        method: "Carte bancaire (Mollie), puis prélèvement SEPA",
        note: lignesDecennale.libelleSuite,
      }
    : invoiceSettlementCopy(c.productType)
  flow.text(`Moyen de paiement : ${settlement.method}`)
  flow.text(settlement.note, { size: 9 })
  if (paidAt) {
    flow.text(`Date de règlement : ${paidAt.toLocaleString("fr-FR", { timeZone: "Europe/Paris" })}`, { size: 9 })
  } else {
    flow.text("Cette facture n’est pas acquittée tant que le règlement n’est pas confirmé.", { size: 9, bold: true })
  }
  flow.text(`Références : ${SITE_URL}/cgv`, { size: 8 })
  if (c.productType === "do") {
    const legalPage = pdf.addPage([PDF_PAGE.width, PDF_PAGE.height])
    const legalY = drawOptimumHeader(
      legalPage,
      font,
      bold,
      "FACTURE — conditions de la garantie dommages-ouvrage",
      c.contractNumber,
      accelLogo
    )
    drawClausesPaginated({
      pdfDoc: pdf,
      page: legalPage,
      y: legalY,
      font,
      fontBold: bold,
      logo: accelLogo,
      clauses: doConditionsParticulieresLines(),
      continuationTitle: "FACTURE — conditions (suite)",
    })
  }
  return finalizeWithFooters(pdf, font, bold)
}

export type DocPdfType = "quote" | "fic" | "policy" | "certificate" | "invoice" | "schedule"

async function loadSignedQuotePdfBytes(storageKey: string, contract: ContractForPdf): Promise<Uint8Array> {
  if (storageKey.startsWith(LOCAL_DOCUMENT_KEY_PREFIX)) {
    const { readSignedPdf } = await import("@/lib/esign/read-signed-pdf")
    const id = storageKey.slice(LOCAL_DOCUMENT_KEY_PREFIX.length).trim()
    const { prisma } = await import("@/lib/prisma")
    const doc = id
      ? await prisma.document.findUnique({
          where: { id },
          select: { type: true, data: true, userId: true },
        })
      : null
    const stored = doc?.type === LOCAL_SIGNED_DOCUMENT_TYPE &&
      (doc.userId === contract.userId || (!contract.manualActivation && contract.userId === null))
      ? readContractObject(doc.data)
      : null
    const context = asJsonObject(stored?.context)
    if (contract.productType === "do"
      ? stored?.insuranceContractId !== contract.id
      : (contract.manualActivation || contract.productType === "decennale") && context.contractNumber !== contract.contractNumber) {
      throw new SignedPdfUnavailableError()
    }
    return readSignedPdf(stored)
  }

  return loadRemoteSignedQuotePdf(storageKey)
}

export async function loadRemoteSignedQuotePdf(storageKey: string): Promise<Uint8Array> {
  const supabase = createSupabaseServiceClient()
  if (!supabase) {
    throw new Error("Supabase non configuré — impossible de charger le devis signé.")
  }
  const { data, error } = await supabase.storage.from(ESIGN_BUCKET_SIGNED).download(storageKey)
  if (error || !data) {
    throw new Error("Fichier PDF signé introuvable ou expiré.")
  }
  const bytes = new Uint8Array(await data.arrayBuffer())
  if (new TextDecoder().decode(bytes.subarray(0, 5)) !== "%PDF-") {
    throw new SignedPdfUnavailableError()
  }
  return bytes
}

function toRcFabDossierData(c: ContractForPdf) {
  const cfg = readRcFabDossierConfig(c.exclusionsJson, c.premium, c.contractNumber)
  const vf = c.validFrom ?? c.paidAt ?? c.createdAt
  const vu = c.validUntil ?? c.createdAt
  return {
    nomSociete: c.clientName,
    siret: c.siret ?? undefined,
    adresse: c.address,
    activite: cfg.activite,
    dateEffet: coverageDate(c, vf),
    dateEcheance: coverageDate(c, vu),
    referenceContrat: c.contractNumber,
    config: cfg,
    demandeLines: cfg.demandeLignes,
  } as const
}

function toAssuranceTitreDossierData(c: ContractForPdf) {
  const cfg = readAssuranceTitreContractConfig(c.exclusionsJson, c.premium, c.contractNumber)
  const vf = c.validFrom ?? c.paidAt ?? c.createdAt
  const vu =
    c.validUntil ??
    (() => {
      const next = new Date(vf)
      next.setFullYear(next.getFullYear() + cfg.coverageDurationYears)
      return next
    })()
  return {
    clientName: c.clientName,
    siret: c.siret ?? undefined,
    address: c.address,
    validFrom: coverageDate(c, vf),
    validUntil: coverageDate(c, vu),
    referenceContrat: c.contractNumber,
    config: cfg,
  } as const
}

export function renderExistingDecennaleContractForSignature(c: InsuranceContract): Promise<Uint8Array> {
  const data = contractToInsuranceData(c)
  return generateDecennaleQuotePolicyBundle({
    ...data,
    startDate: c.validFrom ? isoToFrenchDate(calendarDateInParis(c.validFrom)) : "À confirmer avant la prise d’effet",
    endDate: c.validUntil ? isoToFrenchDate(calendarDateInParis(c.validUntil)) : "À confirmer avant la prise d’effet",
  }, "signature")
}

export async function renderContractPdf(c: ContractForPdf, docType: DocPdfType): Promise<Uint8Array> {
  const manualCoverage = Boolean(c.manualActivation)
  if (docType === "schedule") {
    if (manualCoverage || !insuranceProductHasSchedule(c.productType)) {
      throw new Error("DOC_NOT_AVAILABLE_FOR_PRODUCT")
    }
    return generateQuarterlyScheduleInsurancePdf(c)
  }
  if (docType === "invoice") {
    return generateSimpleInvoicePdf(c)
  }
  if (docType === "fic") {
    if (c.productType !== "rc_fabriquant") {
      throw new Error("DOC_NOT_AVAILABLE_FOR_PRODUCT")
    }
    return generateRcFabBatteriesFicPdf(toRcFabDossierData(c))
  }
  if (docType === "quote") {
    const signedKey = c.signedQuoteStorageKey?.trim()
    if (manualCoverage && !signedKey) throw new SignedPdfUnavailableError()
    if (signedKey && (manualCoverage || c.productType === "do" || c.productType === "rc_fabriquant" || c.productType === "assurance_titre" ||
      (c.productType === "decennale" && signedKey.startsWith(LOCAL_DOCUMENT_KEY_PREFIX)))) {
      return loadSignedQuotePdfBytes(signedKey, c)
    }
    if (c.productType === "rc_fabriquant") {
      return generateRcFabBatteriesQuotePdf(toRcFabDossierData(c))
    }
    if (c.productType === "assurance_titre") {
      return generateAssuranceTitrePolicyPdf(toAssuranceTitreDossierData(c), { manualCoverage })
    }
    if (c.productType === "do") {
      const data = contractToInsuranceData(c)
      return generateDOQuotePolicyBundle(data, platformQuotePolicyBundleMode(c), { manualCoverage })
    }
    if (c.productType === "decennale") {
      const data = contractToInsuranceData(c)
      return generateDecennaleQuotePolicyBundle(data, platformQuotePolicyBundleMode(c), { manualCoverage })
    }
    throw new Error("UNKNOWN_PRODUCT_TYPE")
  }
  if (docType === "policy") {
    if (c.productType === "rc_fabriquant") {
      return generateRcFabBatteriesPolicyPdf(toRcFabDossierData(c))
    }
    if (c.productType === "assurance_titre") {
      return generateAssuranceTitrePolicyPdf(toAssuranceTitreDossierData(c), { manualCoverage })
    }
    if (c.productType === "do") {
      const data = contractToInsuranceData(c)
      return generateDOQuotePolicyBundle(data, platformQuotePolicyBundleMode(c), { manualCoverage })
    }
    if (c.productType === "decennale") {
      const data = contractToInsuranceData(c)
      return generateDecennaleQuotePolicyBundle(data, platformQuotePolicyBundleMode(c), { manualCoverage })
    }
    throw new Error("UNKNOWN_PRODUCT_TYPE")
  }
  if (docType === "certificate") {
    if (manualCoverage && !isManualContractCoverageInForce(c)) {
      throw new PdfValidationError(MANUAL_ATTESTATION_UNAVAILABLE, "CERTIFICATE_BLOCKED")
    }
    if (c.productType === "rc_fabriquant") {
      if (!manualCoverage && !canIssueRcFabCertificate(c.status, c.paidAt)) throw new Error("CERTIFICATE_NOT_ALLOWED")
      return generateRcFabBatteriesCertificatePdf(toRcFabDossierData(c), { manualCoverage })
    }
    if (c.productType === "assurance_titre") {
      return generateAssuranceTitreCertificatePdf(toAssuranceTitreDossierData(c), { manualCoverage })
    }
    const cert = toCertificateData(c)
    if (c.productType === "decennale") {
      return generateDecennaleCertificate(cert, { manualCoverage })
    }
    if (c.productType === "do") return generateDOCertificate(cert, { manualCoverage })
    throw new Error("UNKNOWN_PRODUCT_TYPE")
  }
  throw new Error("UNKNOWN_DOC_TYPE")
}
