import React from "react"
import { renderToBuffer } from "@react-pdf/renderer"
import { ContratPDF } from "@/components/pdf/ContratPDF"
import { DocumentsCombinedPDF, type PdfDocumentItem } from "@/components/pdf/DocumentsCombinedPDF"
import { buildAssuranceTitreContractConfig } from "@/lib/assurance-titre-contract-config"
import { annualSnapshot } from "@/lib/decennale-2027"
import { renderPendingDecennalePdf } from "@/lib/esign/render-pending-decennale-pdf"
import { renderFactureEcheancePdf } from "@/lib/facture-echeance-pdf"
import { renderContractPdf } from "@/lib/insurance-contract-pdf"
import { generateQuarterlyScheduleInsurancePdf } from "@/lib/insurance-contract-schedule-pdf"
import { generateAssuranceTitreCertificatePdf, generateAssuranceTitrePolicyPdf } from "@/lib/pdf/assurance-titre/generateDossier"
import { generateDecennaleCertificate } from "@/lib/pdf/decennale/generateCertificate"
import { generateDecennalePolicy } from "@/lib/pdf/decennale/generatePolicy"
import { generateDecennaleQuote } from "@/lib/pdf/decennale/generateQuote"
import { generateDecennaleQuotePolicyBundle } from "@/lib/pdf/decennale/generateQuotePolicyBundle"
import { generateDOCertificate } from "@/lib/pdf/do/generateCertificate"
import { generateDOPolicy } from "@/lib/pdf/do/generatePolicy"
import { generatePvReceptionVierge } from "@/lib/pdf/do/generatePvReceptionVierge"
import { generateDOQuote } from "@/lib/pdf/do/generateQuote"
import { generateDOQuotePolicyBundle } from "@/lib/pdf/do/generateQuotePolicyBundle"
import {
  generateRcFabBatteriesCertificatePdf, generateRcFabBatteriesFicPdf,
  generateRcFabBatteriesPolicyPdf, generateRcFabBatteriesQuotePdf,
} from "@/lib/pdf/rc-fabriquant/generateDossier"
import type { InsuranceCertificateData } from "@/lib/pdf/types"
import type { InsuranceContract } from "@/lib/prisma-client"
import { qrCodePngDataUri } from "@/lib/qr-pdf"
import { buildRcFabDossierConfig } from "@/lib/rc-fabriquant-dossier-config"

// Données exclusivement fictives. Les repères de fin détectent les troncatures.
const address = Array.from({ length: 18 }, (_, i) =>
  `Bâtiment ${i + 1}, entrée des entreprises et passage de la cour des Arts et Métiers`).join(" ") +
  ` ${"X".repeat(145)} 75000 Paris FinAdresse`
const company = `Société d'étude et de construction ${"Les Ateliers Associés ".repeat(9)} FinSociété`
const contract = {
  productType: "decennale",
  premium: 1200006,
  userId: null,
  contractNumber: "QA-IMPRESSION-01",
  clientName: company,
  address,
  validFrom: new Date("2026-01-15T12:00:00Z"),
  paidAt: new Date("2026-01-15T12:00:00Z"),
  createdAt: new Date("2026-01-10T12:00:00Z"),
} as InsuranceContract

const doData: InsuranceCertificateData = {
  productType: "do",
  clientName: company, address, projectName: "Rénovation d'un immeuble mixte",
  projectAddress: address, constructionCost: 2400000,
  startDate: "15/01/2026", endDate: "14/01/2027", createdAt: "2026-01-15T12:00:00Z",
  premium: 2400.5, contractNumber: "QA-DO-ATT", insurerValidated: true, paymentConfirmed: true,
  activityExclusions: Array.from({ length: 28 }, (_, index) =>
    `Exclusion ${index + 1} : opération distincte et travaux sur les bâtiments voisins, non déclarés au contrat.`),
}
const doLong = { ...doData, constructionNature: `${address} FinTravaux` }
const manyActivities = Array.from({ length: 22 }, (_, i) =>
  `Activité ${i + 1} : opération sur les ouvrages de gros œuvre et les locaux collectifs`)
const decData = { ...doData, productType: "decennale" as const, activities: manyActivities }
const rc = {
  nomSociete: company, adresse: address, activite: "Fabrication d’équipements électriques",
  dateEffet: doData.startDate, dateEcheance: doData.endDate, referenceContrat: "QA-RC-PDF",
  config: buildRcFabDossierConfig({ referenceContrat: "QA-RC-PDF", primeAnnuelleTtc: 3600, periodicite: "trimestriel" }),
  demandeLines: [
    ...Array.from({ length: 15 }, (_, i) => `Réponse ${i + 1} : matériel électrique pour les professionnels.`),
    `Observations : ${address.slice(0, 410)} FinObservations`,
  ],
}
const title = {
  clientName: company, address, validFrom: doData.startDate, validUntil: doData.endDate,
  referenceContrat: "QA-TIT-PDF",
  config: buildAssuranceTitreContractConfig({
    referenceContrat: "QA-TIT-PDF", primeAnnuelleTtc: 1800,
    dossier: {
      propertyAddress: `${address.slice(0, 195)} FinBien`, details: `${address} FinDetails`,
      riskLabels: Array.from({ length: 14 }, (_, i) =>
        `Observation ${i + 1} : droits de passage et éléments du dossier immobilier à confirmer avant l’opération`),
    },
  }),
}
const pending = {
  raisonSociale: `${company} ${"Z".repeat(145)} FinRaisonSociale`, siret: "12345678901234", adresse: address,
  representantLegal: `${"W".repeat(145)} FinRepresentant`,
  activites: [...manyActivities, `Activité aux références ${"K".repeat(145)} FinActivites`],
  primeAnnuelle: 1200, modePaiement: "prelevement",
  periodicitePrelevement: "mensuel", fraisGestionPrelevement: 60,
  dateEffet: doData.startDate, dateEcheance: doData.endDate,
}

function dossier(documents: PdfDocumentItem[]) {
  return renderToBuffer(React.createElement(DocumentsCombinedPDF, { documents }) as Parameters<typeof renderToBuffer>[0])
}

function dossierDocument(type: string, data: Record<string, unknown>, numero = "QA-DOSSIER") {
  return dossier([{ id: type, type, numero, data }])
}

const shortActivities = ["Maçonnerie générale", "Couverture"]
const longCertificateActivities = Array.from({ length: 14 }, (_, index) =>
  `Activité déclarée numéro ${index + 1} avec un libellé assez long pour passer à la ligne`)
const certificate: InsuranceCertificateData = {
  productType: "decennale", clientName: "Entreprise Exemple Bâtiment",
  siret: "12345678901234", address: "10 rue de Test, 75001 Paris",
  activities: shortActivities, startDate: "01/01/2026", endDate: "31/12/2026",
  premium: 2400, contractNumber: "QA-DEC-ATTESTATION", createdAt: "2026-01-01T10:00:00Z",
  insurerValidated: true, paymentConfirmed: true,
}

async function annualCertificate(variant: "general" | "general-long" | "nominative-long") {
  const verificationUrl = "https://pdf-qa.example/v/ann-0123456789abcdef0123456789abcdef01234567"
  const data = {
    ...annualSnapshot({
      raisonSociale: certificate.clientName, siret: certificate.siret, adresse: "10 rue de Test", codePostal: "75001", ville: "Paris",
      activites: shortActivities, primeAnnuelle: 2400, franchise: 1000, plafond: 3_000_000,
      reprisePasse: true, dateReprisePasse: "01/11/2026",
    }, new Date("2026-12-15T08:15:00Z")),
    verificationUrl, verificationQrDataUri: await qrCodePngDataUri(verificationUrl),
  }
  const longData = { ...data, adresse: address, activites: longCertificateActivities }
  if (variant === "nominative-long") {
    return dossierDocument("attestation_nominative", {
      ...longData, beneficiaireNom: "Maître d’ouvrage Exemple", chantierAdresse: "20 rue des Travaux",
    }, "QA-ATT-NOM-0042")
  }
  return dossierDocument("attestation", variant === "general-long" ? longData : data, "QA-ATT-2027-0042")
}

type PdfPrintFixture = {
  label: string
  render: () => Promise<Uint8Array>
  footer?: boolean
  required?: RegExp[]
}

export const pdfPrintFixtures = {
  "echeancier-mensuel": { label: "échéancier mensuel", render: () => generateQuarterlyScheduleInsurancePdf(contract, { periodicite: "mensuel" }), footer: true },
  "echeancier-trimestriel": { label: "échéancier trimestriel", render: () => generateQuarterlyScheduleInsurancePdf(contract, { periodicite: "trimestriel" }), footer: true,
    required: [/FinAdresse/, /Période de référence/] },
  "facture-plateforme-acquittee": { label: "facture plateforme", render: () => renderContractPdf(contract, "invoice"), footer: true },
  "facture-plateforme-non-reglee": { label: "facture plateforme non réglée", render: () => renderContractPdf({ ...contract, paidAt: null }, "invoice"), footer: true },
  "facture-echeance": { label: "facture d'échéance", render: () => renderFactureEcheancePdf({
    numero: "QA-IMPRESSION-02", raisonSociale: company,
    adresse: address, label: "Échéance de cotisation",
    amount: 12505.5, echeanceLe: "15/02/2026",
  }) },
  "factures-dossier": { label: "factures exportées du dossier", render: () => dossier([
    {
      id: "qa-facture-decennale", type: "facture_decennale", numero: "QA-DEC-IMP",
      data: { raisonSociale: company, adresse: address, primeAnnuelle: 1200, fraisGestion: 60, montantTotalPaye: 160, periodicite: "mensuel" },
    },
    {
      id: "qa-facture-do", type: "facture_do", numero: "QA-DO-IMP",
      data: { raisonSociale: company, adresse: address, primeAnnuelle: 2400, fraisGestion: 60, fraisCourtage: 100 },
    },
  ]) },
  "contrat-decennale-a-signer": { label: "contrat décennale à signer", render: () => renderToBuffer(React.createElement(ContratPDF, {
    numero: "QA-DEC-CTR",
    data: {
      raisonSociale: company, siret: "12345678901234", adresse: address,
      activites: ["Maçonnerie"], chiffreAffaires: 1_000_000, plafond: 3_000_000, franchise: 1000,
      primeAnnuelle: 16800.5, dateEffet: "01/01/2026", dateEcheance: "31/12/2026",
    },
  }) as Parameters<typeof renderToBuffer>[0]) },
  "attestation-do": { label: "attestation dommages-ouvrage", render: () => generateDOCertificate(doData), footer: true },
  "devis-do-proposition": { label: "devis dommages-ouvrage", render: () => generateDOQuotePolicyBundle(doData, "proposition"), footer: true },
  "contrat-decennale-plateforme": { label: "contrat décennale plateforme", render: () => generateDecennaleQuotePolicyBundle({
    ...doData, productType: "decennale",
    activities: Array.from({ length: 28 }, (_, index) =>
      `Activité ${index + 1} : opération sur les ouvrages de gros œuvre, travaux et aménagement des locaux collectifs`),
  }, "contrat"), footer: true },
  "pv-reception-vierge": { label: "procès-verbal de réception vierge", render: () => generatePvReceptionVierge(), footer: true },
  "devis-decennale-autonome": { label: "devis décennale autonome", render: () => generateDecennaleQuote(decData), footer: true,
    required: [/FinAdresse/, /Activité 22/, /Prime TTC/, /Devoir de conseil/] },
  "conditions-decennale-autonomes": { label: "conditions particulières décennale autonomes", render: () => generateDecennalePolicy(decData), footer: true,
    required: [/FinAdresse/, /Activité 22/, /Devoir de conseil/] },
  "devis-do-autonome": { label: "devis DO autonome", render: () => generateDOQuote(doLong), footer: true,
    required: [/FinAdresse/, /FinTravaux/, /Validité du devis/, /Devoir de conseil/i] },
  "contrat-do-autonome": { label: "contrat DO via generateDOPolicy", render: () => generateDOPolicy(doLong), footer: true,
    required: [/FinAdresse/, /FinTravaux/, /CONTRAT D.ASSURANCE/, /CONDITIONS PARTICULIÈRES/, /MENTIONS LÉGALES ET CONTRACTUELLES/, /Devoir de conseil/i] },
  "devis-rc-fabricant": { label: "devis RC fabricant", render: () => generateRcFabBatteriesQuotePdf(rc), footer: true,
    required: [/FinObservations/, /BON POUR ACCORD/] },
  "fic-rc-fabricant": { label: "FIC RC fabricant", render: () => generateRcFabBatteriesFicPdf(rc), footer: true,
    required: [/FinObservations/, /Devoir de conseil/] },
  "contrat-rc-fabricant": { label: "contrat RC fabricant", render: () => generateRcFabBatteriesPolicyPdf(rc), footer: true,
    required: [/FinObservations/, /Devoir de conseil/] },
  "attestation-rc-fabricant": { label: "attestation RC fabricant", render: () => generateRcFabBatteriesCertificatePdf(rc), footer: true,
    required: [/FinObservations/, /Vérification publique/] },
  "conditions-assurance-titre": { label: "conditions particulières assurance titre", render: () => generateAssuranceTitrePolicyPdf(title), footer: true,
    required: [/FinAdresse/, /FinDetails/, /Devoir de conseil/] },
  "attestation-assurance-titre": { label: "attestation assurance titre", render: () => generateAssuranceTitreCertificatePdf(title), footer: true,
    required: [/FinBien/, /Observation 14/, /Devoir de conseil/] },
  "contrat-decennale-archive-client": { label: "contrat décennale archivé côté client", render: () => dossierDocument("contrat", pending),
    required: [/FinAdresse/, /FinRaisonSociale/, /FinActivites/] },
  "contrat-decennale-a-signer-sepa": { label: "contrat décennale à signer avec prélèvement", render: () => renderPendingDecennalePdf(pending, "QA-SEPA-PDF"),
    required: [/FinAdresse/, /FinActivites/, /FinRepresentant/, /Prélèvement mensuel/, /Signature du représentant légal/] },
  "attestation-do-client": { label: "attestation DO côté client", render: () => dossierDocument("attestation_do", {
    ...pending, adresseOperation: address, coutConstruction: 2_400_000, dateSignature: doData.startDate,
  }), required: [/FinAdresse/, /Montant des garanties/] },
  "attestation-non-sinistralite": { label: "attestation de non-sinistralité", render: () => dossierDocument("attestation_non_sinistralite", {
    ...pending, dateDebut: "2026-01-15", dateFin: "2027-01-14",
  }), required: [/FinRaisonSociale/, /non.?sinistralité/i, /Fait à Cholet/] },
  "export-devis-decennale": { label: "export devis décennale", render: () => dossierDocument("devis", pending),
    required: [/FinRaisonSociale/, /FinActivites/] },
  "export-devis-do": { label: "export devis DO", render: () => dossierDocument("devis_do", pending),
    required: [/FinRaisonSociale/, /Devis dommage ouvrage/i] },
  "export-avenant": { label: "export avenant", render: () => dossierDocument("avenant", pending),
    required: [/FinRaisonSociale/, /FinActivites/] },
  "attestation-decennale-officielle": { label: "attestation décennale officielle avec QR", render: () => generateDecennaleCertificate(certificate), footer: true,
    required: [/Maçonnerie générale/, /Signature autorisée/] },
  "attestation-decennale-officielle-longue": { label: "attestation décennale officielle longue", render: () => generateDecennaleCertificate({
    ...certificate, activities: longCertificateActivities,
  }), footer: true, required: [/Activité déclarée numéro 14/, /Signature autorisée/] },
  "attestation-decennale-2027-client": { label: "attestation décennale 2027 avec QR (espace client)", render: () => annualCertificate("general"),
    required: [/31\/12\/2027/, /Vérification en ligne/] },
  "attestation-decennale-2027-client-longue": { label: "attestation décennale 2027 longue (espace client)", render: () => annualCertificate("general-long"),
    required: [/FinAdresse/, /Activité déclarée numéro 14/, /Vérification en ligne/] },
  "attestation-decennale-nominative-client": { label: "attestation décennale nominative longue (espace client)", render: () => annualCertificate("nominative-long"),
    required: [/FinAdresse/, /20 rue des Travaux/, /Activité déclarée numéro 14/] },
} satisfies Record<string, PdfPrintFixture>

export const pdfPrintCases: Readonly<Record<keyof typeof pdfPrintFixtures, PdfPrintFixture>> = pdfPrintFixtures
