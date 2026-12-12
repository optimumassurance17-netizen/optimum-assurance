import { annualSnapshot } from "@/lib/decennale-2027"
import { CertificateLayoutError } from "./checkCertificateLayout"
import { generateDecennaleCertificate } from "./generateCertificate"
import { prepareCheckedDecennaleCertificate, renderCheckedDocumentPdf } from "./renderCheckedCertificate"

const numero = "TEST-MISE-EN-PAGE"
const data = {
  raisonSociale: "Contrôle technique — dossier fictif",
  siret: "00000000000000",
  adresse: "10 rue des Exemples",
  codePostal: "75001",
  ville: "Paris",
  activites: ["Maçonnerie générale", "Couverture"],
  primeAnnuelle: 2400,
  dateEffet: "01/01/2027", dateEcheance: "31/12/2027",
}

async function probeModels() {
  const date = new Date("2026-12-15T10:00:00Z")
  const checks = {
    annuelle: () => prepareCheckedDecennaleCertificate({
      numero, data: annualSnapshot(data, date), verificationToken: `ann-${"0".repeat(40)}`,
    }),
    export: () => renderCheckedDocumentPdf([
      { id: "general", type: "attestation", numero, data },
      {
        id: "nominative", type: "attestation_nominative", numero: `${numero}-N`,
        data: {
          ...data, beneficiaireNom: "Bénéficiaire fictif",
          chantierAdresse: `20 rue des Exemples, ${"Bâtiment des Ateliers, ".repeat(20)} ${"X".repeat(145)}`,
          activites: Array.from({ length: 14 }, (_, i) => `Activité déclarée ${i + 1} — libellé de contrôle`),
        },
      },
    ]),
    plateforme: () => generateDecennaleCertificate({
      productType: "decennale", contractNumber: numero, clientName: data.raisonSociale,
      address: `${data.adresse} ${data.codePostal} ${data.ville}`, siret: data.siret,
      activities: data.activites, premium: data.primeAnnuelle,
      startDate: data.dateEffet, endDate: data.dateEcheance, createdAt: date.toISOString(),
      paymentConfirmed: true, insurerValidated: true,
    }),
  }
  for (const [model, check] of Object.entries(checks)) {
    try {
      await check()
    } catch (error) {
      console.error("[sonde d’alignement décennale]", model,
        error instanceof CertificateLayoutError ? error.control : "rendu indisponible")
      return false
    }
  }
  return true
}

const CACHE_MS = 2 * 60_000
let result: { ok: boolean; expiresAt: number } | undefined
let running: Promise<boolean> | undefined

/** Travail borné, partagé entre requêtes simultanées ; aucun PDF exposé. */
export async function probeCertificateLayouts() {
  if (result && Date.now() < result.expiresAt) return result.ok
  running ??= probeModels().then((ok) => {
    result = { ok, expiresAt: Date.now() + CACHE_MS }
    return ok
  }).finally(() => { running = undefined })
  return running
}
