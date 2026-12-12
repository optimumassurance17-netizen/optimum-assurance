/**
 * L'attestation décennale doit rester dans la page : le tampon ne recouvre pas
 * les clauses, et une longue liste d'activités n'est pas coupée sous le pied de page.
 */
import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { writeFile } from "node:fs/promises"
import React from "react"
import { renderToBuffer } from "@react-pdf/renderer"
import { PDFDocument } from "pdf-lib"
import { DocumentsCombinedPDF } from "@/components/pdf/DocumentsCombinedPDF"
import { generateDecennaleCertificate } from "@/lib/pdf/decennale/generateCertificate"
import { PDF_PAGE } from "@/lib/pdf/shared/pdfLayout"
import type { InsuranceCertificateData } from "@/lib/pdf/types"
import { annualSnapshot } from "@/lib/decennale-2027"
import { qrCodePngDataUri } from "@/lib/qr-pdf"
import { assertDecennaleCertificateLayout, CertificateLayoutError } from "@/lib/pdf/decennale/checkCertificateLayout"
import { renderCheckedDocumentPdf } from "@/lib/pdf/decennale/renderCheckedCertificate"
import { DECENNALE_STAMP } from "@/lib/pdf/decennale/stamp"

const require = createRequire(import.meta.url)
const pdfjs = require("pdf-parse/lib/pdf.js/v2.0.550/build/pdf.js") as {
  getDocument: (src: { data: Uint8Array; disableWorker?: boolean }) => {
    promise: Promise<{
      numPages: number
      getPage: (n: number) => Promise<{
        getTextContent: () => Promise<{
          items: Array<{ str?: string; transform?: number[]; width?: number }>
        }>
      }>
    }>
  }
}

type TextItem = { page: number; str: string; x: number; y: number; width: number; spaceWidth: number }

const FOOTER_Y = 70
const stampLabels: readonly string[] = [
  DECENNALE_STAMP.title, DECENNALE_STAMP.broker, DECENNALE_STAMP.orias,
  DECENNALE_STAMP.delegation, DECENNALE_STAMP.insurer,
]

function sample(activities: string[]): InsuranceCertificateData {
  return {
    productType: "decennale",
    clientName: "Entreprise Test Décennale",
    siret: "12345678901234",
    address: "10 rue de Test, 75001 Paris",
    activities,
    startDate: "01/01/2026",
    endDate: "31/12/2026",
    premium: 2400,
    contractNumber: "QA-DEC-LAYOUT",
    createdAt: new Date("2026-01-01T10:00:00.000Z").toISOString(),
    paymentConfirmed: true,
    insurerValidated: true,
  }
}

async function readItems(bytes: Uint8Array): Promise<TextItem[]> {
  const doc = await pdfjs.getDocument({ data: bytes, disableWorker: true }).promise
  const items: TextItem[] = []
  for (let page = 1; page <= doc.numPages; page += 1) {
    const content = await (await doc.getPage(page)).getTextContent()
    for (const item of content.items) {
      if (!item.str || !item.transform) continue
      items.push({
        page,
        str: item.str,
        x: item.transform[4],
        y: item.transform[5],
        width: item.width ?? 0,
        spaceWidth: Math.abs(item.transform[0]) * 0.278, // Espace Helvetica, sans encre.
      })
    }
  }
  return items
}

async function assertClientPrint(bytes: Uint8Array, items: TextItem[], label: string) {
  const file = await PDFDocument.load(bytes)
  for (const [index, page] of file.getPages().entries()) {
    assert.ok(Math.abs(page.getWidth() - PDF_PAGE.width) < 0.1)
    assert.ok(Math.abs(page.getHeight() - PDF_PAGE.height) < 0.1)
    const text = items.filter((item) => item.page === index + 1 && item.str.trim())
    assert.ok(text.length > 0, `${label} : page blanche ${index + 1}`)
    for (const item of text) {
      assert.ok(item.x >= 49.5 && rightEdge(item) <= PDF_PAGE.width - 49.5,
        `${label} : hors marge horizontale p.${index + 1} (${item.x.toFixed(1)}–${rightEdge(item).toFixed(1)}) : ${item.str}`)
      assert.ok(item.y >= 39 && item.y <= PDF_PAGE.height - 39,
        `${label} : hors marge verticale p.${index + 1} : ${item.str}`)
    }
  }
}

function assertClientStamp(items: TextItem[]) {
  const stamp = items.find(({ str }) => str.trim() === DECENNALE_STAMP.title)
  const issuance = items.find(({ str }) => str.trim() === "Émission autorisée")
  const legal = items.find(({ str }) => str.trim() === "Optimum Courtage agit par délégation de Accelerant Insurance.")
  assert.ok(stamp && issuance && legal)
  assert.equal(issuance.page, stamp.page)
  assert.ok(Math.abs(issuance.y - stamp.y) < 0.5, "le tampon et l’émission doivent être alignés")
  assert.equal(legal.page, stamp.page, "la mention de délégation doit rester avec le tampon")
  assert.ok(legal.y < stamp.y - 30)
  let prevY = stamp.y
  for (const label of stampLabels.slice(1)) {
    const line = items.find((item) => item.page === stamp.page && item.str.trim() === label && item.y < prevY)
    assert.ok(line, `Mention absente ou inversée dans le cachet : ${label}`)
    assert.ok(rightEdge(line) < issuance.x, `Mention du cachet dans la colonne d’émission : ${label}`)
    assert.ok(Math.abs((line.x + rightEdge(line)) - (stamp.x + rightEdge(stamp))) <= 4)
    prevY = line.y
  }
}

function rightEdge(item: TextItem): number {
  return item.x + item.width - (item.str.length - item.str.trimEnd().length) * item.spaceWidth
}

/** Le plafond et la franchise restent sous leurs titres, sur la même ligne de titres. */
function assertGarantieColumns(items: TextItem[], label: string) {
  const plafond = items.find((item) => item.str.trim() === "Plafond")
  const franchise = items.find((item) => item.str.trim() === "Franchise")
  assert.ok(plafond, `${label} : titre Plafond absent`)
  assert.ok(franchise, `${label} : titre Franchise absent`)
  assert.equal(plafond.page, franchise.page, `${label} : Plafond et Franchise ne sont pas sur la même ligne`)
  assert.ok(Math.abs(plafond.y - franchise.y) < 3, `${label} : Plafond et Franchise ne sont pas alignés`)
  assert.ok(plafond.x + 8 < franchise.x, `${label} : Plafond doit rester à gauche de Franchise`)

  const cells = items.filter(
    (item) =>
      item.page === plafond.page &&
      item.y < plafond.y - 2 &&
      item.y > plafond.y - 180 &&
      item.str.trim().length > 0 &&
      item.str.trim().length < 48
  )
  const plafondCells = cells.filter((item) => Math.abs(rightEdge(item) - rightEdge(plafond)) < 6)
  const franchiseCells = cells.filter((item) => Math.abs(rightEdge(item) - rightEdge(franchise)) < 6)
  assert.ok(
    plafondCells.length >= 3,
    `${label} : les plafonds ne sont pas sous le titre (${plafondCells.map((item) => item.str).join(" | ")})`
  )
  assert.ok(
    franchiseCells.length >= 3,
    `${label} : les franchises ne sont pas sous le titre (${franchiseCells.map((item) => item.str).join(" | ")})`
  )
  for (const cell of plafondCells) {
    assert.ok(cell.x + 4 < franchise.x, `${label} : « ${cell.str} » déborde sur la colonne Franchise`)
  }
}

function assertLayout(items: TextItem[], activities: string[]) {
  const joined = items.map((item) => item.str).join(" ")
  for (const activity of activities) {
    assert.match(joined, new RegExp(activity.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")))
  }
  assert.match(joined, /Conditions d'effet/)
  for (const label of stampLabels) assert.ok(joined.includes(label), `Mention absente : ${label}`)
  assert.match(joined, /RC Décennale obligatoire/)
  assert.match(joined, /Protection juridique/)

  const body = items.filter((item) => item.y >= FOOTER_Y && !/^Page \d+/.test(item.str))
  const tooLow = body.filter((item) => item.y < PDF_PAGE.marginBottom)
  assert.deepEqual(
    tooLow.map((item) => ({ page: item.page, y: Math.round(item.y), str: item.str })),
    [],
    "le texte de l'attestation entre dans le pied de page"
  )

  const signature = items.find((item) => item.str.includes("Signature autorisée"))
  assert.ok(signature, "signature absente")
  const stamp = items.find((item) => item.page === signature.page && item.str === DECENNALE_STAMP.title)
  assert.ok(stamp, "tampon absent")
  assert.ok(Math.abs(stamp.y - signature.y) < 3, "le tampon et la signature ne sont pas sur la même ligne")
  assert.ok(stamp.x + 40 < signature.x, "le tampon doit rester à gauche de la signature")
  const stampBand = items.filter(
    (item) => item.page === signature.page && item.y <= signature.y + 2 && item.y >= PDF_PAGE.marginBottom
  )
  const overlapping = stampBand.filter((item) => item.x < signature.x - 8 && !stampLabels.includes(item.str.trim()))
  assert.deepEqual(
    overlapping.map((item) => item.str),
    [],
    "le tampon recouvre le texte de l'attestation"
  )
}

async function main() {
  const shortActivities = ["Maçonnerie générale", "Couverture"]
  const longActivities = Array.from({ length: 14 }, (_, index) =>
    `Activité déclarée numéro ${index + 1} avec un libellé assez long pour passer à la ligne`
  )

  const shortPdf = await generateDecennaleCertificate(sample(shortActivities))
  const longPdf = await generateDecennaleCertificate(sample(longActivities))
  assertLayout(await readItems(shortPdf), shortActivities)
  assertLayout(await readItems(longPdf), longActivities)

  const clientPdf = await renderToBuffer(
    React.createElement(DocumentsCombinedPDF, {
      documents: [
        {
          id: "doc-attest",
          type: "attestation",
          numero: "ATT-CLIENT-1",
          data: {
            raisonSociale: "Entreprise Impression Test",
            siret: "12345678901234",
            adresse: "10 rue de Test",
            codePostal: "75001",
            ville: "Paris",
            activites: ["Maçonnerie générale"],
            primeAnnuelle: 2400,
            dateEffet: "01/01/2026",
            dateEcheance: "31/12/2026",
          },
        },
      ],
    }) as Parameters<typeof renderToBuffer>[0]
  )
  const clientItems = await readItems(new Uint8Array(clientPdf))
  const clientText = clientItems.map((item) => item.str).join(" ")
  assert.match(clientText, /ATTESTATION/)
  assert.match(clientText, /Entreprise Impression Test/)
  assert.match(clientText, /Maçonnerie générale/)
  assert.ok(clientText.includes(DECENNALE_STAMP.title))
  assert.doesNotMatch(clientText, /Métiers décennale|Imprimer \/ PDF|Espace client/)
  assertGarantieColumns(await readItems(shortPdf), "attestation officielle")
  assertGarantieColumns(clientItems, "attestation client")
  assertClientStamp(clientItems)

  const url = "https://www.optimum-assurance.fr/v/ann-0123456789abcdef0123456789abcdef01234567"
  const annualData = {
    ...annualSnapshot({
      raisonSociale: "Entreprise Exemple Bâtiment",
      siret: "12345678901234", adresse: "10 rue de Test", codePostal: "75001", ville: "Paris",
      activites: ["Maçonnerie générale", "Couverture"],
      primeAnnuelle: 2400, franchise: 1000, plafond: 3_000_000,
      reprisePasse: true, dateReprisePasse: "01/11/2026",
    }, new Date("2026-12-15T08:15:00Z")),
    verificationUrl: url, verificationQrDataUri: await qrCodePngDataUri(url),
  }
  const clientRender = (type: string, data: Record<string, unknown>) => renderToBuffer(
    React.createElement(DocumentsCombinedPDF, {
      documents: [{ id: type, type, numero: "ATT-2026-0042", data }],
    }) as Parameters<typeof renderToBuffer>[0],
  )
  const annualPdf = await clientRender("attestation", annualData)
  const annualItems = await readItems(new Uint8Array(annualPdf))
  const cover = annualItems.filter((item) => item.page === 1).map((item) => item.str).join(" ")
  assert.match(cover, /N°\s+ATT-2026-0042/)
  assert.match(cover, /Vérification en ligne/)
  assert.match(cover, /01\/01\/2027/)
  assert.match(cover, /31\/12\/2027/)
  assert.match(cover, /Garanties, montants et franchise/)
  assert.match(cover, /Émis le\s+15\/12\/2026/)
  assertGarantieColumns(annualItems, "attestation 2027 avec QR")
  assertClientStamp(annualItems)
  await assertClientPrint(annualPdf, annualItems, "attestation 2027 avec QR")

  const longData = {
    ...annualData, activites: longActivities,
    adresse: `10 rue des Ateliers, ${"Bâtiment des arts et métiers, ".repeat(18)} ${"X".repeat(145)} Fin adresse`,
  }
  const longClientPdf = await clientRender("attestation", longData)
  const longClientItems = await readItems(new Uint8Array(longClientPdf))
  const longClientText = longClientItems.map((item) => item.str).join(" ")
  for (let i = 1; i <= longActivities.length; i++) assert.match(longClientText, new RegExp(`Activité déclarée numéro ${i}\\b`))
  assert.match(longClientText, /Fin adresse/)
  assertClientStamp(longClientItems)
  await assertClientPrint(longClientPdf, longClientItems, "attestation 2027 longue")

  const nominativePdf = await clientRender("attestation_nominative", {
    ...longData, beneficiaireNom: "Maître d’ouvrage Exemple", chantierAdresse: "20 rue des Travaux",
  })
  const nominativeItems = await readItems(new Uint8Array(nominativePdf))
  assert.match(nominativeItems.map((item) => item.str).join(" "), /Adresse du chantier :\s+20 rue des Travaux/)
  await assertClientPrint(nominativePdf, nominativeItems, "attestation nominative longue")

  await renderCheckedDocumentPdf([
    { id: "before", type: "devis", numero: "DEV-0001", data: {} },
    { id: "general", type: "attestation", numero: "ATT-2026-0042", data: longData },
    { id: "nominative", type: "attestation_nominative", numero: "ATT-NOM-0042",
      data: { ...annualData, chantierAdresse: "X".repeat(220) } },
    { id: "after", type: "devis", numero: "DEV-0002", data: {} },
  ])
  await assertDecennaleCertificateLayout(annualPdf, [{ layout: "general" }])

  const misplaced = await PDFDocument.load(annualPdf)
  const page = misplaced.getPages()[0]
  page.translateContent(-32, 0)
  await assert.rejects(() => misplaced.save().then((bytes) =>
    assertDecennaleCertificateLayout(bytes, [{ layout: "general" }])),
  (error) => error instanceof CertificateLayoutError && error.control === "texte hors des marges")

  const wrongPageSize = await PDFDocument.load(annualPdf)
  wrongPageSize.getPages()[0].setSize(612, 792)
  await assert.rejects(() => wrongPageSize.save().then((bytes) =>
    assertDecennaleCertificateLayout(bytes, [{ layout: "general" }])),
  (error) => error instanceof CertificateLayoutError && error.control === "format autre que A4 portrait")

  if (process.env.DECENNALE_LAYOUT_SAMPLE) await writeFile(process.env.DECENNALE_LAYOUT_SAMPLE, annualPdf)

  console.log("verify-decennale-certificate-layout: ok")
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
