import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { PDFDocument } from "pdf-lib"
import { LEGAL_FOOTER_LINES, PDF_PAGE } from "@/lib/pdf/shared/pdfLayout"
import { sanitizeForPdfLib } from "@/lib/pdf/shared/sanitizePdfText"
import { pdfPrintCases } from "./pdf-print-fixtures"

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

function assertActivityAnnex(items: Item[]) {
  const first = find(items, /^Descriptifs des activités/).page
  const after = find(items, /^CONTRAT D.ASSURANCE DÉCENNALE\s*[—-]\s*SUITE/).page
  assert.ok(after > first + 1, "le dossier long doit exercer la pagination des descriptifs")
  for (let page = first; page < after; page++) {
    const text = items.filter((item) => item.page === page).map((item) => item.text)
    assert.ok(text.includes(`Descriptifs des activités — page ${page - first + 1}`),
      `annexe p.${page} : titre ou numéro de suite absent`)
    assert.match(text.join(" "), /Document n°\s+QA-SEPA-PDF/, `annexe p.${page} : référence absente`)
  }
  const annex = items.filter(({ page }) => page >= first && page < after)
  for (let n = 1; n <= 22; n++) find(annex, new RegExp(`^Activité ${n} :`))
  find(annex, /FinActivites/)
}

async function verifyAdditionalDocuments() {
  const cases = Object.entries(pdfPrintCases).filter(([, { required }]) => required)
  const failures: string[] = []
  for (const [id, { label, render, required, footer }] of cases) {
    try {
      const items = await printable(label, await render(), footer)
      for (const text of required ?? []) find(items, text)
      if (id === "contrat-decennale-a-signer-sepa") assertActivityAnnex(items)
    } catch (error) {
      failures.push(`${label} — ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  assert.deepEqual(failures, [], "tous les modèles PDF doivent conserver un rendu imprimable")
  console.log(`${cases.length} modèles et variantes PDF supplémentaires vérifiés.`)
}

async function checkPdf(id: keyof typeof pdfPrintCases) {
  const { label, render, footer } = pdfPrintCases[id]
  return printable(label, await render(), footer)
}

async function main() {
  const schedule = await checkPdf("echeancier-mensuel")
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

  const invoice = await checkPdf("facture-plateforme-acquittee")
  assertFollows(find(invoice, /FinAdresse/), find(invoice, /Désignation/), "facture plateforme")
  assertAmountColumn(invoice, /^\d[\d ]+,\d{2} EUR$/, 3)
  const unpaid = await checkPdf("facture-plateforme-non-reglee")
  assert.ok(unpaid.some(({ text }) => text === "FACTURE"))
  assert.ok(unpaid.every(({ text }) => text !== "FACTURE ACQUITTÉE"))

  const reminder = await checkPdf("facture-echeance")
  assertFollows(find(reminder, /FinAdresse/), find(reminder, /Désignation/), "facture d'échéance")
  assertAmountColumn(reminder, /^12 505,50 ?€$/, 2)

  const invoiceItems = await checkPdf("factures-dossier")
  const referencePremium = find(invoiceItems, /^1 200,00 €$/)
  assertAmountColumn(invoiceItems.filter((item) => item !== referencePremium), /^\d[\d ]+,\d{2} ?€$/, 7)
  find(invoiceItems, /3 000 000 €/)

  const signedContractSource = await checkPdf("contrat-decennale-a-signer")
  find(signedContractSource, /16 800,50 €/)
  find(signedContractSource, /3 000 000,00 €/)
  assertFollows(find(signedContractSource, /FinAdresse/), find(signedContractSource, /Article 2/), "contrat décennale")

  const certificate = await checkPdf("attestation-do")
  const lastExclusion = find(certificate, /Exclusion 28/)
  const effect = find(certificate, /Conditions d'effet/)
  assertFollows(find(certificate, /Vérification en ligne/), find(certificate, /Projet de construction/), "attestation dommages-ouvrage")
  assertFollows(lastExclusion, effect, "attestation dommages-ouvrage")
  assert.ok(effect.y >= PDF_PAGE.marginBottom, "les conditions d'effet ne recouvrent pas le pied de page")
  assert.ok(find(certificate, /Document informatif ne remplaçant pas le contrat/).y >= PDF_PAGE.marginBottom)

  const doQuote = await checkPdf("devis-do-proposition")
  assertFollows(find(doQuote, /Opération de construction/), find(doQuote, /Validité du devis/), "devis dommages-ouvrage")
  assert.ok(find(doQuote, /Devoir de conseil/).y >= PDF_PAGE.marginBottom)
  const decennalePolicy = await checkPdf("contrat-decennale-plateforme")
  assertFollows(find(decennalePolicy, /Activité 28/), find(decennalePolicy, /Prime TTC \(indicative\)/), "contrat décennale plateforme")
  find(decennalePolicy, /gros œuvre/)
  find(decennalePolicy, /ANNEXE CONTRAT/)
  find(decennalePolicy, /MENTIONS LÉGALES ET CONTRACTUELLES/)

  await checkPdf("pv-reception-vierge")
  await verifyAdditionalDocuments()
  console.log("PDF d'impression : formats, marges, colonnes et pagination OK")
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
