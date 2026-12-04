import { readFileSync } from "node:fs"
import { serializeRcFabDossierConfig, buildRcFabDossierConfig } from "../lib/rc-fabriquant-dossier-config"
import { selectPaiementsAVenir } from "../lib/paiements-a-venir"

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message)
}

const now = new Date("2026-11-28T12:00:00.000Z")
const rcConfig = buildRcFabDossierConfig({
  referenceContrat: "RCF-9",
  periodicite: "trimestriel",
  primeAnnuelleTtc: 3200,
})

const payload = selectPaiementsAVenir({
  now,
  sepaSubscriptions: [
    {
      id: "sepa-mois",
      userId: "user-mois",
      status: "active",
      primeAnnuelle: 1200,
      periodicite: "mensuel",
      nextSepaDue: "2026-12-10T08:00:00.000Z",
      user: { raisonSociale: "Atelier Mois", email: "mois@example.com" },
    },
    {
      id: "sepa-trim",
      userId: "user-trim",
      status: "active",
      primeAnnuelle: 1200,
      periodicite: "trimestriel",
      nextSepaDue: "2026-12-20T08:00:00.000Z",
      user: { raisonSociale: null, email: "trim@example.com" },
    },
    {
      id: "sepa-passe",
      userId: "user-passe",
      status: "active",
      primeAnnuelle: 1200,
      periodicite: "mensuel",
      nextSepaDue: "2026-11-01T08:00:00.000Z",
      user: { raisonSociale: "Déjà dû", email: "passe@example.com" },
    },
    {
      id: "sepa-loin",
      userId: "user-loin",
      status: "active",
      primeAnnuelle: 1200,
      periodicite: "mensuel",
      nextSepaDue: "2027-03-15T08:00:00.000Z",
      user: { raisonSociale: "Trop loin", email: "loin@example.com" },
    },
    {
      id: "sepa-stop",
      userId: "user-stop",
      status: "cancelled",
      primeAnnuelle: 1200,
      periodicite: "mensuel",
      nextSepaDue: "2026-12-05T08:00:00.000Z",
      user: { raisonSociale: "Résilié", email: "stop@example.com" },
    },
    {
      id: "sepa-mandat",
      userId: "user-mandat",
      status: "pending_mandate",
      primeAnnuelle: 2400,
      periodicite: null,
      nextSepaDue: "2026-12-02T08:00:00.000Z",
      lastError: "  mandat   refusé  ",
      user: { raisonSociale: "Mandat", email: "mandat@example.com" },
    },
  ],
  insuranceContracts: [
    {
      id: "rc-1",
      contractNumber: "RCF-9",
      productType: "rc_fabriquant",
      clientName: "Batteries Sud",
      premium: 800,
      status: "active",
      paidAt: "2026-09-01T08:00:00.000Z",
      validUntil: "2026-12-05T08:00:00.000Z",
      userId: "user-rc",
      exclusionsJson: serializeRcFabDossierConfig(rcConfig),
      user: { raisonSociale: "Batteries Sud", email: "rc@example.com" },
    },
    {
      id: "rc-impaye",
      contractNumber: "RCF-0",
      productType: "rc_fabriquant",
      clientName: "Pas encore payé",
      premium: 800,
      status: "approved",
      paidAt: null,
      validUntil: "2026-12-06T08:00:00.000Z",
      userId: "user-rc-0",
    },
    {
      id: "dec-1",
      contractNumber: "DEC-1",
      productType: "decennale",
      clientName: "Décennale",
      premium: 400,
      status: "active",
      paidAt: "2026-09-01T08:00:00.000Z",
      validUntil: "2026-12-08T08:00:00.000Z",
      userId: "user-dec",
    },
  ],
})

assert(payload.horizonDays === 90, "la fenêtre par défaut est de 90 jours")
assert(
  payload.rows.map((row) => row.id).join(",") === "sepa:sepa-mandat,rc:rc-1,sepa:sepa-mois,sepa:sepa-trim",
  "seules les échéances futures de la fenêtre, du plus proche au plus lointain"
)
const mensuel = payload.rows.find((row) => row.id === "sepa:sepa-mois")
assert(mensuel?.amount === 100, "le prélèvement mensuel est la prime annuelle divisée par 12")
assert(mensuel?.label === "Prélèvement mensuel", "le libellé dit mensuel")
assert(mensuel?.href === "/gestion/clients/user-mois#echeances-client", "le prélèvement ouvre les échéances de la fiche")
const trimestriel = payload.rows.find((row) => row.id === "sepa:sepa-trim")
assert(trimestriel?.amount === 300, "le prélèvement trimestriel est la prime annuelle divisée par 4")
assert(trimestriel?.clientLabel === "trim@example.com", "sans raison sociale, l'email identifie le client")
const mandat = payload.rows.find((row) => row.id === "sepa:sepa-mandat")
assert(mandat?.amount === 600, "sans périodicité lue, le montant reste trimestriel")
assert(mandat?.detail === "Mandat en attente", "un mandat absent est signalé avant l'erreur")
const rc = payload.rows.find((row) => row.id === "rc:rc-1")
assert(rc?.amount === 800, "l'échéance RC reprend le montant par échéance du dossier")
assert(rc?.label === "RC Fabriquant · RCF-9", "le contrat RC est nommé")
assert(rc?.detail === "Échéance trimestrielle", "la périodicité RC est lisible")
assert(rc?.href === "/gestion/clients/user-rc", "la fiche client s'ouvre quand elle existe")

const sansFiche = selectPaiementsAVenir({
  now,
  insuranceContracts: [
    {
      id: "rc-orphelin",
      contractNumber: "RCF-2",
      productType: "rc_fabriquant",
      clientName: "Sans fiche",
      premium: 200,
      status: "active",
      paidAt: "2026-10-01T08:00:00.000Z",
      validUntil: "2026-12-12T08:00:00.000Z",
      userId: null,
    },
  ],
})
assert(sansFiche.rows[0]?.href === "/gestion#contrats-plateforme", "sans fiche, le lien reste sur les contrats")
assert(sansFiche.rows[0]?.clientLabel === "Sans fiche", "le nom du contrat sert de libellé client")

const dashboard = readFileSync(new URL("../app/api/gestion/dashboard/route.ts", import.meta.url), "utf8")
assert(dashboard.includes("selectPaiementsAVenir"), "le tableau de bord calcule les paiements à venir")
assert(dashboard.includes("periodicite: true"), "la périodicité est lue à part pour ne pas vider la liste SEPA")
const page = readFileSync(new URL("../app/gestion/page.tsx", import.meta.url), "utf8")
assert(page.includes('id="paiements-a-venir"'), "l'espace gestion affiche la section")
assert(page.includes("Paiements à venir"), "le titre est visible dans l'accès rapide")
assert(!page.includes("paymentLinks.create"), "la liste ne crée pas de paiement")

console.log("verify-paiements-a-venir OK")
