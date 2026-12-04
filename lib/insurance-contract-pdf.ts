import { PDFDocument, StandardFonts } from "pdf-lib"
import type { InsuranceContract } from "@/lib/prisma-client"
import { createSupabaseServiceClient } from "@/lib/supabase"
import { ESIGN_BUCKET_SIGNED } from "@/lib/esign/buckets"
import { generateDecennaleCertificate } from "@/lib/pdf/decennale/generateCertificate"
import { generateDecennaleQuotePolicyBundle } from "@/lib/pdf/decennale/generateQuotePolicyBundle"
import { generateDOCertificate } from "@/lib/pdf/do/generateCertificate"
import { generateDOQuotePolicyBundle } from "@/lib/pdf/do/generateQuotePolicyBundle"
import { CONTRACT_STATUS } from "@/lib/insurance-contract-status"
import type { InsuranceCertificateData, InsuranceData } from "@/lib/pdf/types"
import { invoiceSettlementCopy } from "@/lib/contract-client-documents"
import { factureDecennaleLignes } from "@/lib/facture-montants"
import { FRAIS_GESTION_PRELEVEMENT } from "@/lib/types"
import { LEGAL_DELEGATION_MANDATORY, ORIAS_NUMBER } from "@/lib/legal-branding"
import { SITE_URL } from "@/lib/site-url"
import { parseActivitiesJson, parseExclusionsJson } from "@/lib/insurance-contract-activities"
import { parseDoConstructionCost } from "@/lib/do-attestation-facts"
import { drawAccelerantLogoOnPage, loadAccelerantLogoImage } from "@/lib/pdf/shared/accelerantLogo"
import { formatEuro } from "@/lib/pdf/shared/pdfUtils"
import { sanitizeForPdfLib } from "@/lib/pdf/shared/sanitizePdfText"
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

/** Contrat actif : PDF devis+CP en version « contrat » + mentions légales complémentaires. */
function platformQuotePolicyBundleMode(c: InsuranceContract): "proposition" | "contrat" {
  return c.status === CONTRACT_STATUS.active ? "contrat" : "proposition"
}

function contractToInsuranceData(c: InsuranceContract): InsuranceData {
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
    startDate: decennale?.dateEffet ?? vf.toLocaleDateString("fr-FR"),
    endDate: decennale?.dateEcheance ?? vu.toLocaleDateString("fr-FR"),
    premium: c.premium,
    contractNumber: c.contractNumber,
    createdAt: c.createdAt.toISOString(),
  }
}

function toCertificateData(c: InsuranceContract): InsuranceCertificateData {
  const base = contractToInsuranceData(c)
  return {
    ...base,
    paymentConfirmed: !!c.paidAt,
    insurerValidated: !!c.insurerValidatedAt,
  }
}

async function generateSimpleInvoicePdf(c: InsuranceContract): Promise<Uint8Array> {
  const pdf = await PDFDocument.create()
  const font = await pdf.embedFont(StandardFonts.Helvetica)
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold)
  const page = pdf.addPage([595.28, 841.89])
  const accelLogo = await loadAccelerantLogoImage(pdf)
  let y = 800
  if (accelLogo) {
    const { imgBottom } = drawAccelerantLogoOnPage(page, accelLogo)
    y = imgBottom - 22
  }
  page.drawText(sanitizeForPdfLib("FACTURE ACQUITTÉE"), { x: 50, y, size: 14, font: bold })
  y -= 28
  page.drawText(sanitizeForPdfLib(`Contrat ${c.contractNumber}`), { x: 50, y, size: 10, font })
  y -= 16
  const invoicePaid = Boolean(c.paidAt)
  page.drawText(
    sanitizeForPdfLib(invoicePaid ? "Statut : PAYÉ / ACQUITTÉ" : "Statut : NON PAYÉ / À RÉGLER"),
    { x: 50, y, size: 11, font: bold, maxWidth: 500 }
  )
  y -= 18
  const produitLib =
    c.productType === "rc_fabriquant"
      ? "RC Fabriquant (devis signe)"
      : c.productType === "assurance_titre"
        ? "Assurance titre"
        : getInsuranceProductLabel(c.productType)
  page.drawText(sanitizeForPdfLib(`Produit : ${produitLib}`), {
    x: 50,
    y,
    size: 10,
    font,
  })
  y -= 16
  page.drawText(sanitizeForPdfLib(`Client : ${c.clientName}`), { x: 50, y, size: 10, font })
  y -= 14
  const decennalePeriodicite =
    c.productType === "decennale" ? await periodiciteSepaDecennale(c.userId) : null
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
    page.drawText(sanitizeForPdfLib(`${lignesDecennale.libelleEcheance} : ${formatEuro(lignesDecennale.montantEcheance)}`), {
      x: 50,
      y,
      size: 10,
      font,
      maxWidth: 500,
    })
    y -= 16
    page.drawText(sanitizeForPdfLib(`Frais de gestion prélèvement : ${formatEuro(lignesDecennale.fraisGestion)}`), {
      x: 50,
      y,
      size: 10,
      font,
    })
    y -= 16
    page.drawText(sanitizeForPdfLib(`Total TTC réglé : ${formatEuro(lignesDecennale.montantTotalPaye)}`), {
      x: 50,
      y,
      size: 11,
      font: bold,
    })
    y -= 16
    page.drawText(
      sanitizeForPdfLib(
        `${lignesDecennale.libelleSuite}. Prime annuelle de référence ${formatEuro(c.premium)} TTC.`
      ),
      { x: 50, y, size: 9, font, maxWidth: 500 }
    )
    y -= 22
  } else {
    page.drawText(sanitizeForPdfLib(`Montant TTC : ${formatEuro(c.premium)}`), { x: 50, y, size: 11, font: bold })
    y -= 20
  }
  y -= 14
  const settlement = lignesDecennale
    ? {
        method: "Carte bancaire (Mollie), puis prélèvement SEPA",
        note: lignesDecennale.libelleSuite,
      }
    : invoiceSettlementCopy(c.productType)
  page.drawText(sanitizeForPdfLib(`Moyen de paiement : ${settlement.method}`), {
    x: 50,
    y,
    size: 10,
    font,
  })
  y -= 14
  page.drawText(sanitizeForPdfLib(settlement.note), { x: 50, y, size: 9, font, maxWidth: 500 })
  y -= 14
  if (c.paidAt) {
    page.drawText(
      sanitizeForPdfLib(`Date de règlement : ${c.paidAt.toLocaleString("fr-FR")}`),
      { x: 50, y, size: 9, font }
    )
    y -= 14
  } else {
    page.drawText(
      sanitizeForPdfLib("Cette facture n’est pas acquittée tant que le règlement n’est pas confirmé."),
      { x: 50, y, size: 9, font: bold, maxWidth: 500 }
    )
    y -= 14
  }
  page.drawText(sanitizeForPdfLib(LEGAL_DELEGATION_MANDATORY), {
    x: 50,
    y: 76,
    size: 8,
    font: bold,
    maxWidth: 500,
  })
  page.drawText(sanitizeForPdfLib(`ORIAS ${ORIAS_NUMBER}`), { x: 50, y: 62, size: 8, font, maxWidth: 500 })
  page.drawText(sanitizeForPdfLib(`Références : ${SITE_URL}/cgv`), { x: 50, y: 46, size: 8, font })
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
  return pdf.save()
}

export type DocPdfType = "quote" | "fic" | "policy" | "certificate" | "invoice" | "schedule"

async function loadSignedQuotePdfBytes(storageKey: string): Promise<Uint8Array> {
  const { LOCAL_DOCUMENT_KEY_PREFIX, LOCAL_SIGNED_DOCUMENT_TYPE, LOCAL_SIGNED_PDF_KEY, MAX_LOCAL_SIGNED_PDF_BYTES, decodeStoredPdfBase64, readContractObject } =
    await import("@/lib/esign/local-signature-fallback")
  if (storageKey.startsWith(LOCAL_DOCUMENT_KEY_PREFIX)) {
    const id = storageKey.slice(LOCAL_DOCUMENT_KEY_PREFIX.length).trim()
    const { prisma } = await import("@/lib/prisma")
    const doc = id
      ? await prisma.document.findUnique({
          where: { id },
          select: { type: true, data: true },
        })
      : null
    const stored = doc?.type === LOCAL_SIGNED_DOCUMENT_TYPE ? readContractObject(doc.data) : null
    const bytes = decodeStoredPdfBase64(stored?.[LOCAL_SIGNED_PDF_KEY], MAX_LOCAL_SIGNED_PDF_BYTES)
    if (!bytes) {
      throw new Error("Fichier PDF signé introuvable.")
    }
    return bytes
  }

  const supabase = createSupabaseServiceClient()
  if (!supabase) {
    throw new Error("Supabase non configuré — impossible de charger le devis signé.")
  }
  const { data, error } = await supabase.storage.from(ESIGN_BUCKET_SIGNED).download(storageKey)
  if (error || !data) {
    throw new Error("Fichier PDF signé introuvable ou expiré.")
  }
  return new Uint8Array(await data.arrayBuffer())
}

function toRcFabDossierData(c: InsuranceContract) {
  const cfg = readRcFabDossierConfig(c.exclusionsJson, c.premium, c.contractNumber)
  const vf = c.validFrom ?? c.paidAt ?? c.createdAt
  const vu = c.validUntil ?? c.createdAt
  return {
    nomSociete: c.clientName,
    siret: c.siret ?? undefined,
    adresse: c.address,
    activite: cfg.activite,
    dateEffet: vf.toLocaleDateString("fr-FR"),
    dateEcheance: vu.toLocaleDateString("fr-FR"),
    referenceContrat: c.contractNumber,
    config: cfg,
    demandeLines: cfg.demandeLignes,
  } as const
}

function toAssuranceTitreDossierData(c: InsuranceContract) {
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
    validFrom: vf.toLocaleDateString("fr-FR"),
    validUntil: vu.toLocaleDateString("fr-FR"),
    referenceContrat: c.contractNumber,
    config: cfg,
  } as const
}

export async function renderContractPdf(c: InsuranceContract, docType: DocPdfType): Promise<Uint8Array> {
  if (docType === "schedule") {
    if (!insuranceProductHasSchedule(c.productType)) {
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
    if (c.productType === "rc_fabriquant") {
      if (c.signedQuoteStorageKey?.trim()) {
        return loadSignedQuotePdfBytes(c.signedQuoteStorageKey.trim())
      }
      return generateRcFabBatteriesQuotePdf(toRcFabDossierData(c))
    }
    if (c.productType === "assurance_titre") {
      if (c.signedQuoteStorageKey?.trim()) {
        return loadSignedQuotePdfBytes(c.signedQuoteStorageKey.trim())
      }
      return generateAssuranceTitrePolicyPdf(toAssuranceTitreDossierData(c))
    }
    if (c.productType === "do") {
      const data = contractToInsuranceData(c)
      return generateDOQuotePolicyBundle(data, platformQuotePolicyBundleMode(c))
    }
    if (c.productType === "decennale") {
      const data = contractToInsuranceData(c)
      return generateDecennaleQuotePolicyBundle(data, platformQuotePolicyBundleMode(c))
    }
    throw new Error("UNKNOWN_PRODUCT_TYPE")
  }
  if (docType === "policy") {
    if (c.productType === "rc_fabriquant") {
      return generateRcFabBatteriesPolicyPdf(toRcFabDossierData(c))
    }
    if (c.productType === "assurance_titre") {
      return generateAssuranceTitrePolicyPdf(toAssuranceTitreDossierData(c))
    }
    if (c.productType === "do") {
      const data = contractToInsuranceData(c)
      return generateDOQuotePolicyBundle(data, platformQuotePolicyBundleMode(c))
    }
    if (c.productType === "decennale") {
      const data = contractToInsuranceData(c)
      return generateDecennaleQuotePolicyBundle(data, platformQuotePolicyBundleMode(c))
    }
    throw new Error("UNKNOWN_PRODUCT_TYPE")
  }
  if (docType === "certificate") {
    if (c.productType === "rc_fabriquant") {
      return generateRcFabBatteriesCertificatePdf(toRcFabDossierData(c))
    }
    if (c.productType === "assurance_titre") {
      return generateAssuranceTitreCertificatePdf(toAssuranceTitreDossierData(c))
    }
    const cert = toCertificateData(c)
    if (c.productType === "decennale") {
      return generateDecennaleCertificate(cert)
    }
    if (c.productType === "do") return generateDOCertificate(cert)
    throw new Error("UNKNOWN_PRODUCT_TYPE")
  }
  throw new Error("UNKNOWN_DOC_TYPE")
}
