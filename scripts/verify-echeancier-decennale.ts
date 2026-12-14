import { readFileSync } from "node:fs"
import { generateQuarterlyScheduleInsurancePdf, readSchedulePrime } from "../lib/insurance-contract-schedule-pdf"
import { insuranceContractScheduleDownloadable } from "../lib/insurance-product"
import { clientPlatformDocumentTypes } from "../lib/client-platform-documents"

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

const withoutDates = await generateQuarterlyScheduleInsurancePdf({
  productType: "decennale",
  premium: 2480.4,
  userId: "client-sans-base",
  contractNumber: "CTR-DATES",
  clientName: "Société Test",
  address: "10 rue de Test",
  validFrom: null,
  paidAt: null,
  createdAt: null,
} as never)
assert(Buffer.from(withoutDates.subarray(0, 5)).toString() === "%PDF-", "un contrat sans date reste un PDF")

assert(readSchedulePrime({ primeAnnuelle: "2 480,40 €" }) === 2480.4, "une prime saisie en euros est lue")
assert(readSchedulePrime({ tarif: { primeAnnuelle: 1800 } }) === 1800, "une prime dans le tarif est lue")
assert(readSchedulePrime({}) === null, "une prime absente n'est pas inventée")

assert(insuranceContractScheduleDownloadable("decennale", "active"), "un contrat décennale en cours a l'échéancier")
assert(insuranceContractScheduleDownloadable("decennale", "paid"), "un contrat décennale payé a l'échéancier")
assert(insuranceContractScheduleDownloadable("Décennale", "approved"), "un ancien libellé décennale a l'échéancier")
assert(!insuranceContractScheduleDownloadable("do", "active"), "le dommage ouvrage n'a pas cet échéancier")
assert(!insuranceContractScheduleDownloadable("decennale", "draft"), "un brouillon ne propose pas encore l'échéancier")

const route = readFileSync(new URL("../app/api/contracts/[id]/pdf/[docType]/route.ts", import.meta.url), "utf8")
assert(route.includes('docType === "schedule"'), "la route échéancier est traitée à part")
assert(route.includes("scheduleBytes"), "un échec de génération est repris avant de répondre")
assert(route.includes('attachment; filename='), "l'échéancier est téléchargé, pas seulement affiché")
assert(route.includes("application/pdf"), "la réponse échéancier est un PDF")
assert(!route.includes("userId: null"), "une reprise d'échéancier garde la périodicité du client")
assert(route.includes("premium <= 0"), "une prime absente ne fabrique pas un échéancier à zéro")

const dossier = readFileSync(new URL("../app/api/documents/[id]/echeancier/route.ts", import.meta.url), "utf8")
assert(dossier.includes("generateQuarterlyScheduleInsurancePdf"), "le dossier décennale génère l'échéancier")
assert(dossier.includes('attachment; filename='), "l'échéancier du dossier se télécharge")
assert(!dossier.includes('orderBy: { createdAt: "desc" }'), "la prime d'un autre contrat du client n'est pas reprise")

const list = readFileSync(new URL("../app/api/documents/list/route.ts", import.meta.url), "utf8")
assert(list.includes("/echeancier"), "la liste client propose l'échéancier du contrat décennale")
assert(list.includes("isDecennaleContractData"), "l'échéancier du dossier ne sort que pour la décennale")
const gestion = readFileSync(new URL("../app/gestion/clients/[id]/page.tsx", import.meta.url), "utf8")
assert(gestion.includes("DownloadPdfLink"), "la gestion télécharge le PDF au lieu d'ouvrir une page JSON")
assert(list.includes("clientPlatformDocumentTypes"), "la liste utilise les règles de documents plateforme")
const decennale = { status: "active", productType: "decennale", validFrom: null, validUntil: null, paidAt: null, storedDocuments: [] }
assert(clientPlatformDocumentTypes(decennale).includes("schedule"), "la liste reprend les contrats décennale acceptés")
assert(!clientPlatformDocumentTypes({
  ...decennale, manualActivation: { effectiveDate: new Date() }, storedDocuments: [{ type: "schedule" }],
}).includes("schedule"), "une activation manuelle ne présente pas un échéancier SEPA")

const download = readFileSync(new URL("../components/gestion/DownloadPdfLink.tsx", import.meta.url), "utf8")
assert(download.includes("setTimeout"), "le fichier reste disponible le temps du téléchargement")
assert(download.includes('signature !== "%PDF-"'), "un corps JSON n'est pas enregistré comme PDF")

const clientPage = readFileSync(new URL("../app/espace-client/page.tsx", import.meta.url), "utf8")
assert(clientPage.includes("isScheduleDownloadHref"), "l'espace client télécharge l'échéancier sans ouvrir de page JSON")
const clientDocument = readFileSync(new URL("../app/espace-client/documents/[id]/page.tsx", import.meta.url), "utf8")
assert(clientDocument.includes("isDecennaleContractData"), "le bouton n'apparaît pas sur un contrat dommage ouvrage")
const contractLinks = readFileSync(new URL("../components/insurance/InsuranceContractPdfLinks.tsx", import.meta.url), "utf8")
assert(contractLinks.includes("DownloadPdfLink"), "le lien du contrat télécharge le PDF")

console.log("Échéancier décennale : OK")
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
