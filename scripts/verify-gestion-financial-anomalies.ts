import assert from "node:assert/strict"
import {
  buildGestionFinancialAnomalies,
  gestionFinancialAnomaliesCsv,
  type AnomalyDocument,
} from "@/lib/gestion-financial-anomalies"

type Input = Parameters<typeof buildGestionFinancialAnomalies>[0]
type Contract = Input["contracts"][number]
type Payment = Input["payments"][number]
type Subscription = Input["subscriptions"][number]
const date = new Date("2026-10-04T10:00:00Z")
const later = new Date("2026-10-05T10:00:00Z")
const user = { email: "client@example.invalid", raisonSociale: ' \t=HYPERLINK("lien";"libellé")' }
const input: Input = { invoices: [], signedContracts: [], contracts: [], payments: [], subscriptions: [], scans: [] }

const doc = (id: string, type: string, data: unknown, props?: Partial<AnomalyDocument>): AnomalyDocument => ({
  id, type, numero: id.toUpperCase(), userId: "client test", user, createdAt: date, status: "valide",
  data: JSON.stringify(data), ...props,
})
const doInvoice = (id: string, numeroDevis: string, props?: Partial<AnomalyDocument>) =>
  doc(id, "facture_do", { numeroDevis }, props)
const decInvoiceAmounts = {
  datePaiement: "4/10/2026", periodicite: "mensuel", primeAnnuelle: 1200, fraisGestion: 60,
  montantEcheance: 100, montantTotalPaye: 160,
}
const signed = (id: string, props?: Partial<AnomalyDocument>) =>
  doc(id, "contrat", { contractNumber: id, activites: ["Maçonnerie"] }, props)
const contract = (id: string, productType: string, props?: Partial<Contract>): Contract => ({
  id, productType, projectAddress: null, createdAt: date, user, userId: "client test", clientName: "Client",
  contractNumber: id.toUpperCase(), status: "active", hasCertificate: true, lifecyclePayments: [], ...props,
})
const payment = (id: string, props?: Partial<Payment>): Payment => ({
  id, userId: "client test", user, molliePaymentId: `tr_${id}`, amount: 7523.27,
  status: "paid", paidAt: date, createdAt: date, metadata: null, ...props,
})
const sub = (id: string, props?: Partial<Subscription>): Subscription => ({
  id, userId: id, user, status: "active", primeAnnuelle: 1200, periodicite: "mensuel", firstTrimesterPaidAt: date,
  trimestresSepaPayes: 0, updatedAt: date, lastError: "Échec technique", sepaPendingPaymentId: null, ...props,
})

const report = buildGestionFinancialAnomalies({
  invoices: [
    doInvoice("do1", "DEV-1"), doInvoice("do2", "DEV-1", { createdAt: later }),
    doInvoice("do-distinct", "DEV-2"), doInvoice("do-autre-client", "DEV-1", { userId: "autre" }),
    doInvoice("do-annule", "DEV-1", { status: "resilie" }), doInvoice("do-vide", " "),
    doc("dec1", "facture_decennale", decInvoiceAmounts), doc("dec2", "facture_decennale", { ...decInvoiceAmounts, datePaiement: "04/10/2026" }),
    doc("dec-pas-meme-periode", "facture_decennale", { ...decInvoiceAmounts, periodicite: "trimestriel" }),
    doc("dec-pas-meme-jour", "facture_decennale", { ...decInvoiceAmounts, datePaiement: "5/10/2026" }),
    doc("dec-pas-meme-montant", "facture_decennale", { ...decInvoiceAmounts, montantTotalPaye: 161 }),
    doc("dec-incomplet", "facture_decennale", { montantTotalPaye: 160 }),
    ...["invalid1", "invalid2"].map((id) => doc(id, "facture_decennale", { ...decInvoiceAmounts, datePaiement: "31/02/2026" })),
    doc("malforme", "facture_decennale", {}, { data: "{" }),
    doc("virtuel", "invoice", { numeroDevis: "DEV-1" }),
  ],
  signedContracts: [
    signed("signe1"), signed("signe2", { data: '{"insuranceProduct":"decennale","primeAnnuelle":1200,' }),
    signed("signe-resilie", { status: "resilie" }),
    signed("signe-do", { data: '{"productType":"do"}' }),
    signed("signe-pdf-libre", { data: '{"customUploadedDevisFlow":true}' }),
    signed("signe-seul", { userId: "seul" }),
  ],
  contracts: [
    contract("decplateforme1", "decennale"), contract("decplateforme2", "decennale", { status: "approved" }),
    contract("decplateforme-seul", "decennale", { userId: "seul" }),
    contract("decplateforme-rejete", "decennale", { status: "rejected" }),
    contract("dochantier1", "do", { projectAddress: "1 rue de l'Église" }),
    contract("dochantier2", "do", { projectAddress: " 1   Rue de l'Église ", status: "pending_validation" }),
    contract("do-chantier-distinct", "do", { projectAddress: "2 rue de l'Église" }),
    contract("do-sans-fiche", "do", { userId: null, projectAddress: "1 rue de l'Église" }),
    contract("do-brouillon", "do", { status: "draft", projectAddress: "1 rue de l'Église" }),
    contract("rc1", "rc_fabriquant", { status: "approved", lifecyclePayments: [payment("aactiver")] }),
    contract("rc2", "rc_fabriquant", { hasCertificate: false, lifecyclePayments: [payment("sansdoc")] }),
    contract("rcmanuel", "rc_fabriquant", { hasCertificate: false, lifecyclePayments: [payment("manuel", { molliePaymentId: "virement_manuel" })] }),
  ],
  payments: [
    payment("pointage", { status: "valide" }),
    payment("aattendre", { userId: "encours", status: "pending" }),
    payment("regle", { userId: "regle", status: "paid", metadata: '{"type":"echeance_carte","echeanceId":"decennale:2","effectsApplied":"true"}' }),
  ],
  subscriptions: [
    sub("incident"), sub("encours", { sepaPendingPaymentId: "tr_aattendre" }), sub("regle"),
  ],
  scans: [{ label: "Écritures client", examined: 3, limit: 3, limited: true }],
})

assert.deepEqual(report.totals, { factures: 2, contrats: 3, paiements: 4 })
const rows = (category: string) => report.rows.filter((row) => row.category === category)
assert.deepEqual(rows("factures").map((row) => row.links.map(({ href }) => href)), [
  ["/gestion/clients/client%20test", "/gestion/documents/do2", "/gestion/documents/do1"],
  ["/gestion/clients/client%20test", "/gestion/documents/dec1", "/gestion/documents/dec2"],
])
assert.deepEqual(rows("contrats").map((row) => row.links.map(({ label }) => label)).sort(), [
  ["Fiche client", "DECPLATEFORME1", "DECPLATEFORME2"],
  ["Fiche client", "DOCHANTIER1", "DOCHANTIER2"],
  ["Fiche client", "SIGNE1", "SIGNE2"],
])
assert.equal(rows("pointage")[0].links[0].href, "/gestion/clients/client%20test#paiements-client")
assert.equal(rows("sepa")[0].links[0].href, "/gestion/clients/incident#echeance-decennale-2")
assert.deepEqual(rows("dossier").map((row) => row.links[0].href), [
  "/gestion/clients/client%20test#assurance-client-rc1", "/gestion/clients/client%20test#assurance-client-rc2",
])
assert(report.rows.every((row) => !("amount" in row)))

const csv = gestionFinancialAnomaliesCsv(report)
assert(csv.startsWith('\uFEFF"Type de ligne";"Catégorie";"Client"'))
assert(csv.includes('"\'=HYPERLINK(""lien"";""libellé"")"'), "protège des formules et échappe les guillemets")
assert(gestionFinancialAnomaliesCsv({
  ...report, rows: [{ ...report.rows[0], client: " \t+1" }],
}).includes('"\' \t+1"'), "protège aussi les formules précédées de blancs")
assert(csv.includes("Écritures client : 3 sur un maximum de 3 (partiel)"))
assert(csv.includes("/gestion/documents/do2 (DO2)"))
assert(!csv.includes("7523.27"))
assert.equal(csv.match(/"Signalement";/g)?.length, report.rows.length)
const empty = gestionFinancialAnomaliesCsv(buildGestionFinancialAnomalies(input))
assert(empty.includes("0 sur 0 signalement(s)"))
assert(!empty.includes('"Signalement";'))

const capped = buildGestionFinancialAnomalies({
  ...input,
  invoices: Array.from({ length: 60 }, (_, i) => [
    doInvoice(`doublon-a-${i}`, `DEV-${i}`), doInvoice(`doublon-b-${i}`, `DEV-${i}`),
  ]).flat(),
  subscriptions: Array.from({ length: 55 }, (_, i) => sub(`incident-${i}`)),
})
assert.deepEqual(capped.totals, { factures: 60, contrats: 0, paiements: 55 })
assert.equal(capped.rows.length, 100)
assert(gestionFinancialAnomaliesCsv(capped).includes("100 sur 115 signalement(s)"))
console.log("Anomalies Gestion : cinq catégories, exclusions, liens, limites et CSV vérifiés.")
