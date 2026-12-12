import { isDecennaleContractData, parseJsonObject } from "@/lib/decennale-contract-data"
import { buildGestionPaymentReview } from "@/lib/gestion-payment-review"
import { CONTRACT_STATUS } from "@/lib/insurance-contract-status"

export const ANOMALY_CATEGORIES = {
  factures: "Factures possiblement en double",
  contrats: "Contrats possiblement en double",
  pointage: "Pointages à vérifier",
  sepa: "Incidents SEPA à examiner",
  dossier: "Activation ou attestation à vérifier",
} as const

type Category = keyof typeof ANOMALY_CATEGORIES
export const ANOMALY_CATEGORY_KEYS = Object.keys(ANOMALY_CATEGORIES) as Category[]
export const ANOMALY_SCAN_LIMITS = { factures: 1000, contratsSignes: 1000, contrats: 500, paiements: 3000, sepa: 250, paiementsParContrat: 8 } as const
export const ANOMALY_DUPLICATE_LIMIT = 50
export const ANOMALY_DOCUMENT_EXCERPT_LIMIT = 16_384
export const REVIEWABLE_CONTRACT_STATUSES = [
  CONTRACT_STATUS.pending_validation, CONTRACT_STATUS.approved, CONTRACT_STATUS.paid, CONTRACT_STATUS.active,
]
export const ANOMALY_SCOPE = [
  "Vérification en lecture seule à partir des écritures internes. Aucun appel à Mollie ni rapprochement bancaire ; aucune confirmation d’encaissement ni calcul de chiffre d’affaires courtier.",
  "Factures : pièces valides DO du même devis ou factures de première échéance décennale aux mêmes date inscrite, périodicité et montants, pour une même fiche. Deux règlements distincts restent possibles. Pas de comparaison avec les PDF de la plateforme ni de détection par montant seul.",
  "Contrats : même fiche et même chantier (adresse) pour la DO ; plusieurs contrats décennaux en cours de traitement ou actifs côté plateforme, ou plusieurs documents signés décennaux valides. Une pièce signée et sa contrepartie plateforme ne sont pas un doublon. Les autres produits et les dossiers sans fiche ne sont pas comparés.",
  "La collecte privilégie les écritures et pièces récentes dans chaque source. Le CSV relance le même contrôle au moment du téléchargement.",
  "Décennale : vérification distincte des chevauchements par SIREN, y compris entre plusieurs comptes. Une échéance annuelle n’est pas assimilée à la fin d’un contrat signé reconductible.",
  `Les pièces non identifiables (données absentes, illisibles ou hors des ${ANOMALY_DOCUMENT_EXCERPT_LIMIT.toLocaleString("fr-FR")} premiers caractères utiles) ne sont pas rapprochées. Les pointages, incidents SEPA et dossiers reprennent les critères de la revue Gestion ; une écriture hors périmètre peut modifier le diagnostic.`,
]

type Client = { email: string; raisonSociale: string | null } | null
export type AnomalyDocument = {
  id: string; numero: string; userId: string; user: Client; type: string; status: string; createdAt: Date; data: string
}
type PaymentReviewInput = Parameters<typeof buildGestionPaymentReview>[0]
type PlatformContract = PaymentReviewInput["contracts"][number] & {
  productType: string; projectAddress: string | null; createdAt: Date
}
export type AnomalyScan = { label: string; examined: number; limit: number; limited: boolean }
export type AnomalyRow = {
  id: string
  category: Category
  client: string
  reason: string
  item: string
  at: string
  links: { label: string; href: string }[]
}
export type AnomalyReport = {
  rows: AnomalyRow[]
  scans: AnomalyScan[]
  totals: { factures: number; contrats: number; paiements: number }
}

const clientLabel = (user: Client) => user?.raisonSociale?.trim() || user?.email || "Client"
const clientHref = (id: string, anchor?: string) =>
  `/gestion/clients/${encodeURIComponent(id)}${anchor ? `#${anchor}` : ""}`
const documentHref = (id: string) => `/gestion/documents/${encodeURIComponent(id)}`
const dateKey = (value: unknown) => {
  if (typeof value !== "string") return null
  const parsed = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value.trim())
  if (!parsed) return null
  const day = `${parsed[3]}-${parsed[2].padStart(2, "0")}-${parsed[1].padStart(2, "0")}`
  const date = new Date(`${day}T00:00:00Z`)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === day ? day : null
}

function invoiceMatch(doc: AnomalyDocument) {
  if (doc.status !== "valide") return null
  const data = parseJsonObject(doc.data)
  if (doc.type === "facture_do" && typeof data.numeroDevis === "string" && data.numeroDevis.trim()) {
    const ref = data.numeroDevis.trim()
    return { key: ["facture_do", doc.userId, ref], reason: "Factures DO rattachées au même devis.", item: `Devis ${ref}` }
  }
  if (doc.type !== "facture_decennale") return null
  // Le webhook historique ne stocke pas l'identifiant de transaction sur cette facture.
  const day = dateKey(data.datePaiement)
  const period = data.periodicite
  const amounts = [data.primeAnnuelle, data.fraisGestion, data.montantEcheance ?? data.montantPremierTrimestre, data.montantTotalPaye]
  if (!day || (period !== "mensuel" && period !== "trimestriel") ||
    !amounts.every((amount) => typeof amount === "number" && Number.isFinite(amount) && amount >= 0) ||
    !(Number(data.montantTotalPaye) > 0)) return null
  return {
    key: ["facture_decennale", doc.userId, day, period, ...amounts],
    reason: "Même date inscrite, mêmes montants et même périodicité. Vérifier les justificatifs : il peut s’agir de deux règlements distincts.",
    item: "Première échéance décennale",
  }
}

type Match = {
  key: readonly unknown[]
  reason: string
  item: string
  userId: string
  client: string
  id: string
  at: Date
  link: AnomalyRow["links"][number]
}

function duplicateRows(category: "factures" | "contrats", matches: Match[]): AnomalyRow[] {
  const groups = new Map<string, Match[]>()
  for (const match of matches) {
    const key = JSON.stringify(match.key)
    const group = groups.get(key)
    if (group) group.push(match)
    else groups.set(key, [match])
  }
  const rows: AnomalyRow[] = []
  for (const group of groups.values()) {
    if (group.length < 2) continue
    group.sort((a, b) => b.at.getTime() - a.at.getTime() || a.id.localeCompare(b.id))
    const latest = group[0]
    rows.push({
      id: `${category}:${latest.id}`, category, client: latest.client, reason: latest.reason,
      item: latest.item, at: latest.at.toISOString(),
      links: [{ label: "Fiche client", href: clientHref(latest.userId) }, ...group.map((match) => match.link)],
    })
  }
  return rows.sort((a, b) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id))
}

const paymentReasons = {
  pointage: "Pointage local ou historique à rapprocher d’un justificatif de règlement.",
  sepa: "Dernier incident SEPA inscrit dans le dossier, sans débit en cours identifié par la revue locale.",
  activation: "Transaction enregistrée localement ; contrat à contrôler côté activation.",
  attestation: "Transaction enregistrée localement ; attestation non trouvée dans les pièces du contrat plateforme.",
} as const

export function buildGestionFinancialAnomalies({ invoices, signedContracts, contracts, payments, subscriptions, scans, companyConflicts = [] }: {
  invoices: AnomalyDocument[]
  signedContracts: AnomalyDocument[]
  contracts: PlatformContract[]
  payments: PaymentReviewInput["payments"]
  subscriptions: PaymentReviewInput["subscriptions"]
  scans: AnomalyScan[]
  companyConflicts?: AnomalyRow[]
}): AnomalyReport {
  const invoiceMatches = invoices.flatMap((doc): Match[] => {
    const match = invoiceMatch(doc)
    return match ? [{
      ...match, id: doc.id, userId: doc.userId, client: clientLabel(doc.user), at: doc.createdAt,
      link: { label: doc.numero, href: documentHref(doc.id) },
    }] : []
  })
  const contractMatches = signedContracts.flatMap((doc): Match[] =>
    doc.type === "contrat" && doc.status === "valide" && isDecennaleContractData(doc.data) ? [{
      key: ["signe", doc.userId], id: `document:${doc.id}`, userId: doc.userId, client: clientLabel(doc.user),
      reason: "Plusieurs documents de contrat décennal valides. Comparer les périodes et le contrat remplacé.",
      item: "Contrats décennaux signés", at: doc.createdAt, link: { label: doc.numero, href: documentHref(doc.id) },
    }] : [],
  )
  for (const contract of contracts) {
    const { userId, projectAddress, productType } = contract
    if (!userId || !REVIEWABLE_CONTRACT_STATUSES.some((status) => status === contract.status)) continue
    const address = projectAddress?.trim().replace(/\s+/g, " ").toLowerCase()
    const key = productType === "decennale" ? ["plateforme", productType, userId]
      : productType === "do" && address ? ["plateforme", productType, userId, address] : null
    if (!key) continue
    contractMatches.push({
      key, id: `plateforme:${contract.id}`, userId, client: contract.user ? clientLabel(contract.user) : contract.clientName,
      item: productType === "do" ? "Contrats DO plateforme" : "Contrats décennaux plateforme",
      reason: productType === "do" ? "Plusieurs dossiers DO ouverts pour la même adresse de chantier. Vérifier qu’il s’agit des mêmes travaux."
        : "Plusieurs contrats décennaux ouverts sur la plateforme. Comparer les périodes avant régularisation.",
      at: contract.createdAt,
      link: { label: contract.contractNumber, href: clientHref(userId, `assurance-client-${encodeURIComponent(contract.id)}`) },
    })
  }
  const duplicateInvoices = duplicateRows("factures", invoiceMatches)
  const duplicateContracts = [...companyConflicts, ...duplicateRows("contrats", contractMatches)]
  const review = buildGestionPaymentReview({ payments, subscriptions, contracts, scanLimited: scans.some((scan) => scan.limited) })
  const paymentRows = review.rows.map((row): AnomalyRow => ({
    id: row.id,
    category: row.kind === "activation" || row.kind === "attestation" ? "dossier" : row.kind,
    client: row.client, reason: paymentReasons[row.kind], item: row.reference ? `${row.item} · ${row.reference}` : row.item,
    at: row.at, links: [{ label: "Ouvrir la fiche", href: row.href }],
  }))
  const rows = [
    ...duplicateInvoices.slice(0, ANOMALY_DUPLICATE_LIMIT),
    ...duplicateContracts.slice(0, ANOMALY_DUPLICATE_LIMIT),
    ...ANOMALY_CATEGORY_KEYS.flatMap((category) => paymentRows.filter((row) => row.category === category)),
  ]
  return { rows, scans, totals: { factures: duplicateInvoices.length, contrats: duplicateContracts.length, paiements: review.count } }
}

export function anomalyReportNotice(report: AnomalyReport): string {
  const { rows, totals } = report
  const count = totals.factures + totals.contrats + totals.paiements
  return `${rows.length} sur ${count} signalement(s) détecté(s) dans le périmètre analysé. ` +
    `Plafonds d’affichage et d’export : ${ANOMALY_DUPLICATE_LIMIT} groupes de factures, ${ANOMALY_DUPLICATE_LIMIT} groupes de contrats et 50 signalements de la revue des paiements.`
}

export function anomalyScanNotice(scans: AnomalyScan[]): string {
  return scans.map(({ label, examined, limit, limited }) =>
    `${label} : ${examined} sur un maximum de ${limit}${limited ? " (partiel)" : ""}`).join(" · ")
}

const csvCell = (value: string) => {
  // Un guillemet CSV seul n'empêche pas un tableur d'exécuter une formule.
  const safe = /^[\s\u0000-\u001f\u007f]*[=+\-@]|^[\t\r\n]/u.test(value) ? `'${value}` : value
  return `"${safe.replaceAll('"', '""')}"`
}

export function gestionFinancialAnomaliesCsv(report: AnomalyReport): string {
  const records = [
    ["Type de ligne", "Catégorie", "Client", "Objet / référence", "Motif", "Date du repère (UTC)", "Fiches / pièces (chemins Gestion)"],
    ["Périmètre", "", "", "", [anomalyReportNotice(report), anomalyScanNotice(report.scans), ...ANOMALY_SCOPE].join("\n"), "", ""],
    ...report.rows.map((row) => [
      "Signalement", ANOMALY_CATEGORIES[row.category], row.client, row.item, row.reason, row.at,
      row.links.map(({ label, href }) => `${href} (${label})`).join("\n"),
    ]),
  ]
  return `\uFEFF${records.map((record) => record.map(csvCell).join(";")).join("\r\n")}\r\n`
}
