import type { Color, PDFDocument, PDFFont, PDFImage, PDFPage } from "pdf-lib"
import { drawOptimumHeader } from "./drawHeader"
import { PDF_COLORS, PDF_PAGE } from "./pdfLayout"
import { wrapLines } from "./pdfUtils"
import { sanitizeForPdfLib } from "./sanitizePdfText"

type PrintPosition = { page: PDFPage; y: number }

/** Un paragraphe variable utilise des pages de suite sans empiéter sur le pied. */
export function drawPrintParagraph(
  { page, y }: PrintPosition,
  nextPage: () => PrintPosition,
  value: string,
  options: { font: PDFFont; size: number; lineHeight: number; gap?: number; color?: Color }
): PrintPosition {
  const { font, size, lineHeight, gap = 4, color = PDF_COLORS.text } = options
  for (const paragraph of value.split(/\r?\n/)) {
    for (const line of wrapLines(sanitizeForPdfLib(paragraph), PDF_PAGE.contentWidth, font, size)) {
      if (y - lineHeight < PDF_PAGE.marginBottom) ({ page, y } = nextPage())
      if (line) page.drawText(line, { x: PDF_PAGE.marginX, y, size, font, color })
      y -= lineHeight
    }
  }
  return { page, y: y - gap }
}

/** Flux A4 du corps, avec dégagement pour le pied de page et reprise de l'en-tête. */
export function createPrintFlow(input: {
  pdf: PDFDocument
  font: PDFFont
  bold: PDFFont
  title: string
  reference: string
  logo: PDFImage | null
  initial?: PrintPosition
  firstPageIntro?: (page: PDFPage, y: number) => number
}) {
  const { pdf, font, bold, logo, title, reference } = input
  let page = input.initial?.page ?? pdf.addPage([PDF_PAGE.width, PDF_PAGE.height])
  let y = input.initial?.y ?? drawOptimumHeader(page, font, bold, title, reference, logo)
  if (input.firstPageIntro) y = input.firstPageIntro(page, y)
  const x = PDF_PAGE.marginX
  const right = x + PDF_PAGE.contentWidth

  function nextPage() {
    const page = pdf.addPage([PDF_PAGE.width, PDF_PAGE.height])
    return { page, y: drawOptimumHeader(page, font, bold, `${title} (suite)`, reference, logo) }
  }

  function ensureSpace(height: number) {
    if (y - height >= PDF_PAGE.marginBottom) return false
    const next = nextPage()
    page = next.page
    y = next.y
    return true
  }

  function text(value: string, options: { size?: number; lineHeight?: number; bold?: boolean; gap?: number; color?: Color } = {}) {
    const size = options.size ?? 10
    const next = drawPrintParagraph({ page, y }, nextPage, value, {
      font: options.bold ? bold : font, size, lineHeight: options.lineHeight ?? size + 4,
      gap: options.gap, color: options.color,
    })
    page = next.page
    y = next.y
  }

  function heading(value: string) {
    ensureSpace(40)
    text(value, { size: 11, bold: true, gap: 7 })
  }

  /** Colonne de montants alignée à droite ; en-tête répété si le tableau continue. */
  function table(headers: readonly string[], rows: readonly (readonly string[])[], totalsFrom = rows.length) {
    const size = 10
    const leading = 14
    const inset = 9
    // Au plus trois colonnes dans les documents de paiement actuels.
    const columns = headers.length === 2 ? [0, 0.72, 1] : [0, 0.43, 0.69, 1]
    const starts = columns.map((ratio) => x + PDF_PAGE.contentWidth * ratio)
    const ends = starts.slice(1)
    function cells(values: readonly string[], emphasized: boolean) {
      return values.map((value, i) => wrapLines(
        sanitizeForPdfLib(value), ends[i] - starts[i] - inset * 2,
        emphasized || i === values.length - 1 ? bold : font, size
      ))
    }
    function drawRow(lines: string[][], emphasized: boolean, header = false) {
      const height = Math.max(...lines.map((cell) => cell.length)) * leading + 9
      if (header) {
        page.drawRectangle({
          x, y: y + 14 - height, width: PDF_PAGE.contentWidth, height, color: PDF_COLORS.paperTint,
        })
      }
      lines.forEach((cell, i) => {
        const alignRight = i === lines.length - 1
        const face = emphasized || alignRight ? bold : font
        cell.forEach((line, j) => {
          if (!line) return
          const textX = alignRight ? ends[i] - inset - face.widthOfTextAtSize(line, size) : starts[i] + inset
          page.drawText(line, { x: textX, y: y - j * leading, size, font: face, color: PDF_COLORS.text })
        })
      })
      y -= height
      page.drawLine({
        start: { x, y: y + 14 }, end: { x: right, y: y + 14 },
        thickness: header ? 0.7 : 0.4, color: PDF_COLORS.rule,
      })
    }
    const header = cells(headers, true)
    const headerHeight = Math.max(...header.map((cell) => cell.length)) * leading + 9
    function drawHeader() { drawRow(header, true, true) }
    let needsHeader = true
    rows.forEach((row, i) => {
      const emphasized = i >= totalsFrom
      const lines = cells(row, emphasized)
      const lineCount = Math.max(...lines.map((cell) => cell.length))
      // Fractionne aussi les libellés exceptionnellement longs, sans perdre leur montant.
      for (let offset = 0; offset < lineCount; offset += 20) {
        const chunk = lines.map((cell) => cell.slice(offset, offset + 20))
        const height = Math.max(...chunk.map((cell) => cell.length)) * leading + 9
        if (needsHeader) {
          ensureSpace(headerHeight + height)
          drawHeader()
          needsHeader = false
        } else if (ensureSpace(height)) {
          drawHeader()
        }
        drawRow(chunk, emphasized)
      }
    })
    y -= 12
  }

  return { text, heading, table }
}
