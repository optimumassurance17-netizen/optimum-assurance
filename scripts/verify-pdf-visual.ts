import { createHash } from "node:crypto"
import { mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises"
import { createRequire } from "node:module"
import { dirname, join, resolve, sep } from "node:path"
import { parseArgs } from "node:util"
import { fileURLToPath } from "node:url"

const baselinePath = fileURLToPath(new URL("./pdf-visual-baseline.json", import.meta.url))
const scale = 2 // 144 dpi : les lettres fines et les cellules de QR restent visibles.
const requireHere = createRequire(import.meta.url)

type PageSnapshot = { width: number; height: number; sha256: string }
type Manifest = {
  schema: 1
  renderer: { pdfjs: string; canvas: string; scale: number }
  documents: Record<string, PageSnapshot[]>
}

function compare(expected: Manifest, actual: Manifest): string[] {
  if (expected.schema !== actual.schema || expected.renderer.pdfjs !== actual.renderer.pdfjs ||
      expected.renderer.canvas !== actual.renderer.canvas || expected.renderer.scale !== actual.renderer.scale) {
    return [`Moteurs ou échelle différents : référence ${JSON.stringify(expected.renderer)}, rendu ${JSON.stringify(actual.renderer)}.`]
  }
  const differences: string[] = []
  for (const id of new Set([...Object.keys(expected.documents), ...Object.keys(actual.documents)])) {
    const before = expected.documents[id]
    const after = actual.documents[id]
    if (!before || !after) {
      differences.push(`${id} : document ${after ? "ajouté" : "supprimé"}`)
      continue
    }
    if (before.length !== after.length) {
      differences.push(`${id} : ${before.length} → ${after.length} pages`)
    }
    for (const [i, page] of after.entries()) {
      const previous = before[i]
      if (!previous) continue
      if (previous.width !== page.width || previous.height !== page.height) {
        differences.push(`${id} p.${i + 1} : ${previous.width}×${previous.height} → ${page.width}×${page.height}`)
      } else if (previous.sha256 !== page.sha256) {
        differences.push(`${id} p.${i + 1} : pixels différents`)
      }
    }
  }
  return differences
}

async function main() {
  const { values } = parseArgs({ options: {
    update: { type: "boolean" },
    output: { type: "string" },
    case: { type: "string", multiple: true },
  } })
  const output = values.output === undefined ? undefined : resolve(values.output)
  if (values.output === "") throw new Error("--output attend le chemin d'un dossier vide.")
  if (values.update && values.case) throw new Error("--update impose le rendu de tous les cas.")

  // À fixer avant l'import des générateurs (URL évaluée au chargement, logos relatifs au dépôt).
  process.chdir(fileURLToPath(new URL("..", import.meta.url)))
  process.env.TZ = "UTC"
  process.env.NEXT_PUBLIC_SITE_CANONICAL = "https://pdf-qa.example"
  process.env.DISABLE_SYSTEM_FONTS_LOAD = "1"

  const pdfjsRoot = dirname(requireHere.resolve("pdfjs-dist/package.json"))
  // Même résolution que NodeCanvasFactory de PDF.js, même si npm imbrique la dépendance.
  const requirePdfjs = createRequire(join(pdfjsRoot, "legacy/build/pdf.mjs"))
  let canvas: typeof import("@napi-rs/canvas")
  let canvasVersion: string
  try {
    canvas = requirePdfjs("@napi-rs/canvas")
    canvasVersion = requirePdfjs("@napi-rs/canvas/package.json").version
  } catch (error) {
    throw new Error("Canvas native indisponible : exécuter npm ci --include=optional avec un binaire compatible.", { cause: error })
  }
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs")
  const { pdfPrintCases } = await import("./pdf-print-fixtures")
  const expected: Manifest | undefined = values.update ? undefined : JSON.parse(await readFile(baselinePath, "utf8"))
  type CaseId = keyof typeof pdfPrintCases
  const caseIds = Object.keys(pdfPrintCases).sort() as CaseId[]
  const requested = new Set(values.case)
  for (const id of requested) {
    if (!caseIds.includes(id as CaseId)) throw new Error(`Cas inconnu : ${id}`)
  }
  if (output) {
    await mkdir(output, { recursive: true })
    if ((await readdir(output)).length) throw new Error(`Le dossier de sortie doit être vide : ${output}`)
  }

  const actual: Manifest = { schema: 1, renderer: { pdfjs: pdfjs.version, canvas: canvasVersion, scale }, documents: {} }
  const localAssets = (name: string) => join(pdfjsRoot, name) + sep
  let pageCount = 0
  for (const id of caseIds) {
    if (requested.size && !requested.has(id)) continue
    const snapshots: PageSnapshot[] = []
    try {
      const task = pdfjs.getDocument({
        data: Uint8Array.from(await pdfPrintCases[id].render()),
        useSystemFonts: false,
        disableFontFace: true,
        stopAtErrors: true,
        standardFontDataUrl: localAssets("standard_fonts"),
        cMapUrl: localAssets("cmaps"),
        cMapPacked: true,
        wasmUrl: localAssets("wasm"),
        iccUrl: localAssets("iccs"),
      })
      try {
        const doc = await task.promise
        for (let n = 1; n <= doc.numPages; n++) {
          const page = await doc.getPage(n)
          const viewport = page.getViewport({ scale })
          const { width, height } = { width: Math.ceil(viewport.width), height: Math.ceil(viewport.height) }
          const surface = canvas.createCanvas(width, height)
          const context = surface.getContext("2d")
          try {
            // Le contexte natif implémente Canvas2D, sans types DOM côté Node.
            await page.render({
              canvas: null, canvasContext: context as unknown as CanvasRenderingContext2D,
              viewport, intent: "print", background: "#ffffff",
            }).promise
            const { data } = context.getImageData(0, 0, width, height)
            if (!new Uint32Array(data.buffer, data.byteOffset, data.byteLength / 4).some((pixel) => pixel !== 0xffffffff)) {
              throw new Error(`page ${n} blanche après rasterisation`)
            }
            snapshots.push({ width, height, sha256: createHash("sha256").update(data).digest("hex") })
            if (output) await writeFile(join(output, `${id}-p${String(n).padStart(2, "0")}.png`), surface.toBuffer("image/png"))
          } finally {
            page.cleanup()
          }
        }
      } finally {
        await task.destroy()
      }
    } catch (error) {
      throw new Error(`Échec du rendu pour ${id} : ${error instanceof Error ? error.message : String(error)}`, { cause: error })
    }
    actual.documents[id] = snapshots
    pageCount += snapshots.length
  }

  if (output) console.log(`Captures PNG : ${output}`)
  if (expected) {
    if (requested.size) {
      expected.documents = Object.fromEntries(Object.entries(expected.documents).filter(([id]) => requested.has(id)))
    }
    const differences = compare(expected, actual)
    if (differences.length) {
      throw new Error(`Régression visuelle PDF :\n- ${differences.join("\n- ")}\nSi nécessaire, relancer avec --output <dossier-vide> pour inspecter les pages.`)
    }
    console.log(`Régression visuelle PDF : ${Object.keys(actual.documents).length} documents, ${pageCount} pages identiques.`)
  } else {
    const temporaryPath = `${baselinePath}.${process.pid}.tmp`
    try {
      await writeFile(temporaryPath, `${JSON.stringify(actual, null, 2)}\n`, { flag: "wx" })
      await rename(temporaryPath, baselinePath)
    } finally {
      await rm(temporaryPath, { force: true })
    }
    console.log(`Référence mise à jour : ${Object.keys(actual.documents).length} documents, ${pageCount} pages.`)
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
