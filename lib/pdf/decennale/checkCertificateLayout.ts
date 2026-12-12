import type { PDFDocumentProxy } from "pdfjs-dist/legacy/build/pdf.mjs"
import { decennaleGarantieRows } from "@/lib/decennale-garanties-affichage"
import { PDF_PAGE } from "../shared/pdfLayout"
import { DECENNALE_STAMP } from "./stamp"

export type CertificateLayout = "general" | "nominative" | "platform"
type Check = { layout: CertificateLayout; destination?: string }
type TextBox = { text: string; page: number; x: number; right: number; y: number }

export const CERTIFICATE_LAYOUT_ERROR =
  "L’attestation n’a pas passé le contrôle de mise en page. Le PDF n’a pas été délivré."
const guaranteeLabels = decennaleGarantieRows({}).map(({ nom }) => nom)

export class CertificateLayoutError extends Error {
  constructor(readonly control: string, readonly page?: number, cause?: unknown) {
    super(CERTIFICATE_LAYOUT_ERROR, { cause })
    this.name = "CertificateLayoutError"
  }
}

function requireLayout(condition: unknown, control: string, page?: number): asserts condition {
  if (!condition) throw new CertificateLayoutError(control, page)
}

async function destinationPage(pdf: PDFDocumentProxy, name: string) {
  const destination = await pdf.getDestination(name)
  const ref = destination?.[0]
  requireLayout(ref != null, "repère PDF absent")
  return (typeof ref === "number" ? ref : await pdf.getPageIndex(ref)) + 1
}

function checkKeyBlocks(boxes: TextBox[], layout: CertificateLayout) {
  const find = (label: string) => boxes.find(({ text }) => text === label)
  const guarantee = find("Garantie")
  const limit = find("Plafond")
  const excess = find("Franchise")
  requireLayout(guarantee && limit && excess, "titres des garanties absents")
  const sameLine = (a: TextBox, b: TextBox) => a.page === b.page && Math.abs(a.y - b.y) <= 2
  requireLayout(sameLine(guarantee, limit) && sameLine(limit, excess) &&
    guarantee.right < limit.x && limit.right < excess.x, "titres des garanties décalés", limit.page)

  // Sur une ligne de garantie, les cellules de droite gardent la position
  // des en-têtes y compris quand le tableau continue sur la page suivante.
  for (const label of guaranteeLabels) {
    const row = find(label)
    requireLayout(row, "ligne de garantie absente")
    // Les polices différentes du titre de ligne et des montants ont des lignes
    // de base différentes, même quand les trois boîtes sont alignées en haut.
    const cells = boxes.filter((box) => box.page === row.page && Math.abs(box.y - row.y) <= 4 && box.x >= row.right)
    const limitCell = cells.find((cell) => Math.abs(cell.right - limit.right) <= 3)
    const excessCell = cells.find((cell) => Math.abs(cell.right - excess.right) <= 3)
    requireLayout(limitCell && excessCell && sameLine(limitCell, excessCell),
      "montant ou franchise hors colonne", row.page)
  }

  if (layout === "nominative") {
    requireLayout(find("Bénéficiaire nominatif"), "bloc bénéficiaire absent")
  } else {
    const stamp = find(DECENNALE_STAMP.title)
    const issuance = find(layout === "platform" ? "Signature autorisée" : "Émission autorisée")
    requireLayout(stamp && issuance && sameLine(stamp, issuance) && stamp.right < issuance.x,
      "tampon et émission mal alignés", stamp?.page)
    const center = (stamp.x + stamp.right) / 2
    let previousY = stamp.y
    for (const label of [DECENNALE_STAMP.broker, DECENNALE_STAMP.orias, DECENNALE_STAMP.delegation, DECENNALE_STAMP.insurer]) {
      const line = boxes.find(({ text, page, right, y }) =>
        text === label && page === stamp.page && right < issuance.x && y < previousY && y > stamp.y - 65)
      requireLayout(line && previousY - line.y >= 7 && Math.abs((line.x + line.right) / 2 - center) <= 2.5,
        "mentions du cachet mal alignées ou absentes", stamp.page)
      previousY = line.y
    }
    if (layout === "general") {
      const notice = find("Optimum Courtage agit par délégation de Accelerant Insurance.")
      requireLayout(notice && notice.page === stamp.page && notice.y < stamp.y - 30,
        "mention de délégation mal placée", stamp.page)
    }
  }
}

/** Contrôle les coordonnées du PDF produit, pas celles prévues par le modèle. */
export async function assertDecennaleCertificateLayout(bytes: Uint8Array, checks: Check[]) {
  if (!checks.length) return
  let loading: ReturnType<typeof import("pdfjs-dist/legacy/build/pdf.mjs")["getDocument"]> | undefined
  try {
    const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs")
    loading = getDocument({ data: new Uint8Array(bytes), useSystemFonts: true, stopAtErrors: true })
    const pdf = await loading.promise
    for (const { layout, destination } of checks) {
      const start = destination ? await destinationPage(pdf, `${destination}-start`) : 1
      const end = destination ? await destinationPage(pdf, `${destination}-end`) : pdf.numPages
      requireLayout(start <= end, "pagination incohérente")
      const boxes: TextBox[] = []
      for (let n = start; n <= end; n++) {
        const page = await pdf.getPage(n)
        const [left, bottom, right, top] = page.view
        requireLayout(page.rotate === 0 && Math.abs(right - left - PDF_PAGE.width) < 0.1 &&
          Math.abs(top - bottom - PDF_PAGE.height) < 0.1, "format autre que A4 portrait", n)
        const { items, styles } = await page.getTextContent()
        let visible = false
        for (const item of items) {
          if (!("str" in item) || !item.str.trim()) continue
          visible = true
          const x = item.transform[4]
          const y = item.transform[5]
          // PDF.js associe parfois l’espace suivant au fragment précédent.
          const trailingSpace = (item.str.length - item.str.trimEnd().length) * item.height * 0.278
          const textRight = x + item.width - trailingSpace
          const font = styles[item.fontName]
          const low = y + item.height * (font?.descent ?? -0.22)
          const high = y + item.height * (font?.ascent ?? 0.9)
          requireLayout(x >= left + 47 && textRight <= right - 47 &&
            low >= bottom + 32 && high <= top - 32, "texte hors des marges", n)
          boxes.push({ text: item.str.trim(), page: n, x, right: textRight, y })
        }
        requireLayout(visible, "page sans texte", n)
        page.cleanup()
      }
      checkKeyBlocks(boxes, layout)
    }
  } catch (error) {
    if (error instanceof CertificateLayoutError) throw error
    throw new CertificateLayoutError("PDF illisible", undefined, error)
  } finally {
    await loading?.destroy()
  }
}
