import { readFileSync } from "node:fs"
import { generateQuarterlyScheduleInsurancePdf } from "../lib/insurance-contract-schedule-pdf"
import { insuranceContractScheduleDownloadable } from "../lib/insurance-product"

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message)
}

async function main() {
const legacy = await generateQuarterlyScheduleInsurancePdf({
  productType: "Décennale",
  premium: 1200,
  userId: null,
  contractNumber: "CTR-DEC",
  clientName: "Société Test",
  address: "10 rue de Test, 75001 Paris",
  validFrom: new Date("2026-01-15T00:00:00.000Z"),
  paidAt: null,
  createdAt: new Date("2026-01-15T00:00:00.000Z"),
} as never)
assert(legacy.byteLength > 1000, "un contrat décennale ancien produit un PDF")
assert(Buffer.from(legacy.subarray(0, 5)).toString() === "%PDF-", "le fichier téléchargé est un PDF")

assert(insuranceContractScheduleDownloadable("decennale", "active"), "un contrat décennale en cours a l'échéancier")
assert(insuranceContractScheduleDownloadable("decennale", "paid"), "un contrat décennale payé a l'échéancier")
assert(insuranceContractScheduleDownloadable("Décennale", "approved"), "un ancien libellé décennale a l'échéancier")
assert(!insuranceContractScheduleDownloadable("do", "active"), "le dommage ouvrage n'a pas cet échéancier")
assert(!insuranceContractScheduleDownloadable("decennale", "draft"), "un brouillon ne propose pas encore l'échéancier")

const route = readFileSync(new URL("../app/api/contracts/[id]/pdf/[docType]/route.ts", import.meta.url), "utf8")
assert(route.includes('docType === "schedule"'), "la route échéancier est traitée à part")
assert(route.includes('attachment; filename='), "l'échéancier est téléchargé, pas seulement affiché")

const dossier = readFileSync(new URL("../app/api/documents/[id]/echeancier/route.ts", import.meta.url), "utf8")
assert(dossier.includes("generateQuarterlyScheduleInsurancePdf"), "le dossier décennale génère l'échéancier")
assert(dossier.includes('attachment; filename='), "l'échéancier du dossier se télécharge")

const list = readFileSync(new URL("../app/api/documents/list/route.ts", import.meta.url), "utf8")
assert(list.includes("/echeancier"), "la liste client propose l'échéancier du contrat décennale")
assert(list.includes("insuranceContractScheduleDownloadable"), "la liste reprend les contrats décennale acceptés")

console.log("Échéancier décennale : OK")
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
