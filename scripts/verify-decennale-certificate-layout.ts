/**
 * L'attestation décennale doit rester dans la page : le tampon ne recouvre pas
 * les clauses, et une longue liste d'activités n'est pas coupée sous le pied de page.
 */
import assert from "node:assert/strict"
import { createRequire } from "node:module"
import React from "react"
import { renderToBuffer } from "@react-pdf/renderer"
import { DocumentsCombinedPDF } from "@/components/pdf/DocumentsCombinedPDF"
import { generateDecennaleCertificate } from "@/lib/pdf/decennale/generateCertificate"
import { PDF_PAGE } from "@/lib/pdf/shared/pdfLayout"
import type { InsuranceCertificateData } from "@/lib/pdf/types"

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

type TextItem = { page: number; str: string; x: number; y: number; width: number }

const FOOTER_Y = 70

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
      })
    }
  }
  return items
}

function rightEdge(item: TextItem): number {
  return item.x + item.width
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
  assert.match(joined, /TAMPON ASSUREUR/)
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
  const stamp = items.find((item) => item.page === signature.page && item.str === "TAMPON ASSUREUR")
  assert.ok(stamp, "tampon absent")
  assert.ok(Math.abs(stamp.y - signature.y) < 3, "le tampon et la signature ne sont pas sur la même ligne")
  assert.ok(stamp.x + 40 < signature.x, "le tampon doit rester à gauche de la signature")
  const stampBand = items.filter(
    (item) => item.page === signature.page && item.y <= signature.y + 2 && item.y >= PDF_PAGE.marginBottom
  )
  const stampLabel = /TAMPON ASSUREUR|OPTIMUM COURTAGE|Par délégation|ACCELERANT/
  const overlapping = stampBand.filter((item) => item.x < signature.x - 8 && !stampLabel.test(item.str))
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
  assert.match(clientText, /TAMPON ASSUREUR/)
  assert.doesNotMatch(clientText, /Métiers décennale|Imprimer \/ PDF|Espace client/)
  assertGarantieColumns(await readItems(shortPdf), "attestation officielle")
  assertGarantieColumns(clientItems, "attestation client")

  console.log("verify-decennale-certificate-layout: ok")
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
