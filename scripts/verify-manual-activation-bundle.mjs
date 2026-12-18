import assert from "node:assert/strict"
import { readFileSync } from "node:fs"

// next start can see the full node_modules; a Vercel function only gets the traced files.
const route = new URL("../.next/server/app/api/gestion/clients/[id]/contrats/[contractId]/activation-manuelle/route.js.nft.json", import.meta.url)
const { files } = JSON.parse(readFileSync(route, "utf8"))
assert.ok(
  files.some((path) => path.endsWith("/pdfjs-dist/legacy/build/pdf.worker.mjs")),
  "Le worker PDF doit être présent dans le bundle de la route d’activation manuelle.",
)
