/**
 * Le devis, le contrat et l'attestation reprennent le descriptif et les exclusions
 * de chaque activité déclarée.
 */
import assert from "node:assert/strict"
import { createRequire } from "node:module"
import React from "react"
import { renderToBuffer } from "@react-pdf/renderer"
import { DocumentsCombinedPDF } from "@/components/pdf/DocumentsCombinedPDF"
import { ContratPDF } from "@/components/pdf/ContratPDF"
import { ACTIVITE_CHAMPIGNONS_LIGNIVORES } from "@/lib/garanties-data"

const require = createRequire(import.meta.url)
const pdfjs = require("pdf-parse/lib/pdf.js/v2.0.550/build/pdf.js") as {
  getDocument: (src: { data: Uint8Array; disableWorker?: boolean }) => {
    promise: Promise<{
      numPages: number
      getPage: (n: number) => Promise<{
        getTextContent: () => Promise<{ items: Array<{ str?: string }> }>
      }>
    }>
  }
}

const ACTIVITES = ["Entreprise générale bâtiment", ACTIVITE_CHAMPIGNONS_LIGNIVORES]

async function pdfPages(buffer: Uint8Array): Promise<string[]> {
  const doc = await pdfjs.getDocument({ data: buffer, disableWorker: true }).promise
  const pages: string[] = []
  for (let page = 1; page <= doc.numPages; page += 1) {
    const content = await (await doc.getPage(page)).getTextContent()
    pages.push(content.items.map((item) => item.str ?? "").join(" ").replace(/\s+/g, " "))
  }
  return pages
}

async function pdfText(buffer: Uint8Array): Promise<string> {
  return (await pdfPages(buffer)).join("\n")
}

function assertDescriptif(text: string, document: string) {
  assert.match(text, /Descriptif :/, `${document} : descriptif absent`)
  assert.match(text, /y compris la mérule/, `${document} : périmètre mérule absent`)
  assert.match(text, /Produits biocides non autorisés/, `${document} : exclusion absente`)
  assert.match(text, /Entreprise générale bâtiment/, `${document} : activité TCE absente`)
  assert.doesNotMatch(text, /Definition :/, `${document} : libellé sans accent`)
}

const base = {
  raisonSociale: "Entreprise générale test",
  siret: "12345678901234",
  activites: ACTIVITES,
  chiffreAffaires: 1_000_000,
  primeAnnuelle: 16800,
  franchise: 1000,
  plafond: 3_000_000,
  dateEffet: "01/01/2026",
  dateEcheance: "31/12/2026",
  representantLegal: "Genet Vincent",
  civilite: "M",
}

async function main() {
  const combined = await renderToBuffer(
    React.createElement(DocumentsCombinedPDF, {
      documents: [
        { id: "devis", type: "devis", numero: "DEV-1", data: base },
        { id: "contrat", type: "contrat", numero: "CTR-1", data: base },
        { id: "attestation", type: "attestation", numero: "ATT-1", data: base },
      ],
    }) as Parameters<typeof renderToBuffer>[0]
  )
  const combinedText = await pdfText(combined)
  assertDescriptif(combinedText, "devis, contrat et attestation")
  assert.match(combinedText, /Les descriptifs et les exclusions figurent aux pages suivantes/)

  const contratSignature = await renderToBuffer(
    React.createElement(ContratPDF, { numero: "CTR-SIGN-1", data: base }) as Parameters<typeof renderToBuffer>[0]
  )
  const signaturePages = await pdfPages(contratSignature)
  const signatureText = signaturePages.join("\n")
  assertDescriptif(signatureText, "contrat de signature")
  const descriptifPage = signaturePages.findIndex((page) => page.includes("Descriptif :"))
  const signaturePage = signaturePages.findIndex((page) => page.includes("Signature du représentant légal"))
  assert.ok(descriptifPage >= 0, "le descriptif a une page")
  assert.ok(signaturePage > descriptifPage, "la signature vient après les descriptifs d'activités")

  console.log("descriptifs des activités présents sur le devis, le contrat et l'attestation")
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
