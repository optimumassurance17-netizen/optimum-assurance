import assert from "node:assert/strict"
import { createRequire } from "node:module"
import React from "react"
import { renderToBuffer } from "@react-pdf/renderer"
import { PDFDocument } from "pdf-lib"
import { ContratPDF } from "@/components/pdf/ContratPDF"
import { DocumentsCombinedPDF } from "@/components/pdf/DocumentsCombinedPDF"
import { renderFactureEcheancePdf } from "@/lib/facture-echeance-pdf"
import { renderContractPdf } from "@/lib/insurance-contract-pdf"
import { generateQuarterlyScheduleInsurancePdf } from "@/lib/insurance-contract-schedule-pdf"
import { renderPendingDecennalePdf } from "@/lib/esign/render-pending-decennale-pdf"
import { generateDecennaleQuote } from "@/lib/pdf/decennale/generateQuote"
import { generateDecennalePolicy } from "@/lib/pdf/decennale/generatePolicy"
import { generateDecennaleQuotePolicyBundle } from "@/lib/pdf/decennale/generateQuotePolicyBundle"
import { generateDOCertificate } from "@/lib/pdf/do/generateCertificate"
import { generatePvReceptionVierge } from "@/lib/pdf/do/generatePvReceptionVierge"
import { generateDOQuote } from "@/lib/pdf/do/generateQuote"
import { generateDOQuotePolicyBundle } from "@/lib/pdf/do/generateQuotePolicyBundle"
import { generateAssuranceTitreCertificatePdf, generateAssuranceTitrePolicyPdf } from "@/lib/pdf/assurance-titre/generateDossier"
import {
  generateRcFabBatteriesCertificatePdf, generateRcFabBatteriesFicPdf,
  generateRcFabBatteriesPolicyPdf, generateRcFabBatteriesQuotePdf,
} from "@/lib/pdf/rc-fabriquant/generateDossier"
import { buildAssuranceTitreContractConfig } from "@/lib/assurance-titre-contract-config"
import { buildRcFabDossierConfig } from "@/lib/rc-fabriquant-dossier-config"
import { LEGAL_FOOTER_LINES, PDF_PAGE } from "@/lib/pdf/shared/pdfLayout"
import { sanitizeForPdfLib } from "@/lib/pdf/shared/sanitizePdfText"
import type { InsuranceCertificateData } from "@/lib/pdf/types"
import type { InsuranceContract } from "@/lib/prisma-client"

const require = createRequire(import.meta.url)
const pdfjs = require("pdf-parse/lib/pdf.js/v2.0.550/build/pdf.js") as {
  getDocument: (options: { data: Uint8Array; disableWorker: boolean }) => {
    promise: Promise<{
      getPage: (page: number) => Promise<{
        getTextContent: () => Promise<{ items: { str: string; transform: number[]; width: number }[] }>
      }>
    }>
  }
}

type Item = { text: string; page: number; x: number; y: number; right: number }

const footerLines = LEGAL_FOOTER_LINES.map(sanitizeForPdfLib)

async function printable(label: string, bytes: Uint8Array, fixedFooter = false): Promise<Item[]> {
  const file = await PDFDocument.load(bytes)
  const doc = await pdfjs.getDocument({ data: new Uint8Array(bytes), disableWorker: true }).promise
  const items: Item[] = []
  for (const [i, page] of file.getPages().entries()) {
    const { width, height } = page.getSize()
    assert.ok(Math.abs(width - PDF_PAGE.width) < 0.1 && Math.abs(height - PDF_PAGE.height) < 0.1 &&
      page.getRotation().angle === 0, `${label} : format A4 portrait`)
    const content = await (await doc.getPage(i + 1)).getTextContent()
    const pageItems = content.items.filter((item) => item.str.trim()).map((item) => ({
      text: item.str.replace(/\s+/g, " ").trim(),
      page: i + 1,
      x: item.transform[4],
      y: item.transform[5],
      right: item.transform[4] + item.width,
    }))
    const isFooter = (row: Item) => row.y <= 57 &&
      (footerLines.includes(row.text) || /^Page \d+ \/ \d+$/.test(row.text))
    assert.ok(pageItems.some((row) => !isFooter(row)), `${label} : page vide ${i + 1}`)
    for (const row of pageItems) {
      assert.ok(row.x >= 40 && row.right <= width - 40, `${label} : texte hors des marges horizontales p.${row.page} : ${row.text}`)
      assert.ok(row.y >= 28 && row.y <= height - 28, `${label} : texte hors des marges verticales p.${row.page} : ${row.text}`)
      if (fixedFooter && !isFooter(row)) {
        assert.ok(row.y >= PDF_PAGE.marginBottom, `${label} : corps dans la zone du pied de page p.${row.page}, y=${row.y.toFixed(1)} : ${row.text}`)
      }
    }
    items.push(...pageItems)
  }
  return items
}

function find(items: Item[], value: RegExp): Item {
  const item = items.find(({ text }) => value.test(text))
  assert.ok(item, `Texte absent du PDF : ${value}`)
  return item
}

function assertFollows(first: Item, second: Item, label: string) {
  assert.ok(
    first.page < second.page || (first.page === second.page && first.y - second.y > 8),
    `${label} : les deux blocs se chevauchent ou sont inversés`,
  )
}

function assertAmountColumn(items: Item[], expected: RegExp, expectedCount: number) {
  const matches = items.filter(({ text }) => expected.test(text))
  assert.equal(matches.length, expectedCount, `Nombre de montants pour ${expected} : ${JSON.stringify(matches)}`)
  for (const match of matches) {
    const header = items.find((item) => item.page === match.page && /^Montant TTC/.test(item.text))
    assert.ok(header, `En-tête de montant absent p.${match.page}`)
    assert.ok(Math.abs(header.right - match.right) < 2, `Colonne de montants décalée : ${match.text}`)
  }
}

async function verifyAdditionalDocuments(
  doData: InsuranceCertificateData, company: string, address: string, contract: InsuranceContract
) {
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
  const reactDocument = (type: string, data: Record<string, unknown>) => renderToBuffer(
    React.createElement(DocumentsCombinedPDF, {
      documents: [{ id: type, type, numero: "QA-DOSSIER", data }],
    }) as Parameters<typeof renderToBuffer>[0]
  )

  // Le dernier repère évite qu'un débordement soit « corrigé » par troncature.
  const cases: Array<{
    label: string; render: () => Promise<Uint8Array>; required: RegExp[]; footer?: boolean
  }> = [
    { label: "devis décennale autonome", render: () => generateDecennaleQuote(decData), footer: true,
      required: [/FinAdresse/, /Activité 22/, /Prime TTC/, /Devoir de conseil/] },
    { label: "conditions particulières décennale autonomes", render: () => generateDecennalePolicy(decData), footer: true,
      required: [/FinAdresse/, /Activité 22/, /Devoir de conseil/] },
    { label: "devis DO autonome", render: () => generateDOQuote({ ...doData, constructionNature: `${address} FinTravaux` }), footer: true,
      required: [/FinAdresse/, /FinTravaux/, /Validité du devis/, /Devoir de conseil/i] },
    { label: "devis RC fabricant", render: () => generateRcFabBatteriesQuotePdf(rc), footer: true,
      required: [/FinObservations/, /BON POUR ACCORD/] },
    { label: "FIC RC fabricant", render: () => generateRcFabBatteriesFicPdf(rc), footer: true,
      required: [/FinObservations/, /Devoir de conseil/] },
    { label: "contrat RC fabricant", render: () => generateRcFabBatteriesPolicyPdf(rc), footer: true,
      required: [/FinObservations/, /Devoir de conseil/] },
    { label: "attestation RC fabricant", render: () => generateRcFabBatteriesCertificatePdf(rc), footer: true,
      required: [/FinObservations/, /Vérification publique/] },
    { label: "conditions particulières assurance titre", render: () => generateAssuranceTitrePolicyPdf(title), footer: true,
      required: [/FinAdresse/, /FinDetails/, /Devoir de conseil/] },
    { label: "attestation assurance titre", render: () => generateAssuranceTitreCertificatePdf(title), footer: true,
      required: [/FinBien/, /Observation 14/, /Devoir de conseil/] },
    { label: "contrat décennale archivé côté client", render: () => reactDocument("contrat", pending),
      required: [/FinAdresse/, /FinRaisonSociale/, /FinActivites/] },
    { label: "contrat décennale à signer avec prélèvement", render: () => renderPendingDecennalePdf(pending, "QA-SEPA-PDF"),
      required: [/FinAdresse/, /FinActivites/, /FinRepresentant/, /Prélèvement mensuel/, /Signature du représentant légal/] },
    { label: "attestation DO côté client", render: () => reactDocument("attestation_do", {
      ...pending, adresseOperation: address, coutConstruction: 2_400_000, dateSignature: doData.startDate,
    }), required: [/FinAdresse/, /Montant des garanties/] },
    { label: "attestation de non-sinistralité", render: () => reactDocument("attestation_non_sinistralite", {
      ...pending, dateDebut: "2026-01-15", dateFin: "2027-01-14",
    }), required: [/FinRaisonSociale/, /non.?sinistralité/i, /Fait à Cholet/] },
    { label: "export devis décennale", render: () => reactDocument("devis", pending),
      required: [/FinRaisonSociale/, /FinActivites/] },
    { label: "export devis DO", render: () => reactDocument("devis_do", pending),
      required: [/FinRaisonSociale/, /Devis dommage ouvrage/i] },
    { label: "export avenant", render: () => reactDocument("avenant", pending),
      required: [/FinRaisonSociale/, /FinActivites/] },
    { label: "échéancier trimestriel", render: () => generateQuarterlyScheduleInsurancePdf(contract, { periodicite: "trimestriel" }), footer: true,
      required: [/FinAdresse/, /Période de référence/] },
  ]
  const failures: string[] = []
  for (const { label, render, required, footer } of cases) {
    try {
      const items = await printable(label, await render(), footer)
      for (const text of required) find(items, text)
    } catch (error) {
      failures.push(`${label} — ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  assert.deepEqual(failures, [], "tous les modèles PDF doivent conserver un rendu imprimable")
  console.log(`${cases.length} modèles et variantes PDF supplémentaires vérifiés.`)
}

async function main() {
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

  const schedule = await printable("échéancier mensuel", await generateQuarterlyScheduleInsurancePdf(contract, { periodicite: "mensuel" }), true)
  assertFollows(find(schedule, /FinAdresse/), find(schedule, /Période de référence/), "échéancier")
  assert.equal(schedule.filter(({ text }) => /^M\d{1,2}$/.test(text)).length, 12, "aucune échéance perdue")
  assertAmountColumn(schedule, /^\d[\d ]+,50 EUR$/, 12)
  assert.ok(schedule.filter(({ text }) => /^Montant TTC/.test(text)).length > 1, "l'en-tête du tableau est repris")
  find(schedule, /CGV \/ informations/)
  const pages = Math.max(...schedule.map(({ page }) => page))
  assert.ok(pages > 1, "la mise en page conserve les mentions sur les pages suivantes")
  for (let i = 1; i <= pages; i++) {
    assert.ok(schedule.some((item) => item.page === i && item.text === `Page ${i} / ${pages}`), "le pied rappelle la pagination")
  }

  const invoice = await printable("facture plateforme", await renderContractPdf(contract, "invoice"), true)
  assertFollows(find(invoice, /FinAdresse/), find(invoice, /Désignation/), "facture plateforme")
  assertAmountColumn(invoice, /^\d[\d ]+,\d{2} EUR$/, 3)
  const unpaid = await printable("facture plateforme non réglée", await renderContractPdf({ ...contract, paidAt: null }, "invoice"), true)
  assert.ok(unpaid.some(({ text }) => text === "FACTURE"))
  assert.ok(unpaid.every(({ text }) => text !== "FACTURE ACQUITTÉE"))

  const reminder = await printable("facture d'échéance", await renderFactureEcheancePdf({
    numero: "QA-IMPRESSION-02", raisonSociale: company,
    adresse: address, label: "Échéance de cotisation",
    amount: 12505.5, echeanceLe: "15/02/2026",
  }))
  assertFollows(find(reminder, /FinAdresse/), find(reminder, /Désignation/), "facture d'échéance")
  assertAmountColumn(reminder, /^12 505,50 ?€$/, 2)

  const combined = await renderToBuffer(React.createElement(DocumentsCombinedPDF, {
    documents: [
      {
        id: "qa-facture-decennale", type: "facture_decennale", numero: "QA-DEC-IMP",
        data: { raisonSociale: company, adresse: address, primeAnnuelle: 1200, fraisGestion: 60, montantTotalPaye: 160, periodicite: "mensuel" },
      },
      {
        id: "qa-facture-do", type: "facture_do", numero: "QA-DO-IMP",
        data: { raisonSociale: company, adresse: address, primeAnnuelle: 2400, fraisGestion: 60, fraisCourtage: 100 },
      },
    ],
  }) as Parameters<typeof renderToBuffer>[0])
  const invoiceItems = await printable("factures exportées du dossier", combined)
  const referencePremium = find(invoiceItems, /^1 200,00 €$/)
  assertAmountColumn(invoiceItems.filter((item) => item !== referencePremium), /^\d[\d ]+,\d{2} ?€$/, 7)
  find(invoiceItems, /3 000 000 €/)

  const signedContractSource = await printable("contrat décennale à signer", await renderToBuffer(React.createElement(ContratPDF, {
    numero: "QA-DEC-CTR",
    data: {
      raisonSociale: company, siret: "12345678901234", adresse: address,
      activites: ["Maçonnerie"], chiffreAffaires: 1_000_000, plafond: 3_000_000, franchise: 1000,
      primeAnnuelle: 16800.5, dateEffet: "01/01/2026", dateEcheance: "31/12/2026",
    },
  }) as Parameters<typeof renderToBuffer>[0]))
  find(signedContractSource, /16 800,50 €/)
  find(signedContractSource, /3 000 000,00 €/)
  assertFollows(find(signedContractSource, /FinAdresse/), find(signedContractSource, /Article 2/), "contrat décennale")

  const doData: InsuranceCertificateData = {
    productType: "do",
    clientName: company, address, projectName: "Rénovation d'un immeuble mixte",
    projectAddress: address, constructionCost: 2400000,
    startDate: "15/01/2026", endDate: "14/01/2027", createdAt: "2026-01-15T12:00:00Z",
    premium: 2400.5, contractNumber: "QA-DO-ATT", insurerValidated: true, paymentConfirmed: true,
    activityExclusions: Array.from({ length: 28 }, (_, index) =>
      `Exclusion ${index + 1} : opération distincte et travaux sur les bâtiments voisins, non déclarés au contrat.`),
  }
  const certificate = await printable("attestation dommages-ouvrage", await generateDOCertificate(doData), true)
  const lastExclusion = find(certificate, /Exclusion 28/)
  const effect = find(certificate, /Conditions d'effet/)
  assertFollows(find(certificate, /Vérification en ligne/), find(certificate, /Projet de construction/), "attestation dommages-ouvrage")
  assertFollows(lastExclusion, effect, "attestation dommages-ouvrage")
  assert.ok(effect.y >= PDF_PAGE.marginBottom, "les conditions d'effet ne recouvrent pas le pied de page")
  assert.ok(find(certificate, /Document informatif ne remplaçant pas le contrat/).y >= PDF_PAGE.marginBottom)

  const doQuote = await printable("devis dommages-ouvrage", await generateDOQuotePolicyBundle(doData, "proposition"), true)
  assertFollows(find(doQuote, /Opération de construction/), find(doQuote, /Validité du devis/), "devis dommages-ouvrage")
  assert.ok(find(doQuote, /Devoir de conseil/).y >= PDF_PAGE.marginBottom)
  const decennalePolicy = await printable("contrat décennale plateforme", await generateDecennaleQuotePolicyBundle({
    ...doData, productType: "decennale",
    activities: Array.from({ length: 28 }, (_, index) =>
      `Activité ${index + 1} : opération sur les ouvrages de gros œuvre, travaux et aménagement des locaux collectifs`),
  }, "contrat"), true)
  assertFollows(find(decennalePolicy, /Activité 28/), find(decennalePolicy, /Prime TTC \(indicative\)/), "contrat décennale plateforme")
  find(decennalePolicy, /gros œuvre/)
  find(decennalePolicy, /ANNEXE CONTRAT/)
  find(decennalePolicy, /MENTIONS LÉGALES ET CONTRACTUELLES/)

  await printable("procès-verbal de réception vierge", await generatePvReceptionVierge(), true)
  await verifyAdditionalDocuments(doData, company, address, contract)
  console.log("PDF d'impression : formats, marges, colonnes et pagination OK")
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
