"use client"

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"

const GESTION_OUTIL_IDS = new Set([
  "nouveau-client",
  "devis-pdf-personnalise",
  "stats-gestion",
  "funnel-conversion",
  "suivi-devis-do",
  "pilotage-commercial-v2",
  "comptabilite-v2",
  "devis-decennale-manuel",
  "devis-do-manuel",
  "rc-fabriquant-contrat",
  "creer-avenant",
])

/** Retire ?editDoc= sans relancer la navigation Next.js, qui réécrit l'adresse. */
function forgetEditDocParam() {
  if (typeof window === "undefined") return
  const url = new URL(window.location.href)
  if (!url.searchParams.has("editDoc")) return
  url.searchParams.delete("editDoc")
  const state = window.history.state as { __NA?: boolean; _N?: boolean } | null
  if (!state?.__NA && !state?._N) return
  window.history.replaceState(state, "", `${url.pathname}${url.search}${url.hash}`)
}

function gestionOutilIdFromHash(hash: string): string | null {
  const id = hash.replace(/^#/, "")
  return GESTION_OUTIL_IDS.has(id) ? id : null
}

const GESTION_LISTE_IDS = new Set([
  "clients",
  "leads-decennale",
  "brouillons-devis",
  "signatures-attente",
  "paiements",
  "paiements-a-verifier",
  "attestations",
  "factures-en-retard",
  "nouvelles-demandes",
  "devis-emis",
  "contrats",
  "etudes-do",
  "rc-fabriquant-leads",
  "assurance-titre-leads",
  "demandes-devis-do",
])

function gestionListeIdFromHash(hash: string): string | null {
  const id = hash.replace(/^#/, "")
  if (!id || GESTION_OUTIL_IDS.has(id)) return null
  if (
    GESTION_LISTE_IDS.has(id) ||
    id.startsWith("demande-do-") ||
    id.startsWith("lead-decennale-") ||
    id.startsWith("lead-etude-") ||
    id.startsWith("lead-rc-") ||
    id.startsWith("lead-titre-")
  ) {
    return id
  }
  return null
}

function mapTypeOuvrageToConstruction(typeOuvrage?: string): string {
  const map: Record<string, string> = {
    maison_individuelle: "Maison unifamiliale",
    maison_jumelee: "Maison jumelée",
    immeuble_logements: "Immeuble logements",
    immeuble_logements_commerces: "Immeuble logements",
    immeuble_bureaux: "Immeuble de bureaux",
    etablissement_soins_sportif_culturel: "Établissement de soins, sportif ou culturel",
    batiment_industriel: "Bâtiment industriel",
    autre: "Autres",
  }
  return typeOuvrage ? (map[typeOuvrage] ?? "Construction neuve") : ""
}

function mapDestinationConstruction(dest?: string): string {
  const map: Record<string, string> = {
    location: "Location",
    vente: "Vente",
    exploitation_directe: "Exploitation directe",
  }
  return dest ? (map[dest] ?? "Usage personnel") : ""
}
import {
  MAX_LOCAL_SIGNATURE_PDF_BYTES,
  signaturePdfTooLargeMessage,
} from "@/lib/esign/local-signature-fallback"
import { postCustomDevisPdf } from "@/lib/esign/send-custom-devis-client"
import { calculerTarifDommageOuvrage } from "@/lib/tarification-dommage-ouvrage"
import { PLAFOND_DECENNALE_MINIMUM_EUR } from "@/lib/garanties-data"
import { FRANCHISE_DECENNALE_EUR } from "@/lib/tarification"
import { ACTIVITES_BTP } from "@/lib/activites-btp"
import { getSession, useSession } from "next-auth/react"
import { useRouter } from "next/navigation"
import Link from "next/link"
import { Toast } from "@/components/Toast"
import { ClientQuickSearch } from "@/components/gestion/ClientQuickSearch"
import { InsuranceContractsGestionBlock } from "@/components/gestion/InsuranceContractsGestionBlock"
import { DocumentRequestButton } from "@/components/gestion/DocumentRequestButton"
import { DeleteErroneousContractButton } from "@/components/gestion/DeleteErroneousContractButton"
import { DuplicateAccountsPanel } from "@/components/gestion/DuplicateAccountsPanel"
import { GestionPaymentReviewPanel } from "@/components/gestion/GestionPaymentReviewPanel"
import { DoQuoteFunnel } from "@/components/gestion/DoQuoteFunnel"
import type { GestionPaymentReview } from "@/lib/gestion-payment-review"
import { readResponseJson } from "@/lib/read-response-json"
import { fetchClientSireneLookup, normalizeSiretForLookup } from "@/lib/client-sirene"
import { extractClientIdentityFromRecord } from "@/lib/client-identity-extract"
import { frenchStatusLabel } from "@/lib/status-labels"
import {
  DO_DEVIS_LEADS_SECTION_ID,
  doDevisLeadRowId,
  leadIdFromDoDevisRowHash,
  readDoLeadChantier,
  readDoLeadCompanyName,
  visibleDoDevisLeads,
} from "@/lib/devis-do-lead"
import { buildDoOperationLines } from "@/lib/do-operation-lines"
import { estClosEtCouvert, lotsEffectifs, lotsParDefaut } from "@/lib/do-options-lots"
import { DoLotsCouvertsPicker } from "@/components/DoLotsCouvertsPicker"
import { constructionAddressFromLead } from "@/lib/do-attestation-facts"
import type { DevisDommageOuvrageData } from "@/lib/dommage-ouvrage-types"
import {
  RC_FABRIQUANT_LEAD_STATUT_LABELS,
  RC_FABRIQUANT_LEAD_STATUT_VALUES,
  normalizeRcFabriquantLeadStatut,
} from "@/lib/rc-fabriquant-lead-statuts"
import {
  parseRcFabDemande,
  rcFabContratOptionLabel,
  rcFabDemandeLines,
  rcFabPrimeIndicativeTtc,
} from "@/lib/rc-fabriquant-contrat-demande"
import {
  ASSURANCE_TITRE_BESOIN_LABELS,
  ASSURANCE_TITRE_BIEN_LABELS,
  ASSURANCE_TITRE_OPERATION_LABELS,
} from "@/lib/assurance-titre-types"
import {
  cardLinkIsExpired,
  describeClientPayment,
  echeanceFicheHref,
  paymentEcheanceLabel,
  pendingCardEcheanceId,
  readOpenCardTarget,
} from "@/lib/client-echeances"
import { periodiciteDecennale, primeEcheanceDecennale } from "@/lib/premium"
import { isDisplayedQuoteExpired } from "@/lib/quote-validity"
import { isReplacedDecennaleQuote } from "@/lib/decennale-quote-replacement-rules"
import { selectNewDevisInbox } from "@/lib/new-devis-inbox"
import { sortBySubscriptionOrder } from "@/lib/subscription-order"

function getRcFabLeadDraft(
  d: { id: string; statut?: string; notesInternes?: string | null },
  drafts: Record<string, { statut: string; notes: string }>
) {
  const draft = drafts[d.id]
  if (draft) return draft
  return {
    statut: normalizeRcFabriquantLeadStatut(d.statut),
    notes: d.notesInternes ?? "",
  }
}

/** Formulaire édition contrat / avenant (données JSON document) */
type EditContratForm = {
  raisonSociale: string
  email: string
  siret: string
  telephone: string
  adresse: string
  codePostal: string
  ville: string
  civilite: string
  representantLegal: string
  chiffreAffaires: string
  primeAnnuelle: string
  primeMensuelle: string
  primeTrimestrielle: string
  franchise: string
  plafond: string
  modePaiement: string
  periodicitePrelevement: string
  fraisGestionPrelevement: string
  activites: string
  motifAvenant: string
  dateEffet: string
  dateEcheance: string
}

type RcFabLeadStructuredData = {
  raisonSociale?: string
  activiteFabrication?: string
  siret?: string
}

function parseRcFabLeadData(raw: string): RcFabLeadStructuredData {
  try {
    const parsed = JSON.parse(raw || "{}") as Record<string, unknown>
    return {
      raisonSociale:
        typeof parsed.raisonSociale === "string" ? parsed.raisonSociale.trim() : undefined,
      activiteFabrication:
        typeof parsed.activiteFabrication === "string" ? parsed.activiteFabrication.trim() : undefined,
      siret: typeof parsed.siret === "string" ? parsed.siret.trim() : undefined,
    }
  } catch {
    return {}
  }
}

function getSlaBadge(hours: number): { label: string; className: string } {
  if (hours >= 72) {
    return {
      label: "SLA dépassé",
      className: "bg-red-900/40 text-red-200 border border-red-700/60",
    }
  }
  if (hours >= 24) {
    return {
      label: "À traiter",
      className: "bg-amber-900/40 text-amber-200 border border-amber-700/60",
    }
  }
  return {
    label: "Dans SLA",
    className: "bg-emerald-900/40 text-emerald-200 border border-emerald-700/60",
  }
}

function toPercent(part: number, total: number): number {
  if (!Number.isFinite(part) || !Number.isFinite(total) || total <= 0) return 0
  return Math.max(0, Math.min(100, Math.round((part / total) * 100)))
}
type AssuranceTitreLeadStructuredData = {
  nomComplet?: string
  raisonSociale?: string
  typeOperationLabel?: string
  typeBienLabel?: string
  besoinPrincipalLabel?: string
  villeBien?: string
  montantOperation?: number
}

function parseAssuranceTitreLeadData(raw: string): AssuranceTitreLeadStructuredData {
  try {
    const parsed = JSON.parse(raw || "{}") as Record<string, unknown>
    const typeOperation = typeof parsed.typeOperation === "string" ? parsed.typeOperation.trim() : ""
    const typeBien = typeof parsed.typeBien === "string" ? parsed.typeBien.trim() : ""
    const besoinPrincipal = typeof parsed.besoinPrincipal === "string" ? parsed.besoinPrincipal.trim() : ""
    const montantRaw = parsed.montantOperation
    const montantOperation =
      typeof montantRaw === "number"
        ? montantRaw
        : typeof montantRaw === "string"
          ? Number(montantRaw.replace(",", "."))
          : Number.NaN
    return {
      nomComplet: typeof parsed.nomComplet === "string" ? parsed.nomComplet.trim() : undefined,
      raisonSociale:
        typeof parsed.raisonSociale === "string" ? parsed.raisonSociale.trim() : undefined,
      typeOperationLabel:
        ASSURANCE_TITRE_OPERATION_LABELS[typeOperation as keyof typeof ASSURANCE_TITRE_OPERATION_LABELS],
      typeBienLabel:
        ASSURANCE_TITRE_BIEN_LABELS[typeBien as keyof typeof ASSURANCE_TITRE_BIEN_LABELS],
      besoinPrincipalLabel:
        ASSURANCE_TITRE_BESOIN_LABELS[besoinPrincipal as keyof typeof ASSURANCE_TITRE_BESOIN_LABELS],
      villeBien: typeof parsed.villeBien === "string" ? parsed.villeBien.trim() : undefined,
      montantOperation:
        Number.isFinite(montantOperation) && montantOperation > 0 ? montantOperation : undefined,
    }
  } catch {
    return {}
  }
}
function editFormFromDocData(parsed: Record<string, unknown>): EditContratForm {
  return {
    raisonSociale: String(parsed.raisonSociale ?? ""),
    email: String(parsed.email ?? ""),
    siret: String(parsed.siret ?? ""),
    telephone: String(parsed.telephone ?? ""),
    adresse: String(parsed.adresse ?? ""),
    codePostal: String(parsed.codePostal ?? ""),
    ville: String(parsed.ville ?? ""),
    civilite: String(parsed.civilite ?? ""),
    representantLegal: String(parsed.representantLegal ?? ""),
    chiffreAffaires: parsed.chiffreAffaires != null ? String(parsed.chiffreAffaires) : "",
    primeAnnuelle: parsed.primeAnnuelle != null ? String(parsed.primeAnnuelle) : "",
    primeMensuelle: parsed.primeMensuelle != null ? String(parsed.primeMensuelle) : "",
    primeTrimestrielle: parsed.primeTrimestrielle != null ? String(parsed.primeTrimestrielle) : "",
    franchise: parsed.franchise != null ? String(parsed.franchise) : "",
    plafond: parsed.plafond != null ? String(parsed.plafond) : "",
    modePaiement: String(parsed.modePaiement ?? ""),
    periodicitePrelevement: String(parsed.periodicitePrelevement ?? ""),
    fraisGestionPrelevement: parsed.fraisGestionPrelevement != null ? String(parsed.fraisGestionPrelevement) : "",
    activites: Array.isArray(parsed.activites)
      ? (parsed.activites as string[]).join(", ")
      : String(parsed.activites ?? ""),
    motifAvenant: String(parsed.motifAvenant ?? ""),
    dateEffet: String(parsed.dateEffet ?? ""),
    dateEcheance: String(parsed.dateEcheance ?? ""),
  }
}

interface DashboardData {
  users: {
    id: string
    email: string
    raisonSociale: string | null
    siret: string | null
    createdAt: string
    doQuestionnaireInitial?: boolean
    doQuestionnaireEtude?: boolean
  }[]
  devisDoLeads?: {
    id: string
    email: string
    data?: string
    coutTotal: number | null
    createdAt: string
    raisonSociale?: string | null
    hasDevis?: boolean
    userId?: string | null
    scoped?: boolean
  }[]
  devisRcFabriquantLeads?: {
    id: string
    email: string
    data: string
    statut: string
    notesInternes: string | null
    primeProposee: number | null
    propositionEnvoyeeAt: string | null
    createdAt: string
    updatedAt: string
    userId: string | null
    lastWhatsappClickAt?: string | null
    lastWhatsappSource?: string | null
    lastWhatsappRef?: string | null
    matchedUser?: { id: string; email: string; raisonSociale: string | null } | null
    copyTrace?: {
      proposition: { copySent: boolean; sentAt: string } | null
      signature: { copySent: boolean; sentAt: string } | null
    } | null
    slaHours?: number
    slaLevel?: "ok" | "warning" | "critical"
  }[]
  devisAssuranceTitreLeads?: {
    id: string
    email: string
    data: string
    statut: string
    notesInternes: string | null
    createdAt: string
    updatedAt: string
    matchedUser?: { id: string; email: string; raisonSociale: string | null } | null
  }[]
  devisEtudeLeads?: { id: string; email: string; raisonSociale: string | null; siret: string | null; data: string; statut: string; createdAt: string }[]
  documents: {
    id: string
    userId: string
    type: string
    numero: string
    status: string
    data?: string
    createdAt: string
    user: { email: string; raisonSociale: string | null }
  }[]
  payments: {
    id: string
    userId: string
    molliePaymentId: string
    amount: number
    status: string
    paidAt: string | null
    createdAt: string
    metadata?: string | null
    user: { email: string; raisonSociale: string | null }
  }[]
  avenantFees?: {
    id: string
    userId: string
    amount: number
    user: { email: string; raisonSociale: string | null }
  }[]
  resiliationLogs?: {
    id: string
    adminEmail: string
    motif: string | null
    createdAt: string
    document: {
      type: string
      numero: string
      user: { email: string; raisonSociale: string | null }
    }
  }[]
  resiliationRequests?: {
    id: string
    motif: string | null
    createdAt: string
    document: {
      id: string
      type: string
      numero: string
      user: { email: string; raisonSociale: string | null }
    }
  }[]
  adminActivityLogs?: {
    id: string
    adminEmail: string
    action: string
    actionLabel?: string
    targetType: string | null
    targetId: string | null
    createdAt: string
    href?: string | null
  }[]
  doStats?: {
    attestationsCount: number
    facturesCount: number
    primesTotal: number
    closCouvertCount: number
    doCompletCount: number
  }
  devisLeads?: {
    id: string
    email: string
    raisonSociale: string | null
    siret: string | null
    primeAnnuelle: number | null
    rappelSentAt: string | null
    createdAt: string
    slaHours?: number
    slaLevel?: "ok" | "warning" | "critical"
    parcours?: "abandonne" | "en_cours" | "abouti"
  }[]
  devisDrafts?: {
    id: string
    token: string
    email: string
    produit: string
    expiresAt: string
    createdAt: string
  }[]
  pendingSignatures?: {
    id: string
    signatureRequestId: string
    contractNumero: string
    createdAt: string
    userId: string
    user: { id: string; email: string; raisonSociale: string | null } | null
    signatureFlow: "custom_pdf" | "decennale" | "do_quote"
    signatureFlowLabel?: string
    ageHours?: number
    remindedAt?: string | null
    expired?: boolean
    repairEligible?: boolean
  }[]
  sepaSubscriptions?: {
    id: string
    userId: string
    user: { id: string; email: string; raisonSociale: string | null } | null
    status: string
    mollieCustomerId: string
    mollieMandateId: string | null
    primeAnnuelle: number
    periodicite?: string | null
    trimestresSepaPayes: number
    firstTrimesterPaidAt: string | null
    nextSepaDue: string | null
    lastError: string | null
    sepaPendingPaymentId: string | null
    updatedAt: string
  }[]
  paymentReview?: GestionPaymentReview
  echeancesASuivre?: {
    userId: string
    clientLabel: string
    echeanceId: string
    label: string
    amount: number
    dueDate: string
    cardLinkStatus: "none" | "expired"
  }[]
  insuranceContractsCount?: number
  insuranceContracts?: {
    id: string
    contractNumber: string
    productType: string
    exclusionsJson?: string | null
    clientName: string
    siret?: string | null
    address?: string | null
    activitiesJson?: string | null
    projectName?: string | null
    projectAddress?: string | null
    constructionNature?: string | null
    userId: string | null
    premium: number
    status: string
    paidAt: string | null
    validUntil: string | null
    createdAt: string
    user: { id: string; email: string; raisonSociale: string | null } | null
    lifecyclePayments: {
      id: string
      amount: number
      status: string
      paidAt: string | null
      createdAt: string
    }[]
    hasCertificate?: boolean
  }[]
  dashboardActions?: {
    id: string
    kind:
      | "signature_pending"
      | "approved_unpaid_contract"
      | "decennale_sepa_mandate_missing"
      | "decennale_lead_followup"
      | "do_etude_pending"
      | "rc_fabriquant_pending"
      | "dda_proof_missing"
      | "dda_avenant_missing"
      | "dda_rc_fabriquant_missing"
      | "assurance_titre_pending"
      | "do_devis_pending"
    priority: "high" | "medium"
    title: string
    description: string
    href: string
    ageHours: number
    leadId?: string
    focusQuery?: string
    remediation?: {
      kind: "dda"
      toEmail: string
      clientLabel: string
      produitLabel: string
      ctaPath: string
      reference?: string
      missing?: string
    }
  }[]
  dashboardActionsSummary?: {
    total: number
    high: number
    medium: number
    overdue72h: number
    dismissedToday?: number
  }
  conversionFunnel?: {
    windowDays: number
    total: number
    lastEventAt: string | null
    counts: Record<string, number>
    byProduct: Record<string, number>
    rates: Record<string, number | null>
  }
}

type LeadAccountCreationResponse = {
  id?: string
  email?: string
  raisonSociale?: string | null
  accessMode?: "created" | "resent"
  emailSent?: boolean
  temporaryPassword?: string
  warning?: string
  error?: string
}

function getLeadAccountSuccessMessage(
  response: Pick<LeadAccountCreationResponse, "email" | "accessMode" | "warning" | "temporaryPassword" | "emailSent">,
  fallbackEmail?: string
): string {
  const email = response.email || fallbackEmail || "ce client"
  const prefix = response.warning?.trim()
    ? response.warning.trim()
    : response.accessMode === "resent"
    ? `Accès client renvoyé à ${email}`
    : `Compte créé pour ${email}`
  return response.temporaryPassword
    ? `${prefix}${/[.!?]$/.test(prefix) ? "" : "."} Mot de passe temporaire : ${response.temporaryPassword}`
    : prefix
}

type RcFabLeadRow = NonNullable<DashboardData["devisRcFabriquantLeads"]>[number]
type PendingSignatureRow = NonNullable<DashboardData["pendingSignatures"]>[number]
type SepaSubscriptionRow = NonNullable<DashboardData["sepaSubscriptions"]>[number]
type InsuranceContractRow = NonNullable<DashboardData["insuranceContracts"]>[number]
type DashboardUserRow = DashboardData["users"][number]
type ResolvedInsuranceContractRow = InsuranceContractRow & { clientUserId: string | null }

function normalizeDashboardLookupValue(value: string | null | undefined): string {
  return value?.trim().toLowerCase() ?? ""
}

function buildUniqueUserLookup(
  users: DashboardUserRow[],
  getKey: (user: DashboardUserRow) => string
): Map<string, DashboardUserRow> {
  const unique = new Map<string, DashboardUserRow>()
  const duplicates = new Set<string>()

  for (const user of users) {
    const key = getKey(user)
    if (!key || duplicates.has(key)) continue

    if (unique.has(key)) {
      unique.delete(key)
      duplicates.add(key)
      continue
    }

    unique.set(key, user)
  }

  return unique
}

const DASHBOARD_ROW_PREVIEW = 25
const DASHBOARD_ROW_SEARCH_CAP = 80

function takeDashboardRows<T>(rows: T[], narrowed: boolean): T[] {
  return rows.slice(0, narrowed ? DASHBOARD_ROW_SEARCH_CAP : DASHBOARD_ROW_PREVIEW)
}

const CLIENT_PICKER_LIMIT = 300

function clientPickerOptions<
  T extends { id: string; email: string; raisonSociale: string | null; siret: string | null },
>(users: T[] | undefined, filter: string, selectedId: string): T[] {
  if (!users) return []
  const query = filter.trim().toLowerCase()
  let list = [...users]
  if (query) {
    list = list.filter(
      (user) =>
        user.email.toLowerCase().includes(query) ||
        (user.raisonSociale || "").toLowerCase().includes(query) ||
        (user.siret || "").toLowerCase().includes(query)
    )
  }
  list.sort((a, b) => a.email.localeCompare(b.email, "fr"))
  const sliced = list.slice(0, CLIENT_PICKER_LIMIT)
  const selected = users.find((user) => user.id === selectedId)
  if (selected && !sliced.some((user) => user.id === selected.id)) return [selected, ...sliced]
  return sliced
}

function DashboardListNote({
  shown,
  total,
  subject,
}: {
  shown: number
  total: number
  subject: string
}) {
  if (shown >= total) return null
  return (
    <p className="mb-3 text-sm text-gray-400">
      {shown.toLocaleString("fr-FR")} sur {total.toLocaleString("fr-FR")} {subject}. La recherche du tableau retrouve les autres.
    </p>
  )
}

export default function GestionPage() {
  const { status } = useSession()
  const router = useRouter()
  const [data, setData] = useState<DashboardData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [avenantForm, setAvenantForm] = useState({
    userId: "",
    contractNumero: "",
    chiffreAffaires: "",
    primeAnnuelle: "",
    activites: "",
    motif: "",
  })
  const [devisDoForm, setDevisDoForm] = useState({
    leadId: "",
    userId: "",
    primeAnnuelle: "",
    coutConstruction: "",
    telephone: "",
    adresseOperation: "",
    typeConstruction: "",
    destination: "",
    closCouvert: "",
    lotsCouverts: [] as string[],
    fraisGestion: "",
    fraisCourtage: "",
    operationLines: [] as string[],
  })
  const [avenantSubmitting, setAvenantSubmitting] = useState(false)
  const [devisDoSubmitting, setDevisDoSubmitting] = useState(false)
  const [devisDecForm, setDevisDecForm] = useState({
    userId: "",
    activites: [] as string[],
    chiffreAffaires: "",
    primeAnnuelle: "",
    franchise: "",
    plafond: String(PLAFOND_DECENNALE_MINIMUM_EUR),
    representantLegal: "",
    civilite: "M",
    jamaisAssure: false,
    reprisePasse: false,
    dateCreationSociete: "",
  })
  const [devisDecActivitePick, setDevisDecActivitePick] = useState("")
  const [devisDecActiviteSearch, setDevisDecActiviteSearch] = useState("")
  const [devisDecUserFilter, setDevisDecUserFilter] = useState("")
  const [devisDoUserFilter, setDevisDoUserFilter] = useState("")
  const [avenantUserFilter, setAvenantUserFilter] = useState("")
  const [avenantClientContracts, setAvenantClientContracts] = useState<{ id: string; numero: string }[]>([])
  const [avenantContractsLoading, setAvenantContractsLoading] = useState(false)
  const [avenantContractsError, setAvenantContractsError] = useState<string | null>(null)
  const [devisDecSubmitting, setDevisDecSubmitting] = useState(false)
  const [newClientForm, setNewClientForm] = useState({
    email: "",
    raisonSociale: "",
    siret: "",
    telephone: "",
    adresse: "",
    codePostal: "",
    ville: "",
  })
  const [newClientSubmitting, setNewClientSubmitting] = useState(false)
  const [newClientNotice, setNewClientNotice] = useState<string | null>(null)
  const [searchQuery, setSearchQuery] = useState("")
  const [openedDoLeadId, setOpenedDoLeadId] = useState<string | null>(null)
  const [ficheSearchQuery, setFicheSearchQuery] = useState("")
  const [outilsOuverts, setOutilsOuverts] = useState(false)
  const [listeScroll, setListeScroll] = useState<{ id: string; n: number } | null>(null)
  const [actionListFocus, setActionListFocus] = useState<{ id: string; query: string | null; n: number } | null>(null)
  const [outilScroll, setOutilScroll] = useState<{ id: string; n: number } | null>(null)
  const [docTypeFilter, setDocTypeFilter] = useState<string>("all")
  const [actionsFilter, setActionsFilter] = useState<"all" | "high" | "overdue72h">("all")
  const [signatureFlowFilter, setSignatureFlowFilter] = useState<
    "all" | "custom_pdf" | "decennale" | "do_quote" | "repair_eligible"
  >("all")
  const [rcFabFilter, setRcFabFilter] = useState<"all" | "a_traiter" | "sla72h">("all")
  const [toast, setToast] = useState<{ message: string; type?: "success" | "warning" | "error" } | null>(null)
  const [resiliationModal, setResiliationModal] = useState<{ docId: string; motif: string } | null>(null)
  const [editModal, setEditModal] = useState<{
    docId: string
    type: "contrat" | "avenant"
    numero: string
    form: EditContratForm
  } | null>(null)
  const [editSubmitting, setEditSubmitting] = useState(false)
  const [editModalSireneLoading, setEditModalSireneLoading] = useState(false)
  const [editModalSireneError, setEditModalSireneError] = useState<string | null>(null)
  const [etudeMiseModal, setEtudeMiseModal] = useState<{
    id: string
    email: string
    raisonSociale: string | null
    primeAnnuelle: string
  } | null>(null)
  const [etudeMiseSubmitting, setEtudeMiseSubmitting] = useState(false)
  const [cancellingSignatureId, setCancellingSignatureId] = useState<string | null>(null)
  const [deletingDraftId, setDeletingDraftId] = useState<string | null>(null)
  const [repairingSignatureId, setRepairingSignatureId] = useState<string | null>(null)
  const [dismissingActionId, setDismissingActionId] = useState<string | null>(null)
  const [remediatingActionId, setRemediatingActionId] = useState<string | null>(null)
  const [bulkRemediatingDda, setBulkRemediatingDda] = useState(false)
  const [sendingComptaRelanceId, setSendingComptaRelanceId] = useState<string | null>(null)
  const [sendingSepaCarteId, setSendingSepaCarteId] = useState<string | null>(null)
  const [sendingAttestationCarteId, setSendingAttestationCarteId] = useState<string | null>(null)
  const [dashboardLoadKey, setDashboardLoadKey] = useState(0)
  const [creatingLeadAccountId, setCreatingLeadAccountId] = useState<string | null>(null)
  const [sendingClientAccessId, setSendingClientAccessId] = useState<string | null>(null)
  const [openingPaymentLinkId, setOpeningPaymentLinkId] = useState<string | null>(null)
  const [createdPaymentLinks, setCreatedPaymentLinks] = useState<Record<string, string>>({})
  const customDevisPdfInputRef = useRef<HTMLInputElement>(null)
  const [customDevisUserFilter, setCustomDevisUserFilter] = useState("")
  const [customDevisUserId, setCustomDevisUserId] = useState("")
  const [customDevisProductType, setCustomDevisProductType] = useState<"rc_fabriquant" | "assurance_titre">(
    "rc_fabriquant"
  )
  const [customDevisPrime, setCustomDevisPrime] = useState("")
  const [customDevisPrimeHt, setCustomDevisPrimeHt] = useState("")
  const [customDevisPeriodicity, setCustomDevisPeriodicity] = useState("trimestriel")
  const [customDevisCoverageYears, setCustomDevisCoverageYears] = useState("10")
  const [customDevisRef, setCustomDevisRef] = useState("")
  const [customDevisLabel, setCustomDevisLabel] = useState("RC Fabriquant — proposition")
  const [customDevisNextPath, setCustomDevisNextPath] = useState("/espace-client")
  const [customDevisSourceLeadType, setCustomDevisSourceLeadType] = useState<
    "assurance_titre" | "rc_fabriquant" | null
  >(null)
  const [customDevisSourceLeadId, setCustomDevisSourceLeadId] = useState("")
  const [customDevisSending, setCustomDevisSending] = useState(false)
  const leadSlaBadge = (ageHours: number) => {
    const badge = getSlaBadge(ageHours)
    return (
      <span className={`inline-block text-[10px] uppercase tracking-wide px-2 py-0.5 rounded ${badge.className}`}>
        {badge.label} ({ageHours}h)
      </span>
    )
  }

  const upsertUserLocally = useCallback(
    (user: { id: string; email: string; raisonSociale?: string | null; siret?: string | null }) => {
      setData((prev) => {
        if (!prev?.users) return prev
        const existingById = prev.users.findIndex((row) => row.id === user.id)
        const nextUser = {
          id: user.id,
          email: user.email,
          raisonSociale: user.raisonSociale ?? null,
          siret: user.siret ?? null,
          createdAt: new Date().toISOString(),
        }

        if (existingById >= 0) {
          const nextUsers = [...prev.users]
          nextUsers[existingById] = {
            ...nextUsers[existingById],
            email: user.email,
            raisonSociale: user.raisonSociale ?? nextUsers[existingById].raisonSociale,
            siret: user.siret ?? nextUsers[existingById].siret,
          }
          return { ...prev, users: nextUsers }
        }

        const existingByEmail = prev.users.findIndex(
          (row) => row.email.toLowerCase() === user.email.toLowerCase()
        )
        if (existingByEmail >= 0) {
          const nextUsers = [...prev.users]
          nextUsers[existingByEmail] = {
            ...nextUsers[existingByEmail],
            id: user.id,
            email: user.email,
            raisonSociale: user.raisonSociale ?? nextUsers[existingByEmail].raisonSociale,
            siret: user.siret ?? nextUsers[existingByEmail].siret,
          }
          return { ...prev, users: nextUsers }
        }

        return { ...prev, users: [nextUser, ...prev.users] }
      })
    },
    []
  )

  const ouvrirOutil = useCallback((id: string) => {
    setOutilsOuverts(true)
    setOutilScroll((prev) => ({ id, n: (prev?.n ?? 0) + 1 }))
    const nextHash = `#${id}`
    if (window.location.hash !== nextHash) {
      window.history.replaceState(
        window.history.state,
        "",
        `${window.location.pathname}${window.location.search}${nextHash}`
      )
    }
  }, [])

  const ouvrirListe = useCallback((id: string) => {
    setListeScroll((prev) => ({ id, n: (prev?.n ?? 0) + 1 }))
  }, [])

  const onListAnchor = useCallback(
    (id: string) => (event: React.MouseEvent<HTMLAnchorElement>) => {
      event.preventDefault()
      ouvrirListe(id)
    },
    [ouvrirListe]
  )

  const revenirAuTravail = useCallback(() => {
    setOutilsOuverts(false)
    setOutilScroll(null)
    window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`)
    window.setTimeout(() => {
      document.getElementById("recherche-gestion")?.scrollIntoView({ behavior: "smooth", block: "start" })
    }, 60)
  }, [])

  useEffect(() => {
    if (!outilScroll || !outilsOuverts || loading) return
    const id = outilScroll.id
    const timer = window.setTimeout(() => {
      const target = document.getElementById(id)
      if (!target) return
      target.scrollIntoView({ behavior: "smooth", block: "start" })
      setOutilScroll(null)
    }, 60)
    return () => window.clearTimeout(timer)
  }, [outilScroll, outilsOuverts, loading])

  useEffect(() => {
    if (!listeScroll || loading) return
    const id = listeScroll.id
    const timer = window.setTimeout(() => {
      const target = document.getElementById(id)
      if (!target) {
        setListeScroll(null)
        return
      }
      target.scrollIntoView({ behavior: "auto", block: "start" })
      setListeScroll(null)
    }, 60)
    return () => window.clearTimeout(timer)
  }, [listeScroll, loading, data])

  useEffect(() => {
    if (!actionListFocus) return
    if (actionListFocus.query !== null && searchQuery !== actionListFocus.query) return
    const id = actionListFocus.id
    const timer = window.setTimeout(() => {
      document.getElementById(id)?.scrollIntoView({ behavior: "auto", block: "start" })
      setActionListFocus(null)
    }, 80)
    return () => window.clearTimeout(timer)
  }, [actionListFocus, searchQuery])

  useEffect(() => {
    const openFromLocation = () => {
      setOpenedDoLeadId(leadIdFromDoDevisRowHash(window.location.hash))
      const id = gestionOutilIdFromHash(window.location.hash)
      if (id) {
        setOutilsOuverts(true)
        setOutilScroll((prev) => ({ id, n: (prev?.n ?? 0) + 1 }))
        return
      }
      const listeId = gestionListeIdFromHash(window.location.hash)
      if (!listeId) return
      setListeScroll((prev) => ({ id: listeId, n: (prev?.n ?? 0) + 1 }))
    }
    openFromLocation()
    window.addEventListener("hashchange", openFromLocation)
    return () => window.removeEventListener("hashchange", openFromLocation)
  }, [])

  const prefillDevisDoFromLead = (leadId: string, snapshot?: DashboardData | null) => {
    const source = snapshot ?? data
    const lead = source?.devisDoLeads?.find((item) => item.id === leadId)
    if (!lead) return
    const matchingUserId = lead.userId ?? source?.users.find((user) => user.email.toLowerCase() === lead.email.toLowerCase())?.id
    if (!matchingUserId) {
      setToast({
        message: "Créez d'abord la fiche client. Le formulaire DO reste bloqué sans fiche.",
        type: "error",
      })
      return
    }
    setDevisDoForm((current) => {
      const tarif = lead.coutTotal && lead.coutTotal > 0 ? calculerTarifDommageOuvrage(lead.coutTotal) : null
      let adresseOp = ""
      let tel = ""
      let typeConstruction = ""
      let destination = ""
      let closCouvert = ""
      let lotsCouverts = current.lotsCouverts
      let operationLines = current.operationLines
      try {
        const leadData = JSON.parse(lead.data || "{}") as Record<string, unknown> & {
          typeOuvrage?: string
          destinationConstruction?: string
          operationClosCouvert?: boolean
        }
        const identity = extractClientIdentityFromRecord(leadData)
        adresseOp = constructionAddressFromLead(leadData)
        tel = identity.telephone || ""
        typeConstruction = mapTypeOuvrageToConstruction(leadData.typeOuvrage)
        destination = mapDestinationConstruction(leadData.destinationConstruction)
        lotsCouverts = lotsEffectifs({
          lotsCouverts: leadData.lotsCouverts,
          operationClosCouvert: leadData.operationClosCouvert,
        })
        closCouvert = lotsCouverts.length
          ? estClosEtCouvert(lotsCouverts)
            ? "oui"
            : "non"
          : leadData.operationClosCouvert === true
            ? "oui"
            : leadData.operationClosCouvert === false
              ? "non"
              : ""
        operationLines = buildDoOperationLines(
          leadData as Partial<DevisDommageOuvrageData>,
          lead.coutTotal ?? undefined
        )
      } catch {
        /* le formulaire reste éditable */
      }
      return {
        ...current,
        leadId,
        userId: matchingUserId,
        coutConstruction: lead.coutTotal ? String(lead.coutTotal) : "",
        primeAnnuelle: tarif ? String(tarif.primeAnnuelle) : current.primeAnnuelle,
        adresseOperation: adresseOp || current.adresseOperation,
        telephone: tel || current.telephone,
        typeConstruction: typeConstruction || current.typeConstruction,
        destination: destination || current.destination,
        closCouvert: closCouvert || current.closCouvert,
        lotsCouverts,
        operationLines,
      }
    })
    ouvrirOutil("devis-do-manuel")
  }

  const handleCreateLeadAccount = async (leadId: string, leadType: string) => {
    setCreatingLeadAccountId(leadId)
    try {
      const res = await fetch("/api/gestion/users/create-from-lead", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ leadId, leadType }),
      })
      const json = await readResponseJson<LeadAccountCreationResponse>(res)
      if (!res.ok) throw new Error(json.error || "Erreur création compte")
      setToast({
        message: getLeadAccountSuccessMessage(json),
        type: json.warning || json.emailSent === false ? "warning" : "success",
      })
      const dashRes = await fetch("/api/gestion/dashboard", { credentials: "include" })
      let snapshot = data
      if (dashRes.ok) snapshot = await readResponseJson<DashboardData>(dashRes)
      if (json.id && json.email && snapshot) {
        const email = json.email
        const known = snapshot.users.some(
          (user) => user.id === json.id || user.email.toLowerCase() === email.toLowerCase()
        )
        if (!known) {
          snapshot = {
            ...snapshot,
            users: [
              {
                id: json.id,
                email,
                raisonSociale: json.raisonSociale ?? null,
                siret: null,
                createdAt: new Date().toISOString(),
              },
              ...snapshot.users,
            ],
          }
        }
      }
      if (snapshot && snapshot !== data) setData(snapshot)
      else if (json.id && json.email) {
        upsertUserLocally({
          id: json.id,
          email: json.email,
          raisonSociale: json.raisonSociale ?? null,
        })
      }
      if (leadType === "dommage_ouvrage") {
        prefillDevisDoFromLead(leadId, snapshot)
      }
    } catch (err) {
      setToast({ message: err instanceof Error ? err.message : "Erreur création compte", type: "error" })
    } finally {
      setCreatingLeadAccountId(null)
    }
  }

  const copyPaymentLink = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url)
      setToast({ message: "Lien de paiement copié.", type: "success" })
    } catch {
      setToast({ message: `Lien de paiement : ${url}`, type: "warning" })
    }
  }

  const openClientPaymentLink = async (userId: string) => {
    setOpeningPaymentLinkId(userId)
    try {
      const res = await fetch(`/api/gestion/clients/${userId}`, { cache: "no-store" })
      const fiche = await readResponseJson<{
        error?: string
        echeances?: { id: string; paid: boolean; label: string }[]
      }>(res)
      if (!res.ok) throw new Error(fiche.error || "Fiche client inaccessible.")
      const next = fiche.echeances?.find((echeance) => !echeance.paid)
      if (!next) {
        setToast({ message: "Aucune échéance à régler sur cette fiche.", type: "warning" })
        return
      }
      const pay = await fetch(`/api/gestion/clients/${userId}/echeances`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ echeanceId: next.id, action: "carte" }),
      })
      const body = await readResponseJson<{
        error?: string
        checkoutUrl?: string
        emailSent?: boolean
        sentTo?: string
        reused?: boolean
        alreadyPaid?: boolean
      }>(pay)
      if (!pay.ok && !body.checkoutUrl) {
        throw new Error(body.error || "Impossible d'ouvrir le lien de paiement.")
      }
      if (body.checkoutUrl) {
        setCreatedPaymentLinks((current) => ({ ...current, [userId]: body.checkoutUrl! }))
      }
      const detail = body.checkoutUrl ? ` Lien : ${body.checkoutUrl}` : ""
      setToast({
        message: body.alreadyPaid
          ? "Cette échéance est déjà réglée."
          : body.emailSent === false
            ? `Email non envoyé.${detail}`
            : body.reused
              ? `Lien déjà ouvert, renvoyé à ${body.sentTo || "le client"}.${detail}`
              : `Lien de paiement envoyé à ${body.sentTo || "le client"}.${detail}`,
        type: body.emailSent === false ? "warning" : "success",
      })
      await reloadDashboard()
    } catch (err) {
      setToast({
        message: err instanceof Error ? err.message : "Lien de paiement impossible.",
        type: "error",
      })
    } finally {
      setOpeningPaymentLinkId(null)
    }
  }

  const handleSendClientAccess = async (userId: string, email: string) => {
    setSendingClientAccessId(userId)
    try {
      const res = await fetch(`/api/gestion/clients/${userId}/send-client-access`, {
        method: "POST",
      })
      const json = await readResponseJson<{
        error?: string
        ok?: boolean
        sentTo?: string
        emailSent?: boolean
        temporaryPassword?: string
        warning?: string
      }>(res)
      if (!res.ok || !json.ok) {
        throw new Error(json.error || "Impossible d'envoyer l'accès client")
      }
      const prefix = json.warning?.trim() || `Accès client ${json.emailSent === false ? "généré" : "envoyé"} à ${json.sentTo || email}`
      setToast({
        message: json.temporaryPassword
          ? `${prefix}${/[.!?]$/.test(prefix) ? "" : "."} Mot de passe temporaire : ${json.temporaryPassword}`
          : prefix,
        type: json.emailSent === false ? "warning" : "success",
      })
    } catch (err) {
      setToast({ message: err instanceof Error ? err.message : "Erreur envoi accès client", type: "error" })
    } finally {
      setSendingClientAccessId(null)
    }
  }

  const selectClientForDevis = (userId: string, telephone?: string) => {
    setDevisDecUserFilter("")
    setDevisDoUserFilter("")
    setAvenantUserFilter("")
    setCustomDevisUserFilter("")
    setDevisDecForm((current) => ({ ...current, userId }))
    setDevisDoForm((current) => ({
      ...current,
      userId,
      telephone: telephone?.trim() || current.telephone,
    }))
    setAvenantForm((current) => ({ ...current, userId, contractNumero: "" }))
    setCustomDevisUserId(userId)
  }

  const handleCreateClientAccount = async (event: React.FormEvent) => {
    event.preventDefault()
    setNewClientSubmitting(true)
    setNewClientNotice(null)
    try {
      const res = await fetch("/api/gestion/clients/create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(newClientForm),
      })
      const json = await readResponseJson<{
        error?: string
        existing?: boolean
        id?: string
        email?: string
        raisonSociale?: string | null
        siret?: string | null
        emailSent?: boolean
        temporaryPassword?: string
        warning?: string
      }>(res)
      if (json.existing && json.id && json.email) {
        upsertUserLocally({
          id: json.id,
          email: json.email,
          raisonSociale: json.raisonSociale,
          siret: newClientForm.siret || null,
        })
        selectClientForDevis(json.id, newClientForm.telephone)
        const message =
          json.error ||
          `Un compte client existe déjà pour ${json.email}. Le mot de passe n'a pas été changé.`
        setNewClientNotice(message)
        setToast({ message, type: "warning" })
        return
      }
      if (!res.ok || !json.id || !json.email) {
        throw new Error(json.error || "Erreur création compte")
      }
      upsertUserLocally({
        id: json.id,
        email: json.email,
        raisonSociale: json.raisonSociale,
        siret: json.siret ?? (newClientForm.siret || null),
      })
      selectClientForDevis(json.id, newClientForm.telephone)
      const created = `Compte client créé pour ${json.email}. Ce n'est pas un administrateur. Il est déjà choisi dans les devis ci-dessous.`
      const message =
        json.emailSent === false
          ? `${json.warning || "Compte créé, mais l'email n'est pas parti."}${
              json.temporaryPassword ? ` Mot de passe temporaire : ${json.temporaryPassword}.` : ""
            } ${created}`
          : created
      setNewClientNotice(message)
      setToast({ message, type: json.emailSent === false ? "warning" : "success" })
    } catch (err) {
      const message = err instanceof Error ? err.message : "Erreur création compte"
      setNewClientNotice(message)
      setToast({ message, type: "error" })
    } finally {
      setNewClientSubmitting(false)
    }
  }

  const customDevisUserOptions = useMemo(
    () => clientPickerOptions(data?.users, customDevisUserFilter, customDevisUserId),
    [data?.users, customDevisUserFilter, customDevisUserId]
  )

  const prefillCustomDevisForProduct = useCallback(
    (params: {
      productType: "rc_fabriquant" | "assurance_titre"
      userId: string
      userFilter?: string
      label: string
      reference?: string
      sourceLeadType?: "assurance_titre" | "rc_fabriquant"
      sourceLeadId?: string
      defaultPrime?: string
      coverageYears?: string
    }) => {
      setCustomDevisProductType(params.productType)
      setCustomDevisUserId(params.userId)
      setCustomDevisUserFilter(params.userFilter ?? "")
      setCustomDevisLabel(params.label)
      setCustomDevisRef(params.reference ?? "")
      setCustomDevisSourceLeadType(params.sourceLeadType ?? null)
      setCustomDevisSourceLeadId(params.sourceLeadId ?? "")
      setCustomDevisNextPath("/espace-client")
      setCustomDevisPrime(params.defaultPrime ?? "")
      setCustomDevisPrimeHt("")
      if (customDevisPdfInputRef.current) {
        customDevisPdfInputRef.current.value = ""
      }
      if (params.productType === "assurance_titre") {
        setCustomDevisPeriodicity("annuel")
        setCustomDevisCoverageYears(params.coverageYears ?? "10")
      } else {
        setCustomDevisCoverageYears("10")
      }
      ouvrirOutil("devis-pdf-personnalise")
    },
    [ouvrirOutil]
  )

  const [rcContratLeadId, setRcContratLeadId] = useState("")
  const [rcContratPrime, setRcContratPrime] = useState("")
  const [rcContratPrimeHt, setRcContratPrimeHt] = useState("")
  const [rcContratPeriodicity, setRcContratPeriodicity] = useState<
    "mensuel" | "trimestriel" | "semestriel" | "annuel"
  >("trimestriel")
  const [rcContratRef, setRcContratRef] = useState("")
  const [rcContratGenerating, setRcContratGenerating] = useState(false)

  const selectRcContratLead = useCallback(
    (leadId: string) => {
      setRcContratLeadId(leadId)
      const lead = data?.devisRcFabriquantLeads?.find((item) => item.id === leadId)
      if (!lead) {
        setRcContratPrime("")
        setRcContratPrimeHt("")
        setRcContratRef("")
        return
      }
      const demande = parseRcFabDemande(lead.data, lead.email)
      const proposed =
        lead.primeProposee != null && lead.primeProposee > 0
          ? lead.primeProposee
          : rcFabPrimeIndicativeTtc(demande)
      setRcContratPrime(proposed != null && proposed > 0 ? String(Math.round(proposed * 100) / 100) : "")
      setRcContratPrimeHt("")
      setRcContratRef(`RCFAB-${lead.id.slice(-8).toUpperCase()}`)
      setRcContratPeriodicity("trimestriel")
    },
    [data?.devisRcFabriquantLeads]
  )

  const rcContratLead = useMemo(
    () => data?.devisRcFabriquantLeads?.find((lead) => lead.id === rcContratLeadId) ?? null,
    [data?.devisRcFabriquantLeads, rcContratLeadId]
  )
  const rcContratDemande = useMemo(
    () => (rcContratLead ? parseRcFabDemande(rcContratLead.data, rcContratLead.email) : null),
    [rcContratLead]
  )
  const rcContratLines = useMemo(
    () => (rcContratDemande ? rcFabDemandeLines(rcContratDemande) : []),
    [rcContratDemande]
  )
  const rcContratIndicative = rcContratDemande ? rcFabPrimeIndicativeTtc(rcContratDemande) : null

  const devisDecUserOptions = useMemo(
    () => clientPickerOptions(data?.users, devisDecUserFilter, devisDecForm.userId),
    [data?.users, devisDecUserFilter, devisDecForm.userId]
  )
  const devisDoUserOptions = useMemo(
    () => clientPickerOptions(data?.users, devisDoUserFilter, devisDoForm.userId),
    [data?.users, devisDoUserFilter, devisDoForm.userId]
  )
  const avenantUserOptions = useMemo(
    () => clientPickerOptions(data?.users, avenantUserFilter, avenantForm.userId),
    [data?.users, avenantUserFilter, avenantForm.userId]
  )

  const devisDecActiviteOptions = useMemo(() => {
    const q = devisDecActiviteSearch.trim().toLowerCase()
    if (!q) return ACTIVITES_BTP
    return ACTIVITES_BTP.filter((act) => act.toLowerCase().includes(q))
  }, [devisDecActiviteSearch])

  const [rcFabDrafts, setRcFabDrafts] = useState<Record<string, { statut: string; notes: string }>>({})
  const [rcFabSavingId, setRcFabSavingId] = useState<string | null>(null)
  const [rcFabPropositionModal, setRcFabPropositionModal] = useState<{
    id: string
    email: string
    raisonSociale: string
  } | null>(null)
  const [rcFabPropositionPrime, setRcFabPropositionPrime] = useState("")
  const [rcFabPropositionMessage, setRcFabPropositionMessage] = useState("")
  const [rcFabPropositionSubmitting, setRcFabPropositionSubmitting] = useState(false)
  const [rcFabEtudeModal, setRcFabEtudeModal] = useState<{
    leadId: string
    userId: string
    email: string
    raisonSociale: string
    devisReference: string
    primeAnnuelleTtc: string
    primeAnnuelleHt: string
    periodicite: "mensuel" | "trimestriel" | "semestriel" | "annuel"
    produitLabel: string
  } | null>(null)
  const [rcFabEtudeSubmitting, setRcFabEtudeSubmitting] = useState(false)

  const openEditModal = useCallback((doc: { id: string; type: string; numero: string; data?: string }) => {
    let parsed: Record<string, unknown> = {}
    try {
      parsed = JSON.parse(doc.data || "{}") as Record<string, unknown>
    } catch {
      /* ignore */
    }
    setEditModalSireneError(null)
    setEditModalSireneLoading(false)
    setEditModal({
      docId: doc.id,
      type: doc.type as "contrat" | "avenant",
      numero: doc.numero,
      form: editFormFromDocData(parsed),
    })
  }, [])

  const handleEditModalSireneFill = useCallback(async () => {
    if (!editModal) return
    setEditModalSireneError(null)
    setEditModalSireneLoading(true)
    try {
      const siret = normalizeSiretForLookup(editModal.form.siret)
      const sirene = await fetchClientSireneLookup(siret)
      setEditModal((current) =>
        current
          ? {
              ...current,
              form: {
                ...current.form,
                siret,
                raisonSociale: sirene.raisonSociale || current.form.raisonSociale,
                adresse: sirene.adresse || current.form.adresse,
                codePostal: sirene.codePostal || current.form.codePostal,
                ville: sirene.ville || current.form.ville,
              },
            }
          : current
      )
      setToast({
        message: "Coordonnées Sirene préremplies dans le document. Pensez à enregistrer.",
        type: "success",
      })
    } catch (err) {
      setEditModalSireneError(err instanceof Error ? err.message : "Erreur Sirene")
    } finally {
      setEditModalSireneLoading(false)
    }
  }, [editModal])

  const handleSaveEdit = async () => {
    if (!editModal) return
    setEditSubmitting(true)
    try {
      const f = editModal.form
      const parseMoney = (label: string, raw: string): number | undefined => {
        const t = raw.trim()
        if (!t) return undefined
        const n = Number(t.replace(/\s/g, "").replace(",", "."))
        if (!Number.isFinite(n)) throw new Error(`${label} : montant invalide`)
        return n
      }

      const modifications: Record<string, unknown> = {
        raisonSociale: f.raisonSociale.trim(),
        email: f.email.trim(),
        siret: f.siret.trim(),
        telephone: f.telephone.trim(),
        adresse: f.adresse.trim(),
        codePostal: f.codePostal.trim(),
        ville: f.ville.trim(),
        civilite: f.civilite.trim(),
        representantLegal: f.representantLegal.trim(),
        dateEffet: f.dateEffet.trim(),
        dateEcheance: f.dateEcheance.trim(),
        motifAvenant: f.motifAvenant.trim(),
      }

      const ca = parseMoney("Chiffre d'affaires", f.chiffreAffaires)
      if (ca !== undefined) modifications.chiffreAffaires = ca
      const pa = parseMoney("Prime annuelle", f.primeAnnuelle)
      if (pa !== undefined) modifications.primeAnnuelle = pa
      const pm = parseMoney("Prime mensuelle", f.primeMensuelle)
      if (pm !== undefined) modifications.primeMensuelle = pm
      const pt = parseMoney("Prime trimestrielle", f.primeTrimestrielle)
      if (pt !== undefined) modifications.primeTrimestrielle = pt
      const fr = parseMoney("Franchise", f.franchise)
      if (fr !== undefined) modifications.franchise = fr
      const pl = parseMoney("Plafond de garantie", f.plafond)
      if (pl !== undefined) modifications.plafond = pl
      const fg = parseMoney("Frais de gestion prélèvement", f.fraisGestionPrelevement)
      if (fg !== undefined) modifications.fraisGestionPrelevement = fg

      if (f.modePaiement === "unique" || f.modePaiement === "prelevement") {
        modifications.modePaiement = f.modePaiement
      }
      if (f.periodicitePrelevement.trim()) {
        modifications.periodicitePrelevement = f.periodicitePrelevement.trim()
      }

      modifications.activites = f.activites.split(",").map((a) => a.trim()).filter(Boolean)

      const res = await fetch(`/api/gestion/documents/${editModal.docId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ data: modifications }),
      })
      const patchBody = await readResponseJson<{ error?: string }>(res)
      if (!res.ok) throw new Error(patchBody.error || "Erreur")
      setEditModal(null)
      setEditModalSireneError(null)
      setEditModalSireneLoading(false)
      setToast({ message: "Modification enregistrée", type: "success" })
      const dashRes = await fetch("/api/gestion/dashboard")
      if (dashRes.ok) setData(await readResponseJson<DashboardData>(dashRes))
    } catch (err) {
      setToast({ message: err instanceof Error ? err.message : "Erreur", type: "error" })
    } finally {
      setEditSubmitting(false)
    }
  }

  const filterBySearch = <T extends { user: { email: string; raisonSociale: string | null }; numero?: string }>(
    items: T[],
    q: string
  ): T[] => {
    if (!q.trim()) return items
    const lower = q.toLowerCase()
    return items.filter((i) => {
      if (i.user.email?.toLowerCase().includes(lower)) return true
      if (i.user.raisonSociale?.toLowerCase().includes(lower)) return true
      if (i.numero?.toLowerCase().includes(lower)) return true
      return false
    })
  }
  const filterUsersBySearch = <
    T extends { email: string; raisonSociale: string | null; siret: string | null },
  >(
    items: T[],
    q: string
  ): T[] => {
    if (!q.trim()) return items
    const lower = q.toLowerCase()
    const qDigits = q.trim().replace(/\s/g, "").toLowerCase()
    return items.filter((i) => {
      if (i.email?.toLowerCase().includes(lower)) return true
      if (i.raisonSociale?.toLowerCase().includes(lower)) return true
      if (i.siret && i.siret.replace(/\s/g, "").toLowerCase().includes(qDigits)) return true
      return false
    })
  }

  const matchesPendingSignatureSearch = (signature: PendingSignatureRow, q: string): boolean => {
    const query = q.trim().toLowerCase()
    if (!query) return true
    if (signature.contractNumero.toLowerCase().includes(query)) return true
    if (signature.signatureRequestId.toLowerCase().includes(query)) return true
    if ((signature.user?.email ?? "").toLowerCase().includes(query)) return true
    if ((signature.user?.raisonSociale ?? "").toLowerCase().includes(query)) return true
    return false
  }

  const matchesRcFabLeadSearch = (lead: RcFabLeadRow, q: string): boolean => {
    const query = q.trim()
    if (!query) return true
    const lower = query.toLowerCase()
    const queryDigits = query.replace(/\s/g, "").toLowerCase()
    const parsed = parseRcFabLeadData(lead.data || "{}")
    if (lead.email.toLowerCase().includes(lower)) return true
    if ((parsed.raisonSociale ?? "").toLowerCase().includes(lower)) return true
    if ((parsed.activiteFabrication ?? "").toLowerCase().includes(lower)) return true
    if ((parsed.siret ?? "").replace(/\s/g, "").toLowerCase().includes(queryDigits)) return true
    return false
  }

  const attestations = useMemo(() => {
    if (!data) return []
    return data.documents.filter((d) => {
      if (docTypeFilter === "attestation") {
        return d.type === "attestation" || d.type === "attestation_nominative"
      }
      if (docTypeFilter === "attestation_do") return d.type === "attestation_do"
      return d.type === "attestation" || d.type === "attestation_nominative" || d.type === "attestation_do"
    })
  }, [data, docTypeFilter])

  const contrats = useMemo(() => (data ? data.documents.filter((d) => d.type === "contrat") : []), [data])

  useEffect(() => {
    const userId = avenantForm.userId.trim()
    if (!userId) {
      setAvenantClientContracts([])
      setAvenantContractsError(null)
      setAvenantContractsLoading(false)
      return
    }
    let cancelled = false
    setAvenantContractsLoading(true)
    setAvenantContractsError(null)
    const loadClientContracts = async () => {
      try {
        const res = await fetch(`/api/gestion/clients/${encodeURIComponent(userId)}`, { cache: "no-store" })
        const body = await readResponseJson<{
          documents?: { id?: string; type?: string; numero?: string }[]
          error?: string
        }>(res)
        if (cancelled) return
        if (!res.ok) {
          throw new Error(body.error || "Impossible de charger les contrats de cette fiche.")
        }
        setAvenantClientContracts(
          (body.documents ?? []).flatMap((document) =>
            document.type === "contrat" && document.id && document.numero
              ? [{ id: document.id, numero: document.numero }]
              : []
          )
        )
      } catch (error) {
        if (cancelled) return
        setAvenantClientContracts([])
        setAvenantContractsError(
          error instanceof Error ? error.message : "Impossible de charger les contrats de cette fiche."
        )
      } finally {
        if (!cancelled) setAvenantContractsLoading(false)
      }
    }
    void loadClientContracts()
    return () => {
      cancelled = true
    }
  }, [avenantForm.userId])

  const avenantContractChoices = useMemo(() => {
    const merged = new Map<string, { id: string; numero: string }>()
    for (const contract of contrats) {
      if (contract.userId !== avenantForm.userId || !contract.numero) continue
      merged.set(contract.numero, { id: contract.id, numero: contract.numero })
    }
    for (const contract of avenantClientContracts) {
      merged.set(contract.numero, contract)
    }
    return [...merged.values()].sort((a, b) => a.numero.localeCompare(b.numero, "fr"))
  }, [avenantClientContracts, avenantForm.userId, contrats])

  useEffect(() => {
    if (!avenantForm.contractNumero || avenantContractsLoading) return
    if (avenantContractChoices.some((contract) => contract.numero === avenantForm.contractNumero)) return
    setAvenantForm((current) =>
      current.contractNumero === avenantForm.contractNumero ? { ...current, contractNumero: "" } : current
    )
  }, [avenantContractChoices, avenantContractsLoading, avenantForm.contractNumero])
  const issuedQuotes = useMemo(() => {
    if (!data) return []
    return sortBySubscriptionOrder(
      data.documents.filter((d) => (d.type === "devis" || d.type === "devis_do") && !isReplacedDecennaleQuote(d))
    )
  }, [data])
  const filteredUsers = useMemo(() => (data ? filterUsersBySearch(data.users, searchQuery) : []), [data, searchQuery])
  const paymentLinksByUser = useMemo(() => {
    const grouped = new Map<string, { url: string; label: string }[]>()
    if (!data) return grouped
    const latest = new Map<string, { url: string; label: string; sentAt: string }>()
    for (const payment of data.payments) {
      if (payment.status !== "pending") continue
      if (payment.molliePaymentId.startsWith("manuel_") || payment.molliePaymentId.startsWith("virement_")) continue
      if (cardLinkIsExpired(payment.metadata)) continue
      const target = readOpenCardTarget(payment.metadata)
      if (!target?.checkoutUrl) continue
      const key = `${payment.userId}:${target.echeanceId}`
      const previous = latest.get(key)
      if (previous && previous.sentAt > payment.createdAt) continue
      latest.set(key, {
        url: target.checkoutUrl,
        label: paymentEcheanceLabel(payment.metadata) || "Paiement",
        sentAt: payment.createdAt,
      })
    }
    for (const [key, link] of latest) {
      const userId = key.slice(0, key.indexOf(":"))
      const rows = grouped.get(userId) ?? []
      rows.push({ url: link.url, label: link.label })
      grouped.set(userId, rows)
    }
    return grouped
  }, [data])
  const filteredPayments = useMemo(() => (data ? filterBySearch(data.payments, searchQuery) : []), [data, searchQuery])
  const filteredAttestations = useMemo(() => filterBySearch(attestations, searchQuery), [attestations, searchQuery])
  const filteredContrats = useMemo(() => filterBySearch(contrats, searchQuery), [contrats, searchQuery])
  const filteredIssuedQuotes = useMemo(
    () => filterBySearch(issuedQuotes, searchQuery),
    [issuedQuotes, searchQuery]
  )
  const listsNarrowed = searchQuery.trim().length > 0
  const visibleUsers = useMemo(() => takeDashboardRows(filteredUsers, listsNarrowed), [filteredUsers, listsNarrowed])
  const visiblePayments = useMemo(
    () => takeDashboardRows(filteredPayments, listsNarrowed),
    [filteredPayments, listsNarrowed]
  )
  const visibleAttestations = useMemo(
    () => takeDashboardRows(filteredAttestations, listsNarrowed),
    [filteredAttestations, listsNarrowed]
  )
  const visibleContrats = useMemo(
    () => takeDashboardRows(filteredContrats, listsNarrowed),
    [filteredContrats, listsNarrowed]
  )
  const visibleIssuedQuotes = useMemo(
    () => takeDashboardRows(filteredIssuedQuotes, listsNarrowed),
    [filteredIssuedQuotes, listsNarrowed]
  )
  const lateInvoices = useMemo(() => {
    const rows = data?.echeancesASuivre ?? []
    return [...rows].sort((a, b) => {
      const aTime = Date.parse(a.dueDate)
      const bTime = Date.parse(b.dueDate)
      return (Number.isNaN(aTime) ? 0 : aTime) - (Number.isNaN(bTime) ? 0 : bTime)
    })
  }, [data])
  const filteredLateInvoices = useMemo(() => {
    const query = searchQuery.trim().toLowerCase()
    if (!query) return lateInvoices
    return lateInvoices.filter(
      (row) => row.clientLabel.toLowerCase().includes(query) || row.label.toLowerCase().includes(query)
    )
  }, [lateInvoices, searchQuery])
  const visibleLateInvoices = useMemo(
    () => takeDashboardRows(filteredLateInvoices, listsNarrowed),
    [filteredLateInvoices, listsNarrowed]
  )
  const newDevisInbox = useMemo(
    () =>
      selectNewDevisInbox({
        users: data?.users ?? [],
        devisLeads: data?.devisLeads ?? [],
        devisDoLeads: data?.devisDoLeads ?? [],
        devisRcLeads: data?.devisRcFabriquantLeads ?? [],
        devisEtudeLeads: data?.devisEtudeLeads ?? [],
        devisTitreLeads: data?.devisAssuranceTitreLeads ?? [],
      }),
    [data]
  )
  const filteredNewDevisInbox = useMemo(() => {
    const query = searchQuery.trim().toLowerCase()
    if (!query) return newDevisInbox
    return newDevisInbox.filter(
      (row) =>
        row.clientLabel.toLowerCase().includes(query) ||
        row.email.toLowerCase().includes(query) ||
        row.product.toLowerCase().includes(query)
    )
  }, [newDevisInbox, searchQuery])
  const visibleNewDevisInbox = useMemo(
    () => takeDashboardRows(filteredNewDevisInbox, listsNarrowed),
    [filteredNewDevisInbox, listsNarrowed]
  )
  const expiredIssuedQuotes = issuedQuotes.filter((d) => isDisplayedQuoteExpired(d.createdAt)).length

  const dashboardUserLookup = useMemo(() => {
    const users = data?.users ?? []
    return {
      userByEmail: new Map(
        users
          .map((user) => [normalizeDashboardLookupValue(user.email), user] as const)
          .filter(([email]) => Boolean(email))
      ),
      userBySiret: buildUniqueUserLookup(users, (user) => normalizeDashboardLookupValue(user.siret)),
      userByCompanyName: buildUniqueUserLookup(users, (user) => normalizeDashboardLookupValue(user.raisonSociale)),
    }
  }, [data?.users])

  const resolvedInsuranceContracts = useMemo<ResolvedInsuranceContractRow[]>(() => {
    const contracts = data?.insuranceContracts ?? []

    return contracts.map((contract) => {
      if (contract.user?.id || contract.userId) {
        return { ...contract, clientUserId: contract.user?.id ?? contract.userId }
      }

      const normalizedClientName = normalizeDashboardLookupValue(contract.clientName)
      const normalizedSiret = normalizeDashboardLookupValue(contract.siret)
      const matchedUser =
        (normalizedClientName.includes("@") ? dashboardUserLookup.userByEmail.get(normalizedClientName) : null) ??
        (normalizedSiret ? dashboardUserLookup.userBySiret.get(normalizedSiret) : null) ??
        (normalizedClientName ? dashboardUserLookup.userByCompanyName.get(normalizedClientName) : null) ??
        null

      return { ...contract, clientUserId: matchedUser?.id ?? null }
    })
  }, [data?.insuranceContracts, dashboardUserLookup])

  const conversionSteps = useMemo(() => {
    const counts = data?.conversionFunnel?.counts ?? {}
    const rates = data?.conversionFunnel?.rates ?? {}
    return [
      {
        label: "Devis décennale",
        started: counts.devis_started ?? 0,
        completed: counts.devis_completed ?? 0,
        rate: rates.devisCompletion,
      },
      {
        label: "Souscription",
        started: counts.souscription_started ?? 0,
        completed: counts.souscription_completed ?? 0,
        rate: rates.souscriptionCompletion,
      },
      {
        label: "Signature",
        started: counts.signature_started ?? 0,
        completed: counts.signature_completed ?? 0,
        rate: rates.signatureCompletion,
      },
      {
        label: "Mandat SEPA",
        started: counts.mandat_sepa_started ?? 0,
        completed: counts.mandat_sepa_completed ?? 0,
        rate: rates.mandatCompletion,
      },
      {
        label: "Paiement",
        started: counts.payment_started ?? 0,
        completed: counts.payment_redirected ?? 0,
        rate: rates.paymentRedirect,
      },
    ]
  }, [data?.conversionFunnel])

  const filteredPendingSignatures = useMemo(() => {
    if (!data?.pendingSignatures) return []
    return data.pendingSignatures.filter((signature) => {
      if (!matchesPendingSignatureSearch(signature, searchQuery)) return false
      if (signatureFlowFilter === "custom_pdf") return signature.signatureFlow === "custom_pdf"
      if (signatureFlowFilter === "decennale") return signature.signatureFlow === "decennale"
      if (signatureFlowFilter === "do_quote") return signature.signatureFlow === "do_quote"
      if (signatureFlowFilter === "repair_eligible") {
        return signature.repairEligible === true && !isDisplayedQuoteExpired(signature.createdAt)
      }
      return true
    })
  }, [data, searchQuery, signatureFlowFilter])

  const filteredDashboardActions = useMemo(() => {
    const list = data?.dashboardActions ?? []
    if (actionsFilter === "high") return list.filter((a) => a.priority === "high")
    if (actionsFilter === "overdue72h") return list.filter((a) => a.ageHours >= 72)
    return list
  }, [data, actionsFilter])

  const bulkDdaRemediationCandidates = useMemo(() => {
    const list = data?.dashboardActions ?? []
    return list.filter(
      (action) =>
        action.priority === "high" &&
        action.remediation?.kind === "dda"
    )
  }, [data])

  const visibleDevisDoLeads = useMemo(() => {
    const list = (data?.devisDoLeads ?? []).map((lead) => ({
      ...lead,
      raisonSociale: lead.raisonSociale ?? readDoLeadCompanyName(lead.data),
      chantier: readDoLeadChantier(lead.data),
    }))
    const knownEmails = new Set(
      (data?.users ?? []).map((user) => user.email.trim().toLowerCase()).filter(Boolean)
    )
    return visibleDoDevisLeads(list, knownEmails, searchQuery, openedDoLeadId, true).slice().reverse()
  }, [data, searchQuery, openedDoLeadId])

  const filteredRcFabriquantLeads = useMemo(() => {
    const list = data?.devisRcFabriquantLeads ?? []
    return list.filter((lead) => {
      if (!matchesRcFabLeadSearch(lead, searchQuery)) return false
      if (rcFabFilter === "a_traiter") return normalizeRcFabriquantLeadStatut(lead.statut) === "a_traiter"
      if (rcFabFilter === "sla72h") return (lead.slaHours ?? 0) >= 72
      return true
    })
  }, [data, searchQuery, rcFabFilter])
  const visibleRcFabriquantLeads = useMemo(
    () => takeDashboardRows(filteredRcFabriquantLeads, listsNarrowed),
    [filteredRcFabriquantLeads, listsNarrowed]
  )
  const filteredDevisLeads = useMemo(() => {
    const list = data?.devisLeads ?? []
    const query = searchQuery.trim().toLowerCase()
    if (!query) return list
    const digits = searchQuery.replace(/\s/g, "").toLowerCase()
    return list.filter((lead) => {
      if (lead.email.toLowerCase().includes(query)) return true
      if ((lead.raisonSociale || "").toLowerCase().includes(query)) return true
      if ((lead.siret || "").replace(/\s/g, "").toLowerCase().includes(digits)) return true
      return false
    })
  }, [data?.devisLeads, searchQuery])
  const visibleDevisLeads = useMemo(
    () => takeDashboardRows(filteredDevisLeads, listsNarrowed),
    [filteredDevisLeads, listsNarrowed]
  )
  const filteredDevisDrafts = useMemo(() => {
    const list = data?.devisDrafts ?? []
    const query = searchQuery.trim().toLowerCase()
    if (!query) return list
    return list.filter(
      (draft) => draft.email.toLowerCase().includes(query) || draft.produit.toLowerCase().includes(query)
    )
  }, [data?.devisDrafts, searchQuery])
  const visibleDevisDrafts = useMemo(
    () => takeDashboardRows(filteredDevisDrafts, listsNarrowed),
    [filteredDevisDrafts, listsNarrowed]
  )
  const filteredEtudeLeads = useMemo(() => {
    const list = data?.devisEtudeLeads ?? []
    const query = searchQuery.trim().toLowerCase()
    if (!query) return list
    const digits = searchQuery.replace(/\s/g, "").toLowerCase()
    return list.filter((lead) => {
      if (lead.email.toLowerCase().includes(query)) return true
      if ((lead.raisonSociale || "").toLowerCase().includes(query)) return true
      if ((lead.siret || "").replace(/\s/g, "").toLowerCase().includes(digits)) return true
      return false
    })
  }, [data?.devisEtudeLeads, searchQuery])
  const visibleEtudeLeads = useMemo(
    () => takeDashboardRows(filteredEtudeLeads, listsNarrowed),
    [filteredEtudeLeads, listsNarrowed]
  )
  const filteredTitreLeads = useMemo(() => {
    const list = data?.devisAssuranceTitreLeads ?? []
    const query = searchQuery.trim().toLowerCase()
    if (!query) return list
    return list.filter((lead) => {
      if (lead.email.toLowerCase().includes(query)) return true
      if ((lead.notesInternes || "").toLowerCase().includes(query)) return true
      if ((lead.matchedUser?.email || "").toLowerCase().includes(query)) return true
      if ((lead.matchedUser?.raisonSociale || "").toLowerCase().includes(query)) return true
      const parsed = parseAssuranceTitreLeadData(lead.data || "{}")
      return [parsed.nomComplet, parsed.raisonSociale, parsed.villeBien, parsed.typeBienLabel, parsed.typeOperationLabel]
        .some((value) => (value || "").toLowerCase().includes(query))
    })
  }, [data?.devisAssuranceTitreLeads, searchQuery])
  const visibleTitreLeads = useMemo(
    () => takeDashboardRows(filteredTitreLeads, listsNarrowed),
    [filteredTitreLeads, listsNarrowed]
  )
  const visiblePendingSignatures = useMemo(
    () => takeDashboardRows(filteredPendingSignatures, listsNarrowed),
    [filteredPendingSignatures, listsNarrowed]
  )
  const filteredAvenants = useMemo(() => {
    if (!data) return []
    return filterBySearch(
      data.documents.filter((document) => document.type === "avenant"),
      searchQuery
    ).sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
  }, [data, searchQuery])
  const visibleAvenants = useMemo(
    () => takeDashboardRows(filteredAvenants, listsNarrowed),
    [filteredAvenants, listsNarrowed]
  )

  const pilotageV2 = useMemo(() => {
    if (!data) return null

    const decennaleLeads = data.devisLeads ?? []
    const rcFabriquantLeads = data.devisRcFabriquantLeads ?? []
    const doEtudeLeads = data.devisEtudeLeads ?? []
    const pendingSignatures = data.pendingSignatures ?? []
    const contracts = resolvedInsuranceContracts

    const totalLeads = decennaleLeads.length + rcFabriquantLeads.length + doEtudeLeads.length
    const decennaleStillOpen = decennaleLeads.filter(
      (lead) =>
        lead.parcours === "abandonne" &&
        !lead.rappelSentAt &&
        (lead.slaHours ?? 0) >= 24 &&
        !isDisplayedQuoteExpired(lead.createdAt)
    )
    const hotLeads =
      decennaleStillOpen.length +
      rcFabriquantLeads.filter((lead) => normalizeRcFabriquantLeadStatut(lead.statut) === "a_traiter").length +
      doEtudeLeads.filter((lead) => lead.statut === "pending").length

    const issuedQuotes = data.documents.filter((d) => (d.type === "devis" || d.type === "devis_do") && !isReplacedDecennaleQuote(d))
    const devisEmis = issuedQuotes.length
    const expiredQuotes = issuedQuotes.filter((d) => isDisplayedQuoteExpired(d.createdAt)).length
    const expiredPendingSignatures = pendingSignatures.filter((row) => isDisplayedQuoteExpired(row.createdAt)).length
    const signedContracts = contracts.filter((c) => c.status === "approved" || c.status === "active")
    const paidContracts = signedContracts.filter((c) => Boolean(c.paidAt))
    const paidRevenue = data.payments
      .filter((payment) => payment.status === "paid")
      .reduce((acc, payment) => acc + payment.amount, 0)

    const funnel = [
      { id: "lead-to-quote", label: "Leads -> Devis émis", from: totalLeads, to: devisEmis },
      { id: "quote-to-signed", label: "Devis -> Contrats signés", from: devisEmis, to: signedContracts.length },
      {
        id: "signed-to-paid",
        label: "Contrats signés -> Contrats payés",
        from: signedContracts.length,
        to: paidContracts.length,
      },
    ].map((stage) => ({
      ...stage,
      rate: toPercent(stage.to, stage.from),
    }))

    const topCommercialActions = (data.dashboardActions ?? [])
      .filter((action) =>
        [
          "decennale_lead_followup",
          "rc_fabriquant_pending",
          "do_etude_pending",
          "approved_unpaid_contract",
        ].includes(action.kind)
      )
      .sort((a, b) => b.ageHours - a.ageHours)
      .slice(0, 5)

    return {
      totalLeads,
      hotLeads,
      devisEmis,
      expiredQuotes,
      pendingSignatures: pendingSignatures.length,
      expiredPendingSignatures,
      signedContracts: signedContracts.length,
      paidContracts: paidContracts.length,
      unpaidSignedContracts: signedContracts.length - paidContracts.length,
      paidRevenue,
      funnel,
      topCommercialActions,
      lineBreakdown: [
        {
          key: "decennale",
          label: "Décennale",
          leads: decennaleLeads.length,
          toHandle: decennaleStillOpen.length,
        },
        {
          key: "rc-fabriquant",
          label: "RC Fabriquant",
          leads: rcFabriquantLeads.length,
          toHandle: rcFabriquantLeads.filter(
            (lead) => normalizeRcFabriquantLeadStatut(lead.statut) === "a_traiter"
          ).length,
        },
        {
          key: "do-etude",
          label: "DO (étude)",
          leads: doEtudeLeads.length,
          toHandle: doEtudeLeads.filter((lead) => lead.statut === "pending").length,
        },
      ],
    }
  }, [data, resolvedInsuranceContracts])

  const comptabiliteV2 = useMemo(() => {
    if (!data) return null

    const DAY_MS = 24 * 60 * 60 * 1000
    const now = Date.now()
    const payments = data.payments ?? []
    const contracts: ResolvedInsuranceContractRow[] = resolvedInsuranceContracts
    const sepaSubscriptions: SepaSubscriptionRow[] = data.sepaSubscriptions ?? []

    const paidPayments = payments.filter((p) => p.status.toLowerCase() === "paid")
    const pendingPayments = payments.filter((p) =>
      ["pending", "open", "authorized"].includes(p.status.toLowerCase())
    )
    const failedPayments = payments.filter((p) =>
      ["failed", "expired", "canceled", "cancelled", "charged_back"].includes(p.status.toLowerCase())
    )

    const paidAmount = paidPayments.reduce((acc, payment) => acc + payment.amount, 0)
    const pendingAmount = pendingPayments.reduce((acc, payment) => acc + payment.amount, 0)
    const failedAmount = failedPayments.reduce((acc, payment) => acc + payment.amount, 0)

    const suspendedAttestationByUserId = new Map<string, string>()
    for (const doc of data.documents) {
      if (doc.type !== "attestation" || doc.status !== "suspendu" || !doc.userId) continue
      if (!suspendedAttestationByUserId.has(doc.userId)) {
        suspendedAttestationByUserId.set(doc.userId, doc.id)
      }
    }

    type ReceivableRow = {
      id: string
      contractNumber: string
      productType: string
      clientLabel: string
      userId: string | null
      amount: number
      ageDays: number
      status: string
      impayeDocumentId: string | null
    }

    const receivables: ReceivableRow[] = []

    for (const contract of contracts) {
      if (!contract.paidAt) continue
      const clientLabel =
        contract.clientName || contract.user?.raisonSociale || contract.user?.email || "Client non renseigné"
      const impayeDocumentId =
        contract.productType === "decennale" && contract.userId != null
          ? suspendedAttestationByUserId.get(contract.userId) ?? null
          : null
      for (const lifecyclePayment of contract.lifecyclePayments) {
        if (lifecyclePayment.status.toLowerCase() === "paid") continue
        const dueDateMs = Date.parse(lifecyclePayment.createdAt)
        const ageDays = Number.isFinite(dueDateMs)
          ? Math.max(0, Math.floor((now - dueDateMs) / DAY_MS))
          : 0
        receivables.push({
          id: lifecyclePayment.id,
          contractNumber: contract.contractNumber,
          productType: contract.productType,
          clientLabel,
          userId: contract.userId,
          amount: Math.max(0, lifecyclePayment.amount),
          ageDays,
          status: lifecyclePayment.status,
          impayeDocumentId,
        })
      }
    }

    const receivableTotal = receivables.reduce((acc, row) => acc + row.amount, 0)
    const totalAEncaisser = paidAmount + receivableTotal
    const recouvrementTauxMontant = toPercent(paidAmount, totalAEncaisser)
    const recouvrementTauxVolume = toPercent(paidPayments.length, paidPayments.length + receivables.length)
    const delaiMoyenImpayes =
      receivables.length > 0
        ? Math.round(receivables.reduce((acc, row) => acc + row.ageDays, 0) / receivables.length)
        : 0

    const receivablesByBucket = {
      d0_30: 0,
      d31_60: 0,
      d61_90: 0,
      d90p: 0,
    }
    for (const row of receivables) {
      if (row.ageDays <= 30) receivablesByBucket.d0_30 += row.amount
      else if (row.ageDays <= 60) receivablesByBucket.d31_60 += row.amount
      else if (row.ageDays <= 90) receivablesByBucket.d61_90 += row.amount
      else receivablesByBucket.d90p += row.amount
    }

    const sepaDueRows = sepaSubscriptions
      .map((sub) => {
        const dueMs = sub.nextSepaDue ? Date.parse(sub.nextSepaDue) : Number.NaN
        const hasDue = Number.isFinite(dueMs)
        const needsAction =
          hasDue ||
          sub.status === "failed" ||
          sub.status === "pending_mandate" ||
          Boolean(sub.lastError)
        if (!needsAction) return null
        const periodicite = periodiciteDecennale(sub.periodicite ?? "trimestriel")
        const estimatedAmount = primeEcheanceDecennale(Math.max(0, sub.primeAnnuelle), periodicite)
        const daysUntil = hasDue ? Math.floor((dueMs - now) / DAY_MS) : 0
        return {
          id: sub.id,
          userId: sub.userId,
          userEmail: sub.user?.email ?? null,
          status: sub.status,
          mollieMandateId: sub.mollieMandateId,
          lastError: sub.lastError,
          clientLabel: sub.user?.raisonSociale || sub.user?.email || "Client non renseigné",
          daysUntil,
          hasDue,
          estimatedAmount,
          date: hasDue ? sub.nextSepaDue! : sub.updatedAt,
        }
      })
      .filter((row): row is NonNullable<typeof row> => row !== null)

    const sepaOverdue = sepaDueRows.filter((row) => row.daysUntil < 0)
    const sepaDueIn7Days = sepaDueRows.filter((row) => row.hasDue && row.daysUntil >= 0 && row.daysUntil <= 7)
    const sepaDueIn30Days = sepaDueRows.filter((row) => row.hasDue && row.daysUntil >= 0 && row.daysUntil <= 30)
    const sepaDueAmount30 = sepaDueIn30Days.reduce((acc, row) => acc + row.estimatedAmount, 0)
    const sepaOverdueAmount = sepaOverdue.reduce((acc, row) => acc + row.estimatedAmount, 0)
    const sepaMandateMissing = sepaSubscriptions.filter(
      (sub) => !sub.mollieMandateId || sub.status === "pending_mandate"
    ).length
    const sepaFailed = sepaSubscriptions.filter((sub) => sub.status === "failed").length

    const topImpayes = [...receivables]
      .sort((a, b) => b.ageDays - a.ageDays || b.amount - a.amount)
      .slice(0, 6)

    return {
      paidAmount,
      pendingAmount,
      failedAmount,
      receivableTotal,
      totalAEncaisser,
      recouvrementTauxMontant,
      recouvrementTauxVolume,
      delaiMoyenImpayes,
      receivablesByBucket,
      impayes72h: receivables.filter((row) => row.ageDays >= 3).length,
      sepaDueIn7Days: sepaDueIn7Days.length,
      sepaDueIn30Days: sepaDueIn30Days.length,
      sepaDueAmount30,
      sepaOverdueCount: sepaOverdue.length,
      sepaOverdueAmount,
      sepaMandateMissing,
      sepaFailed,
      impayesRelancables: receivables.filter((row) => row.impayeDocumentId != null).length,
      topImpayes,
      recentSepaDueRows: [...sepaDueRows]
        .sort((a, b) => a.daysUntil - b.daysUntil)
        .slice(0, 6),
    }
  }, [data, resolvedInsuranceContracts])

  useEffect(() => {
    if (status === "unauthenticated") {
      router.replace("/connexion?callbackUrl=/gestion")
      return
    }
    if (status !== "authenticated") return

    let cancelled = false
    setLoading(true)
    setError(null)

    const fetchData = async () => {
      const s = await getSession()
      if (cancelled) return
      if (!s?.user?.email) {
        if (!cancelled) setLoading(false)
        router.replace("/connexion?callbackUrl=/gestion")
        return
      }

      const attempts = 3
      try {
        for (let i = 0; i < attempts; i++) {
          try {
            const res = await fetch("/api/gestion/dashboard", { credentials: "include" })
            if (cancelled) return
            if (res.status === 403) {
              setError("Accès refusé (compte non autorisé dans ADMIN_EMAILS).")
              return
            }
            const json = await readResponseJson<
              DashboardData & { error?: string; prismaCode?: string; debugMessage?: string }
            >(res)
            if (cancelled) return
            if (!res.ok) {
              const msg =
                json.error ||
                `Erreur serveur (${res.status}). Souvent : base inaccessible ou migration Prisma non appliquée — voir les logs Vercel.`
              const detail =
                json.prismaCode != null
                  ? ` Code Prisma : ${json.prismaCode}.`
                  : ""
              const dev =
                json.debugMessage != null ? `\n${json.debugMessage}` : ""
              if (i < attempts - 1) {
                await new Promise((r) => setTimeout(r, 700 * (i + 1)))
                if (cancelled) return
                continue
              }
              setError(`${msg}${detail}${dev}`)
              return
            }
            setData(json)
            return
          } catch (e) {
            if (cancelled) return
            if (i < attempts - 1) {
              await new Promise((r) => setTimeout(r, 700 * (i + 1)))
              if (cancelled) return
              continue
            }
            setError(e instanceof Error ? e.message : "Erreur de chargement")
            return
          }
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    fetchData()
    return () => {
      cancelled = true
    }
  }, [status, router, dashboardLoadKey])

  const editDocLoadId = useRef<string | null>(null)
  const handledEditDocId = useRef<string | null>(null)

  /** Ouvre le modal d'édition si l'URL contient ?editDoc= (lien depuis /gestion/documents/[id]). */
  useEffect(() => {
    if (!data || typeof window === "undefined") return
    const editDocId = new URLSearchParams(window.location.search).get("editDoc")?.trim()
    if (!editDocId) return
    if (handledEditDocId.current === editDocId) {
      forgetEditDocParam()
      return
    }
    const listed = (data.documents ?? []).find((document) => document.id === editDocId)
    if (listed && (listed.type === "contrat" || listed.type === "avenant")) {
      handledEditDocId.current = editDocId
      openEditModal(listed)
      forgetEditDocParam()
      return
    }
    if (editDocLoadId.current === editDocId) return
    editDocLoadId.current = editDocId
    let cancelled = false
    const loadMissingDocument = async () => {
      try {
        const res = await fetch(`/api/gestion/documents/${encodeURIComponent(editDocId)}`)
        const body = await readResponseJson<{
          id?: string
          type?: string
          numero?: string
          data?: unknown
          error?: string
        }>(res)
        if (cancelled) return
        const type = body.type
        if (!res.ok || (type !== "contrat" && type !== "avenant") || !body.id || !body.numero) {
          handledEditDocId.current = editDocId
          setToast({
            message: body.error || "Ce document ne peut pas être modifié depuis le tableau.",
            type: "error",
          })
          forgetEditDocParam()
          return
        }
        handledEditDocId.current = editDocId
        openEditModal({
          id: body.id,
          type,
          numero: body.numero,
          data: typeof body.data === "string" ? body.data : JSON.stringify(body.data ?? {}),
        })
        forgetEditDocParam()
      } catch (error) {
        if (cancelled) return
        handledEditDocId.current = editDocId
        setToast({
          message: error instanceof Error ? error.message : "Modification impossible.",
          type: "error",
        })
        forgetEditDocParam()
      }
    }
    void loadMissingDocument()
    return () => {
      cancelled = true
      if (editDocLoadId.current === editDocId) editDocLoadId.current = null
    }
  }, [data, openEditModal])

  useLayoutEffect(() => {
    if (!editModal) return
    forgetEditDocParam()
  }, [editModal])

  const handleResendImpayeEmail = async (docId: string) => {
    try {
      const res = await fetch(`/api/gestion/documents/${docId}/resend-impaye-email`, { method: "POST" })
      const body = (await res.json().catch(() => ({}))) as {
        error?: string
        emailSent?: boolean
        warning?: string
        alreadyPaid?: boolean
      }
      if (!res.ok) throw new Error(body.error || "")
      if (body.alreadyPaid) {
        setToast({ message: "Cette échéance est déjà réglée. Aucun email n'a été envoyé.", type: "warning" })
        return
      }
      if (body.emailSent === false) {
        setToast({ message: body.warning || "Email non envoyé.", type: "warning" })
        return
      }
      setToast({ message: "Email de relance impayé (décennale) envoyé au client", type: "success" })
    } catch (e) {
      setToast({
        message: e instanceof Error ? e.message : "Erreur lors de l’envoi de l’email",
        type: "error",
      })
    }
  }

  const reloadDashboard = async () => {
    const dashRes = await fetch("/api/gestion/dashboard")
    if (dashRes.ok) setData(await readResponseJson<DashboardData>(dashRes))
  }

  const describeCardRelance = (body: {
    alreadyPaid?: boolean
    reused?: boolean
    sentTo?: string
    fallbackEmail?: string | null
  }) => {
    if (body.alreadyPaid) return "Cette échéance est déjà réglée. Aucun nouveau lien n'a été créé."
    if (body.reused) return `Lien déjà ouvert, renvoyé à ${body.sentTo || body.fallbackEmail || "le client"}.`
    return `Lien de paiement carte envoyé à ${body.sentTo || body.fallbackEmail || "le client"}.`
  }

  const handleRelanceCarteAttestation = async (docId: string) => {
    setSendingAttestationCarteId(docId)
    try {
      const res = await fetch(`/api/gestion/documents/${docId}/relance-carte`, { method: "POST" })
      const body = (await res.json().catch(() => ({}))) as {
        error?: string
        emailSent?: boolean
        warning?: string
        sentTo?: string
        checkoutUrl?: string
        reused?: boolean
        alreadyPaid?: boolean
      }
      if (!res.ok && !body.checkoutUrl) {
        throw new Error(body.error || "Impossible d'ouvrir le paiement carte.")
      }
      if (body.emailSent === false) {
        setToast({
          message: body.checkoutUrl
            ? `Email non envoyé. Lien carte : ${body.checkoutUrl}`
            : body.warning || "Email non envoyé.",
          type: "warning",
        })
        await reloadDashboard()
        return
      }
      setToast({
        message: describeCardRelance(body),
        type: "success",
      })
      await reloadDashboard()
    } catch (e) {
      setToast({
        message: e instanceof Error ? e.message : "Erreur lors de la relance carte",
        type: "error",
      })
    } finally {
      setSendingAttestationCarteId(null)
    }
  }

  const handleRelanceCarteSepa = async (subscriptionId: string, fallbackEmail?: string | null) => {
    setSendingSepaCarteId(subscriptionId)
    try {
      const res = await fetch(`/api/gestion/sepa/${subscriptionId}/relance-carte`, { method: "POST" })
      const body = (await res.json().catch(() => ({}))) as {
        error?: string
        emailSent?: boolean
        warning?: string
        sentTo?: string
        checkoutUrl?: string
        reused?: boolean
        alreadyPaid?: boolean
      }
      if (!res.ok && !body.checkoutUrl) {
        throw new Error(body.error || "Impossible d'ouvrir le paiement carte.")
      }
      if (body.emailSent === false) {
        setToast({
          message: body.checkoutUrl
            ? `Email non envoyé. Lien carte : ${body.checkoutUrl}`
            : body.warning || "Email non envoyé.",
          type: "warning",
        })
        await reloadDashboard()
        return
      }
      setToast({
        message: describeCardRelance({ ...body, fallbackEmail }),
        type: "success",
      })
      await reloadDashboard()
    } catch (e) {
      setToast({
        message: e instanceof Error ? e.message : "Erreur lors de la relance carte",
        type: "error",
      })
    } finally {
      setSendingSepaCarteId(null)
    }
  }

  const handleStatusChange = async (docId: string, newStatus: "valide" | "suspendu" | "resilie", motif?: string) => {
    try {
      const res = await fetch(`/api/gestion/documents/${docId}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: newStatus, motif: motif || undefined }),
      })
      const body = await readResponseJson<{ error?: string; warning?: string; emailSent?: boolean }>(res)
      if (!res.ok) throw new Error(body.error || "Erreur lors de la mise à jour")
      if (data) {
        setData({
          ...data,
          documents: data.documents.map((d) =>
            d.id === docId ? { ...d, status: newStatus } : d
          ),
        })
      }
      setResiliationModal(null)
      setToast({
        message:
          body.warning ||
          (newStatus === "resilie"
            ? "Résiliation enregistrée. Email envoyé au client."
            : "Statut mis à jour"),
        type: body.emailSent === false ? "warning" : "success",
      })
    } catch (error) {
      const dashRes = await fetch("/api/gestion/dashboard")
      if (dashRes.ok) setData(await readResponseJson<DashboardData>(dashRes))
      setToast({
        message: error instanceof Error ? error.message : "Erreur lors de la mise à jour",
        type: "error",
      })
    }
  }


  const handleCreateDevisDecennale = async (e: React.FormEvent) => {
    e.preventDefault()
    setDevisDecSubmitting(true)
    try {
      const selectedUser = data?.users.find((u) => u.id === devisDecForm.userId)
      if (!selectedUser) {
        throw new Error("Choisissez un client")
      }
      const activites = devisDecForm.activites.filter(Boolean)
      if (!devisDecForm.representantLegal.trim()) {
        throw new Error("Représentant légal obligatoire (pour la signature électronique ensuite)")
      }
      if (!activites.length) {
        throw new Error("Ajoutez au moins une activité depuis la liste (comme sur le tarificateur /devis)")
      }
      const pa = Number(devisDecForm.primeAnnuelle)
      if (!Number.isFinite(pa) || pa <= 0) {
        throw new Error("Prime annuelle invalide")
      }
      const res = await fetch("/api/gestion/documents/create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userId: devisDecForm.userId,
          type: "devis",
          data: {
            raisonSociale: selectedUser.raisonSociale || "",
            siret: selectedUser.siret || "",
            email: selectedUser.email,
            activites,
            chiffreAffaires: Number(devisDecForm.chiffreAffaires) || 0,
            primeAnnuelle: pa,
            franchise:
              devisDecForm.franchise.trim() !== ""
                ? Number(devisDecForm.franchise)
                : FRANCHISE_DECENNALE_EUR,
            plafond: Number(devisDecForm.plafond) || PLAFOND_DECENNALE_MINIMUM_EUR,
            representantLegal: devisDecForm.representantLegal.trim(),
            civilite: devisDecForm.civilite.trim() || "M",
            jamaisAssure: devisDecForm.jamaisAssure,
            reprisePasse: devisDecForm.reprisePasse,
            dateCreationSociete: devisDecForm.dateCreationSociete.trim() || undefined,
            dateCreation: new Date().toLocaleDateString("fr-FR"),
          },
        }),
      })
      const result = await readResponseJson<{ error?: string; numero?: string; id?: string }>(res)
      if (!res.ok) throw new Error(result.error || "Erreur")
      setToast({
        message: `Devis décennale ${result.numero} créé. Ouvrez la fiche document pour envoyer le lien de signature.`,
        type: "success",
      })
      setDevisDecForm({
        userId: "",
        activites: [],
        chiffreAffaires: "",
        primeAnnuelle: "",
        franchise: "",
        plafond: String(PLAFOND_DECENNALE_MINIMUM_EUR),
        representantLegal: "",
        civilite: "M",
        jamaisAssure: false,
        reprisePasse: false,
        dateCreationSociete: "",
      })
      setDevisDecActivitePick("")
      setDevisDecUserFilter("")
      const dashRes = await fetch("/api/gestion/dashboard")
      if (dashRes.ok) setData(await readResponseJson<DashboardData>(dashRes))
    } catch (err) {
      setToast({
        message: err instanceof Error ? err.message : "Erreur création devis décennale",
        type: "error",
      })
    } finally {
      setDevisDecSubmitting(false)
    }
  }

  const handleCreateDevisDo = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!devisDoForm.userId.trim()) {
      setToast({ message: "Choisissez une fiche client avant de créer le contrat DO.", type: "error" })
      return
    }
    const adresseOperation = devisDoForm.adresseOperation.trim()
    if (!adresseOperation) {
      setToast({ message: "Adresse de l'opération requise pour créer un contrat DO.", type: "error" })
      return
    }
    setDevisDoSubmitting(true)
    try {
      const res = await fetch("/api/gestion/contracts/do/create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userId: devisDoForm.userId,
          leadId: devisDoForm.leadId || undefined,
          primeAnnuelle: Number(devisDoForm.primeAnnuelle),
          coutConstruction: Number(devisDoForm.coutConstruction) || undefined,
          telephone: devisDoForm.telephone || undefined,
          adresseOperation,
          typeConstruction: devisDoForm.typeConstruction || undefined,
          destination: devisDoForm.destination || undefined,
          closCouvert: devisDoForm.closCouvert || undefined,
          lotsCouverts: devisDoForm.lotsCouverts,
          fraisGestion: Number(devisDoForm.fraisGestion) || undefined,
          fraisCourtage: Number(devisDoForm.fraisCourtage) || undefined,
          operationLines: devisDoForm.operationLines,
        }),
      })
      const result = await readResponseJson<{
        error?: string
        reused?: boolean
        contract?: { contractNumber: string; status: string }
        emailSent?: boolean | null
      }>(res)
      if (!res.ok) throw new Error(result.error || "Erreur")
      if (result.reused) {
        setToast({
          message: `Le devis DO ${result.contract?.contractNumber ?? ""} existe déjà pour ce chantier.`,
          type: "warning",
        })
        const dashRes = await fetch("/api/gestion/dashboard")
        if (dashRes.ok) setData(await readResponseJson<DashboardData>(dashRes))
        return
      }
      setToast({
        message: `Contrat DO ${result.contract?.contractNumber ?? ""} créé (${result.contract?.status ?? "statut inconnu"}). Devis + CP disponibles dans l’espace client.${result.emailSent === false ? " Email client non envoyé." : ""}`,
        type: "success",
      })
      setDevisDoForm({ leadId: "", userId: "", primeAnnuelle: "", coutConstruction: "", telephone: "", adresseOperation: "", typeConstruction: "", destination: "", closCouvert: "", lotsCouverts: [], fraisGestion: "", fraisCourtage: "", operationLines: [] })
      const dashRes = await fetch("/api/gestion/dashboard")
      if (dashRes.ok) setData(await readResponseJson<DashboardData>(dashRes))
    } catch (err) {
      setToast({ message: err instanceof Error ? err.message : "Erreur création devis DO", type: "error" })
    } finally {
      setDevisDoSubmitting(false)
    }
  }

  const handleCreateAvenant = async (e: React.FormEvent) => {
    e.preventDefault()
    setAvenantSubmitting(true)
    try {
      const modifications: Record<string, unknown> = {}
      if (avenantForm.chiffreAffaires) modifications.chiffreAffaires = Number(avenantForm.chiffreAffaires)
      if (avenantForm.primeAnnuelle) modifications.primeAnnuelle = Number(avenantForm.primeAnnuelle)
      if (avenantForm.activites) modifications.activites = avenantForm.activites.split(",").map((a) => a.trim()).filter(Boolean)

      const res = await fetch("/api/gestion/avenants", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userId: avenantForm.userId,
          contractNumero: avenantForm.contractNumero,
          modifications,
          motif: avenantForm.motif || undefined,
        }),
      })
      const result = await readResponseJson<{ error?: string; numero?: string }>(res)
      if (!res.ok) throw new Error(result.error || "Erreur")
      setToast({ message: `Avenant ${result.numero} créé`, type: "success" })
      setAvenantForm({ userId: "", contractNumero: "", chiffreAffaires: "", primeAnnuelle: "", activites: "", motif: "" })
      const dashRes = await fetch("/api/gestion/dashboard")
      if (dashRes.ok) setData(await readResponseJson<DashboardData>(dashRes))
    } catch (err) {
      setToast({ message: err instanceof Error ? err.message : "Erreur création avenant", type: "error" })
    } finally {
      setAvenantSubmitting(false)
    }
  }

  if (status !== "authenticated") {
    return (
      <main className="gestion-app min-h-screen bg-[#1a1a1a] flex items-center justify-center">
        <p className="text-gray-200">Chargement...</p>
      </main>
    )
  }

  if (!error && !data && loading) {
    return (
      <main className="gestion-app min-h-screen bg-[#1a1a1a] text-gray-200">
        <header className="border-b border-gray-700 px-6 py-4">
          <div className="max-w-7xl mx-auto">
            <div className="flex flex-wrap items-center gap-4">
              <h1 className="text-xl font-semibold text-white">Gestion CRM</h1>
              <Link href="/gestion/publicite" className="text-sm text-[#93c5fd] hover:underline">
                Publicité
              </Link>
            </div>
          </div>
        </header>
        <div className="max-w-7xl mx-auto px-6 py-8 space-y-6">
          <ClientQuickSearch
            label="Recherche fiche client"
            placeholder="Nom, email ou SIRET"
            helperText="Ouvre une fiche, une demande de devis, ou le contrat dommage ouvrage pour valider le paiement."
            query={ficheSearchQuery}
            onQueryChange={setFicheSearchQuery}
          />
          <p className="text-gray-300" role="status">
            Chargement du travail du jour…
          </p>
        </div>
      </main>
    )
  }

  if (error) {
    return (
      <main className="gestion-app min-h-screen bg-[#1a1a1a] flex items-center justify-center">
        <div className="text-center max-w-md px-4">
          <p className="text-red-400 mb-4">{error}</p>
          <div className="flex flex-wrap gap-4 justify-center">
            <button
              type="button"
              className="text-[#2563eb] hover:underline"
              onClick={() => {
                setDashboardLoadKey((k) => k + 1)
              }}
            >
              Réessayer
            </button>
            <Link href="/" className="text-gray-400 hover:underline">
              Retour
            </Link>
          </div>
        </div>
      </main>
    )
  }

  if (!data) return null

  return (
    <main className="gestion-app min-h-screen bg-[#1a1a1a] text-gray-200">
      <header className="border-b border-gray-700 px-6 py-4">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-4">
            <h1 className="text-xl font-semibold text-white">Gestion CRM</h1>
            <Link href="/gestion/publicite" className="text-sm text-[#93c5fd] hover:underline">
              Publicité
            </Link>
          </div>
          <div className="flex flex-wrap gap-2" role="toolbar" aria-label="Exports du tableau de bord">
            <button
              type="button"
              onClick={() => {
                if (!data) return
                const csv = [
                  ["Type", "Client", "Montant", "Statut", "Date"].join(";"),
                  ...data.payments.map((p) =>
                    ["Paiement", p.user.raisonSociale || p.user.email, p.amount, p.status, new Date(p.paidAt || p.createdAt).toLocaleDateString("fr-FR")].join(";")
                  ),
                ].join("\n")
                const blob = new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" })
                const url = URL.createObjectURL(blob)
                const a = document.createElement("a")
                a.href = url
                a.download = `export-paiements-${new Date().toISOString().slice(0, 10)}.csv`
                a.click()
                URL.revokeObjectURL(url)
              }}
              className="rounded-lg border border-gray-600 px-3 py-1.5 text-sm text-gray-200 hover:border-gray-400 hover:text-white"
            >
              Export paiements
            </button>
            <button
              type="button"
              onClick={() => {
                if (!data) return
                const csv = [
                  ["Raison sociale", "Email", "SIRET", "Inscription"].join(";"),
                  ...data.users.map((u) =>
                    [
                      u.raisonSociale ?? "",
                      u.email,
                      u.siret ?? "",
                      new Date(u.createdAt).toLocaleDateString("fr-FR"),
                    ].join(";")
                  ),
                ].join("\n")
                const blob = new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" })
                const url = URL.createObjectURL(blob)
                const a = document.createElement("a")
                a.href = url
                a.download = `export-clients-${new Date().toISOString().slice(0, 10)}.csv`
                a.click()
                URL.revokeObjectURL(url)
              }}
              className="rounded-lg border border-gray-600 px-3 py-1.5 text-sm text-gray-200 hover:border-gray-400 hover:text-white"
            >
              Export clients
            </button>
            {data.devisDoLeads && data.devisDoLeads.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  if (!data?.devisDoLeads) return
                  const csv = [
                    ["Société", "Email", "Coût construction (€)", "Date"].join(";"),
                    ...data.devisDoLeads.map((d) =>
                      [
                        d.raisonSociale ?? readDoLeadCompanyName(d.data) ?? "",
                        d.email,
                        d.coutTotal ?? "",
                        new Date(d.createdAt).toLocaleDateString("fr-FR"),
                      ].join(";")
                    ),
                  ].join("\n")
                  const blob = new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" })
                  const url = URL.createObjectURL(blob)
                  const a = document.createElement("a")
                  a.href = url
                  a.download = `export-devis-do-${new Date().toISOString().slice(0, 10)}.csv`
                  a.click()
                  URL.revokeObjectURL(url)
                }}
                className="rounded-lg border border-gray-600 px-3 py-1.5 text-sm text-gray-200 hover:border-gray-400 hover:text-white"
              >
                Export devis DO
              </button>
            )}
            {data.devisRcFabriquantLeads && data.devisRcFabriquantLeads.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  if (!data?.devisRcFabriquantLeads?.length) return
                  const csv = [
                    [
                      "Email",
                      "Raison sociale",
                      "Téléphone",
                      "Activité",
                      "Statut",
                      "Notes internes",
                      "Prime proposée",
                      "Proposition envoyée le",
                      "Date demande",
                    ].join(";"),
                    ...data.devisRcFabriquantLeads.map((d) => {
                      let rs = ""
                      let tel = ""
                      let act = ""
                      try {
                        const j = JSON.parse(d.data || "{}") as {
                          raisonSociale?: string
                          telephone?: string
                          activiteFabrication?: string
                        }
                        rs = j.raisonSociale ?? ""
                        tel = j.telephone ?? ""
                        act = (j.activiteFabrication ?? "").replace(/\r?\n/g, " ").slice(0, 500)
                      } catch {
                        /* ignore */
                      }
                      const st = RC_FABRIQUANT_LEAD_STATUT_LABELS[normalizeRcFabriquantLeadStatut(d.statut)]
                      const notes = (d.notesInternes ?? "").replace(/\r?\n/g, " ").replace(/;/g, ",").slice(0, 2000)
                      const prime =
                        d.primeProposee != null && d.primeProposee > 0
                          ? String(d.primeProposee).replace(".", ",")
                          : ""
                      const propAt = d.propositionEnvoyeeAt
                        ? new Date(d.propositionEnvoyeeAt).toLocaleString("fr-FR")
                        : ""
                      return [
                        d.email,
                        rs,
                        tel,
                        act,
                        st,
                        notes,
                        prime,
                        propAt,
                        new Date(d.createdAt).toLocaleDateString("fr-FR"),
                      ].join(";")
                    }),
                  ].join("\n")
                  const blob = new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" })
                  const url = URL.createObjectURL(blob)
                  const a = document.createElement("a")
                  a.href = url
                  a.download = `export-devis-rc-fabriquant-${new Date().toISOString().slice(0, 10)}.csv`
                  a.click()
                  URL.revokeObjectURL(url)
                }}
                className="rounded-lg border border-gray-600 px-3 py-1.5 text-sm text-gray-200 hover:border-gray-400 hover:text-white"
              >
                Export RC Fabriquant
              </button>
            )}
            {(data.devisLeads?.length ?? 0) > 0 && (
              <button
                type="button"
                onClick={() => {
                  if (!data?.devisLeads?.length) return
                  const csv = [
                    ["Email", "Raison sociale", "SIRET", "Prime annuelle (€)", "Date"].join(";"),
                    ...data.devisLeads.map((d) =>
                      [
                        d.email,
                        d.raisonSociale ?? "",
                        d.siret ?? "",
                        d.primeAnnuelle != null ? String(d.primeAnnuelle) : "",
                        new Date(d.createdAt).toLocaleDateString("fr-FR"),
                      ].join(";")
                    ),
                  ].join("\n")
                  const blob = new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" })
                  const url = URL.createObjectURL(blob)
                  const a = document.createElement("a")
                  a.href = url
                  a.download = `export-leads-devis-decennale-${new Date().toISOString().slice(0, 10)}.csv`
                  a.click()
                  URL.revokeObjectURL(url)
                }}
                className="rounded-lg border border-gray-600 px-3 py-1.5 text-sm text-gray-200 hover:border-gray-400 hover:text-white"
              >
                Export leads décennale
              </button>
            )}
            <Link href="/admin" className="text-sm text-amber-200/90 hover:text-amber-100">
              Admin contrats →
            </Link>
            <Link href="/" className="text-sm text-gray-200 hover:text-white">← Retour site</Link>
          </div>
        </div>
      </header>

      <div className="max-w-7xl mx-auto px-6 py-8 space-y-10">
        {data && (
          <>
            <div id="recherche-gestion" className="grid scroll-mt-24 gap-3 xl:grid-cols-[minmax(0,1fr)_24rem] xl:items-start">
              <div className="flex flex-col sm:flex-row gap-3 justify-between items-start sm:items-center">
                <div className="flex flex-col sm:flex-row gap-2 w-full sm:w-auto">
                  <input
                    type="search"
                    placeholder="Rechercher (email, raison sociale, SIRET, n° contrat, signature, RC Fabriquant, devis DO)..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="bg-[#252525] border border-gray-600 rounded-lg px-4 py-2 text-white placeholder-gray-500 w-full sm:w-[29rem]"
                  />
                  {searchQuery.trim() ? (
                    <button
                      type="button"
                      onClick={() => setSearchQuery("")}
                      className="text-xs sm:text-sm px-3 py-2 rounded-lg border border-gray-600 text-gray-200 hover:border-gray-500"
                    >
                      Effacer
                    </button>
                  ) : null}
                </div>
                <button
                  type="button"
                  onClick={() => setDashboardLoadKey((k) => k + 1)}
                  className="text-xs sm:text-sm px-3 py-2 rounded-lg border border-[#2563eb]/70 text-[#93c5fd] hover:bg-[#2563eb]/20"
                >
                  Rafraîchir les données
                </button>
              </div>
              <ClientQuickSearch
                label="Recherche fiche client"
                placeholder="Nom, email ou SIRET"
                helperText="Ouvre une fiche, une demande de devis, ou le contrat dommage ouvrage pour valider le paiement."
                query={ficheSearchQuery}
                onQueryChange={setFicheSearchQuery}
              />
            </div>
            <nav
              className="flex flex-wrap gap-2 items-center rounded-xl border border-gray-700 bg-[#222] px-4 py-3"
              aria-label="Accès rapide sections gestion"
            >
              <span className="text-xs text-gray-500 w-full sm:w-auto sm:mr-1">Accès rapide</span>
              <button
                type="button"
                aria-pressed={outilsOuverts}
                onClick={() => {
                  if (outilsOuverts) revenirAuTravail()
                  else ouvrirOutil("devis-pdf-personnalise")
                }}
                className="text-xs sm:text-sm px-2.5 py-1 rounded-md bg-[#2563eb] text-white border border-[#1d4ed8] hover:bg-[#1d4ed8]"
              >
                {outilsOuverts ? "Revenir au travail du jour" : "Graphiques et créations"}
              </button>
              <Link
                href="/gestion/crm"
                className="text-xs sm:text-sm px-2.5 py-1 rounded-md bg-sky-950 text-sky-100 border border-sky-600 hover:bg-sky-900"
              >
                CRM par produit
              </Link>
              <Link
                href="/gestion/publicite"
                className="text-xs sm:text-sm px-2.5 py-1 rounded-md bg-[#222] text-gray-200 border border-gray-600 hover:bg-[#333]"
              >
                Publicité
              </Link>
              <Link
                href="/gestion/renouvellements-attestations"
                className="text-xs sm:text-sm px-2.5 py-1 rounded-md bg-[#222] text-gray-200 border border-gray-600 hover:bg-[#333]"
              >
                Renouvellement annuel des attestations
              </Link>
              <Link
                href="/gestion/controle-technique"
                className="text-xs sm:text-sm px-2.5 py-1 rounded-md bg-[#222] text-gray-200 border border-gray-600 hover:bg-[#333]"
              >
                Contrôle technique
              </Link>
              {data.paymentReview ? (
                <a
                  href="#paiements-a-verifier"
                  className="text-xs sm:text-sm px-2.5 py-1 rounded-md bg-[#4a2c08] text-amber-100 border border-amber-700/70 hover:bg-[#5c3710]"
                >
                  Paiements à vérifier{data.paymentReview.count > 0 ? ` (${data.paymentReview.count})` : ""}
                </a>
              ) : null}
              {data.dashboardActionsSummary ? (
                <a
                  href="#actions-du-jour"
                  className="text-xs sm:text-sm px-2.5 py-1 rounded-md bg-[#4a2c08] text-amber-100 border border-amber-700/70 hover:bg-[#5c3710]"
                >
                  Actions du jour
                </a>
              ) : null}
              {lateInvoices.length > 0 && (
                <a
                  href="#factures-en-retard"
                  onClick={onListAnchor("factures-en-retard")}
                  className="text-xs sm:text-sm px-2.5 py-1 rounded-md bg-[#4a2c08] text-amber-100 border border-amber-700/70 hover:bg-[#5c3710]"
                >
                  Factures en retard
                </a>
              )}
              {newDevisInbox.length > 0 && (
                <a
                  href="#nouvelles-demandes"
                  onClick={onListAnchor("nouvelles-demandes")}
                  className="text-xs sm:text-sm px-2.5 py-1 rounded-md bg-[#2d2d2d] text-gray-200 border border-gray-600 hover:bg-[#383838] hover:text-white"
                >
                  Nouvelles demandes
                </a>
              )}
              <a
                href="#clients"
                onClick={onListAnchor("clients")}
                className="text-xs sm:text-sm px-2.5 py-1 rounded-md bg-[#2d2d2d] text-gray-200 border border-gray-600 hover:bg-[#383838] hover:text-white"
              >
                Clients
              </a>
              <a
                href="#signatures-attente"
                onClick={onListAnchor("signatures-attente")}
                className="text-xs sm:text-sm px-2.5 py-1 rounded-md bg-[#2d2d2d] text-gray-200 border border-gray-600 hover:bg-[#383838] hover:text-white"
              >
                Signatures
              </a>
              {(data.devisDoLeads?.length ?? 0) > 0 && (
                <a
                  href={`#${DO_DEVIS_LEADS_SECTION_ID}`}
                  onClick={onListAnchor(DO_DEVIS_LEADS_SECTION_ID)}
                  className="text-xs sm:text-sm px-2.5 py-1 rounded-md bg-[#2d2d2d] text-gray-200 border border-gray-600 hover:bg-[#383838] hover:text-white"
                >
                  Demandes DO
                </a>
              )}
              <a
                href="#paiements"
                onClick={onListAnchor("paiements")}
                className="text-xs sm:text-sm px-2.5 py-1 rounded-md bg-[#2d2d2d] text-gray-200 border border-gray-600 hover:bg-[#383838] hover:text-white"
              >
                Paiements
              </a>
              <a
                href="#attestations"
                onClick={onListAnchor("attestations")}
                className="text-xs sm:text-sm px-2.5 py-1 rounded-md bg-[#2d2d2d] text-gray-200 border border-gray-600 hover:bg-[#383838] hover:text-white"
              >
                Attestations
              </a>
              {issuedQuotes.length > 0 && (
                <a
                  href="#devis-emis"
                  onClick={onListAnchor("devis-emis")}
                  className="text-xs sm:text-sm px-2.5 py-1 rounded-md bg-[#2d2d2d] text-gray-200 border border-gray-600 hover:bg-[#383838] hover:text-white"
                >
                  Devis émis
                </a>
              )}
              <a
                href="#contrats"
                onClick={onListAnchor("contrats")}
                className="text-xs sm:text-sm px-2.5 py-1 rounded-md bg-[#2d2d2d] text-gray-200 border border-gray-600 hover:bg-[#383838] hover:text-white"
              >
                Contrats
              </a>
              <Link
                href="/gestion/rectification"
                className="text-xs sm:text-sm px-2.5 py-1 rounded-md bg-[#1f2937] text-cyan-100 border border-cyan-700/70 hover:bg-[#273547]"
              >
                Rectification des dossiers
              </Link>
              <Link
                href="/gestion/anomalies"
                className="text-xs sm:text-sm px-2.5 py-1 rounded-md bg-amber-950 text-amber-100 border border-amber-700 hover:bg-amber-900"
              >
                Anomalies et régularisations
              </Link>
              {(data.devisLeads?.length ?? 0) > 0 && (
                <a
                  href="#leads-decennale"
                  onClick={onListAnchor("leads-decennale")}
                  className="text-xs sm:text-sm px-2.5 py-1 rounded-md bg-[#2d2d2d] text-gray-200 border border-gray-600 hover:bg-[#383838] hover:text-white"
                >
                  Leads déc.
                </a>
              )}
              {(data.devisDrafts?.length ?? 0) > 0 && (
                <a
                  href="#brouillons-devis"
                  onClick={onListAnchor("brouillons-devis")}
                  className="text-xs sm:text-sm px-2.5 py-1 rounded-md bg-[#2d2d2d] text-gray-200 border border-gray-600 hover:bg-[#383838] hover:text-white"
                >
                  Brouillons
                </a>
              )}
              {data.devisEtudeLeads && data.devisEtudeLeads.length > 0 && (
                <a
                  href="#etudes-do"
                  onClick={onListAnchor("etudes-do")}
                  className="text-xs sm:text-sm px-2.5 py-1 rounded-md bg-[#2d2d2d] text-gray-200 border border-gray-600 hover:bg-[#383838] hover:text-white"
                >
                  Études
                </a>
              )}
              {data.devisRcFabriquantLeads && data.devisRcFabriquantLeads.length > 0 && (
                <a
                  href="#rc-fabriquant-leads"
                  onClick={onListAnchor("rc-fabriquant-leads")}
                  className="text-xs sm:text-sm px-2.5 py-1 rounded-md bg-[#2d2d2d] text-gray-200 border border-gray-600 hover:bg-[#383838] hover:text-white"
                >
                  RC Fab
                </a>
              )}
              {data.devisAssuranceTitreLeads && data.devisAssuranceTitreLeads.length > 0 && (
                <a
                  href="#assurance-titre-leads"
                  onClick={onListAnchor("assurance-titre-leads")}
                  className="text-xs sm:text-sm px-2.5 py-1 rounded-md bg-[#2d2d2d] text-gray-200 border border-gray-600 hover:bg-[#383838] hover:text-white"
                >
                  Assurance titre
                </a>
              )}
              <a
                href="#nouveau-client"
                onClick={(event) => {
                  event.preventDefault()
                  ouvrirOutil("nouveau-client")
                }}
                className="text-xs sm:text-sm px-2.5 py-1 rounded-md bg-[#2d2d2d] text-gray-200 border border-gray-600 hover:bg-[#383838] hover:text-white"
              >
                Nouveau client
              </a>
              <a
                href="#devis-pdf-personnalise"
                onClick={(event) => {
                  event.preventDefault()
                  ouvrirOutil("devis-pdf-personnalise")
                }}
                className="text-xs sm:text-sm px-2.5 py-1 rounded-md bg-[#2d2d2d] text-gray-200 border border-gray-600 hover:bg-[#383838] hover:text-white"
              >
                Devis PDF perso
              </a>
              <a
                href="#stats-gestion"
                onClick={(event) => {
                  event.preventDefault()
                  ouvrirOutil("stats-gestion")
                }}
                className="text-xs sm:text-sm px-2.5 py-1 rounded-md bg-[#2d2d2d] text-gray-200 border border-gray-600 hover:bg-[#383838] hover:text-white"
              >
                Indicateurs
              </a>
              <a
                href="#pilotage-commercial-v2"
                onClick={(event) => {
                  event.preventDefault()
                  ouvrirOutil("pilotage-commercial-v2")
                }}
                className="text-xs sm:text-sm px-2.5 py-1 rounded-md bg-[#0b3b2f] text-emerald-100 border border-emerald-800/80 hover:bg-[#104536]"
              >
                Pilotage commercial V2
              </a>
              <a
                href="#funnel-conversion"
                onClick={(event) => {
                  event.preventDefault()
                  ouvrirOutil("funnel-conversion")
                }}
                className="text-xs sm:text-sm px-2.5 py-1 rounded-md bg-[#123524] text-emerald-100 border border-emerald-700/70 hover:bg-[#17452e]"
              >
                Funnel conversion
              </a>
              <a
                href="#suivi-devis-do"
                onClick={(event) => {
                  event.preventDefault()
                  ouvrirOutil("suivi-devis-do")
                }}
                className="text-xs sm:text-sm px-2.5 py-1 rounded-md bg-[#123524] text-emerald-100 border border-emerald-700/70 hover:bg-[#17452e]"
              >
                Parcours dommages-ouvrage
              </a>
              <a
                href="#comptabilite-v2"
                onClick={(event) => {
                  event.preventDefault()
                  ouvrirOutil("comptabilite-v2")
                }}
                className="text-xs sm:text-sm px-2.5 py-1 rounded-md bg-[#312e81] text-indigo-100 border border-indigo-700/80 hover:bg-[#3730a3]"
              >
                Comptabilité & impayés V2
              </a>
              <a
                href="#devis-decennale-manuel"
                onClick={(event) => {
                  event.preventDefault()
                  ouvrirOutil("devis-decennale-manuel")
                }}
                className="text-xs sm:text-sm px-2.5 py-1 rounded-md bg-[#2d2d2d] text-gray-200 border border-gray-600 hover:bg-[#383838] hover:text-white"
              >
                Devis déc. manuel
              </a>
              <a
                href="#devis-do-manuel"
                onClick={(event) => {
                  event.preventDefault()
                  ouvrirOutil("devis-do-manuel")
                }}
                className="text-xs sm:text-sm px-2.5 py-1 rounded-md bg-[#2d2d2d] text-gray-200 border border-gray-600 hover:bg-[#383838] hover:text-white"
              >
                Devis DO
              </a>
              <a
                href="#rc-fabriquant-contrat"
                onClick={(event) => {
                  event.preventDefault()
                  ouvrirOutil("rc-fabriquant-contrat")
                }}
                className="text-xs sm:text-sm px-2.5 py-1 rounded-md bg-[#2d2d2d] text-gray-200 border border-gray-600 hover:bg-[#383838] hover:text-white"
              >
                Contrat RC
              </a>
              <a
                href="#creer-avenant"
                onClick={(event) => {
                  event.preventDefault()
                  ouvrirOutil("creer-avenant")
                }}
                className="text-xs sm:text-sm px-2.5 py-1 rounded-md bg-[#2d2d2d] text-gray-200 border border-gray-600 hover:bg-[#383838] hover:text-white"
              >
                Avenant
              </a>
            </nav>
            {outilsOuverts ? (
            <>
            <section id="nouveau-client" className="scroll-mt-24 max-w-xl">
              <h2 className="text-lg font-semibold text-white mb-4">Nouveau client</h2>
              <p className="text-sm text-gray-200 mb-4">
                Crée un compte client, pas un administrateur. Le client reçoit un mot de passe temporaire par email,
                puis il est déjà choisi dans les devis décennale, dommage ouvrage et PDF.
              </p>
              <form
                onSubmit={handleCreateClientAccount}
                className="bg-[#252525] rounded-xl p-6 border border-gray-700 space-y-4 mb-10"
              >
                <div>
                  <label htmlFor="nouveau-client-email" className="block text-sm font-medium text-gray-200 mb-1">
                    Email
                  </label>
                  <input
                    id="nouveau-client-email"
                    type="email"
                    required
                    value={newClientForm.email}
                    onChange={(event) => setNewClientForm((current) => ({ ...current, email: event.target.value }))}
                    className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-4 py-2 text-white"
                  />
                </div>
                <div>
                  <label htmlFor="nouveau-client-raison" className="block text-sm font-medium text-gray-200 mb-1">
                    Raison sociale
                  </label>
                  <input
                    id="nouveau-client-raison"
                    required
                    value={newClientForm.raisonSociale}
                    onChange={(event) =>
                      setNewClientForm((current) => ({ ...current, raisonSociale: event.target.value }))
                    }
                    className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-4 py-2 text-white"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="nouveau-client-siret" className="block text-sm font-medium text-gray-200 mb-1">
                      SIRET
                    </label>
                    <input
                      id="nouveau-client-siret"
                      inputMode="numeric"
                      value={newClientForm.siret}
                      onChange={(event) => setNewClientForm((current) => ({ ...current, siret: event.target.value }))}
                      className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-4 py-2 text-white"
                    />
                  </div>
                  <div>
                    <label htmlFor="nouveau-client-telephone" className="block text-sm font-medium text-gray-200 mb-1">
                      Téléphone
                    </label>
                    <input
                      id="nouveau-client-telephone"
                      value={newClientForm.telephone}
                      onChange={(event) =>
                        setNewClientForm((current) => ({ ...current, telephone: event.target.value }))
                      }
                      className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-4 py-2 text-white"
                    />
                  </div>
                </div>
                <div>
                  <label htmlFor="nouveau-client-adresse" className="block text-sm font-medium text-gray-200 mb-1">
                    Adresse
                  </label>
                  <input
                    id="nouveau-client-adresse"
                    value={newClientForm.adresse}
                    onChange={(event) => setNewClientForm((current) => ({ ...current, adresse: event.target.value }))}
                    className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-4 py-2 text-white"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="nouveau-client-cp" className="block text-sm font-medium text-gray-200 mb-1">
                      Code postal
                    </label>
                    <input
                      id="nouveau-client-cp"
                      value={newClientForm.codePostal}
                      onChange={(event) =>
                        setNewClientForm((current) => ({ ...current, codePostal: event.target.value }))
                      }
                      className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-4 py-2 text-white"
                    />
                  </div>
                  <div>
                    <label htmlFor="nouveau-client-ville" className="block text-sm font-medium text-gray-200 mb-1">
                      Ville
                    </label>
                    <input
                      id="nouveau-client-ville"
                      value={newClientForm.ville}
                      onChange={(event) => setNewClientForm((current) => ({ ...current, ville: event.target.value }))}
                      className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-4 py-2 text-white"
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={newClientSubmitting}
                  className="bg-[#2563eb] text-white px-4 py-2.5 rounded-lg font-medium hover:bg-[#1d4ed8] disabled:opacity-50"
                >
                  {newClientSubmitting ? "Création…" : "Créer le compte client"}
                </button>
                {newClientNotice ? (
                  <p role="status" className="text-sm text-gray-200">
                    {newClientNotice}
                  </p>
                ) : null}
              </form>
            </section>
            <section
              id="devis-pdf-personnalise"
              className="bg-[#252525] rounded-xl p-6 border border-gray-700 space-y-4 scroll-mt-24"
            >
              <h2 className="text-lg font-semibold text-white">Devis PDF personnalisé → signature → paiement</h2>
              <p className="text-sm text-gray-400">
                Chargez un PDF de proposition, choisissez le produit et le client, puis déclenchez la signature
                électronique. Après signature, un contrat plateforme est créé et le règlement Mollie s&apos;effectue
                depuis l&apos;espace client.
              </p>
              <p className="text-xs text-amber-200/80 border border-amber-900/40 rounded-lg px-3 py-2 bg-amber-950/20">
                Une seule demande de signature à la fois par client. Si l&apos;envoi est refusé, vérifiez la section{" "}
                <a href="#signatures-attente" onClick={onListAnchor("signatures-attente")} className="text-amber-100 underline hover:no-underline">
                  Signatures en attente
                </a>{" "}
                ou la fiche client avant de renvoyer.
              </p>
              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-2">
                  <label className="text-sm text-gray-300">Filtrer les clients</label>
                  <input
                    type="search"
                    value={customDevisUserFilter}
                    onChange={(e) => setCustomDevisUserFilter(e.target.value)}
                    placeholder="Email, raison sociale, SIRET…"
                    className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-3 py-2 text-white text-sm"
                  />
                  <label className="text-sm text-gray-300">Client destinataire</label>
                  <select
                    value={customDevisUserId}
                    onChange={(e) => setCustomDevisUserId(e.target.value)}
                    className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-3 py-2 text-white text-sm"
                  >
                    <option value="">— Choisir un client —</option>
                    {customDevisUserOptions.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.email}
                        {u.raisonSociale ? ` — ${u.raisonSociale}` : ""}
                      </option>
                    ))}
                  </select>
                  <label className="text-sm text-gray-300">Produit du contrat</label>
                  <select
                    value={customDevisProductType}
                    onChange={(e) => {
                      const next = e.target.value as "rc_fabriquant" | "assurance_titre"
                      setCustomDevisProductType(next)
                      setCustomDevisSourceLeadType(null)
                      setCustomDevisSourceLeadId("")
                      if (next === "assurance_titre") {
                        setCustomDevisLabel("Assurance titre — proposition digitale")
                        setCustomDevisPeriodicity("annuel")
                        setCustomDevisCoverageYears((current) => current || "10")
                      } else {
                        setCustomDevisLabel("RC Fabriquant — proposition")
                      }
                    }}
                    className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-3 py-2 text-white text-sm"
                  >
                    <option value="rc_fabriquant">RC Fabriquant</option>
                    <option value="assurance_titre">Assurance titre</option>
                  </select>
                </div>
                <div className="space-y-2">
                  <label className="text-sm text-gray-300">Fichier PDF</label>
                  <input
                    ref={customDevisPdfInputRef}
                    type="file"
                    accept="application/pdf"
                    onChange={(event) => {
                      const picked = event.target.files?.[0]
                      if (!picked || picked.size <= MAX_LOCAL_SIGNATURE_PDF_BYTES) return
                      event.target.value = ""
                      setToast({ message: signaturePdfTooLargeMessage(), type: "error" })
                    }}
                    className="block w-full text-sm text-gray-300 file:mr-3 file:py-2 file:px-3 file:rounded-lg file:border-0 file:bg-[#2563eb] file:text-white"
                  />
                  <p className="text-xs text-gray-400">
                    Un PDF de 5 Mo passe. Taille maximale : {MAX_LOCAL_SIGNATURE_PDF_BYTES / (1024 * 1024)} Mo.
                    Au-delà, l’envoi est refusé avant la signature.
                  </p>
                  <label className="text-sm text-gray-300">
                    {customDevisProductType === "assurance_titre"
                      ? "Prime TTC totale (€)"
                      : "Prime TTC (€)"}
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={customDevisPrime}
                    onChange={(e) => setCustomDevisPrime(e.target.value)}
                    placeholder={
                      customDevisProductType === "assurance_titre"
                        ? "ex. 4800 (paiement unique)"
                        : "ex. 2400 (annuel TTC)"
                    }
                    className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-3 py-2 text-white text-sm"
                  />
                  <label className="text-sm text-gray-300">
                    {customDevisProductType === "assurance_titre"
                      ? "Prime HT (€) — optionnel"
                      : "Prime annuelle HT (€) — optionnel"}
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={customDevisPrimeHt}
                    onChange={(e) => setCustomDevisPrimeHt(e.target.value)}
                    placeholder="ex. 2000"
                    className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-3 py-2 text-white text-sm"
                  />
                  {customDevisProductType === "assurance_titre" ? (
                    <>
                      <label className="text-sm text-gray-300">Durée initiale de validité (années)</label>
                      <input
                        type="number"
                        min={1}
                        max={30}
                        value={customDevisCoverageYears}
                        onChange={(e) => setCustomDevisCoverageYears(e.target.value)}
                        placeholder="10"
                        className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-3 py-2 text-white text-sm"
                      />
                    </>
                  ) : (
                    <>
                      <label className="text-sm text-gray-300">Échéancier RC Fabriquant</label>
                      <select
                        value={customDevisPeriodicity}
                        onChange={(e) => setCustomDevisPeriodicity(e.target.value)}
                        className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-3 py-2 text-white text-sm"
                      >
                        <option value="mensuel">Mensuel (12 échéances)</option>
                        <option value="trimestriel">Trimestriel (4 échéances)</option>
                        <option value="semestriel">Semestriel (2 échéances)</option>
                        <option value="annuel">Annuel (1 échéance)</option>
                      </select>
                    </>
                  )}
                </div>
              </div>
              <div className="grid gap-4 md:grid-cols-3">
                <div className="space-y-2">
                  <label className="text-sm text-gray-300">Référence devis (optionnel)</label>
                  <input
                    value={customDevisRef}
                    onChange={(e) => setCustomDevisRef(e.target.value)}
                    className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-3 py-2 text-white text-sm"
                  />
                </div>
                <div className="space-y-2">
                  <label className="text-sm text-gray-300">Libellé produit (email)</label>
                  <input
                    value={customDevisLabel}
                    onChange={(e) => setCustomDevisLabel(e.target.value)}
                    className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-3 py-2 text-white text-sm"
                  />
                </div>
                <div className="space-y-2">
                  <label className="text-sm text-gray-300">Après signature (redirection)</label>
                  <input
                    value={customDevisNextPath}
                    onChange={(e) => setCustomDevisNextPath(e.target.value)}
                    placeholder="/espace-client"
                    className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-3 py-2 text-white text-sm"
                  />
                </div>
              </div>
              <button
                type="button"
                disabled={customDevisSending}
                onClick={async () => {
                  const file = customDevisPdfInputRef.current?.files?.[0]
                  if (!customDevisUserId) {
                    setToast({ message: "Choisissez un client pour le devis PDF.", type: "error" })
                    return
                  }
                  if (!file) {
                    setToast({ message: "Sélectionnez un fichier PDF.", type: "error" })
                    return
                  }
                  if (file.size > MAX_LOCAL_SIGNATURE_PDF_BYTES) {
                    setToast({ message: signaturePdfTooLargeMessage(), type: "error" })
                    return
                  }
                  const primeTtcAnnuel = Number(customDevisPrime.replace(",", "."))
                  if (!Number.isFinite(primeTtcAnnuel) || primeTtcAnnuel <= 0) {
                    setToast({ message: "Indiquez une prime annuelle TTC valide (> 0).", type: "error" })
                    return
                  }
                  const primeHtTrim = customDevisPrimeHt.trim()
                  const primeHtAnnuel =
                    primeHtTrim.length > 0 ? Number(primeHtTrim.replace(",", ".")) : undefined
                  if (primeHtAnnuel != null && (!Number.isFinite(primeHtAnnuel) || primeHtAnnuel <= 0)) {
                    setToast({ message: "Prime annuelle HT invalide.", type: "error" })
                    return
                  }
                  const coverageYears =
                    customDevisProductType === "assurance_titre"
                      ? Number(customDevisCoverageYears.replace(",", "."))
                      : null
                  if (
                    customDevisProductType === "assurance_titre" &&
                    (coverageYears == null || !Number.isFinite(coverageYears) || coverageYears <= 0)
                  ) {
                    setToast({ message: "Indiquez une durée de validité initiale en années.", type: "error" })
                    return
                  }
                  setCustomDevisSending(true)
                  try {
                    const fields: Record<string, string> = {
                      userId: customDevisUserId,
                      productType: customDevisProductType,
                      primeTtc: String(primeTtcAnnuel),
                      primeAnnuelleTtc: String(primeTtcAnnuel),
                      periodicite: customDevisPeriodicity,
                    }
                    if (primeHtAnnuel != null) fields.primeAnnuelleHt = String(primeHtAnnuel)
                    if (coverageYears != null && Number.isFinite(coverageYears)) {
                      fields.coverageDurationYears = String(coverageYears)
                    }
                    if (customDevisRef.trim()) fields.devisReference = customDevisRef.trim()
                    if (customDevisLabel.trim()) fields.produitLabel = customDevisLabel.trim()
                    if (customDevisNextPath.trim()) fields.afterSignNextPath = customDevisNextPath.trim()
                    if (customDevisSourceLeadType) fields.sourceLeadType = customDevisSourceLeadType
                    if (customDevisSourceLeadId) fields.sourceLeadId = customDevisSourceLeadId
                    const res = await postCustomDevisPdf(file, fields)
                    const j = (await res.json().catch(() => ({}))) as {
                      error?: string
                      message?: string
                      emailSent?: boolean
                      warning?: string
                    }
                    if (!res.ok) throw new Error(j.error || res.statusText)
                    if (j.emailSent === false) {
                      setToast({ message: j.warning || "Email non envoyé.", type: "warning" })
                      return
                    }
                    setToast({ message: j.message || "Invitation envoyée.", type: "success" })
                    if (customDevisPdfInputRef.current) customDevisPdfInputRef.current.value = ""
                    setCustomDevisSourceLeadType(null)
                    setCustomDevisSourceLeadId("")
                    const dashRes = await fetch("/api/gestion/dashboard")
                    if (dashRes.ok) setData(await readResponseJson<DashboardData>(dashRes))
                  } catch (e) {
                    setToast({
                      message: e instanceof Error ? e.message : "Envoi impossible.",
                      type: "error",
                    })
                  } finally {
                    setCustomDevisSending(false)
                  }
                }}
                className="px-4 py-2 rounded-lg bg-[#2563eb] text-white text-sm font-medium disabled:opacity-50"
              >
                {customDevisSending ? "Envoi…" : "Envoyer l’invitation de signature"}
              </button>
            </section>
            <section id="stats-gestion" className="grid grid-cols-2 md:grid-cols-6 gap-4 scroll-mt-24">
              <div className="bg-[#252525] rounded-xl p-4 border border-gray-700">
                <p className="text-gray-200 text-sm">Clients</p>
                <Link href="#clients" onClick={onListAnchor("clients")} className="text-2xl font-bold text-white hover:text-[#2563eb] block">
                  {filteredUsers.length}
                </Link>
              </div>
              <div className="bg-[#252525] rounded-xl p-4 border border-gray-700">
                <p className="text-gray-200 text-sm">Paiements</p>
                <p className="text-2xl font-bold text-white">{filteredPayments.length}</p>
              </div>
              <div className="bg-[#252525] rounded-xl p-4 border border-gray-700">
                <p className="text-gray-200 text-sm">Paiements pointés en interne</p>
                <p className="text-2xl font-bold text-green-400">{filteredPayments.filter((p) => p.status === "paid").reduce((a, p) => a + p.amount, 0).toLocaleString("fr-FR")} €</p>
              </div>
              <div className="bg-[#252525] rounded-xl p-4 border border-gray-700">
                <p className="text-gray-200 text-sm">Décennale suspendue (impayé)</p>
                <p className="text-2xl font-bold text-red-400">{filterBySearch(data.documents.filter((d) => d.type === "attestation" || d.type === "attestation_nominative"), searchQuery).filter((d) => d.status === "suspendu").length}</p>
              </div>
              <div className="bg-[#252525] rounded-xl p-4 border border-gray-700">
                <p className="text-gray-200 text-sm">Résiliés</p>
                <p className="text-2xl font-bold text-gray-200">{filterBySearch(data.documents.filter((d) => d.type === "attestation" || d.type === "contrat"), searchQuery).filter((d) => d.status === "resilie").length}</p>
              </div>
              <div className="bg-[#252525] rounded-xl p-4 border border-gray-700">
                <p className="text-gray-200 text-sm">Frais avenant en attente</p>
                <p className="text-2xl font-bold text-sky-400">{data.avenantFees?.length ?? 0}</p>
                <p className="text-xs text-gray-200 mt-1">{(data.avenantFees?.reduce((a, f) => a + f.amount, 0) ?? 0).toLocaleString("fr-FR")} € à reporter</p>
              </div>
              {(data.devisEtudeLeads?.length ?? 0) > 0 && (
                <div className="bg-[#252525] rounded-xl p-4 border border-gray-700">
                  <p className="text-gray-200 text-sm">Demandes d&apos;étude</p>
                  <p className="text-2xl font-bold text-[#2563eb]">{data.devisEtudeLeads?.length ?? 0}</p>
                  <p className="text-xs text-gray-200 mt-1">À traiter (remise personnalisée)</p>
                </div>
              )}
              {(data.devisRcFabriquantLeads?.length ?? 0) > 0 && (
                <div className="bg-[#252525] rounded-xl p-4 border border-gray-700">
                  <p className="text-gray-200 text-sm">RC Fabriquant</p>
                  <p className="text-2xl font-bold text-teal-300">{data.devisRcFabriquantLeads?.length ?? 0}</p>
                  <p className="text-xs text-gray-200 mt-1">
                    {(data.devisRcFabriquantLeads ?? []).filter(
                      (l) => normalizeRcFabriquantLeadStatut(l.statut) === "a_traiter"
                    ).length}{" "}
                    à traiter — 50 derniers
                  </p>
                </div>
              )}
              {(data.devisAssuranceTitreLeads?.length ?? 0) > 0 && (
                <div className="bg-[#252525] rounded-xl p-4 border border-violet-700/60">
                  <p className="text-gray-200 text-sm">Assurance titre</p>
                  <Link
                    href="#assurance-titre-leads"
                    onClick={onListAnchor("assurance-titre-leads")}
                    className="text-2xl font-bold text-violet-300 hover:text-violet-200 block"
                  >
                    {data.devisAssuranceTitreLeads?.length ?? 0}
                  </Link>
                  <p className="text-xs text-gray-200 mt-1">
                    {(data.devisAssuranceTitreLeads ?? []).filter(
                      (l) => (l.statut || "").trim().toLowerCase() === "a_traiter"
                    ).length}{" "}
                    à traiter — 50 derniers
                  </p>
                </div>
              )}
              {data.doStats && (
                <>
                  <div className="bg-[#252525] rounded-xl p-4 border border-gray-700">
                    <p className="text-gray-200 text-sm">Attestations DO</p>
                    <p className="text-2xl font-bold text-white">{data.doStats.attestationsCount}</p>
                    <p className="text-xs text-gray-200 mt-1">Clos/couv. {data.doStats.closCouvertCount} — DO complète {data.doStats.doCompletCount}</p>
                  </div>
                  <div className="bg-[#252525] rounded-xl p-4 border border-gray-700">
                    <p className="text-gray-200 text-sm">Primes des attestations DO</p>
                    <p className="text-2xl font-bold text-emerald-400">{data.doStats.primesTotal.toLocaleString("fr-FR")} €</p>
                  </div>
                </>
              )}
              <div className="bg-[#252525] rounded-xl p-4 border border-gray-700">
                <p className="text-gray-200 text-sm">Leads devis décennale</p>
                <p className="text-2xl font-bold text-amber-300">{data.devisLeads?.length ?? 0}</p>
                <p className="text-xs text-gray-200 mt-1">100 derniers</p>
              </div>
              <div className="bg-[#252525] rounded-xl p-4 border border-gray-700">
                <p className="text-gray-200 text-sm">Brouillons devis</p>
                <p className="text-2xl font-bold text-cyan-300">{data.devisDrafts?.length ?? 0}</p>
                <p className="text-xs text-gray-200 mt-1">Liens de reprise</p>
              </div>
              <div className="bg-[#252525] rounded-xl p-4 border border-gray-700">
                <p className="text-gray-200 text-sm">Signatures en attente</p>
                <p className="text-2xl font-bold text-violet-300">{data.pendingSignatures?.length ?? 0}</p>
                <p className="text-xs text-gray-200 mt-1">
                  {(data.pendingSignatures ?? []).some((row) => isDisplayedQuoteExpired(row.createdAt))
                    ? `${(data.pendingSignatures ?? []).filter((row) => isDisplayedQuoteExpired(row.createdAt)).length} expirée(s), sans relance`
                    : "Non finalisées (PDF / sign)"}
                </p>
              </div>
              <div className="bg-[#252525] rounded-xl p-4 border border-amber-900/40">
                <p className="text-gray-200 text-sm">Contrats plateforme</p>
                <Link href="#contrats-plateforme" className="text-2xl font-bold text-amber-200 hover:text-amber-100 block">
                  {data.insuranceContractsCount ?? 0}
                </Link>
                <p className="text-xs text-gray-200 mt-1">Tableau manuel + lien admin</p>
              </div>
            </section>

            <DoQuoteFunnel />

            {data.conversionFunnel && (
              <section
                id="funnel-conversion"
                className="scroll-mt-24 rounded-xl border border-emerald-800/60 bg-[#17251f] p-5"
              >
                <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-semibold text-white">Funnel conversion réel (30 jours)</h2>
                    <p className="text-xs text-emerald-200/90">
                      Événements trackés côté client : devis, souscription, compte, signature, mandat SEPA et paiement.
                    </p>
                  </div>
                  <div className="rounded-lg border border-emerald-700/60 bg-emerald-950/30 px-3 py-2 text-right">
                    <p className="text-[11px] text-emerald-200">Événements</p>
                    <p className="text-xl font-semibold text-white">{data.conversionFunnel.total}</p>
                    {data.conversionFunnel.lastEventAt ? (
                      <p className="text-[11px] text-emerald-200/80">
                        Dernier : {new Date(data.conversionFunnel.lastEventAt).toLocaleString("fr-FR")}
                      </p>
                    ) : null}
                  </div>
                </div>

                <div className="grid gap-3 md:grid-cols-3">
                  {conversionSteps.map((step) => {
                    const rateLabel = step.rate == null ? "—" : `${step.rate.toLocaleString("fr-FR")} %`
                    const width = step.rate == null ? 0 : Math.max(0, Math.min(100, step.rate))
                    return (
                      <div key={step.label} className="rounded-lg border border-gray-700 bg-[#202a25] p-3">
                        <div className="mb-2 flex items-center justify-between gap-3 text-xs text-gray-200">
                          <span className="font-semibold text-white">{step.label}</span>
                          <span>{rateLabel}</span>
                        </div>
                        <p className="text-xs text-gray-300">
                          {step.completed} terminés / {step.started} commencés
                        </p>
                        <div className="mt-2 h-2 rounded-full bg-gray-800">
                          <div className="h-2 rounded-full bg-emerald-400" style={{ width: `${width}%` }} />
                        </div>
                      </div>
                    )
                  })}
                </div>

                <div className="mt-4 grid gap-3 sm:grid-cols-4">
                  {Object.entries(data.conversionFunnel.byProduct).map(([product, count]) => (
                    <div key={product} className="rounded-lg border border-gray-700 bg-[#202a25] px-3 py-2">
                      <p className="text-[11px] text-gray-300">{product}</p>
                      <p className="text-lg font-semibold text-white">{count}</p>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {pilotageV2 && (
              <section
                id="pilotage-commercial-v2"
                className="scroll-mt-24 bg-[#1f2421] rounded-xl p-5 border border-emerald-900/60"
              >
                <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                  <div>
                    <h2 className="text-lg font-semibold text-white">Pilotage commercial V2</h2>
                    <p className="text-xs text-emerald-200/90">
                      Vue funnel + priorités business pour piloter les relances et la conversion.
                    </p>
                  </div>
                  <span className="text-xs px-2 py-1 rounded border border-emerald-700/70 bg-emerald-950/40 text-emerald-200">
                    Mise à jour temps réel
                  </span>
                </div>

                <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-8 gap-3">
                  <div className="rounded-lg border border-gray-700 bg-[#242a27] px-3 py-2">
                    <p className="text-[11px] text-gray-300">Leads entrants</p>
                    <p className="text-xl font-semibold text-white">{pilotageV2.totalLeads}</p>
                  </div>
                  <div className="rounded-lg border border-amber-700/50 bg-amber-950/20 px-3 py-2">
                    <p className="text-[11px] text-amber-200">Leads chauds (24h+)</p>
                    <p className="text-xl font-semibold text-amber-100">{pilotageV2.hotLeads}</p>
                  </div>
                  <div className="rounded-lg border border-gray-700 bg-[#242a27] px-3 py-2">
                    <p className="text-[11px] text-gray-300">Devis émis</p>
                    <p className="text-xl font-semibold text-white">{pilotageV2.devisEmis}</p>
                    {pilotageV2.expiredQuotes > 0 ? (
                      <p className="text-[11px] text-amber-200">{pilotageV2.expiredQuotes} expiré(s)</p>
                    ) : null}
                  </div>
                  <div className="rounded-lg border border-violet-700/50 bg-violet-950/20 px-3 py-2">
                    <p className="text-[11px] text-violet-200">Signatures en attente</p>
                    <p className="text-xl font-semibold text-violet-100">{pilotageV2.pendingSignatures}</p>
                    {pilotageV2.expiredPendingSignatures > 0 ? (
                      <p className="text-[11px] text-amber-200">
                        dont {pilotageV2.expiredPendingSignatures} expirée(s)
                      </p>
                    ) : null}
                  </div>
                  <div className="rounded-lg border border-gray-700 bg-[#242a27] px-3 py-2">
                    <p className="text-[11px] text-gray-300">Contrats signés</p>
                    <p className="text-xl font-semibold text-white">{pilotageV2.signedContracts}</p>
                  </div>
                  <div className="rounded-lg border border-emerald-700/60 bg-emerald-950/20 px-3 py-2">
                    <p className="text-[11px] text-emerald-200">Contrats pointés payés</p>
                    <p className="text-xl font-semibold text-emerald-100">{pilotageV2.paidContracts}</p>
                  </div>
                  <div className="rounded-lg border border-amber-700/50 bg-amber-950/20 px-3 py-2">
                    <p className="text-[11px] text-amber-200">Signé, activation en attente</p>
                    <p className="text-xl font-semibold text-amber-100">{pilotageV2.unpaidSignedContracts}</p>
                  </div>
                  <div className="rounded-lg border border-sky-700/60 bg-sky-950/20 px-3 py-2">
                    <p className="text-[11px] text-sky-200">Paiements pointés en interne</p>
                    <p className="text-xl font-semibold text-sky-100">
                      {pilotageV2.paidRevenue.toLocaleString("fr-FR")} €
                    </p>
                  </div>
                </div>

                <div className="mt-5 grid lg:grid-cols-2 gap-4">
                  <div className="rounded-lg border border-gray-700 bg-[#242a27] p-3">
                    <h3 className="text-sm font-semibold text-white mb-2">Entonnoir conversion</h3>
                    <div className="space-y-3">
                      {pilotageV2.funnel.map((stage) => (
                        <div key={stage.id}>
                          <div className="flex justify-between items-center text-xs text-gray-200 mb-1">
                            <span>{stage.label}</span>
                            <span>
                              {stage.to}/{stage.from} ({stage.rate}%)
                            </span>
                          </div>
                          <div className="h-2 rounded bg-[#161a18] overflow-hidden border border-gray-700">
                            <div
                              className={`h-full ${
                                stage.rate >= 70
                                  ? "bg-emerald-500"
                                  : stage.rate >= 40
                                    ? "bg-amber-400"
                                    : "bg-red-500"
                              }`}
                              style={{ width: `${stage.rate}%` }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="rounded-lg border border-gray-700 bg-[#242a27] p-3">
                    <h3 className="text-sm font-semibold text-white mb-2">Pilotage par ligne business</h3>
                    <div className="space-y-2">
                      {pilotageV2.lineBreakdown.map((line) => (
                        <div
                          key={line.key}
                          className="flex items-center justify-between rounded border border-gray-700 bg-[#1a201d] px-3 py-2"
                        >
                          <span className="text-sm text-gray-100">{line.label}</span>
                          <div className="text-right">
                            <p className="text-sm text-white">{line.leads} lead(s)</p>
                            <p className="text-xs text-amber-200">{line.toHandle} à traiter</p>
                          </div>
                        </div>
                      ))}
                    </div>

                    <div className="mt-3">
                      <h4 className="text-xs font-semibold uppercase tracking-wide text-gray-300 mb-2">
                        Priorités commerciales immédiates
                      </h4>
                      {pilotageV2.topCommercialActions.length === 0 ? (
                        <p className="text-xs text-gray-400">Aucune priorité commerciale critique détectée.</p>
                      ) : (
                        <div className="space-y-1.5">
                          {pilotageV2.topCommercialActions.map((action) => (
                            <a
                              key={action.id}
                              href={action.href}
                              className="block rounded border border-gray-700 bg-[#1a201d] px-2.5 py-2 hover:border-emerald-500/80"
                            >
                              <p className="text-xs text-white">
                                {action.title} <span className="text-gray-400">({action.ageHours}h)</span>
                              </p>
                              <p className="text-[11px] text-gray-300 mt-0.5">{action.description}</p>
                            </a>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </section>
            )}

            {comptabiliteV2 && (
              <section
                id="comptabilite-v2"
                className="scroll-mt-24 bg-[#1f2230] rounded-xl p-5 border border-indigo-800/70"
              >
                <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                  <div>
                    <h2 className="text-lg font-semibold text-white">Suivi interne des paiements et impayés</h2>
                    <p className="text-xs text-indigo-200/90">
                      Indicateurs opérationnels calculés sur la liste chargée. Les tentatives peuvent se rapporter à la même dette.
                      Ces chiffres ne sont ni un rapprochement bancaire ni le chiffre d’affaires du courtier.
                    </p>
                  </div>
                  <span className="text-xs px-2 py-1 rounded border border-indigo-700/70 bg-indigo-950/40 text-indigo-200">
                    Non rapproché
                  </span>
                </div>

                <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-8 gap-3">
                  <div className="rounded-lg border border-indigo-700/40 bg-indigo-950/20 px-3 py-2">
                    <p className="text-[11px] text-indigo-200">Paiements pointés en interne</p>
                    <p className="text-xl font-semibold text-white">
                      {comptabiliteV2.paidAmount.toLocaleString("fr-FR")} €
                    </p>
                  </div>
                  <div className="rounded-lg border border-amber-700/40 bg-amber-950/20 px-3 py-2">
                    <p className="text-[11px] text-amber-200">Reste à encaisser</p>
                    <p className="text-xl font-semibold text-amber-100">
                      {comptabiliteV2.receivableTotal.toLocaleString("fr-FR")} €
                    </p>
                  </div>
                  <div className="rounded-lg border border-emerald-700/40 bg-emerald-950/20 px-3 py-2">
                    <p className="text-[11px] text-emerald-200">Recouvrement (montant)</p>
                    <p className="text-xl font-semibold text-emerald-100">
                      {comptabiliteV2.recouvrementTauxMontant}%
                    </p>
                  </div>
                  <div className="rounded-lg border border-cyan-700/40 bg-cyan-950/20 px-3 py-2">
                    <p className="text-[11px] text-cyan-200">Recouvrement (volume)</p>
                    <p className="text-xl font-semibold text-cyan-100">
                      {comptabiliteV2.recouvrementTauxVolume}%
                    </p>
                  </div>
                  <div className="rounded-lg border border-red-700/40 bg-red-950/20 px-3 py-2">
                    <p className="text-[11px] text-red-200">Impayés 72h+</p>
                    <p className="text-xl font-semibold text-red-100">{comptabiliteV2.impayes72h}</p>
                  </div>
                  <div className="rounded-lg border border-gray-700 bg-[#232637] px-3 py-2">
                    <p className="text-[11px] text-gray-300">SEPA échéances 30j</p>
                    <p className="text-xl font-semibold text-white">{comptabiliteV2.sepaDueIn30Days}</p>
                  </div>
                  <div className="rounded-lg border border-orange-700/40 bg-orange-950/20 px-3 py-2">
                    <p className="text-[11px] text-orange-200">SEPA en retard</p>
                    <p className="text-xl font-semibold text-orange-100">{comptabiliteV2.sepaOverdueCount}</p>
                  </div>
                  <div className="rounded-lg border border-fuchsia-700/40 bg-fuchsia-950/20 px-3 py-2">
                    <p className="text-[11px] text-fuchsia-200">Mandats absents ou en attente</p>
                    <p className="text-xl font-semibold text-fuchsia-100">{comptabiliteV2.sepaMandateMissing}</p>
                  </div>
                </div>

                <div className="mt-5 grid lg:grid-cols-2 gap-4">
                  <div className="rounded-lg border border-gray-700 bg-[#232637] p-3">
                    <h3 className="text-sm font-semibold text-white mb-2">Balance âgée (reste à encaisser)</h3>
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-xs">
                      <div className="rounded border border-gray-700 bg-[#1a1e2b] px-2.5 py-2">
                        <p className="text-gray-300">0-30j</p>
                        <p className="text-white font-semibold">
                          {comptabiliteV2.receivablesByBucket.d0_30.toLocaleString("fr-FR")} €
                        </p>
                      </div>
                      <div className="rounded border border-amber-700/50 bg-amber-950/20 px-2.5 py-2">
                        <p className="text-amber-200">31-60j</p>
                        <p className="text-amber-100 font-semibold">
                          {comptabiliteV2.receivablesByBucket.d31_60.toLocaleString("fr-FR")} €
                        </p>
                      </div>
                      <div className="rounded border border-orange-700/50 bg-orange-950/20 px-2.5 py-2">
                        <p className="text-orange-200">61-90j</p>
                        <p className="text-orange-100 font-semibold">
                          {comptabiliteV2.receivablesByBucket.d61_90.toLocaleString("fr-FR")} €
                        </p>
                      </div>
                      <div className="rounded border border-red-700/50 bg-red-950/20 px-2.5 py-2">
                        <p className="text-red-200">90j+</p>
                        <p className="text-red-100 font-semibold">
                          {comptabiliteV2.receivablesByBucket.d90p.toLocaleString("fr-FR")} €
                        </p>
                      </div>
                    </div>
                    <div className="mt-3 grid md:grid-cols-2 gap-2 text-xs">
                      <div className="rounded border border-gray-700 bg-[#1a1e2b] px-2.5 py-2 text-gray-200">
                        Total à encaisser :{" "}
                        <span className="font-semibold text-white">
                          {comptabiliteV2.totalAEncaisser.toLocaleString("fr-FR")} €
                        </span>
                      </div>
                      <div className="rounded border border-gray-700 bg-[#1a1e2b] px-2.5 py-2 text-gray-200">
                        Délai moyen impayé :{" "}
                        <span className="font-semibold text-white">{comptabiliteV2.delaiMoyenImpayes} jour(s)</span>
                      </div>
                      <div className="rounded border border-gray-700 bg-[#1a1e2b] px-2.5 py-2 text-gray-200">
                        Paiements en attente :{" "}
                        <span className="font-semibold text-sky-200">
                          {comptabiliteV2.pendingAmount.toLocaleString("fr-FR")} €
                        </span>
                      </div>
                      <div className="rounded border border-gray-700 bg-[#1a1e2b] px-2.5 py-2 text-gray-200">
                        Paiements échoués :{" "}
                        <span className="font-semibold text-red-200">
                          {comptabiliteV2.failedAmount.toLocaleString("fr-FR")} €
                        </span>
                      </div>
                    </div>
                    <p className="mt-2 text-[11px] text-indigo-200/90">
                      Relances impayé e-mail disponibles :{" "}
                      <span className="font-semibold text-white">{comptabiliteV2.impayesRelancables}</span>
                    </p>
                  </div>

                  <div className="rounded-lg border border-gray-700 bg-[#232637] p-3">
                    <h3 className="text-sm font-semibold text-white mb-2">Priorités recouvrement</h3>
                    {comptabiliteV2.topImpayes.length === 0 ? (
                      <p className="text-xs text-gray-300">Aucun impayé prioritaire détecté.</p>
                    ) : (
                      <div className="space-y-1.5">
                        {comptabiliteV2.topImpayes.map((row) => (
                          <div
                            key={row.id}
                            className="rounded border border-gray-700 bg-[#1a1e2b] px-2.5 py-2"
                          >
                            <p className="text-xs text-white">
                              {row.contractNumber} · {row.clientLabel}
                            </p>
                            <p className="text-[11px] text-gray-300 mt-0.5">
                              {row.amount.toLocaleString("fr-FR")} € · {row.ageDays}j · {row.status === "failed" || row.status === "expired" || row.status === "canceled" || row.status === "cancelled"
                                ? "Échoué"
                                : row.status === "pending" || row.status === "open" || row.status === "authorized"
                                  ? "En attente"
                                  : row.status === "paid"
                                    ? "Payé"
                                    : row.status}
                            </p>
                            <div className="mt-2 flex flex-wrap gap-1.5">
                              <button
                                type="button"
                                onClick={() => setSearchQuery(row.contractNumber)}
                                className="text-[11px] px-2 py-1 rounded border border-indigo-700/70 text-indigo-100 hover:bg-indigo-900/30"
                              >
                                Filtrer contrat
                              </button>
                              {row.userId ? (
                                <Link
                                  href={`/gestion/clients/${row.userId}`}
                                  className="text-[11px] px-2 py-1 rounded border border-gray-600 text-gray-100 hover:border-indigo-500/80"
                                >
                                  Fiche client
                                </Link>
                              ) : null}
                              {row.impayeDocumentId ? (
                                <button
                                  type="button"
                                  disabled={sendingComptaRelanceId === row.id}
                                  onClick={async () => {
                                    setSendingComptaRelanceId(row.id)
                                    try {
                                      const impayeDocId = row.impayeDocumentId
                                      if (!impayeDocId) return
                                      await handleResendImpayeEmail(impayeDocId)
                                    } finally {
                                      setSendingComptaRelanceId(null)
                                    }
                                  }}
                                  className="text-[11px] px-2 py-1 rounded border border-amber-700/70 text-amber-100 hover:bg-amber-900/30 disabled:opacity-50"
                                >
                                  {sendingComptaRelanceId === row.id ? "Envoi..." : "Relance impayé"}
                                </button>
                              ) : null}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                    <div className="mt-3 border-t border-gray-700 pt-3">
                      <h4 className="text-xs font-semibold uppercase tracking-wide text-gray-300 mb-2">
                        Échéancier SEPA (prochaines échéances)
                      </h4>
                      {comptabiliteV2.recentSepaDueRows.length === 0 ? (
                        <p className="text-xs text-gray-300">
                          Aucun prélèvement programmé. Le bouton Relancer par carte des impayés est sur chaque
                          attestation suspendue, plus bas dans la page.
                        </p>
                      ) : (
                        <div className="space-y-1.5">
                          {comptabiliteV2.recentSepaDueRows.map((row) => (
                            <div
                              key={row.id}
                              className="rounded border border-gray-700 bg-[#1a1e2b] px-2.5 py-2"
                            >
                              <p className="text-xs text-white">{row.clientLabel}</p>
                              <p className="text-[11px] text-gray-300">
                                {new Date(row.date).toLocaleDateString("fr-FR")} · {row.estimatedAmount.toLocaleString("fr-FR")} € ·{" "}
                                {!row.hasDue
                                  ? "échéance non datée"
                                  : row.daysUntil < 0
                                    ? `${Math.abs(row.daysUntil)}j de retard`
                                    : `J-${row.daysUntil}`}
                              </p>
                              <p className="text-[11px] text-gray-400 mt-0.5">
                                Mandat Mollie : {row.mollieMandateId || "pas encore créé"} · {frenchStatusLabel(row.status)}
                                {row.lastError ? ` · ${row.lastError}` : ""}
                              </p>
                              <div className="mt-1.5 flex flex-wrap gap-1.5">
                                {row.userId ? (
                                  <Link
                                    href={`/gestion/clients/${row.userId}`}
                                    className="text-[11px] px-2 py-1 rounded border border-gray-600 text-gray-100 hover:border-indigo-500/80"
                                  >
                                    Fiche client
                                  </Link>
                                ) : null}
                                {row.userEmail ? (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const email = row.userEmail
                                      if (!email) return
                                      setSearchQuery(email)
                                    }}
                                    className="text-[11px] px-2 py-1 rounded border border-indigo-700/70 text-indigo-100 hover:bg-indigo-900/30"
                                  >
                                    Filtrer email
                                  </button>
                                ) : null}
                                <button
                                  type="button"
                                  disabled={sendingSepaCarteId === row.id}
                                  title={
                                    row.userId &&
                                    (data?.payments ?? []).some(
                                      (payment) =>
                                        payment.userId === row.userId &&
                                        pendingCardEcheanceId(payment)?.startsWith("decennale:")
                                    )
                                      ? "Renvoyer le lien carte déjà ouvert"
                                      : "Envoyer un lien de paiement par carte"
                                  }
                                  onClick={() => void handleRelanceCarteSepa(row.id, row.userEmail)}
                                  className="text-[11px] px-2 py-1 rounded border border-emerald-700/70 text-emerald-100 hover:bg-emerald-900/30 disabled:opacity-50"
                                >
                                  {sendingSepaCarteId === row.id
                                    ? "Envoi..."
                                    : row.userId &&
                                        (data?.payments ?? []).some(
                                          (payment) =>
                                            payment.userId === row.userId &&
                                            pendingCardEcheanceId(payment)?.startsWith("decennale:")
                                        )
                                      ? "Renvoyer le lien"
                                      : "Relancer par carte"}
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                      <div className="mt-2 text-[11px] text-gray-300">
                        Échéances 7j : <span className="text-white">{comptabiliteV2.sepaDueIn7Days}</span> · 30j :{" "}
                        <span className="text-white">{comptabiliteV2.sepaDueIn30Days}</span> (
                        {comptabiliteV2.sepaDueAmount30.toLocaleString("fr-FR")} €) · Retard :{" "}
                        <span className="text-orange-200">{comptabiliteV2.sepaOverdueCount}</span> (
                        {comptabiliteV2.sepaOverdueAmount.toLocaleString("fr-FR")} €) · Échecs :{" "}
                        <span className="text-red-200">{comptabiliteV2.sepaFailed}</span>
                      </div>
                    </div>
                    <div className="mt-3 border-t border-gray-700 pt-3">
                      <h4 className="text-xs font-semibold uppercase tracking-wide text-gray-300 mb-2">
                        Échéances à suivre
                      </h4>
                      {(data?.echeancesASuivre ?? []).length === 0 ? (
                        <p className="text-xs text-gray-300">
                          Aucune échéance due sans lien carte ouvert ni prélèvement déjà parti.
                        </p>
                      ) : (
                        <div className="space-y-1.5">
                          {(data?.echeancesASuivre ?? []).map((row) => (
                            <div
                              key={`${row.userId}:${row.echeanceId}`}
                              className="rounded border border-gray-700 bg-[#1a1e2b] px-2.5 py-2"
                            >
                              <p className="text-xs text-white">{row.clientLabel}</p>
                              <p className="text-[11px] text-gray-300">
                                {row.label} · {new Date(row.dueDate).toLocaleDateString("fr-FR")} ·{" "}
                                {row.amount.toLocaleString("fr-FR")} €
                                {row.cardLinkStatus === "expired" ? " · Lien expiré" : ""}
                              </p>
                              <div className="mt-1.5">
                                <Link
                                  href={echeanceFicheHref(row.userId, row.echeanceId)}
                                  className="text-[11px] px-2 py-1 rounded border border-gray-600 text-gray-100 hover:border-indigo-500/80"
                                >
                                  Échéance
                                </Link>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                    <div className="mt-3 border-t border-gray-700 pt-3">
                      <h4 className="text-xs font-semibold uppercase tracking-wide text-gray-300 mb-2">
                        Signatures en attente
                      </h4>
                      {(data?.pendingSignatures ?? []).length === 0 ? (
                        <p className="text-xs text-gray-300">Aucune signature électronique en attente.</p>
                      ) : (
                        <div className="space-y-1.5">
                          {(data?.pendingSignatures ?? []).map((row) => {
                            const hours = row.ageHours ?? 0
                            const age = hours < 24 ? `${hours} h` : `${Math.floor(hours / 24)} j`
                            const flowLabel =
                              row.signatureFlowLabel ||
                              (row.signatureFlow === "do_quote"
                                ? "Dommage ouvrage"
                                : row.signatureFlow === "custom_pdf"
                                  ? "PDF personnalisé"
                                  : "Décennale")
                            return (
                              <div
                                key={row.signatureRequestId}
                                className="rounded border border-gray-700 bg-[#1a1e2b] px-2.5 py-2"
                              >
                                <p className="text-xs text-white">
                                  {row.user?.raisonSociale || row.user?.email || "Client"}
                                </p>
                                <p className="text-[11px] text-gray-300">
                                  {flowLabel} · {row.contractNumero} · depuis {age}
                                  {isDisplayedQuoteExpired(row.createdAt) ? (
                                    <span className="text-amber-200"> · Expirée</span>
                                  ) : null}
                                  {row.remindedAt
                                    ? ` · Relancé le ${new Date(row.remindedAt).toLocaleDateString("fr-FR")}`
                                    : ""}
                                </p>
                                <div className="mt-1.5">
                                  <Link
                                    href={`/gestion/clients/${row.userId}`}
                                    className="text-[11px] px-2 py-1 rounded border border-gray-600 text-gray-100 hover:border-indigo-500/80"
                                  >
                                    Fiche client
                                  </Link>
                                </div>
                              </div>
                            )
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                <div className="mt-4 flex flex-wrap gap-2">
                  <a
                    href="#paiements"
                    onClick={onListAnchor("paiements")}
                    className="text-xs px-2.5 py-1.5 rounded border border-indigo-700/70 text-indigo-100 hover:bg-indigo-900/30"
                  >
                    Ouvrir le suivi paiements
                  </a>
                  <a
                    href="#contrats-plateforme"
                    className="text-xs px-2.5 py-1.5 rounded border border-indigo-700/70 text-indigo-100 hover:bg-indigo-900/30"
                  >
                    Ouvrir les contrats plateforme
                  </a>
                  {data.dashboardActionsSummary && (data.dashboardActionsSummary.total ?? 0) > 0 ? (
                    <a
                      href="#actions-du-jour"
                      className="text-xs px-2.5 py-1.5 rounded border border-amber-700/70 text-amber-100 hover:bg-amber-900/30"
                    >
                      Ouvrir les actions du jour
                    </a>
                  ) : null}
                </div>
              </section>
            )}
            </>
            ) : null}

            {data.paymentReview ? <GestionPaymentReviewPanel review={data.paymentReview} /> : null}

            {data.dashboardActionsSummary ? (
              <section id="actions-du-jour" className="scroll-mt-24 bg-[#252525] rounded-xl p-5 border border-amber-700/60">
                <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                  <h2 className="text-lg font-semibold text-white">Actions du jour (automatique)</h2>
                  <div className="text-xs text-gray-200 flex flex-wrap gap-2">
                    <span className="px-2 py-1 rounded bg-red-900/40 text-red-200 border border-red-700/50">
                      Urgent 72h+ : {data.dashboardActionsSummary.overdue72h}
                    </span>
                    <span className="px-2 py-1 rounded bg-amber-900/40 text-amber-200 border border-amber-700/50">
                      Priorité haute : {data.dashboardActionsSummary.high}
                    </span>
                    <span className="px-2 py-1 rounded bg-blue-900/40 text-blue-200 border border-blue-700/50">
                      Priorité moyenne : {data.dashboardActionsSummary.medium}
                    </span>
                    <span className="px-2 py-1 rounded bg-gray-800 text-gray-200 border border-gray-600">
                      Traitées aujourd&apos;hui : {data.dashboardActionsSummary.dismissedToday ?? 0}
                    </span>
                  </div>
                </div>
                <div className="mb-3 flex flex-wrap items-center gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => setActionsFilter("all")}
                    className={`px-2.5 py-1 rounded border ${
                      actionsFilter === "all"
                        ? "bg-[#2563eb]/30 border-[#2563eb] text-white"
                        : "bg-[#1f1f1f] border-gray-600 text-gray-200 hover:border-gray-500"
                    }`}
                  >
                    Toutes ({data.dashboardActions?.length ?? 0})
                  </button>
                  <button
                    type="button"
                    onClick={() => setActionsFilter("high")}
                    className={`px-2.5 py-1 rounded border ${
                      actionsFilter === "high"
                        ? "bg-red-900/40 border-red-600 text-red-100"
                        : "bg-[#1f1f1f] border-gray-600 text-gray-200 hover:border-gray-500"
                    }`}
                  >
                    Priorité haute
                  </button>
                  <button
                    type="button"
                    onClick={() => setActionsFilter("overdue72h")}
                    className={`px-2.5 py-1 rounded border ${
                      actionsFilter === "overdue72h"
                        ? "bg-amber-900/40 border-amber-600 text-amber-100"
                        : "bg-[#1f1f1f] border-gray-600 text-gray-200 hover:border-gray-500"
                    }`}
                  >
                    72h+ seulement
                  </button>
                  {bulkDdaRemediationCandidates.length > 0 ? (
                    <button
                      type="button"
                      disabled={bulkRemediatingDda}
                      onClick={async () => {
                        setBulkRemediatingDda(true)
                        try {
                          const res = await fetch("/api/gestion/actions-du-jour/remediate", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({
                              items: bulkDdaRemediationCandidates.map((action) => ({
                                actionId: action.id,
                                remediation: action.remediation,
                              })),
                            }),
                          })
                          const j = await readResponseJson<{
                            error?: string
                            summary?: {
                              total: number
                              sent: number
                              alreadySent: number
                              failed: number
                            }
                          }>(res)
                          if (!res.ok) throw new Error(j.error || "Échec de la remédiation DDA en lot.")

                          const s = j.summary
                          if (!s || ![s.total, s.sent, s.alreadySent, s.failed].every((n) => Number.isSafeInteger(n) && n >= 0)
                            || s.total === 0 || s.total !== s.sent + s.alreadySent + s.failed) {
                            setToast({ message: "Le résultat des relances DDA n’a pas été confirmé.", type: "warning" })
                            return
                          }
                          const dashRes = await fetch("/api/gestion/dashboard", { credentials: "include" })
                          if (dashRes.ok) setData(await readResponseJson<DashboardData>(dashRes))

                          setToast({
                            message: `Remédiation DDA en lot : ${s.sent} envoyée(s), ${s.alreadySent} déjà envoyée(s), ${s.failed} en échec.`,
                            type: s.failed > 0 ? "warning" : "success",
                          })
                        } catch (err) {
                          setToast({
                            message: err instanceof Error ? err.message : "Erreur remédiation DDA en lot",
                            type: "error",
                          })
                        } finally {
                          setBulkRemediatingDda(false)
                        }
                      }}
                      className="px-2.5 py-1 rounded border bg-[#2563eb]/20 border-[#2563eb] text-[#bfdbfe] hover:bg-[#2563eb]/30 disabled:opacity-50"
                    >
                      {bulkRemediatingDda
                        ? "Remédiation lot…"
                        : `Remédier tout DDA prioritaire (${bulkDdaRemediationCandidates.length})`}
                    </button>
                  ) : null}
                </div>
                <div className="space-y-2">
                  {filteredDashboardActions.length === 0 ? (
                    <div className="rounded-lg border border-gray-700 bg-[#1f1f1f] px-3 py-2 text-sm text-gray-300">
                      {(data.dashboardActionsSummary?.total ?? 0) === 0
                        ? "Rien à traiter pour le moment."
                        : "Aucune action pour ce filtre."}
                    </div>
                  ) : (
                    filteredDashboardActions.map((a) => (
                    <div
                      key={a.id}
                      className="rounded-lg border border-gray-700 bg-[#1f1f1f] px-3 py-2"
                    >
                      <div className="flex flex-wrap sm:flex-nowrap items-start justify-between gap-3">
                        {a.href.startsWith("/gestion/clients/") ? (
                          <Link
                            href={a.href}
                            className="block min-w-0 flex-1 hover:text-[#2563eb] transition-colors"
                          >
                            <div className="flex flex-wrap items-center gap-2">
                              <span
                                className={`text-[10px] uppercase tracking-wide px-2 py-0.5 rounded ${
                                  a.priority === "high"
                                    ? "bg-red-900/40 text-red-200 border border-red-700/50"
                                    : "bg-amber-900/40 text-amber-200 border border-amber-700/50"
                                }`}
                              >
                                {a.priority === "high" ? "Haute" : "Moyenne"}
                              </span>
                              <span className="text-sm font-medium text-white">{a.title}</span>
                              <span className="text-xs text-gray-400">{a.ageHours}h</span>
                            </div>
                            <p className="text-xs text-gray-300 mt-1">{a.description}</p>
                            <p className="text-[11px] text-[#93c5fd] mt-1">Ouvre la fiche client</p>
                          </Link>
                        ) : (
                          <a
                            href={a.href}
                            onClick={(event) => {
                              if (!a.href.startsWith("#")) return
                              event.preventDefault()
                              const query =
                                typeof a.focusQuery === "string"
                                  ? a.focusQuery
                                  : a.kind === "do_devis_pending"
                                    ? ""
                                    : null
                              if (query !== null) setSearchQuery(query)
                              if (a.href.startsWith("#lead-rc-")) setRcFabFilter("all")
                              setActionListFocus((prev) => ({
                                id: a.href.slice(1),
                                query,
                                n: (prev?.n ?? 0) + 1,
                              }))
                            }}
                            className="block min-w-0 flex-1 hover:text-[#2563eb] transition-colors"
                          >
                            <div className="flex flex-wrap items-center gap-2">
                              <span
                                className={`text-[10px] uppercase tracking-wide px-2 py-0.5 rounded ${
                                  a.priority === "high"
                                    ? "bg-red-900/40 text-red-200 border border-red-700/50"
                                    : "bg-amber-900/40 text-amber-200 border border-amber-700/50"
                                }`}
                              >
                                {a.priority === "high" ? "Haute" : "Moyenne"}
                              </span>
                              <span className="text-sm font-medium text-white">{a.title}</span>
                              <span className="text-xs text-gray-400">{a.ageHours}h</span>
                            </div>
                            <p className="text-xs text-gray-300 mt-1">{a.description}</p>
                          </a>
                        )}
                        <div className="shrink-0 flex flex-col sm:flex-row items-stretch gap-2">
                          {a.kind === "do_devis_pending" && a.leadId &&
                          !data.devisDoLeads?.some((lead) => lead.id === a.leadId && lead.scoped) ? (
                            <button
                              type="button"
                              disabled={creatingLeadAccountId === a.leadId}
                              onClick={() => void handleCreateLeadAccount(a.leadId ?? "", "dommage_ouvrage")}
                              className="text-xs px-2.5 py-1.5 rounded border border-[#2563eb] text-[#93c5fd] hover:bg-[#2563eb]/20 disabled:opacity-50"
                            >
                              {creatingLeadAccountId === a.leadId ? "Création..." : "Créer le compte"}
                            </button>
                          ) : null}
                          {a.remediation?.kind === "dda" ? (
                            <button
                              type="button"
                              disabled={remediatingActionId === a.id}
                              onClick={async () => {
                                setRemediatingActionId(a.id)
                                try {
                                  const res = await fetch("/api/gestion/actions-du-jour/remediate", {
                                    method: "POST",
                                    headers: { "Content-Type": "application/json" },
                                    body: JSON.stringify({
                                      actionId: a.id,
                                      remediation: a.remediation,
                                    }),
                                  })
                                  const j = await readResponseJson<{
                                    error?: string
                                    alreadySent?: boolean
                                    emailSent?: boolean
                                    sent?: boolean
                                    warning?: string
                                  }>(res)
                                  if (!res.ok) throw new Error(j.error || "Impossible d'envoyer la relance DDA.")
                                  if (j.emailSent === false) {
                                    setToast({ message: j.warning || "Email non envoyé.", type: "warning" })
                                    return
                                  }
                                  if (j.alreadySent !== true && j.emailSent !== true && j.sent !== true) {
                                    setToast({ message: "L’envoi de la relance DDA n’a pas été confirmé.", type: "warning" })
                                    return
                                  }

                                  const dashRes = await fetch("/api/gestion/dashboard", { credentials: "include" })
                                  if (dashRes.ok) setData(await readResponseJson<DashboardData>(dashRes))
                                  setToast({
                                    message: j.alreadySent
                                      ? "Relance DDA déjà envoyée aujourd'hui."
                                      : "Relance DDA envoyée automatiquement.",
                                    type: "success",
                                  })
                                } catch (err) {
                                  setToast({
                                    message: err instanceof Error ? err.message : "Erreur lors de la relance DDA",
                                    type: "error",
                                  })
                                } finally {
                                  setRemediatingActionId(null)
                                }
                              }}
                              className="text-xs px-2.5 py-1.5 rounded border border-[#2563eb] text-[#93c5fd] hover:bg-[#2563eb]/20 disabled:opacity-50"
                            >
                              {remediatingActionId === a.id ? "…" : "Remédier auto DDA"}
                            </button>
                          ) : null}
                          <button
                            type="button"
                            disabled={dismissingActionId === a.id}
                            onClick={async () => {
                              setDismissingActionId(a.id)
                              try {
                                const res = await fetch("/api/gestion/actions-du-jour/dismiss", {
                                  method: "POST",
                                  headers: { "Content-Type": "application/json" },
                                  body: JSON.stringify({ actionId: a.id }),
                                })
                                const j = await readResponseJson<{
                                  ok?: boolean
                                  error?: string
                                  dismissed?: boolean
                                  alreadyDismissed?: boolean
                                }>(res)
                                if (!res.ok) throw new Error(j.error || "Impossible de marquer l'action comme traitée.")
                                if (j.ok !== true || (j.dismissed !== true && j.alreadyDismissed !== true)) {
                                  setToast({ message: "L’enregistrement de cette action n’a pas été confirmé.", type: "warning" })
                                  return
                                }

                                try {
                                  const dashRes = await fetch("/api/gestion/dashboard", { credentials: "include" })
                                  if (!dashRes.ok) throw new Error("Tableau indisponible")
                                  setData(await readResponseJson<DashboardData>(dashRes))
                                } catch {
                                  setToast({ message: "Action enregistrée, mais le tableau n’a pas pu être actualisé.", type: "warning" })
                                  return
                                }
                                setToast({ message: "Action marquée comme traitée.", type: "success" })
                              } catch (err) {
                                setToast({
                                  message: err instanceof Error ? err.message : "Erreur lors de la mise à jour",
                                  type: "error",
                                })
                              } finally {
                                setDismissingActionId(null)
                              }
                            }}
                            className="text-xs px-2.5 py-1.5 rounded border border-gray-600 text-gray-100 hover:border-[#2563eb] hover:text-[#60a5fa] disabled:opacity-50"
                          >
                            {dismissingActionId === a.id ? "…" : "Marquer traité"}
                          </button>
                        </div>
                      </div>
                    </div>
                    ))
                  )}
                </div>
              </section>
            ) : null}
          </>
        )}

        {lateInvoices.length > 0 && (
          <section id="factures-en-retard" className="scroll-mt-24">
            <h2 className="text-lg font-semibold text-white mb-2">Factures en retard</h2>
            <p className="text-sm text-gray-200 mb-3">
              {lateInvoices.length === 1
                ? "1 échéance est dépassée et n'est pas payée."
                : `${lateInvoices.length.toLocaleString("fr-FR")} échéances sont dépassées et ne sont pas payées.`}
            </p>
            <DashboardListNote shown={visibleLateInvoices.length} total={filteredLateInvoices.length} subject="factures" />
            <div className="bg-[#252525] rounded-xl overflow-x-auto border border-gray-700 -mx-4 sm:mx-0 px-4 sm:px-0">
              <table className="w-full text-sm min-w-[400px]">
                <thead>
                  <tr className="border-b border-gray-700">
                    <th className="text-left p-3 sm:p-4 font-medium">Client</th>
                    <th className="text-left p-3 sm:p-4 font-medium">Échéance</th>
                    <th className="text-left p-3 sm:p-4 font-medium">Montant</th>
                    <th className="text-left p-3 sm:p-4 font-medium">Date</th>
                    <th className="text-left p-3 sm:p-4 font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredLateInvoices.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="p-4 text-gray-200">Aucune facture pour cette recherche.</td>
                    </tr>
                  ) : (
                    visibleLateInvoices.map((row) => {
                      const due = new Date(row.dueDate)
                      const dueLabel = Number.isNaN(due.getTime()) ? "—" : due.toLocaleDateString("fr-FR")
                      return (
                        <tr key={`${row.userId}:${row.echeanceId}`} className="border-b border-gray-700/50">
                          <td className="p-3 sm:p-4">{row.clientLabel}</td>
                          <td className="p-3 sm:p-4">
                            <span className="text-gray-100">{row.label}</span>
                            {row.cardLinkStatus === "expired" ? (
                              <span className="mt-1 block text-xs text-amber-200">Lien expiré</span>
                            ) : null}
                          </td>
                          <td className="p-3 sm:p-4">{row.amount.toLocaleString("fr-FR")} €</td>
                          <td className="p-3 sm:p-4">
                            <span className="px-2 py-1 rounded text-xs bg-amber-900/50 text-amber-200">En retard</span>
                            <span className="mt-1 block text-gray-200">{dueLabel}</span>
                          </td>
                          <td className="p-3 sm:p-4">
                            <Link
                              href={echeanceFicheHref(row.userId, row.echeanceId)}
                              className="text-[#2563eb] hover:text-[#1d4ed8] text-sm min-h-[44px] inline-flex items-center"
                            >
                              Échéance
                            </Link>
                          </td>
                        </tr>
                      )
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {newDevisInbox.length > 0 && (
          <section id="nouvelles-demandes" className="scroll-mt-24">
            <h2 className="text-lg font-semibold text-white mb-2">Nouvelles demandes</h2>
            <p className="text-sm text-gray-200 mb-3">
              {newDevisInbox.length === 1
                ? "1 demande de devis est à traiter."
                : `${newDevisInbox.length.toLocaleString("fr-FR")} demandes de devis sont à traiter.`}
            </p>
            <DashboardListNote shown={visibleNewDevisInbox.length} total={filteredNewDevisInbox.length} subject="demandes" />
            <div className="bg-[#252525] rounded-xl overflow-x-auto border border-gray-700 -mx-4 sm:mx-0 px-4 sm:px-0">
              <table className="w-full text-sm min-w-[400px]">
                <thead>
                  <tr className="border-b border-gray-700">
                    <th className="text-left p-3 sm:p-4 font-medium">Produit</th>
                    <th className="text-left p-3 sm:p-4 font-medium">Client</th>
                    <th className="text-left p-3 sm:p-4 font-medium">Date</th>
                    <th className="text-left p-3 sm:p-4 font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredNewDevisInbox.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="p-4 text-gray-200">Aucune demande pour cette recherche.</td>
                    </tr>
                  ) : (
                    visibleNewDevisInbox.map((row) => {
                      const created = new Date(row.createdAt)
                      const createdLabel = Number.isNaN(created.getTime()) ? "—" : created.toLocaleDateString("fr-FR")
                      return (
                        <tr key={row.key} className="border-b border-gray-700/50">
                          <td className="p-3 sm:p-4">{row.product}</td>
                          <td className="p-3 sm:p-4">
                            <span className="text-gray-100">{row.clientLabel}</span>
                            {row.clientLabel.trim().toLowerCase() !== row.email.trim().toLowerCase() ? (
                              <span className="mt-1 block text-xs text-gray-400">{row.email}</span>
                            ) : null}
                          </td>
                          <td className="p-3 sm:p-4">{createdLabel}</td>
                          <td className="p-3 sm:p-4">
                            <div className="flex flex-wrap items-center gap-2">
                              <a
                                href={`#${row.listId}`}
                                onClick={(event) => {
                                  event.preventDefault()
                                  const query = row.email.trim()
                                  if (query) setSearchQuery(query)
                                  if (row.listId.startsWith("lead-rc-")) setRcFabFilter("all")
                                  setActionListFocus((prev) => ({
                                    id: row.listId,
                                    query: query || null,
                                    n: (prev?.n ?? 0) + 1,
                                  }))
                                }}
                                className="text-[#2563eb] hover:text-[#1d4ed8] text-sm min-h-[44px] inline-flex items-center"
                              >
                                Voir
                              </a>
                              {row.clientUserId ? (
                                <Link
                                  href={`/gestion/clients/${row.clientUserId}`}
                                  className="text-gray-200 hover:text-white text-sm min-h-[44px] inline-flex items-center"
                                >
                                  Client
                                </Link>
                              ) : null}
                            </div>
                          </td>
                        </tr>
                      )
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {data && Array.isArray(data.insuranceContracts) && (
          <InsuranceContractsGestionBlock
            contracts={resolvedInsuranceContracts}
            searchQuery={searchQuery}
            onRefresh={async () => {
              const dashRes = await fetch("/api/gestion/dashboard")
              if (dashRes.ok) setData(await readResponseJson<DashboardData>(dashRes))
            }}
            setToast={setToast}
          />
        )}

        {data && (
          <DuplicateAccountsPanel
            setToast={setToast}
            onMerged={async () => {
              const dashRes = await fetch("/api/gestion/dashboard")
              if (dashRes.ok) setData(await readResponseJson<DashboardData>(dashRes))
            }}
          />
        )}

        {/* Liste clients - accès fiche détaillée */}
        {data && (
          <section id="clients" className="scroll-mt-24">
            <h2 className="text-lg font-semibold text-white mb-2">Clients</h2>
            <DashboardListNote shown={visibleUsers.length} total={filteredUsers.length} subject="clients" />
            <div className="bg-[#252525] rounded-xl overflow-x-auto border border-gray-700 -mx-4 sm:mx-0 px-4 sm:px-0">
              <table className="w-full text-sm min-w-[400px]">
                <thead>
                  <tr className="border-b border-gray-700">
                    <th className="text-left p-3 sm:p-4 font-medium">Client</th>
                    <th className="text-left p-3 sm:p-4 font-medium">Email</th>
                    <th className="text-left p-3 sm:p-4 font-medium hidden sm:table-cell">SIRET</th>
                    <th className="text-left p-3 sm:p-4 font-medium hidden md:table-cell">DO</th>
                    <th className="text-left p-3 sm:p-4 font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredUsers.length === 0 ? (
                    <tr><td colSpan={5} className="p-4 text-gray-200">Aucun client</td></tr>
                  ) : (
                    visibleUsers.map((u) => (
                      <tr key={u.id} className="border-b border-gray-700/50">
                        <td className="p-3 sm:p-4">{u.raisonSociale || "—"}</td>
                        <td className="p-3 sm:p-4">{u.email}</td>
                        <td className="p-3 sm:p-4 font-mono text-gray-200 hidden sm:table-cell">{u.siret || "—"}</td>
                        <td className="p-3 sm:p-4 hidden md:table-cell">
                          {u.doQuestionnaireInitial || u.doQuestionnaireEtude ? (
                            <span className="flex flex-wrap gap-1">
                              {u.doQuestionnaireInitial ? (
                                <span className="text-[10px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded bg-sky-900/50 text-sky-200 border border-sky-700/50" title="Premier questionnaire DO enregistré">
                                  1er
                                </span>
                              ) : null}
                              {u.doQuestionnaireEtude ? (
                                <span className="text-[10px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded bg-amber-900/40 text-amber-200 border border-amber-700/50" title="Questionnaire d’étude espace client">
                                  Étude
                                </span>
                              ) : null}
                            </span>
                          ) : (
                            <span className="text-gray-500">—</span>
                          )}
                        </td>
                        <td className="p-3 sm:p-4">
                          <div className="flex flex-col items-start gap-1.5">
                            <Link
                              href={`/gestion/clients/${u.id}`}
                              className="text-[#2563eb] hover:text-[#1d4ed8] text-sm font-medium"
                            >
                              Fiche client →
                            </Link>
                            <button
                              type="button"
                              disabled={sendingClientAccessId === u.id}
                              onClick={() => void handleSendClientAccess(u.id, u.email)}
                              className="text-xs text-emerald-300 hover:text-emerald-200 font-medium disabled:opacity-50"
                            >
                              {sendingClientAccessId === u.id ? "Envoi accès..." : "Créer / renvoyer accès client"}
                            </button>
                            {(() => {
                              const links = paymentLinksByUser.get(u.id) ?? []
                              const created = createdPaymentLinks[u.id]
                              const visible = created && !links.some((link) => link.url === created)
                                ? [...links, { url: created, label: "Paiement" }]
                                : links
                              if (visible.length > 0) {
                                return visible.map((link) => (
                                  <div key={link.url} className="max-w-[18rem]">
                                    <p className="text-[11px] text-gray-300">{link.label}</p>
                                    <a
                                      href={link.url}
                                      target="_blank"
                                      rel="noreferrer"
                                      className="block break-all text-[11px] text-sky-300 underline"
                                    >
                                      {link.url}
                                    </a>
                                    <button
                                      type="button"
                                      onClick={() => void copyPaymentLink(link.url)}
                                      className="text-[11px] font-medium text-emerald-300 hover:text-emerald-200"
                                    >
                                      Copier le lien
                                    </button>
                                  </div>
                                ))
                              }
                              return (
                                <button
                                  type="button"
                                  disabled={openingPaymentLinkId === u.id}
                                  onClick={() => void openClientPaymentLink(u.id)}
                                  className="text-xs text-sky-300 hover:text-sky-200 font-medium disabled:opacity-50"
                                >
                                  {openingPaymentLinkId === u.id ? "Ouverture…" : "Envoyer le lien de paiement"}
                                </button>
                              )
                            })()}
                            <DocumentRequestButton
                              userId={u.id}
                              disabled={!u.email?.trim()}
                              disabledTitle="Aucun email sur cette fiche."
                              onResult={(result) => setToast({ message: result.message, type: result.type })}
                            />
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {data && (data.devisLeads?.length ?? 0) > 0 && (
          <section id="leads-decennale" className="scroll-mt-24">
            <h2 className="text-lg font-semibold text-white mb-4">Leads devis décennale (tarificateur)</h2>
            <DashboardListNote shown={visibleDevisLeads.length} total={filteredDevisLeads.length} subject="leads" />
            <div className="bg-[#252525] rounded-xl overflow-x-auto border border-gray-700 -mx-4 sm:mx-0 px-4 sm:px-0">
              <table className="w-full text-sm min-w-[640px]">
                <thead>
                  <tr className="border-b border-gray-700">
                    <th className="text-left p-3 sm:p-4 font-medium">Date</th>
                    <th className="text-left p-3 sm:p-4 font-medium">Email</th>
                    <th className="text-left p-3 sm:p-4 font-medium hidden md:table-cell">Raison sociale</th>
                    <th className="text-left p-3 sm:p-4 font-medium hidden lg:table-cell">SIRET</th>
                    <th className="text-left p-3 sm:p-4 font-medium">Client</th>
                    <th className="text-right p-3 sm:p-4 font-medium">Prime / SLA</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredDevisLeads.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="p-4 text-gray-200">Aucun lead pour cette recherche.</td>
                    </tr>
                  ) : visibleDevisLeads.map((l) => {
                    const matchingUser = data.users.find((u) => u.email.toLowerCase() === l.email.toLowerCase())
                    return (
                      <tr id={`lead-decennale-${l.id}`} key={l.id} className="scroll-mt-24 border-b border-gray-700/50">
                        <td className="p-3 sm:p-4 whitespace-nowrap">{new Date(l.createdAt).toLocaleString("fr-FR")}</td>
                        <td className="p-3 sm:p-4">{l.email}</td>
                        <td className="p-3 sm:p-4 hidden md:table-cell">{l.raisonSociale || "—"}</td>
                        <td className="p-3 sm:p-4 font-mono text-gray-200 hidden lg:table-cell">{l.siret || "—"}</td>
                        <td className="p-3 sm:p-4">
                          {matchingUser ? (
                            <Link href={`/gestion/clients/${matchingUser.id}`} className="text-green-400 hover:text-green-300">
                              ✓ Compte existant
                            </Link>
                          ) : (
                            <button
                              type="button"
                              disabled={creatingLeadAccountId === l.id}
                              onClick={() => void handleCreateLeadAccount(l.id, "decennale")}
                              className="text-sm text-[#2563eb] hover:text-[#1d4ed8] font-medium disabled:opacity-50"
                            >
                              {creatingLeadAccountId === l.id ? "Création..." : "Créer le compte"}
                            </button>
                          )}
                        </td>
                        <td className="p-3 sm:p-4 text-right">
                          <div className="flex flex-col items-end gap-1">
                            <span>{l.primeAnnuelle != null ? `${l.primeAnnuelle.toLocaleString("fr-FR")} €` : "—"}</span>
                            {l.parcours === "abouti" ? (
                              <span className="inline-block text-[10px] uppercase tracking-wide px-2 py-0.5 rounded bg-emerald-900/50 text-emerald-200">
                                Parcours abouti
                              </span>
                            ) : l.parcours === "en_cours" ? (
                              <span className="inline-block text-[10px] uppercase tracking-wide px-2 py-0.5 rounded bg-sky-900/50 text-sky-200">
                                Parcours en cours
                              </span>
                            ) : !isDisplayedQuoteExpired(l.createdAt) && (l.slaHours ?? 0) >= 24 ? (
                              <span className="inline-block text-[10px] uppercase tracking-wide px-2 py-0.5 rounded bg-amber-900/50 text-amber-200">
                                Parcours abandonné
                              </span>
                            ) : null}
                            {isDisplayedQuoteExpired(l.createdAt) ? (
                              <span className="inline-block text-[10px] uppercase tracking-wide px-2 py-0.5 rounded bg-amber-900/50 text-amber-200">
                                Expiré
                              </span>
                            ) : typeof l.slaHours === "number" ? (
                              leadSlaBadge(l.slaHours)
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {data && (data.devisDrafts?.length ?? 0) > 0 && (
          <section id="brouillons-devis" className="scroll-mt-24">
            <h2 className="text-lg font-semibold text-white mb-4">Brouillons devis (liens de reprise)</h2>
            <DashboardListNote shown={visibleDevisDrafts.length} total={filteredDevisDrafts.length} subject="brouillons" />
            <div className="bg-[#252525] rounded-xl overflow-x-auto border border-gray-700 -mx-4 sm:mx-0 px-4 sm:px-0">
              <table className="w-full text-sm min-w-[560px]">
                <thead>
                  <tr className="border-b border-gray-700">
                    <th className="text-left p-3 sm:p-4 font-medium">Créé</th>
                    <th className="text-left p-3 sm:p-4 font-medium">Produit</th>
                    <th className="text-left p-3 sm:p-4 font-medium">Email</th>
                    <th className="text-left p-3 sm:p-4 font-medium">Expire</th>
                    <th className="text-left p-3 sm:p-4 font-medium">Reprendre</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredDevisDrafts.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="p-4 text-gray-200">Aucun brouillon pour cette recherche.</td>
                    </tr>
                  ) : visibleDevisDrafts.map((d) => {
                    const resumeHref = `/devis/resume/${d.token}`
                    const expired = new Date(d.expiresAt) < new Date()
                    return (
                      <tr key={d.id} className="border-b border-gray-700/50">
                        <td className="p-3 sm:p-4 whitespace-nowrap">{new Date(d.createdAt).toLocaleString("fr-FR")}</td>
                        <td className="p-3 sm:p-4">{d.produit === "dommage-ouvrage" ? "DO" : "Décennale"}</td>
                        <td className="p-3 sm:p-4">{d.email}</td>
                        <td className="p-3 sm:p-4 text-amber-200/90">{expired ? "Expiré" : new Date(d.expiresAt).toLocaleDateString("fr-FR")}</td>
                        <td className="p-3 sm:p-4">
                          <div className="flex flex-col items-start gap-2">
                            <a
                              href={resumeHref}
                              target="_blank"
                              rel="noreferrer"
                              className={`text-sm font-medium ${expired ? "text-gray-500 pointer-events-none" : "text-[#2563eb] hover:underline"}`}
                            >
                              Ouvrir le lien
                            </a>
                            <button
                              type="button"
                              disabled={deletingDraftId === d.id}
                              onClick={async () => {
                                if (
                                  !window.confirm(
                                    "Supprimer ce brouillon ? Le lien de reprise ne fonctionnera plus."
                                  )
                                ) {
                                  return
                                }
                                setDeletingDraftId(d.id)
                                try {
                                  const res = await fetch(`/api/gestion/devis-drafts/${encodeURIComponent(d.id)}`, {
                                    method: "DELETE",
                                  })
                                  const json = (await readResponseJson(res)) as { error?: string; message?: string }
                                  if (!res.ok) throw new Error(json.error || "Suppression impossible.")
                                  setToast({ message: json.message || "Brouillon supprimé.", type: "success" })
                                  const dashRes = await fetch("/api/gestion/dashboard", { credentials: "include" })
                                  if (dashRes.ok) setData(await readResponseJson<DashboardData>(dashRes))
                                } catch (error) {
                                  setToast({
                                    message: error instanceof Error ? error.message : "Suppression impossible.",
                                    type: "error",
                                  })
                                } finally {
                                  setDeletingDraftId(null)
                                }
                              }}
                              className="text-sm text-red-400 hover:text-red-300 disabled:opacity-40"
                            >
                              {deletingDraftId === d.id ? "Suppression…" : "Supprimer le brouillon"}
                            </button>
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-xs text-gray-200">
              Le flux de reprise côté site cible le devis décennale ; les brouillons DO listés ici restent identifiables par produit.
              La suppression retire seulement le lien de reprise. Elle n&apos;annule pas une signature déjà envoyée.
            </p>
          </section>
        )}

        {data && (
          <section id="signatures-attente" className="scroll-mt-24">
            <h2 className="text-lg font-semibold text-white mb-2">Signatures électroniques en attente</h2>
            <p className="text-sm text-gray-400 mb-4 max-w-2xl">
              Décennale (contrat généré depuis un devis) ou <strong className="text-gray-200">PDF personnalisé</strong> (RC
              après signature). Tant qu&apos;une ligne est présente, le client ne peut pas recevoir une nouvelle invitation
              sur le même compte. Passé 60 jours, l&apos;invitation est expirée : elle reste visible, elle s&apos;annule, et
              le rappel n&apos;est plus proposé.
            </p>
            <div className="mb-3 flex flex-wrap items-center gap-2 text-xs">
              <button
                type="button"
                onClick={() => setSignatureFlowFilter("all")}
                className={`px-2.5 py-1 rounded border ${
                  signatureFlowFilter === "all"
                    ? "bg-[#2563eb]/30 border-[#2563eb] text-white"
                    : "bg-[#1f1f1f] border-gray-600 text-gray-200 hover:border-gray-500"
                }`}
              >
                Tous ({data.pendingSignatures?.length ?? 0})
              </button>
              <button
                type="button"
                onClick={() => setSignatureFlowFilter("decennale")}
                className={`px-2.5 py-1 rounded border ${
                  signatureFlowFilter === "decennale"
                    ? "bg-violet-900/40 border-violet-600 text-violet-100"
                    : "bg-[#1f1f1f] border-gray-600 text-gray-200 hover:border-gray-500"
                }`}
              >
                Décennale
              </button>
              <button
                type="button"
                onClick={() => setSignatureFlowFilter("custom_pdf")}
                className={`px-2.5 py-1 rounded border ${
                  signatureFlowFilter === "custom_pdf"
                    ? "bg-teal-900/40 border-teal-600 text-teal-100"
                    : "bg-[#1f1f1f] border-gray-600 text-gray-200 hover:border-gray-500"
                }`}
              >
                PDF perso
              </button>
              <button
                type="button"
                onClick={() => setSignatureFlowFilter("do_quote")}
                className={`px-2.5 py-1 rounded border ${
                  signatureFlowFilter === "do_quote"
                    ? "bg-sky-900/40 border-sky-600 text-sky-100"
                    : "bg-[#1f1f1f] border-gray-600 text-gray-200 hover:border-gray-500"
                }`}
              >
                Dommage ouvrage
              </button>
              <button
                type="button"
                onClick={() => setSignatureFlowFilter("repair_eligible")}
                className={`px-2.5 py-1 rounded border ${
                  signatureFlowFilter === "repair_eligible"
                    ? "bg-amber-900/40 border-amber-600 text-amber-100"
                    : "bg-[#1f1f1f] border-gray-600 text-gray-200 hover:border-gray-500"
                }`}
              >
                Réparables (24h+)
              </button>
            </div>
            <DashboardListNote
              shown={visiblePendingSignatures.length}
              total={filteredPendingSignatures.length}
              subject="signatures"
            />
            <div className="bg-[#252525] rounded-xl overflow-x-auto border border-gray-700 -mx-4 sm:mx-0 px-4 sm:px-0">
              <table className="w-full text-sm min-w-[720px]">
                <thead>
                  <tr className="border-b border-gray-700">
                    <th className="text-left p-3 sm:p-4 font-medium">Date</th>
                    <th className="text-left p-3 sm:p-4 font-medium">Flux</th>
                    <th className="text-left p-3 sm:p-4 font-medium">N° / ref.</th>
                    <th className="text-left p-3 sm:p-4 font-medium">Client</th>
                    <th className="text-left p-3 sm:p-4 font-medium">Âge</th>
                    <th className="text-left p-3 sm:p-4 font-medium">Relancé le</th>
                    <th className="text-left p-3 sm:p-4 font-medium hidden sm:table-cell">ID demande</th>
                    <th className="text-left p-3 sm:p-4 font-medium">CRM</th>
                    <th className="text-left p-3 sm:p-4 font-medium w-[5.5rem]">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredPendingSignatures.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="p-4 text-gray-200">
                        {searchQuery.trim()
                          ? "Aucune signature ne correspond à la recherche."
                          : "Aucune signature en attente."}
                      </td>
                    </tr>
                  ) : (
                    visiblePendingSignatures.map((s) => {
                      const flow = s.signatureFlow ?? "decennale"
                      const expired = isDisplayedQuoteExpired(s.createdAt)
                      return (
                        <tr key={s.id} className="border-b border-gray-700/50">
                          <td className="p-3 sm:p-4 whitespace-nowrap">{new Date(s.createdAt).toLocaleString("fr-FR")}</td>
                          <td className="p-3 sm:p-4 align-top">
                            {flow === "custom_pdf" ? (
                              <span className="inline-block text-xs font-medium uppercase tracking-wide bg-teal-900/50 text-teal-200 px-2 py-0.5 rounded">
                                PDF perso
                              </span>
                            ) : flow === "do_quote" ? (
                              <span className="inline-block text-xs font-medium uppercase tracking-wide bg-sky-900/50 text-sky-200 px-2 py-0.5 rounded">
                                Dommage ouvrage
                              </span>
                            ) : (
                              <span className="inline-block text-xs font-medium uppercase tracking-wide bg-violet-900/50 text-violet-200 px-2 py-0.5 rounded">
                                Décennale
                              </span>
                            )}
                            {s.signatureFlowLabel ? (
                              <div className="text-xs text-gray-400 mt-1 max-w-[14rem] line-clamp-2" title={s.signatureFlowLabel}>
                                {s.signatureFlowLabel}
                              </div>
                            ) : null}
                          </td>
                          <td className="p-3 sm:p-4 font-mono text-white text-xs">{s.contractNumero}</td>
                          <td className="p-3 sm:p-4">
                            {s.user ? s.user.raisonSociale || s.user.email : "—"}
                          </td>
                          <td className="p-3 sm:p-4 whitespace-nowrap text-gray-200">
                            <div className="flex flex-col items-start gap-1">
                              <span>
                                {typeof s.ageHours === "number"
                                  ? s.ageHours < 24
                                    ? `${s.ageHours} h`
                                    : `${Math.floor(s.ageHours / 24)} j`
                                  : "—"}
                              </span>
                              {expired ? (
                                <span className="inline-block text-xs font-medium uppercase tracking-wide bg-amber-900/50 text-amber-200 px-2 py-0.5 rounded">
                                  Expirée
                                </span>
                              ) : null}
                            </div>
                          </td>
                          <td className="p-3 sm:p-4 whitespace-nowrap text-gray-200">
                            {s.remindedAt ? new Date(s.remindedAt).toLocaleString("fr-FR") : "—"}
                          </td>
                          <td
                            className="p-3 sm:p-4 font-mono text-xs text-gray-200 hidden sm:table-cell max-w-[12rem] truncate"
                            title={s.signatureRequestId}
                          >
                            {s.signatureRequestId}
                          </td>
                          <td className="p-3 sm:p-4">
                            {s.user ? (
                              <Link href={`/gestion/clients/${s.userId}`} className="text-[#2563eb] hover:underline text-sm">
                                Fiche →
                              </Link>
                            ) : (
                              "—"
                            )}
                          </td>
                          <td className="p-3 sm:p-4 align-top">
                            <div className="flex flex-col gap-2">
                              <button
                                type="button"
                                disabled={cancellingSignatureId === s.signatureRequestId}
                                onClick={async () => {
                                  if (
                                    !window.confirm(
                                      "Annuler cette demande de signature ? Le lien envoyé au client ne fonctionnera plus ; vous pourrez en envoyer une nouvelle."
                                    )
                                  ) {
                                    return
                                  }
                                  setCancellingSignatureId(s.signatureRequestId)
                                  try {
                                    const res = await fetch(
                                      `/api/gestion/pending-signatures/${encodeURIComponent(s.signatureRequestId)}`,
                                      { method: "DELETE" }
                                    )
                                    const j = (await readResponseJson(res)) as { error?: string; message?: string }
                                    if (!res.ok) throw new Error(j.error || res.statusText)
                                    setToast({ message: j.message || "Demande annulée.", type: "success" })
                                    const dashRes = await fetch("/api/gestion/dashboard", { credentials: "include" })
                                    if (dashRes.ok) setData(await readResponseJson<DashboardData>(dashRes))
                                  } catch (e) {
                                    setToast({
                                      message: e instanceof Error ? e.message : "Annulation impossible.",
                                      type: "error",
                                    })
                                  } finally {
                                    setCancellingSignatureId(null)
                                  }
                                }}
                                className="text-red-400 hover:text-red-300 text-sm disabled:opacity-40 whitespace-nowrap text-left"
                              >
                                {cancellingSignatureId === s.signatureRequestId ? "…" : "Annuler"}
                              </button>
                              {expired ? null : (
                              <button
                                  type="button"
                                  disabled={repairingSignatureId === s.signatureRequestId}
                                  onClick={async () => {
                                    if (
                                      !window.confirm(
                                        "Envoyer un rappel de signature par email au client ? Le lien déjà ouvert est renvoyé."
                                      )
                                    ) {
                                      return
                                    }
                                    setRepairingSignatureId(s.signatureRequestId)
                                    try {
                                      const res = await fetch("/api/gestion/signatures/repair", {
                                        method: "POST",
                                        headers: { "Content-Type": "application/json" },
                                        body: JSON.stringify({ signatureRequestId: s.signatureRequestId }),
                                      })
                                      const j = (await readResponseJson(res)) as {
                                        error?: string
                                        message?: string
                                        warning?: string
                                        emailSent?: boolean
                                      }
                                      if (!res.ok) throw new Error(j.error || res.statusText)
                                      setToast({
                                        message: j.message || j.warning || "Rappel de signature envoyé.",
                                        type: j.emailSent === false ? "warning" : "success",
                                      })
                                      const dashRes = await fetch("/api/gestion/dashboard", { credentials: "include" })
                                      if (dashRes.ok) setData(await readResponseJson<DashboardData>(dashRes))
                                    } catch (e) {
                                      setToast({
                                        message: e instanceof Error ? e.message : "Relance impossible.",
                                        type: "error",
                                      })
                                    } finally {
                                      setRepairingSignatureId(null)
                                    }
                                  }}
                                  className="text-amber-300 hover:text-amber-200 text-sm disabled:opacity-40 whitespace-nowrap text-left"
                                >
                                  {repairingSignatureId === s.signatureRequestId ? "…" : "Rappeler"}
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      )
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {data?.resiliationRequests && data.resiliationRequests.length > 0 && (
          <div className="p-4 bg-blue-950/40 border border-blue-600 rounded-xl">
            <p className="font-medium text-sky-300">Demandes de résiliation en attente</p>
            <div className="mt-3 space-y-2">
              {data.resiliationRequests.map((r) => (
                <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 bg-[#252525] rounded-lg p-3 border border-blue-600/50">
                  <div>
                    <span className="font-mono text-white">{r.document.numero}</span>
                    <span className="text-gray-200 ml-2">— {r.document.user.raisonSociale || r.document.user.email}</span>
                    {r.motif && <span className="block text-sm text-gray-200 mt-1">Motif : {r.motif}</span>}
                  </div>
                  <div className="flex gap-2">
                    <button
                      onClick={async () => {
                        try {
                          const res = await fetch(`/api/gestion/resiliation-requests/${r.id}`, {
                            method: "PATCH",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({ action: "approve" }),
                          })
                          const json = await readResponseJson<{ error?: string; warning?: string; emailSent?: boolean }>(res)
                          if (!res.ok) throw new Error(json.error || "Erreur résiliation")
                          setToast({
                            message: json.warning || "Résiliation autorisée. Email envoyé au client.",
                            type: json.emailSent === false ? "warning" : "success",
                          })
                          const dashRes = await fetch("/api/gestion/dashboard")
                          if (dashRes.ok) setData(await readResponseJson<DashboardData>(dashRes))
                        } catch (error) {
                          const dashRes = await fetch("/api/gestion/dashboard")
                          if (dashRes.ok) setData(await readResponseJson<DashboardData>(dashRes))
                          setToast({ message: error instanceof Error ? error.message : "Erreur", type: "error" })
                        }
                      }}
                      className="text-sm px-3 py-1.5 rounded bg-green-900/50 text-green-300 hover:bg-green-900/70"
                    >
                      Autoriser
                    </button>
                    <button
                      onClick={async () => {
                        try {
                          const res = await fetch(`/api/gestion/resiliation-requests/${r.id}`, {
                            method: "PATCH",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({ action: "reject" }),
                          })
                          const json = await readResponseJson<{ error?: string }>(res)
                          if (!res.ok) throw new Error(json.error || "Erreur refus résiliation")
                          setToast({ message: "Demande refusée", type: "success" })
                          const dashRes = await fetch("/api/gestion/dashboard")
                          if (dashRes.ok) setData(await readResponseJson<DashboardData>(dashRes))
                        } catch (error) {
                          setToast({ message: error instanceof Error ? error.message : "Erreur", type: "error" })
                        }
                      }}
                      className="text-sm px-3 py-1.5 rounded bg-red-900/50 text-red-300 hover:bg-red-900/70"
                    >
                      Refuser
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
        {data && data.documents.some((d) => (d.type === "attestation" || d.type === "attestation_nominative") && d.status === "suspendu") && (
          <div className="p-4 bg-red-900/30 border border-red-700 rounded-xl">
            <p className="font-medium text-red-300">⚠ Impayés décennale</p>
            <p className="text-sm text-red-200 mt-1">
              {data.documents.filter((d) => (d.type === "attestation" || d.type === "attestation_nominative") && d.status === "suspendu").length} attestation(s){" "}
              <strong>décennale</strong> suspendue(s). Le bouton vert envoie un lien de paiement carte. Un lien déjà ouvert est renvoyé tel quel. « Relancer email » renvoie seulement le message de relance.
            </p>
            <div className="mt-3 space-y-2">
              {data.documents
                .filter((d) => (d.type === "attestation" || d.type === "attestation_nominative") && d.status === "suspendu")
                .map((d) => (
                  <div key={d.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-red-950/40 px-3 py-2">
                    <p className="text-sm text-red-100">
                      {d.user.raisonSociale || d.user.email} · {d.numero}
                    </p>
                    <button
                      type="button"
                      disabled={sendingAttestationCarteId === d.id}
                      title={
                        data.payments.some((payment) => pendingCardEcheanceId(payment) === `attestation:${d.id}`)
                          ? "Renvoyer le lien carte déjà ouvert"
                          : "Envoyer un lien de paiement par carte"
                      }
                      onClick={() => handleRelanceCarteAttestation(d.id)}
                      className="text-sm px-3 py-1.5 rounded bg-emerald-700 text-white hover:bg-emerald-600 disabled:opacity-50"
                    >
                      {sendingAttestationCarteId === d.id
                        ? "Envoi..."
                        : data.payments.some((payment) => pendingCardEcheanceId(payment) === `attestation:${d.id}`)
                          ? "Renvoyer le lien"
                          : "Relancer par carte"}
                    </button>
                  </div>
                ))}
            </div>
          </div>
        )}
        {data && (data.avenantFees?.length ?? 0) > 0 && (
          <div className="p-4 bg-blue-950/40 border border-blue-600 rounded-xl">
            <p className="font-medium text-sky-300">Frais d&apos;avenant en attente</p>
            <p className="text-sm text-sky-200 mt-1">
              {(data.avenantFees?.length ?? 0)} frais à reporter sur le prochain prélèvement ({(data.avenantFees?.reduce((a, f) => a + f.amount, 0) ?? 0).toLocaleString("fr-FR")} € total).
            </p>
            <p className="text-xs text-sky-200/80 mt-2">
              Clients : {data.avenantFees?.map((f) => f.user.raisonSociale || f.user.email).join(", ")}
            </p>
          </div>
        )}
        {/* Paiements */}
        <section id="paiements" className="scroll-mt-24">
          <h2 className="text-lg font-semibold text-white mb-2">Paiements</h2>
          <DashboardListNote shown={visiblePayments.length} total={filteredPayments.length} subject="paiements" />
          <div className="bg-[#252525] rounded-xl overflow-x-auto border border-gray-700 -mx-4 sm:mx-0 px-4 sm:px-0">
            <table className="w-full text-sm min-w-[500px]">
              <thead>
                <tr className="border-b border-gray-700">
                  <th className="text-left p-3 sm:p-4 font-medium">Date</th>
                  <th className="text-left p-3 sm:p-4 font-medium">Client</th>
                  <th className="text-left p-3 sm:p-4 font-medium">Échéance</th>
                  <th className="text-left p-3 sm:p-4 font-medium">Mode</th>
                  <th className="text-left p-3 sm:p-4 font-medium">Montant</th>
                  <th className="text-left p-3 sm:p-4 font-medium">Statut</th>
                  <th className="text-left p-3 sm:p-4 font-medium w-[4.5rem]">CRM</th>
                  <th className="text-left p-3 sm:p-4 font-medium hidden md:table-cell">Mollie ID</th>
                </tr>
              </thead>
              <tbody>
                {filteredPayments.length === 0 ? (
                  <tr><td colSpan={8} className="p-4 text-gray-200">Aucun paiement</td></tr>
                ) : (
                  visiblePayments.map((p) => {
                    const described = describeClientPayment({
                      metadata: p.metadata,
                      molliePaymentId: p.molliePaymentId,
                      status: p.status,
                    })
                    const statusClass =
                      described.statusLabel === "Payé"
                        ? "bg-green-900/50 text-green-300"
                        : described.statusLabel === "Échoué"
                          ? "bg-red-900/50 text-red-200"
                          : described.statusLabel === "Lien expiré"
                            ? "bg-amber-900/40 text-amber-200"
                            : "bg-blue-900/50 text-sky-300"
                    return (
                    <tr key={p.id} className="border-b border-gray-700/50">
                      <td className="p-3 sm:p-4">{new Date(p.paidAt || p.createdAt).toLocaleDateString("fr-FR")}</td>
                      <td className="p-3 sm:p-4">{p.user.raisonSociale || p.user.email}</td>
                      <td className="p-3 sm:p-4">{described.echeanceLabel || "—"}</td>
                      <td className="p-3 sm:p-4">
                        <div>{described.methodLabel || "—"}</div>
                        {described.virementReference ? (
                          <div className="mt-1 text-xs text-gray-300">Réf. {described.virementReference}</div>
                        ) : null}
                      </td>
                      <td className="p-3 sm:p-4">{p.amount.toLocaleString("fr-FR")} €</td>
                      <td className="p-3 sm:p-4">
                        <span className={`px-2 py-1 rounded text-xs ${statusClass}`}>
                          {described.statusLabel}
                        </span>
                      </td>
                      <td className="p-3 sm:p-4">
                        <Link
                          href={`/gestion/clients/${p.userId}`}
                          className="text-[#2563eb] hover:text-[#1d4ed8] text-sm font-medium whitespace-nowrap"
                          title="Ouvrir la fiche client"
                        >
                          →
                        </Link>
                      </td>
                      <td className="p-3 sm:p-4 font-mono text-xs text-gray-200 hidden md:table-cell">{p.molliePaymentId}</td>
                    </tr>
                    )
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>

        {/* Attestations et suspension */}
        <section id="attestations" className="scroll-mt-24">
          <div className="flex flex-wrap items-center justify-between gap-4 mb-4">
            <h2 className="text-lg font-semibold text-white">Attestations</h2>
            <select
              value={docTypeFilter}
              onChange={(e) => setDocTypeFilter(e.target.value)}
              className="bg-[#1a1a1a] border border-gray-600 rounded-lg px-3 py-2 text-sm text-white"
            >
              <option value="all">Toutes (décennale + DO)</option>
              <option value="attestation">Décennale uniquement</option>
              <option value="attestation_do">DO uniquement</option>
            </select>
          </div>
          <DashboardListNote
            shown={visibleAttestations.length}
            total={filteredAttestations.length}
            subject="attestations"
          />
          <div className="bg-[#252525] rounded-xl overflow-x-auto border border-gray-700 -mx-4 sm:mx-0 px-4 sm:px-0">
            <table className="w-full text-sm min-w-[400px]">
              <thead>
                <tr className="border-b border-gray-700">
                  <th className="text-left p-3 sm:p-4 font-medium">Type</th>
                  <th className="text-left p-3 sm:p-4 font-medium">N°</th>
                  <th className="text-left p-3 sm:p-4 font-medium">Client</th>
                  <th className="text-left p-3 sm:p-4 font-medium">Statut</th>
                  <th className="text-left p-3 sm:p-4 font-medium hidden sm:table-cell">Date</th>
                  <th className="text-left p-3 sm:p-4 font-medium">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredAttestations.length === 0 ? (
                  <tr><td colSpan={6} className="p-4 text-gray-200">Aucune attestation</td></tr>
                ) : (
                  visibleAttestations.map((d) => (
                    <tr key={d.id} className="border-b border-gray-700/50">
                      <td className="p-3 sm:p-4">
                        <span className="text-xs text-gray-200">
                          {d.type === "attestation_do"
                            ? "DO"
                            : d.type === "attestation_nominative"
                              ? "Décennale nominative"
                              : "Décennale"}
                        </span>
                      </td>
                      <td className="p-3 sm:p-4 font-mono">{d.numero}</td>
                      <td className="p-3 sm:p-4">{d.user.raisonSociale || d.user.email}</td>
                      <td className="p-3 sm:p-4">
                        <span className={`px-2 py-1 rounded text-xs ${
                          d.status === "valide" ? "bg-green-900/50 text-green-300" :
                          d.status === "suspendu" ? "bg-red-900/50 text-red-300" :
                          d.status === "resilie" ? "bg-gray-700 text-gray-200" :
                          "bg-blue-900/50 text-sky-300"
                        }`}>
                          {frenchStatusLabel(d.status)}
                        </span>
                      </td>
                      <td className="p-3 sm:p-4 hidden sm:table-cell">{new Date(d.createdAt).toLocaleDateString("fr-FR")}</td>
                      <td className="p-3 sm:p-4">
                        <div className="flex flex-wrap items-center gap-2">
                        <Link href={`/gestion/documents/${d.id}`} className="text-[#2563eb] hover:text-[#1d4ed8] text-sm">
                          Voir
                        </Link>
                        <Link
                          href={`/gestion/clients/${d.userId}`}
                          className="text-gray-200 hover:text-white text-sm"
                        >
                          Client
                        </Link>
                        <DocumentRequestButton
                          documentId={d.id}
                          onResult={(result) => setToast({ message: result.message, type: result.type })}
                        />
                        {(d.type === "attestation" || d.type === "attestation_nominative") && d.status === "valide" && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleStatusChange(d.id, "suspendu")}
                              className="text-red-400 hover:text-red-300 text-sm min-h-[44px] inline-flex items-center px-2"
                            >
                              Suspendre
                            </button>
                            <button
                              type="button"
                              onClick={() => setResiliationModal({ docId: d.id, motif: "" })}
                              className="text-gray-200 hover:text-white text-sm min-h-[44px] inline-flex items-center px-2"
                            >
                              Résilier
                            </button>
                          </>
                        )}
                        {(d.type === "attestation" || d.type === "attestation_nominative") && d.status === "suspendu" && (
                          <>
                            <button
                              type="button"
                              disabled={sendingAttestationCarteId === d.id}
                              onClick={() => handleRelanceCarteAttestation(d.id)}
                              className="text-emerald-400 hover:text-emerald-300 text-sm min-h-[44px] inline-flex items-center px-2 disabled:opacity-50"
                              title={
                                data.payments.some((payment) => pendingCardEcheanceId(payment) === `attestation:${d.id}`)
                                  ? "Renvoyer le lien carte déjà ouvert"
                                  : "Envoyer un lien de paiement par carte"
                              }
                            >
                              {sendingAttestationCarteId === d.id
                                ? "Envoi..."
                                : data.payments.some((payment) => pendingCardEcheanceId(payment) === `attestation:${d.id}`)
                                  ? "Renvoyer le lien"
                                  : "Relancer par carte"}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleResendImpayeEmail(d.id)}
                              className="text-sky-400 hover:text-sky-300 text-sm min-h-[44px] inline-flex items-center px-2"
                              title="Renvoyer l’email de régularisation (décennale)"
                            >
                              Relancer email
                            </button>
                            <button
                              type="button"
                              onClick={() => handleStatusChange(d.id, "valide")}
                              className="text-green-400 hover:text-green-300 text-sm min-h-[44px] inline-flex items-center px-2"
                            >
                              Restaurer
                            </button>
                            <button
                              type="button"
                              onClick={() => setResiliationModal({ docId: d.id, motif: "" })}
                              className="text-gray-200 hover:text-white text-sm min-h-[44px] inline-flex items-center px-2"
                            >
                              Résilier
                            </button>
                          </>
                        )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>

        {issuedQuotes.length > 0 && (
          <section id="devis-emis" className="scroll-mt-24">
            <h2 className="text-lg font-semibold text-white mb-2">Devis émis</h2>
            <p className="text-sm text-gray-200 mb-3">
              {expiredIssuedQuotes > 0
                ? `${expiredIssuedQuotes.toLocaleString("fr-FR")} devis expiré${expiredIssuedQuotes > 1 ? "s" : ""}. Passé 60 jours, pas de relance.`
                : "Propositions décennale et dommage ouvrage, valables 60 jours."}
            </p>
            <DashboardListNote shown={visibleIssuedQuotes.length} total={filteredIssuedQuotes.length} subject="devis" />
            <div className="bg-[#252525] rounded-xl overflow-x-auto border border-gray-700 -mx-4 sm:mx-0 px-4 sm:px-0">
              <table className="w-full text-sm min-w-[400px]">
                <thead>
                  <tr className="border-b border-gray-700">
                    <th className="text-left p-3 sm:p-4 font-medium">Type</th>
                    <th className="text-left p-3 sm:p-4 font-medium">N°</th>
                    <th className="text-left p-3 sm:p-4 font-medium">Client</th>
                    <th className="text-left p-3 sm:p-4 font-medium">Statut</th>
                    <th className="text-left p-3 sm:p-4 font-medium hidden sm:table-cell">Date</th>
                    <th className="text-left p-3 sm:p-4 font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredIssuedQuotes.length === 0 ? (
                    <tr><td colSpan={6} className="p-4 text-gray-200">Aucun devis</td></tr>
                  ) : (
                    visibleIssuedQuotes.map((d) => {
                      const quoteExpired = isDisplayedQuoteExpired(d.createdAt)
                      const issuedAt = d.createdAt ? new Date(d.createdAt) : null
                      return (
                        <tr key={d.id} className="border-b border-gray-700/50">
                          <td className="p-3 sm:p-4">
                            <span className="text-xs text-gray-200">
                              {d.type === "devis_do" ? "Dommage ouvrage" : "Décennale"}
                            </span>
                          </td>
                          <td className="p-3 sm:p-4 font-mono">{d.numero}</td>
                          <td className="p-3 sm:p-4">{d.user.raisonSociale || d.user.email}</td>
                          <td className="p-3 sm:p-4">
                            <span className={`px-2 py-1 rounded text-xs ${
                              quoteExpired ? "bg-amber-900/50 text-amber-200" :
                              d.status === "valide" ? "bg-green-900/50 text-green-300" :
                              d.status === "resilie" ? "bg-gray-700 text-gray-200" :
                              "bg-blue-900/50 text-sky-300"
                            }`}>
                              {quoteExpired ? "Expiré" : frenchStatusLabel(d.status)}
                            </span>
                          </td>
                          <td className="p-3 sm:p-4 hidden sm:table-cell">
                            {issuedAt && !Number.isNaN(issuedAt.getTime())
                              ? issuedAt.toLocaleDateString("fr-FR")
                              : "—"}
                          </td>
                          <td className="p-3 sm:p-4">
                            <div className="flex flex-wrap items-center gap-2">
                              <Link
                                href={`/gestion/documents/${d.id}`}
                                className="text-[#2563eb] hover:text-[#1d4ed8] text-sm min-h-[44px] inline-flex items-center"
                              >
                                Voir
                              </Link>
                              <Link
                                href={`/gestion/clients/${d.userId}`}
                                className="text-gray-200 hover:text-white text-sm min-h-[44px] inline-flex items-center"
                              >
                                Client
                              </Link>
                            </div>
                          </td>
                        </tr>
                      )
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {/* Contrats - autorisation annulation */}
        <section id="contrats" className="scroll-mt-24">
          <h2 className="text-lg font-semibold text-white mb-2">Contrats</h2>
          <DashboardListNote shown={visibleContrats.length} total={filteredContrats.length} subject="contrats" />
          <div className="bg-[#252525] rounded-xl overflow-x-auto border border-gray-700 -mx-4 sm:mx-0 px-4 sm:px-0">
            <table className="w-full text-sm min-w-[400px]">
              <thead>
                <tr className="border-b border-gray-700">
                  <th className="text-left p-3 sm:p-4 font-medium">N°</th>
                  <th className="text-left p-3 sm:p-4 font-medium">Client</th>
                  <th className="text-left p-3 sm:p-4 font-medium">Statut</th>
                  <th className="text-left p-3 sm:p-4 font-medium hidden sm:table-cell">Date</th>
                  <th className="text-left p-3 sm:p-4 font-medium">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredContrats.length === 0 ? (
                  <tr><td colSpan={5} className="p-4 text-gray-200">Aucun contrat</td></tr>
                ) : (
                  visibleContrats.map((d) => (
                    <tr key={d.id} className="border-b border-gray-700/50">
                      <td className="p-3 sm:p-4 font-mono">{d.numero}</td>
                      <td className="p-3 sm:p-4">{d.user.raisonSociale || d.user.email}</td>
                      <td className="p-3 sm:p-4">
                        <span className={`px-2 py-1 rounded text-xs ${
                          d.status === "valide" ? "bg-green-900/50 text-green-300" :
                          d.status === "resilie" ? "bg-gray-700 text-gray-200" :
                          "bg-blue-900/50 text-sky-300"
                        }`}>
                          {frenchStatusLabel(d.status)}
                        </span>
                      </td>
                      <td className="p-3 sm:p-4 hidden sm:table-cell">{new Date(d.createdAt).toLocaleDateString("fr-FR")}</td>
                      <td className="p-3 sm:p-4">
                        <div className="flex flex-wrap items-center gap-2">
                        <Link
                          href={`/gestion/clients/${d.userId}`}
                          className="text-[#2563eb] hover:text-[#1d4ed8] text-sm font-medium"
                        >
                          CRM →
                        </Link>
                        <DocumentRequestButton
                          documentId={d.id}
                          onResult={(result) => setToast({ message: result.message, type: result.type })}
                        />
                        <button
                          type="button"
                          onClick={() => openEditModal(d)}
                          className="text-sky-400 hover:text-sky-300 text-sm min-h-[44px] inline-flex items-center px-2"
                        >
                          Modifier
                        </button>
                        {d.status === "valide" && (
                          <button
                            type="button"
                            onClick={() => setResiliationModal({ docId: d.id, motif: "" })}
                            className="text-gray-200 hover:text-white text-sm min-h-[44px] inline-flex items-center px-2"
                          >
                            Autoriser annulation
                          </button>
                        )}
                        <DeleteErroneousContractButton
                          contractNumber={d.numero}
                          endpoint={`/api/gestion/documents/${d.id}`}
                          className="text-red-400 hover:text-red-300 text-sm min-h-[44px] inline-flex items-center px-2"
                          onDeleted={async () => {
                            const dashRes = await fetch("/api/gestion/dashboard")
                            if (dashRes.ok) setData(await readResponseJson<DashboardData>(dashRes))
                            setToast({ message: `Contrat ${d.numero} supprimé.`, type: "success" })
                          }}
                          onError={(message) => setToast({ message, type: "error" })}
                        />
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>

        {/* Demandes d'étude approfondie - remise personnalisée */}
        {data?.devisEtudeLeads && data.devisEtudeLeads.length > 0 && (
          <section id="etudes-do" className="scroll-mt-24">
            <h2 className="text-lg font-semibold text-white mb-4">Demandes d&apos;étude (remise personnalisée)</h2>
            <p className="text-sm text-gray-200 mb-4">
              Dossiers sinistres (&gt;1 sinistre) ou <strong className="text-gray-200">activité non listée</strong> (/etude/domaine). Faire une remise pour envoyer une proposition avec prime personnalisée.
            </p>
            <DashboardListNote shown={visibleEtudeLeads.length} total={filteredEtudeLeads.length} subject="études" />
            <div className="bg-[#252525] rounded-xl overflow-x-auto border border-gray-700 -mx-4 sm:mx-0 px-4 sm:px-0 mb-10">
              <table className="w-full text-sm min-w-[400px]">
                <thead>
                  <tr className="border-b border-gray-700">
                    <th className="text-left p-3 sm:p-4 font-medium">Email</th>
                    <th className="text-left p-3 sm:p-4 font-medium">Raison sociale</th>
                    <th className="text-left p-3 sm:p-4 font-medium hidden sm:table-cell">SIRET</th>
                    <th className="text-left p-3 sm:p-4 font-medium">Date</th>
                    <th className="text-left p-3 sm:p-4 font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredEtudeLeads.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="p-4 text-gray-200">Aucune étude pour cette recherche.</td>
                    </tr>
                  ) : visibleEtudeLeads.map((lead) => {
                    let parsed: {
                      type?: string
                      chiffreAffaires?: number
                      sinistres?: number
                      activites?: string[]
                      descriptionActivite?: string
                      chiffreAffairesApprox?: number
                    } = {}
                    try {
                      parsed = JSON.parse(lead.data) as typeof parsed
                    } catch {
                      /* ignore */
                    }
                    const estDomaine = parsed.type === "domaine_non_liste"
                    const matchingUser = data.users.find((u) => u.email.toLowerCase() === lead.email.toLowerCase())
                    const resume = estDomaine
                      ? (parsed.descriptionActivite ?? "").slice(0, 80) + ((parsed.descriptionActivite?.length ?? 0) > 80 ? "…" : "")
                      : `CA ${parsed.chiffreAffaires?.toLocaleString("fr-FR") ?? "—"} € · ${parsed.sinistres ?? 0} sinistre(s)`
                    return (
                      <tr id={`lead-etude-${lead.id}`} key={lead.id} className="scroll-mt-24 border-b border-gray-700/50">
                        <td className="p-3 sm:p-4">
                          {lead.email}
                          {estDomaine && (
                            <span className="ml-2 inline-block text-[10px] uppercase tracking-wide bg-blue-900/50 text-sky-200 px-1.5 py-0.5 rounded">
                              Domaine
                            </span>
                          )}
                        </td>
                        <td className="p-3 sm:p-4">{lead.raisonSociale || "—"}</td>
                        <td className="p-3 sm:p-4 font-mono text-gray-200 hidden sm:table-cell">{lead.siret || "—"}</td>
                        <td className="p-3 sm:p-4">{new Date(lead.createdAt).toLocaleDateString("fr-FR")}</td>
                        <td className="p-3 sm:p-4">
                          <div className="flex flex-wrap gap-2">
                            {matchingUser ? (
                              <Link href={`/gestion/clients/${matchingUser.id}`} className="text-green-400 hover:text-green-300 text-sm font-medium">
                                ✓ Compte client
                              </Link>
                            ) : (
                              <button
                                type="button"
                                disabled={creatingLeadAccountId === lead.id}
                                onClick={() => void handleCreateLeadAccount(lead.id, "etude")}
                                className="text-sky-400 hover:text-sky-300 text-sm font-medium disabled:opacity-50"
                              >
                                {creatingLeadAccountId === lead.id ? "Création..." : "Créer compte"}
                              </button>
                            )}
                            <button
                              onClick={() => setEtudeMiseModal({
                                id: lead.id,
                                email: lead.email,
                                raisonSociale: lead.raisonSociale,
                                primeAnnuelle: "",
                              })}
                              className="text-[#2563eb] hover:text-[#1d4ed8] text-sm font-medium"
                            >
                              Faire une remise
                            </button>
                          </div>
                          <span className="text-gray-200 text-xs ml-2 block sm:inline mt-1 sm:mt-0" title={estDomaine ? parsed.descriptionActivite : undefined}>
                            {resume}
                          </span>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {outilsOuverts ? (
        <>
        {/* Devis décennale — saisie manuelle puis envoi lien /sign depuis la fiche document */}
        <section id="devis-decennale-manuel" className="scroll-mt-24">
          <h2 className="text-lg font-semibold text-white mb-4">Devis décennale (manuel)</h2>
          <p className="text-sm text-gray-200 mb-4 max-w-2xl">
            Créez un devis pour un client existant. Ensuite, ouvrez le document depuis le tableau des documents
            (ou la fiche client) et cliquez sur <strong className="text-white">Envoyer pour signature</strong> : le
            contrat PDF est généré, le client reçoit un lien de signature par email (même flux que la souscription en
            ligne).
          </p>
          <form onSubmit={handleCreateDevisDecennale} className="bg-[#252525] rounded-xl p-6 border border-gray-700 space-y-4 max-w-xl mb-10">
            <div className="space-y-2">
              <label className="block text-sm font-medium text-gray-200 mb-1">Filtrer les clients</label>
              <input
                type="search"
                value={devisDecUserFilter}
                onChange={(e) => setDevisDecUserFilter(e.target.value)}
                placeholder="Email, raison sociale, SIRET…"
                className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-3 py-2 text-white text-sm"
              />
              <label className="block text-sm font-medium text-gray-200 mb-1">Client</label>
              <select
                required
                value={devisDecForm.userId}
                onChange={(e) => setDevisDecForm((f) => ({ ...f, userId: e.target.value }))}
                className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-4 py-2 text-white"
              >
                <option value="">— Sélectionner —</option>
                {devisDecUserOptions.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.email}
                    {u.raisonSociale ? ` — ${u.raisonSociale}` : ""}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-200 mb-1">
                Activités à assurer (liste tarificateur, max. 8)
              </label>
              <input
                type="search"
                value={devisDecActiviteSearch}
                onChange={(e) => setDevisDecActiviteSearch(e.target.value)}
                placeholder="Rechercher une activité (ex: étanchéité, maçonnerie...)"
                className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-3 py-2 text-white text-sm mb-2"
              />
              <div className="flex flex-col sm:flex-row gap-2 mb-3">
                <select
                  value={devisDecActivitePick}
                  onChange={(e) => setDevisDecActivitePick(e.target.value)}
                  className="flex-1 bg-[#1a1a1a] border border-gray-600 rounded-lg px-4 py-2 text-white text-sm"
                >
                  <option value="">— Choisir une activité —</option>
                  {devisDecActiviteOptions.map((act) => (
                    <option key={act} value={act} disabled={devisDecForm.activites.includes(act)}>
                      {act}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => {
                    if (!devisDecActivitePick || devisDecForm.activites.length >= 8) return
                    if (devisDecForm.activites.includes(devisDecActivitePick)) return
                    setDevisDecForm((f) => ({
                      ...f,
                      activites: [...f.activites, devisDecActivitePick],
                    }))
                    setDevisDecActivitePick("")
                  }}
                  disabled={!devisDecActivitePick || devisDecForm.activites.length >= 8}
                  className="shrink-0 px-4 py-2 rounded-lg bg-[#374151] text-white text-sm font-medium hover:bg-[#4b5563] disabled:opacity-40 disabled:pointer-events-none"
                >
                  Ajouter
                </button>
              </div>
              {devisDecActiviteOptions.length === 0 && (
                <p className="text-xs text-amber-300 mb-2">Aucune activité trouvée pour cette recherche.</p>
              )}
              {devisDecForm.activites.length === 0 ? (
                <p className="text-sm text-amber-400/90 mb-2">Au moins une activité est requise pour créer le devis.</p>
              ) : (
                <ul className="space-y-2 mb-2">
                  {devisDecForm.activites.map((act, index) => (
                    <li
                      key={`${act}-${index}`}
                      className="flex justify-between items-center gap-2 bg-[#1a1a1a] border border-gray-600 rounded-lg px-3 py-2 text-sm text-gray-100"
                    >
                      <span className="min-w-0 break-words">{act}</span>
                      <button
                        type="button"
                        onClick={() =>
                          setDevisDecForm((f) => ({
                            ...f,
                            activites: f.activites.filter((_, i) => i !== index),
                          }))
                        }
                        className="shrink-0 text-[#60a5fa] text-sm hover:underline"
                      >
                        Retirer
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <p className="text-xs text-gray-400">
                Même liste que le devis en ligne. Activité absente ?{" "}
                <Link href="/etude/domaine" className="text-[#60a5fa] hover:underline">
                  Demande d&apos;étude
                </Link>
                .
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-gray-200 mb-1">Chiffre d&apos;affaires (€)</label>
                <input
                  required
                  type="number"
                  min={0}
                  value={devisDecForm.chiffreAffaires}
                  onChange={(e) => setDevisDecForm((f) => ({ ...f, chiffreAffaires: e.target.value }))}
                  className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-4 py-2 text-white"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-200 mb-1">Prime annuelle TTC (€)</label>
                <input
                  required
                  type="number"
                  min={0}
                  step={0.01}
                  value={devisDecForm.primeAnnuelle}
                  onChange={(e) => setDevisDecForm((f) => ({ ...f, primeAnnuelle: e.target.value }))}
                  className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-4 py-2 text-white"
                />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-gray-200 mb-1">Franchise (€) — défaut barème</label>
                <input
                  type="number"
                  min={0}
                  value={devisDecForm.franchise}
                  onChange={(e) => setDevisDecForm((f) => ({ ...f, franchise: e.target.value }))}
                  placeholder={String(FRANCHISE_DECENNALE_EUR)}
                  className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-4 py-2 text-white placeholder:text-gray-500"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-200 mb-1">Plafond (€)</label>
                <input
                  type="number"
                  min={0}
                  value={devisDecForm.plafond}
                  onChange={(e) => setDevisDecForm((f) => ({ ...f, plafond: e.target.value }))}
                  className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-4 py-2 text-white"
                />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="sm:col-span-2">
                <label className="block text-sm font-medium text-gray-200 mb-1">Représentant légal (signataire)</label>
                <input
                  required
                  value={devisDecForm.representantLegal}
                  onChange={(e) => setDevisDecForm((f) => ({ ...f, representantLegal: e.target.value }))}
                  placeholder="Prénom Nom"
                  className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-4 py-2 text-white placeholder:text-gray-500"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-200 mb-1">Civilité</label>
                <select
                  value={devisDecForm.civilite}
                  onChange={(e) => setDevisDecForm((f) => ({ ...f, civilite: e.target.value }))}
                  className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-4 py-2 text-white"
                >
                  <option value="M">M</option>
                  <option value="Mme">Mme</option>
                </select>
              </div>
            </div>
            <div className="flex flex-wrap gap-6 text-sm text-gray-200">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={devisDecForm.jamaisAssure}
                  onChange={(e) => setDevisDecForm((f) => ({ ...f, jamaisAssure: e.target.checked }))}
                  className="rounded border-gray-600"
                />
                Jamais assuré (attestation non-sinistralité si besoin)
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={devisDecForm.reprisePasse}
                  onChange={(e) => setDevisDecForm((f) => ({ ...f, reprisePasse: e.target.checked }))}
                  className="rounded border-gray-600"
                />
                Reprise du passé
              </label>
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-200 mb-1">Date de création société (si jamais assuré)</label>
              <input
                type="date"
                value={devisDecForm.dateCreationSociete}
                onChange={(e) => setDevisDecForm((f) => ({ ...f, dateCreationSociete: e.target.value }))}
                className="w-full sm:w-auto bg-[#1a1a1a] border border-gray-600 rounded-lg px-4 py-2 text-white"
              />
            </div>
            <button
              type="submit"
              disabled={devisDecSubmitting}
              className="bg-[#2563eb] text-white px-4 py-2.5 rounded-lg font-medium hover:bg-[#1d4ed8] disabled:opacity-50"
            >
              {devisDecSubmitting ? "Création…" : "Créer le devis décennale"}
            </button>
          </form>
        </section>

        {/* Contrat dommage ouvrage - création depuis gestion */}
        <section id="devis-do-manuel" className="scroll-mt-24">
          <h2 className="text-lg font-semibold text-white mb-4">Créer un contrat dommage ouvrage</h2>
            <p className="text-sm text-gray-200 mb-4 max-w-2xl">
            Crée un <strong className="text-white">contrat plateforme DO</strong> rattaché au client. Le formulaire
            reste bloqué tant qu&apos;une fiche client n&apos;est pas choisie. Le client retrouve le PDF{" "}
            <strong className="text-white">Devis et conditions</strong> dans son espace client, puis paie par{" "}
            <strong className="text-white">virement bancaire via Mollie</strong>. Si le virement est reçu hors
            Mollie, utilisez <strong className="text-white">Valider le paiement</strong> dans le tableau des contrats.
            L’attestation et la facture deviennent disponibles après cet encaissement.
          </p>
          <form onSubmit={handleCreateDevisDo} className="bg-[#252525] rounded-xl p-6 border border-gray-700 space-y-4 max-w-xl mb-10">
            {data.devisDoLeads && data.devisDoLeads.length > 0 && (
              <div>
                <label className="block text-sm font-medium text-gray-200 mb-1">Préremplir depuis une demande</label>
                <select
                  value={devisDoForm.leadId}
                  onChange={(e) => {
                    const leadId = e.target.value
                    if (!leadId) {
                      setDevisDoForm((current) => ({ ...current, leadId: "" }))
                      return
                    }
                    prefillDevisDoFromLead(leadId)
                  }}
                  className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-4 py-2 text-white"
                >
                  <option value="">— Aucune —</option>
                  {data.devisDoLeads.map((l) => {
                    const match = data.users.find((u) => u.email.toLowerCase() === l.email.toLowerCase())
                    const company = l.raisonSociale ?? readDoLeadCompanyName(l.data)
                    return (
                      <option key={l.id} value={l.id}>
                        {company ? `${company} — ` : ""}
                        {l.email} — {l.coutTotal ? `${l.coutTotal.toLocaleString("fr-FR")} €` : "—"} {match ? "✓" : ""}
                      </option>
                    )
                  })}
                </select>
              </div>
            )}
            <div className="space-y-2">
              <label htmlFor="devis-do-client-filtre" className="block text-sm font-medium text-gray-200">
                Filtrer les clients
              </label>
              <input
                id="devis-do-client-filtre"
                type="search"
                value={devisDoUserFilter}
                onChange={(e) => setDevisDoUserFilter(e.target.value)}
                placeholder="Email, raison sociale, SIRET…"
                className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-3 py-2 text-white text-sm"
              />
              <label htmlFor="devis-do-client" className="block text-sm font-medium text-gray-200">
                Client (doit avoir un compte)
              </label>
              <select
                id="devis-do-client"
                value={devisDoForm.userId}
                onChange={(e) => setDevisDoForm((f) => ({ ...f, userId: e.target.value }))}
                className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-4 py-2 text-white"
                required
              >
                <option value="">Sélectionner...</option>
                {devisDoUserOptions.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.raisonSociale || u.email} ({u.email})
                  </option>
                ))}
              </select>
            </div>
            {!devisDoForm.userId ? (
              <p className="text-sm text-amber-200">
                Choisissez une fiche client pour débloquer le formulaire. Sans fiche, le contrat DO ne se crée pas.
              </p>
            ) : null}
            <fieldset disabled={!devisDoForm.userId} className="space-y-4 disabled:opacity-50">
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-gray-200 mb-1">Prime annuelle (€)</label>
                <input
                  type="number"
                  value={devisDoForm.primeAnnuelle}
                  onChange={(e) => setDevisDoForm((f) => ({ ...f, primeAnnuelle: e.target.value }))}
                  required
                  min={1}
                  className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-4 py-2 text-white"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-200 mb-1">Coût construction (€)</label>
                <input
                  type="number"
                  value={devisDoForm.coutConstruction}
                  onChange={(e) => setDevisDoForm((f) => ({ ...f, coutConstruction: e.target.value }))}
                  placeholder="Optionnel"
                  className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-4 py-2 text-white"
                />
                {(() => {
                  const cost = Number(String(devisDoForm.coutConstruction).replace(",", "."))
                  const tarif = Number.isFinite(cost) && cost > 0 ? calculerTarifDommageOuvrage(cost) : null
                  return tarif ? (
                    <p className="mt-1 text-xs text-amber-200">
                      Prime indicative {tarif.primeAnnuelle.toLocaleString("fr-FR")} €
                    </p>
                  ) : null
                })()}
              </div>
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-200 mb-1">Téléphone du souscripteur</label>
              <input
                type="tel"
                value={devisDoForm.telephone}
                onChange={(e) => setDevisDoForm((f) => ({ ...f, telephone: e.target.value }))}
                placeholder="Optionnel"
                className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-4 py-2 text-white"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-200 mb-1">Adresse de l&apos;opération *</label>
              <input
                type="text"
                required
                value={devisDoForm.adresseOperation}
                onChange={(e) => setDevisDoForm((f) => ({ ...f, adresseOperation: e.target.value }))}
                placeholder="Adresse complète du chantier"
                className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-4 py-2 text-white"
              />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-gray-200 mb-1" htmlFor="devis-do-type">
                  Type de construction
                </label>
                <select
                  id="devis-do-type"
                  value={devisDoForm.typeConstruction}
                  onChange={(e) => setDevisDoForm((f) => ({ ...f, typeConstruction: e.target.value }))}
                  className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-4 py-2 text-white"
                >
                  <option value="">—</option>
                  <option value="Maison unifamiliale">Maison unifamiliale</option>
                  <option value="Maison jumelée">Maison jumelée</option>
                  <option value="Immeuble logements">Immeuble logements</option>
                  <option value="Immeuble de bureaux">Immeuble de bureaux</option>
                  <option value="Établissement de soins, sportif ou culturel">Établissement de soins, sportif ou culturel</option>
                  <option value="Bâtiment industriel">Bâtiment industriel</option>
                  <option value="Autres">Autres</option>
                  <option value="Construction neuve">Construction neuve</option>
                  <option value="Extension">Extension</option>
                  <option value="Rénovation">Rénovation</option>
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-200 mb-1">Clos et couvert</label>
                <select
                  value={devisDoForm.closCouvert}
                  onChange={(e) => {
                    const value = e.target.value
                    setDevisDoForm((f) => ({
                      ...f,
                      closCouvert: value,
                      lotsCouverts: value === "oui" ? lotsParDefaut(true) : value === "non" ? lotsParDefaut(false) : [],
                    }))
                  }}
                  className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-4 py-2 text-white"
                >
                  <option value="">—</option>
                  <option value="oui">Oui</option>
                  <option value="non">Non</option>
                </select>
              </div>
            </div>
            <DoLotsCouvertsPicker
              tone="dark"
              lots={devisDoForm.lotsCouverts}
              onChange={(lots) =>
                setDevisDoForm((current) => ({
                  ...current,
                  lotsCouverts: lots,
                  closCouvert: lots.length === 0 ? "" : estClosEtCouvert(lots) ? "oui" : "non",
                }))
              }
            />
            <div>
              <label className="block text-sm font-medium text-gray-200 mb-1">Destination</label>
              <select
                value={devisDoForm.destination}
                onChange={(e) => setDevisDoForm((f) => ({ ...f, destination: e.target.value }))}
                className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-4 py-2 text-white"
              >
                <option value="">—</option>
                <option value="Usage personnel">Usage personnel</option>
                <option value="Location">Location</option>
                <option value="Vente">Vente</option>
                <option value="Exploitation directe">Exploitation directe</option>
              </select>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-gray-200 mb-1">Frais de gestion (€)</label>
                <input
                  type="number"
                  value={devisDoForm.fraisGestion}
                  onChange={(e) => setDevisDoForm((f) => ({ ...f, fraisGestion: e.target.value }))}
                  placeholder="0"
                  min={0}
                  className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-4 py-2 text-white"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-200 mb-1">Frais de courtage (€)</label>
                <input
                  type="number"
                  value={devisDoForm.fraisCourtage}
                  onChange={(e) => setDevisDoForm((f) => ({ ...f, fraisCourtage: e.target.value }))}
                  placeholder="0"
                  min={0}
                  className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-4 py-2 text-white"
                />
              </div>
            </div>
            </fieldset>
            <button
              type="submit"
              disabled={devisDoSubmitting || !devisDoForm.userId}
              className="bg-[#2563eb] text-white px-6 py-2 rounded-xl hover:bg-[#1d4ed8] disabled:opacity-50 font-medium"
            >
              {devisDoSubmitting ? "Création..." : "Créer le contrat DO"}
            </button>
          </form>
        </section>

        <section id="rc-fabriquant-contrat" className="scroll-mt-24 bg-[#252525] rounded-xl p-6 border border-gray-700 space-y-4">
          <h2 className="text-lg font-semibold text-white">Créer un contrat RC Fabriquant</h2>
          <p className="text-sm text-gray-200 max-w-3xl">
            Choisissez la demande du client. Le générateur reprend la société, le SIRET, l&apos;activité, le type de
            produit, la zone, le chiffre d&apos;affaires et les autres réponses, puis prépare le devis, la fiche
            d&apos;information et le contrat. Aucun email, aucune signature et aucun paiement.
          </p>
          <p className="text-xs text-amber-200/80 border border-amber-900/40 rounded-lg px-3 py-2 bg-amber-950/20">
            Les montants imprimés restent le plafond 2&nbsp;500&nbsp;000&nbsp;€, la franchise 5&nbsp;000&nbsp;€ et la
            protection juridique 20&nbsp;000&nbsp;€. La prime est celle que vous confirmez ici.
          </p>
          <div className="space-y-2">
            <label className="text-sm text-gray-300" htmlFor="rc-contrat-demande">
              Demande du client
            </label>
            <select
              id="rc-contrat-demande"
              value={rcContratLeadId}
              onChange={(e) => selectRcContratLead(e.target.value)}
              className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-3 py-2 text-white text-sm"
            >
              <option value="">— Choisir une demande client —</option>
              {(data.devisRcFabriquantLeads ?? []).map((lead) => {
                const demande = parseRcFabDemande(lead.data, lead.email)
                return (
                  <option key={lead.id} value={lead.id}>
                    {rcFabContratOptionLabel(demande, lead.createdAt)}
                  </option>
                )
              })}
            </select>
          </div>
          {rcContratDemande ? (
            <div className="rounded-lg border border-gray-700 bg-[#1a1a1a] p-4">
              <p className="text-sm font-medium text-white mb-2">Ce que le client a demandé</p>
              <ul className="space-y-1 text-sm text-gray-200">
                {rcContratLines.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
              {rcContratIndicative != null ? (
                <p className="text-xs text-gray-400 mt-3">
                  Prime indicative interne : {rcContratIndicative.toLocaleString("fr-FR")} € TTC. Elle ne s&apos;imprime
                  que si vous la laissez dans le champ prime.
                </p>
              ) : null}
            </div>
          ) : (
            <p className="text-sm text-gray-400">Aucune demande sélectionnée.</p>
          )}
          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-2">
              <label className="text-sm text-gray-300">Référence dossier</label>
              <input
                value={rcContratRef}
                onChange={(e) => setRcContratRef(e.target.value)}
                className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-3 py-2 text-white text-sm"
                placeholder="RCFAB-1234"
              />
            </div>
            <div className="space-y-2">
              <label className="text-sm text-gray-300">Échéancier</label>
              <select
                value={rcContratPeriodicity}
                onChange={(e) =>
                  setRcContratPeriodicity(
                    e.target.value as "mensuel" | "trimestriel" | "semestriel" | "annuel"
                  )
                }
                className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-3 py-2 text-white text-sm"
              >
                <option value="mensuel">Mensuel (12 échéances)</option>
                <option value="trimestriel">Trimestriel (4 échéances)</option>
                <option value="semestriel">Semestriel (2 échéances)</option>
                <option value="annuel">Annuel (1 échéance)</option>
              </select>
            </div>
            <div className="space-y-2">
              <label className="text-sm text-gray-300">Prime annuelle TTC (€)</label>
              <input
                type="number"
                min={0}
                step="0.01"
                value={rcContratPrime}
                onChange={(e) => setRcContratPrime(e.target.value)}
                className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-3 py-2 text-white text-sm"
                placeholder="Ex. 2400"
              />
            </div>
            <div className="space-y-2">
              <label className="text-sm text-gray-300">Prime annuelle HT (€) — optionnel</label>
              <input
                type="number"
                min={0}
                step="0.01"
                value={rcContratPrimeHt}
                onChange={(e) => setRcContratPrimeHt(e.target.value)}
                className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-3 py-2 text-white text-sm"
                placeholder="Ex. 2000"
              />
            </div>
          </div>
          <button
            type="button"
            disabled={rcContratGenerating || !rcContratLeadId}
            onClick={async () => {
              if (!rcContratLeadId) {
                setToast({ message: "Choisissez une demande client.", type: "error" })
                return
              }
              const primeTtc = Number(rcContratPrime.replace(",", "."))
              if (!Number.isFinite(primeTtc) || primeTtc <= 0) {
                setToast({ message: "Indiquez une prime annuelle TTC valide (> 0).", type: "error" })
                return
              }
              const primeHtTrim = rcContratPrimeHt.trim()
              const primeHt = primeHtTrim.length > 0 ? Number(primeHtTrim.replace(",", ".")) : undefined
              if (primeHt != null && (!Number.isFinite(primeHt) || primeHt <= 0)) {
                setToast({ message: "Prime annuelle HT invalide.", type: "error" })
                return
              }
              setRcContratGenerating(true)
              try {
                const res = await fetch("/api/gestion/rc-fabriquant-lead/generer-contrat", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    leadId: rcContratLeadId,
                    devisReference: rcContratRef.trim(),
                    primeAnnuelleTtc: primeTtc,
                    ...(primeHt != null ? { primeAnnuelleHt: primeHt } : {}),
                    periodicite: rcContratPeriodicity,
                  }),
                })
                if (!res.ok) {
                  const json = await readResponseJson<{ error?: string }>(res)
                  throw new Error(json.error || "Le contrat n'a pas pu être généré.")
                }
                const blob = await res.blob()
                const url = URL.createObjectURL(blob)
                const link = document.createElement("a")
                const match = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") || "")
                link.href = url
                link.download = match?.[1] || "contrat-rc-fabricant.zip"
                document.body.appendChild(link)
                link.click()
                link.remove()
                URL.revokeObjectURL(url)
                setToast({
                  message: "Dossier généré : devis, fiche d'information et contrat. Aucun email n'a été envoyé.",
                  type: "success",
                })
              } catch (err) {
                setToast({
                  message: err instanceof Error ? err.message : "Le contrat n'a pas pu être généré.",
                  type: "error",
                })
              } finally {
                setRcContratGenerating(false)
              }
            }}
            className="px-4 py-2 rounded-lg bg-teal-600 text-white text-sm font-medium hover:bg-teal-500 disabled:opacity-50"
          >
            {rcContratGenerating ? "Génération…" : "Générer le contrat"}
          </button>
        </section>
        </>
        ) : null}

        {/* Demandes devis DO en attente */}
        {data.devisRcFabriquantLeads && data.devisRcFabriquantLeads.length > 0 && (
          <section id="rc-fabriquant-leads" className="scroll-mt-24">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-semibold text-white">Demandes RC Fabriquant</h2>
              <div className="flex flex-wrap gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => setRcFabFilter("all")}
                  className={`px-2.5 py-1 rounded border ${
                    rcFabFilter === "all"
                      ? "bg-[#2563eb]/30 border-[#2563eb] text-white"
                      : "bg-[#1f1f1f] border-gray-600 text-gray-200 hover:border-gray-500"
                  }`}
                >
                  Toutes ({data.devisRcFabriquantLeads.length})
                </button>
                <button
                  type="button"
                  onClick={() => setRcFabFilter("a_traiter")}
                  className={`px-2.5 py-1 rounded border ${
                    rcFabFilter === "a_traiter"
                      ? "bg-amber-900/40 border-amber-600 text-amber-100"
                      : "bg-[#1f1f1f] border-gray-600 text-gray-200 hover:border-gray-500"
                  }`}
                >
                  À traiter
                </button>
                <button
                  type="button"
                  onClick={() => setRcFabFilter("sla72h")}
                  className={`px-2.5 py-1 rounded border ${
                    rcFabFilter === "sla72h"
                      ? "bg-red-900/40 border-red-600 text-red-100"
                      : "bg-[#1f1f1f] border-gray-600 text-gray-200 hover:border-gray-500"
                  }`}
                >
                  SLA 72h+
                </button>
              </div>
            </div>
            <p className="text-sm text-gray-200 mb-4 max-w-3xl">
              Statut et notes sont visibles uniquement en gestion. Aucun refus ni tarif n’est communiqué automatiquement au
              prospect — tout passe par votre action. Vous pouvez créer l’espace client puis lancer un dossier étude natif
              (devis + contrat + attestation selon paiement) directement depuis cette table.
            </p>
            <DashboardListNote
              shown={visibleRcFabriquantLeads.length}
              total={filteredRcFabriquantLeads.length}
              subject="demandes"
            />
            <div className="bg-[#252525] rounded-xl overflow-x-auto border border-gray-700 -mx-4 sm:mx-0 px-4 sm:px-0">
              <table className="w-full text-sm min-w-[720px]">
                <thead>
                  <tr className="border-b border-gray-700">
                    <th className="text-left p-3 sm:p-4 font-medium">Email</th>
                    <th className="text-left p-3 sm:p-4 font-medium">Société</th>
                    <th className="text-left p-3 sm:p-4 font-medium hidden lg:table-cell">Activité</th>
                    <th className="text-left p-3 sm:p-4 font-medium">Statut</th>
                    <th className="text-left p-3 sm:p-4 font-medium min-w-[200px]">Notes internes</th>
                    <th className="text-left p-3 sm:p-4 font-medium hidden sm:table-cell">Reçu</th>
                    <th className="text-left p-3 sm:p-4 font-medium">Suivi</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredRcFabriquantLeads.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="p-4 text-gray-200">
                        Aucune demande RC Fabriquant pour ce filtre/recherche.
                      </td>
                    </tr>
                  ) : (
                    visibleRcFabriquantLeads.map((d) => {
                    const leadData = parseRcFabLeadData(d.data || "{}")
                    const rs = leadData.raisonSociale || ""
                    const act = leadData.activiteFabrication || ""
                    const draft = getRcFabLeadDraft(d, rcFabDrafts)
                    const serverSt = normalizeRcFabriquantLeadStatut(d.statut)
                    const serverNotes = d.notesInternes ?? ""
                    const dirty =
                      draft.statut !== serverSt || draft.notes.trim() !== serverNotes.trim()
                    const matchedUser =
                      d.matchedUser ??
                      data.users.find((u) => u.email.toLowerCase() === d.email.toLowerCase()) ??
                      null
                    const propositionCopy = d.copyTrace?.proposition
                    const signatureCopy = d.copyTrace?.signature
                    const leadAgeHours = typeof d.slaHours === "number" ? d.slaHours : null
                    const leadSla = leadAgeHours != null ? getSlaBadge(leadAgeHours) : null
                    return (
                      <tr id={`lead-rc-${d.id}`} key={d.id} className="scroll-mt-24 border-b border-gray-700/50 align-top">
                        <td className="p-3 sm:p-4">{d.email}</td>
                        <td className="p-3 sm:p-4">{rs || "—"}</td>
                        <td className="p-3 sm:p-4 hidden lg:table-cell max-w-[220px]">
                          <span className="line-clamp-3" title={act}>
                            {act || "—"}
                          </span>
                        </td>
                        <td className="p-3 sm:p-4">
                          <select
                            value={draft.statut}
                            onChange={(e) =>
                              setRcFabDrafts((p) => ({
                                ...p,
                                [d.id]: { ...getRcFabLeadDraft(d, p), statut: e.target.value },
                              }))
                            }
                            className="w-full max-w-[11rem] rounded-lg border border-gray-600 bg-[#1a1a1a] text-gray-100 px-2 py-2 text-xs sm:text-sm"
                            aria-label={`Statut pour ${d.email}`}
                          >
                            {RC_FABRIQUANT_LEAD_STATUT_VALUES.map((v) => (
                              <option key={v} value={v}>
                                {RC_FABRIQUANT_LEAD_STATUT_LABELS[v]}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="p-3 sm:p-4">
                          <textarea
                            value={draft.notes}
                            onChange={(e) =>
                              setRcFabDrafts((p) => ({
                                ...p,
                                [d.id]: { ...getRcFabLeadDraft(d, p), notes: e.target.value },
                              }))
                            }
                            rows={2}
                            placeholder="Mémo interne…"
                            className="w-full min-w-[180px] rounded-lg border border-gray-600 bg-[#1a1a1a] text-gray-100 px-2 py-2 text-xs sm:text-sm placeholder:text-gray-500"
                            aria-label={`Notes internes pour ${d.email}`}
                          />
                        </td>
                        <td className="p-3 sm:p-4 hidden sm:table-cell whitespace-nowrap text-gray-200">
                          <div className="flex flex-col gap-1">
                            <span>{new Date(d.createdAt).toLocaleDateString("fr-FR")}</span>
                            {leadSla ? (
                              <span
                                className={`inline-block text-[10px] uppercase tracking-wide px-2 py-0.5 rounded w-fit ${leadSla.className}`}
                              >
                                {leadSla.label} ({leadAgeHours}h)
                              </span>
                            ) : null}
                          </div>
                        </td>
                        <td className="p-3 sm:p-4">
                          <div className="flex flex-col gap-2 max-w-[11rem]">
                            <button
                              type="button"
                              disabled={!dirty || rcFabSavingId === d.id}
                              onClick={async () => {
                                const cur = getRcFabLeadDraft(d, rcFabDrafts)
                                setRcFabSavingId(d.id)
                                try {
                                  const res = await fetch(`/api/gestion/rc-fabriquant-lead/${d.id}`, {
                                    method: "PATCH",
                                    headers: { "Content-Type": "application/json" },
                                    body: JSON.stringify({
                                      statut: cur.statut,
                                      notesInternes: cur.notes.trim() === "" ? null : cur.notes.trim(),
                                    }),
                                  })
                                  const json = await readResponseJson<{ error?: string }>(res)
                                  if (!res.ok) throw new Error(json.error || "Erreur")
                                  setRcFabDrafts((p) => {
                                    const next = { ...p }
                                    delete next[d.id]
                                    return next
                                  })
                                  setToast({ message: "Suivi RC Fabriquant enregistré", type: "success" })
                                  const dashRes = await fetch("/api/gestion/dashboard")
                                  if (dashRes.ok) setData(await readResponseJson<DashboardData>(dashRes))
                                } catch (err) {
                                  setToast({
                                    message: err instanceof Error ? err.message : "Erreur",
                                    type: "error",
                                  })
                                } finally {
                                  setRcFabSavingId(null)
                                }
                              }}
                              className="text-sm font-medium min-h-[44px] px-3 py-2 rounded-lg bg-teal-700 text-white hover:bg-teal-600 disabled:opacity-40 disabled:pointer-events-none"
                            >
                              {rcFabSavingId === d.id ? "…" : "Enregistrer"}
                            </button>
                            <button
                              type="button"
                              disabled={
                                normalizeRcFabriquantLeadStatut(d.statut) === "refuse" ||
                                rcFabEtudeSubmitting
                              }
                              title={
                                matchedUser
                                  ? "Créer un devis étude RC Fabriquant avec signature électronique"
                                  : "Créez d’abord l’espace client"
                              }
                              onClick={() => {
                                if (!matchedUser) return
                                const defaultPrime =
                                  d.primeProposee != null && d.primeProposee > 0
                                    ? Math.round(d.primeProposee * 100) / 100
                                    : 0
                                const defaultPrimeHt =
                                  defaultPrime > 0 ? Math.round((defaultPrime / 1.2) * 100) / 100 : 0
                                setRcFabEtudeModal({
                                  leadId: d.id,
                                  userId: matchedUser.id,
                                  email: d.email,
                                  raisonSociale: rs || d.email,
                                  devisReference: `RCFAB-${d.id.slice(-8).toUpperCase()}`,
                                  primeAnnuelleTtc: defaultPrime > 0 ? String(defaultPrime) : "",
                                  primeAnnuelleHt: defaultPrimeHt > 0 ? String(defaultPrimeHt) : "",
                                  periodicite: "trimestriel",
                                  produitLabel: "RC Fabriquant — étude personnalisée",
                                })
                              }}
                              className="text-sm font-medium min-h-[44px] px-3 py-2 rounded-lg border border-emerald-500/70 text-emerald-100 hover:bg-emerald-900/40 disabled:opacity-40 disabled:pointer-events-none"
                            >
                              Créer dossier étude
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                selectRcContratLead(d.id)
                                ouvrirOutil("rc-fabriquant-contrat")
                              }}
                              className="text-sm font-medium min-h-[44px] px-3 py-2 rounded-lg border border-teal-400/70 text-teal-50 hover:bg-teal-900/40"
                            >
                              Préparer le contrat
                            </button>
                            <button
                              type="button"
                              disabled={
                                normalizeRcFabriquantLeadStatut(d.statut) === "refuse" ||
                                rcFabPropositionSubmitting
                              }
                              title={
                                normalizeRcFabriquantLeadStatut(d.statut) === "refuse"
                                  ? "Lead refusé — pas d’envoi"
                                  : "Envoyer l’e-mail de proposition au prospect"
                              }
                              onClick={() => {
                                setRcFabPropositionPrime(
                                  d.primeProposee != null && d.primeProposee > 0
                                    ? String(d.primeProposee)
                                    : ""
                                )
                                setRcFabPropositionMessage("")
                                setRcFabPropositionModal({
                                  id: d.id,
                                  email: d.email,
                                  raisonSociale: rs || d.email,
                                })
                              }}
                              className="text-sm font-medium min-h-[44px] px-3 py-2 rounded-lg border border-teal-500/70 text-teal-100 hover:bg-teal-900/40 disabled:opacity-40 disabled:pointer-events-none"
                            >
                              E-mail proposition
                            </button>
                            {matchedUser ? (
                              <Link
                                href={`/gestion/clients/${matchedUser.id}`}
                                className="text-sm font-medium min-h-[44px] px-3 py-2 rounded-lg border border-[#2563eb]/60 text-[#93c5fd] hover:bg-[#2563eb]/20 inline-flex items-center justify-center"
                              >
                                Fiche client
                              </Link>
                            ) : (
                              <button
                                type="button"
                                disabled={creatingLeadAccountId === d.id}
                                onClick={() => void handleCreateLeadAccount(d.id, "rc_fabriquant")}
                                className="text-sm font-medium min-h-[44px] px-3 py-2 rounded-lg border border-sky-500/70 text-sky-200 hover:bg-sky-900/30 disabled:opacity-40 disabled:pointer-events-none"
                              >
                                {creatingLeadAccountId === d.id ? "Création..." : "Créer espace client"}
                              </button>
                            )}
                            {(propositionCopy || signatureCopy) && (
                              <div className="pt-1 text-[11px] text-gray-300 space-y-1">
                                {propositionCopy ? (
                                  <p>
                                    Copie proposition :{" "}
                                    <span className={propositionCopy.copySent ? "text-emerald-300" : "text-amber-300"}>
                                      {propositionCopy.copySent ? "envoyée" : "non envoyée"}
                                    </span>{" "}
                                    ({new Date(propositionCopy.sentAt).toLocaleDateString("fr-FR")})
                                  </p>
                                ) : null}
                                {signatureCopy ? (
                                  <p>
                                    Copie signature :{" "}
                                    <span className={signatureCopy.copySent ? "text-emerald-300" : "text-amber-300"}>
                                      {signatureCopy.copySent ? "envoyée" : "non envoyée"}
                                    </span>{" "}
                                    ({new Date(signatureCopy.sentAt).toLocaleDateString("fr-FR")})
                                  </p>
                                ) : null}
                              </div>
                            )}
                          </div>
                        </td>
                      </tr>
                    )
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {data.devisAssuranceTitreLeads && data.devisAssuranceTitreLeads.length > 0 && (
          <section id="assurance-titre-leads" className="scroll-mt-24">
            <h2 className="text-lg font-semibold text-white mb-2">Demandes Assurance titre</h2>
            <p className="text-sm text-gray-200 mb-4 max-w-3xl">
              Ces leads passent par une étude sur dossier. Une fois l&apos;espace client créé, vous pouvez préremplir le
              module « Devis PDF personnalisé » pour envoyer une proposition digitale à signer, puis encaisser le paiement
              dans l&apos;espace client.
            </p>
            <DashboardListNote shown={visibleTitreLeads.length} total={filteredTitreLeads.length} subject="demandes" />
            <div className="bg-[#252525] rounded-xl overflow-x-auto border border-gray-700 -mx-4 sm:mx-0 px-4 sm:px-0">
              <table className="w-full text-sm min-w-[760px]">
                <thead>
                  <tr className="border-b border-gray-700">
                    <th className="text-left p-3 sm:p-4 font-medium">Email</th>
                    <th className="text-left p-3 sm:p-4 font-medium">Contact / structure</th>
                    <th className="text-left p-3 sm:p-4 font-medium">Dossier</th>
                    <th className="text-left p-3 sm:p-4 font-medium">Statut</th>
                    <th className="text-left p-3 sm:p-4 font-medium">Notes</th>
                    <th className="text-left p-3 sm:p-4 font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredTitreLeads.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="p-4 text-gray-200">Aucune demande pour cette recherche.</td>
                    </tr>
                  ) : visibleTitreLeads.map((d) => {
                    const leadData = parseAssuranceTitreLeadData(d.data || "{}")
                    const matchedUser =
                      d.matchedUser ??
                      data.users.find((u) => u.email.toLowerCase() === d.email.toLowerCase()) ??
                      null
                    return (
                      <tr id={`lead-titre-${d.id}`} key={d.id} className="scroll-mt-24 border-b border-gray-700/50 align-top">
                        <td className="p-3 sm:p-4">{d.email}</td>
                        <td className="p-3 sm:p-4">
                          <p className="text-gray-100">{leadData.nomComplet || "—"}</p>
                          <p className="text-xs text-gray-400">
                            {leadData.raisonSociale || matchedUser?.raisonSociale || "Aucune structure déclarée"}
                          </p>
                        </td>
                        <td className="p-3 sm:p-4">
                          <div className="space-y-1 text-xs text-gray-200 max-w-[240px]">
                            <p>{leadData.typeOperationLabel || "Opération non renseignée"}</p>
                            <p>{leadData.typeBienLabel || "Bien non renseigné"}</p>
                            <p>{leadData.villeBien || "Ville non renseignée"}</p>
                            {leadData.besoinPrincipalLabel ? <p>{leadData.besoinPrincipalLabel}</p> : null}
                            {leadData.montantOperation ? (
                              <p>{leadData.montantOperation.toLocaleString("fr-FR")} €</p>
                            ) : null}
                          </div>
                        </td>
                        <td className="p-3 sm:p-4">
                          <span className="inline-flex rounded-full border border-violet-500/40 bg-violet-900/20 px-2.5 py-1 text-xs text-violet-100">
                            {d.statut || "a_traiter"}
                          </span>
                        </td>
                        <td className="p-3 sm:p-4 max-w-[220px] text-xs text-gray-300">
                          {d.notesInternes?.trim() ? d.notesInternes : "—"}
                        </td>
                        <td className="p-3 sm:p-4">
                          <div className="flex flex-col gap-2 max-w-[12rem]">
                            {matchedUser ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() => {
                                    prefillCustomDevisForProduct({
                                      productType: "assurance_titre",
                                      userId: matchedUser.id,
                                      userFilter: matchedUser.email || d.email,
                                      label: "Assurance titre — proposition digitale",
                                      reference: `TITRE-${d.id.slice(-8).toUpperCase()}`,
                                      sourceLeadType: "assurance_titre",
                                      sourceLeadId: d.id,
                                      coverageYears: "10",
                                    })
                                    setToast({
                                      message: "Formulaire PDF prérempli pour Assurance titre.",
                                      type: "success",
                                    })
                                  }}
                                  className="text-sm font-medium min-h-[44px] px-3 py-2 rounded-lg border border-violet-500/70 text-violet-100 hover:bg-violet-900/30"
                                >
                                  Préparer la proposition digitale
                                </button>
                                <Link
                                  href={`/gestion/clients/${matchedUser.id}`}
                                  className="text-sm font-medium min-h-[44px] px-3 py-2 rounded-lg border border-[#2563eb]/60 text-[#93c5fd] hover:bg-[#2563eb]/20 inline-flex items-center justify-center"
                                >
                                  Fiche client
                                </Link>
                              </>
                            ) : (
                              <button
                                type="button"
                                disabled={creatingLeadAccountId === d.id}
                                onClick={() => void handleCreateLeadAccount(d.id, "assurance_titre")}
                                className="text-sm font-medium min-h-[44px] px-3 py-2 rounded-lg border border-sky-500/70 text-sky-200 hover:bg-sky-900/30 disabled:opacity-40 disabled:pointer-events-none"
                              >
                                {creatingLeadAccountId === d.id ? "Création..." : "Créer espace client"}
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {data.devisDoLeads && data.devisDoLeads.length > 0 && (
          <section id={DO_DEVIS_LEADS_SECTION_ID} className="scroll-mt-24">
            <h2 className="text-lg font-semibold text-white mb-2">Demandes devis dommage ouvrage</h2>
            <p className="text-sm text-gray-300 mb-4">
              Toutes les demandes reçues. Le voyant vert signale qu&apos;un devis est déjà émis pour cet e-mail.
            </p>
            {visibleDevisDoLeads.length === 0 ? (
              <p className="text-sm text-gray-300">
                {searchQuery.trim()
                  ? "Aucune demande ne correspond à la recherche."
                  : "Aucune demande."}
              </p>
            ) : (
            <div className="bg-[#252525] rounded-xl overflow-x-auto border border-gray-700 -mx-4 sm:mx-0 px-4 sm:px-0">
              <table className="w-full text-sm min-w-[400px]">
                <thead>
                  <tr className="border-b border-gray-700">
                    <th className="text-left p-3 sm:p-4 font-medium">Société</th>
                    <th className="text-left p-3 sm:p-4 font-medium">Chantier</th>
                    <th className="text-left p-3 sm:p-4 font-medium">Email</th>
                    <th className="text-left p-3 sm:p-4 font-medium">Coût</th>
                    <th className="text-left p-3 sm:p-4 font-medium hidden sm:table-cell">Date</th>
                    <th className="text-left p-3 sm:p-4 font-medium">Client</th>
                    <th className="text-left p-3 sm:p-4 font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleDevisDoLeads.map((d) => {
                    const matchingUserId = d.userId ?? data.users.find((u) => u.email.toLowerCase() === d.email.toLowerCase())?.id
                    const company = d.raisonSociale ?? readDoLeadCompanyName(d.data)
                    const chantier = d.chantier ?? readDoLeadChantier(d.data)
                    const chantierLine = [chantier.typeOuvrage, chantier.destination].filter(Boolean).join(" · ")
                    const contactLine = [chantier.ville, chantier.telephone].filter(Boolean).join(" · ")
                    return (
                      <tr id={doDevisLeadRowId(d.id)} key={d.id} className="scroll-mt-24 border-b border-gray-700/50">
                        <td className="p-3 sm:p-4">
                          <div className="flex items-center gap-2">
                            {d.hasDevis ? (
                              <span
                                className="inline-block h-2.5 w-2.5 shrink-0 rounded-full bg-green-400"
                                title="Devis émis"
                                aria-label="Devis émis"
                              />
                            ) : null}
                            <span>{company || "—"}</span>
                          </div>
                          {d.hasDevis ? <div className="mt-1 text-xs text-green-400">Devis émis</div> : null}
                        </td>
                        <td className="p-3 sm:p-4">
                          <div>{chantierLine || "—"}</div>
                          {contactLine ? <div className="text-xs text-gray-300 mt-1">{contactLine}</div> : null}
                        </td>
                        <td className="p-3 sm:p-4">{d.email}</td>
                        <td className="p-3 sm:p-4">
                          <div>{d.coutTotal ? `${d.coutTotal.toLocaleString("fr-FR")} €` : "—"}</div>
                          {d.coutTotal && d.coutTotal > 0 ? (
                            <div className="text-xs text-amber-200 mt-1">
                              Prime indicative{" "}
                              {calculerTarifDommageOuvrage(d.coutTotal)?.primeAnnuelle.toLocaleString("fr-FR") ?? "—"} €
                            </div>
                          ) : null}
                        </td>
                        <td className="p-3 sm:p-4 hidden sm:table-cell">{new Date(d.createdAt).toLocaleDateString("fr-FR")}</td>
                        <td className="p-3 sm:p-4">
                          {matchingUserId ? (
                            <span className="text-green-400">✓ Compte existant</span>
                          ) : (
                            <span className="text-gray-400">Pas de fiche</span>
                          )}
                        </td>
                        <td className="p-3 sm:p-4">
                          <div className="flex flex-col items-start gap-2">
                            {!matchingUserId ? (
                              <button
                                type="button"
                                disabled={creatingLeadAccountId === d.id}
                                onClick={() => void handleCreateLeadAccount(d.id, "dommage_ouvrage")}
                                className="text-sm text-[#2563eb] hover:text-[#1d4ed8] font-medium min-h-[44px] inline-flex items-center px-1 disabled:opacity-40 disabled:pointer-events-none"
                              >
                                {creatingLeadAccountId === d.id ? "Création..." : "Créer le compte"}
                              </button>
                            ) : (
                              <Link
                                href={`/gestion/clients/${matchingUserId}`}
                                className="text-sm font-medium text-[#93c5fd] hover:text-white min-h-[44px] inline-flex items-center"
                              >
                                Fiche client
                              </Link>
                            )}
                            <button
                              type="button"
                              disabled={!matchingUserId}
                              title={matchingUserId ? undefined : "Créez d'abord la fiche client."}
                              onClick={() => prefillDevisDoFromLead(d.id)}
                              className="text-sm font-medium text-gray-100 min-h-[44px] inline-flex items-center px-1 hover:text-white disabled:opacity-40 disabled:pointer-events-none"
                            >
                              Préparer le devis
                            </button>
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            )}
          </section>
        )}

        {outilsOuverts ? (
        <section id="creer-avenant" className="scroll-mt-24">
          <h2 className="text-lg font-semibold text-white mb-4">Créer un avenant</h2>
          <p className="text-sm text-gray-200 mb-4 max-w-2xl">
            La recherche du tableau ne change pas cette liste. Une fois le client choisi, ses contrats
            sont repris depuis sa fiche, y compris ceux qui ne sont plus affichés dans le tableau.
          </p>
          <form onSubmit={handleCreateAvenant} className="bg-[#252525] rounded-xl p-6 border border-gray-700 space-y-4 max-w-xl">
            <div className="space-y-2">
              <label htmlFor="avenant-client-filtre" className="block text-sm font-medium text-gray-200">
                Filtrer les clients
              </label>
              <input
                id="avenant-client-filtre"
                type="search"
                value={avenantUserFilter}
                onChange={(e) => setAvenantUserFilter(e.target.value)}
                placeholder="Email, raison sociale, SIRET…"
                className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-3 py-2 text-white text-sm"
              />
              <label htmlFor="avenant-client" className="block text-sm font-medium text-gray-200">
                Client
              </label>
              <select
                id="avenant-client"
                value={avenantForm.userId}
                onChange={(e) =>
                  setAvenantForm((f) => ({ ...f, userId: e.target.value, contractNumero: "" }))
                }
                className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-4 py-2 text-white"
                required
              >
                <option value="">Sélectionner...</option>
                {avenantUserOptions.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.raisonSociale || u.email} ({u.email})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="avenant-contrat" className="block text-sm font-medium text-gray-200 mb-1">
                N° contrat
              </label>
              <select
                id="avenant-contrat"
                value={avenantForm.contractNumero}
                onChange={(e) => setAvenantForm((f) => ({ ...f, contractNumero: e.target.value }))}
                className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-4 py-2 text-white"
                required
                disabled={!avenantForm.userId}
              >
                <option value="">
                  {avenantForm.userId ? "Sélectionner..." : "Choisissez d'abord un client"}
                </option>
                {avenantContractChoices.map((c) => (
                  <option key={c.id} value={c.numero}>{c.numero}</option>
                ))}
              </select>
              {avenantForm.userId && avenantContractsLoading ? (
                <p className="mt-2 text-xs text-gray-400">Chargement des contrats de la fiche…</p>
              ) : null}
              {avenantContractsError ? (
                <p className="mt-2 text-xs text-amber-200">{avenantContractsError}</p>
              ) : null}
              {avenantForm.userId && !avenantContractsLoading && !avenantContractsError && avenantContractChoices.length === 0 ? (
                <p className="mt-2 text-xs text-gray-400">Aucun contrat sur cette fiche.</p>
              ) : null}
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-gray-200 mb-1">Nouveau CA (€)</label>
                <input
                  type="number"
                  value={avenantForm.chiffreAffaires}
                  onChange={(e) => setAvenantForm((f) => ({ ...f, chiffreAffaires: e.target.value }))}
                  placeholder="Optionnel"
                  className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-4 py-2 text-white"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-200 mb-1">Nouvelle prime (€)</label>
                <input
                  type="number"
                  value={avenantForm.primeAnnuelle}
                  onChange={(e) => setAvenantForm((f) => ({ ...f, primeAnnuelle: e.target.value }))}
                  placeholder="Optionnel"
                  className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-4 py-2 text-white"
                />
              </div>
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-200 mb-1">Nouvelles activités (séparées par des virgules)</label>
              <input
                type="text"
                value={avenantForm.activites}
                onChange={(e) => setAvenantForm((f) => ({ ...f, activites: e.target.value }))}
                placeholder="Optionnel"
                className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-4 py-2 text-white"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-200 mb-1">Motif</label>
              <input
                type="text"
                value={avenantForm.motif}
                onChange={(e) => setAvenantForm((f) => ({ ...f, motif: e.target.value }))}
                placeholder="Modification contractuelle"
                className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-4 py-2 text-white"
              />
            </div>
            <p className="text-sm text-sky-400/90">
              Frais d&apos;avenant : 60 € — reportés automatiquement sur la prochaine échéance de prélèvement.
            </p>
            <button
              type="submit"
              disabled={avenantSubmitting}
              className="bg-[#2563eb] text-white px-6 py-2 rounded-xl hover:bg-[#1d4ed8] disabled:opacity-50 font-medium"
            >
              {avenantSubmitting ? "Création..." : "Créer l'avenant"}
            </button>
          </form>
        </section>
        ) : null}

        {/* Liste des avenants - historique par client */}
        <section>
          <h2 className="text-lg font-semibold text-white mb-4">Historique des avenants</h2>
          <DashboardListNote shown={visibleAvenants.length} total={filteredAvenants.length} subject="avenants" />
          <div className="bg-[#252525] rounded-xl overflow-x-auto border border-gray-700 -mx-4 sm:mx-0 px-4 sm:px-0">
            <table className="w-full text-sm min-w-[400px]">
              <thead>
                <tr className="border-b border-gray-700">
                  <th className="text-left p-4 font-medium">N° avenant</th>
                  <th className="text-left p-4 font-medium">Client</th>
                  <th className="text-left p-4 font-medium">Contrat modifié</th>
                  <th className="text-left p-4 font-medium">Date</th>
                  <th className="text-left p-4 font-medium">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredAvenants.length === 0 ? (
                  <tr><td colSpan={5} className="p-4 text-gray-200">{searchQuery.trim() ? "Aucun avenant pour cette recherche." : "Aucun avenant"}</td></tr>
                ) : (
                  visibleAvenants.map((d) => {
                      let avenantData: { contractNumero?: string } = {}
                      if (d.data) {
                        try {
                          avenantData = JSON.parse(d.data) as { contractNumero?: string }
                        } catch {
                          /* ignore */
                        }
                      }
                      return (
                        <tr key={d.id} className="border-b border-gray-700/50">
                          <td className="p-4 font-mono">{d.numero}</td>
                          <td className="p-4">{d.user.raisonSociale || d.user.email}</td>
                          <td className="p-4 font-mono text-gray-200">{avenantData.contractNumero || "—"}</td>
                          <td className="p-4">{new Date(d.createdAt).toLocaleDateString("fr-FR")}</td>
                          <td className="p-4">
                            <button
                              onClick={() => openEditModal(d)}
                              className="text-sky-400 hover:text-sky-300 text-sm min-h-[44px] min-w-[44px] inline-flex items-center -m-1 px-2"
                            >
                              Modifier
                            </button>
                          </td>
                        </tr>
                      )
                    })
                )}
              </tbody>
            </table>
          </div>
        </section>

        {/* Historique des résiliations */}
        {data?.adminActivityLogs && data.adminActivityLogs.length > 0 && (
          <section>
            <h2 className="text-lg font-semibold text-white mb-4">Journal d&apos;audit admin (100 derniers)</h2>
            <div className="bg-[#252525] rounded-xl overflow-x-auto border border-gray-700 -mx-4 sm:mx-0 px-4 sm:px-0">
              <table className="w-full text-sm min-w-[400px]">
                <thead>
                  <tr className="border-b border-gray-700">
                    <th className="text-left p-4 font-medium">Date</th>
                    <th className="text-left p-4 font-medium">Admin</th>
                    <th className="text-left p-4 font-medium">Action</th>
                    <th className="text-left p-4 font-medium">Cible</th>
                  </tr>
                </thead>
                <tbody>
                  {data.adminActivityLogs.map((l) => (
                    <tr key={l.id} className="border-b border-gray-700/50">
                      <td className="p-4">{new Date(l.createdAt).toLocaleString("fr-FR")}</td>
                      <td className="p-4 text-gray-200">{l.adminEmail}</td>
                      <td className="p-4" title={l.action}>{l.actionLabel || l.action}</td>
                      <td className="p-4 text-gray-200">
                        {l.href ? (
                          <Link href={l.href} className="text-sky-200 hover:underline">
                            Fiche client
                          </Link>
                        ) : (
                          <>{l.targetType} {l.targetId ? `#${l.targetId.slice(-6)}` : ""}</>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {data?.resiliationLogs && data.resiliationLogs.length > 0 && (
          <section>
            <h2 className="text-lg font-semibold text-white mb-4">Historique des résiliations</h2>
            <div className="bg-[#252525] rounded-xl overflow-x-auto border border-gray-700 -mx-4 sm:mx-0 px-4 sm:px-0">
              <table className="w-full text-sm min-w-[400px]">
                <thead>
                  <tr className="border-b border-gray-700">
                    <th className="text-left p-4 font-medium">Date</th>
                    <th className="text-left p-4 font-medium">Document</th>
                    <th className="text-left p-4 font-medium">Client</th>
                    <th className="text-left p-4 font-medium">Admin</th>
                    <th className="text-left p-4 font-medium">Motif</th>
                  </tr>
                </thead>
                <tbody>
                  {data.resiliationLogs.map((r) => (
                    <tr key={r.id} className="border-b border-gray-700/50">
                      <td className="p-4">{new Date(r.createdAt).toLocaleDateString("fr-FR")}</td>
                      <td className="p-4 font-mono">{r.document.numero} ({r.document.type})</td>
                      <td className="p-4">{r.document.user.raisonSociale || r.document.user.email}</td>
                      <td className="p-4 text-gray-200">{r.adminEmail}</td>
                      <td className="p-4 text-gray-200">{r.motif || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </div>

      {/* Modal modification contrat / avenant — données alignées sur le JSON contrat / PDF */}
      {editModal && (
        <div
          className="fixed inset-0 z-[130] flex items-center justify-center bg-black/60 overflow-y-auto py-6 px-2"
          onClick={() => {
            setEditModal(null)
            setEditModalSireneError(null)
            setEditModalSireneLoading(false)
          }}
        >
          <div
            className="bg-[#252525] border border-gray-600 rounded-xl p-6 max-w-3xl w-full mx-2 my-auto max-h-[92vh] overflow-y-auto shadow-xl"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-labelledby="edit-contrat-title"
          >
            <h3 id="edit-contrat-title" className="text-lg font-semibold text-white mb-1">
              Modifier {editModal.type === "contrat" ? "le contrat" : "l'avenant"}{" "}
              <span className="font-mono text-sky-300">{editModal.numero}</span>
            </h3>
            <p className="text-xs text-gray-200 mb-6 leading-relaxed">
              Les montants laissés vides ne sont pas modifiés. Les champs texte vident effacent la valeur dans le dossier
              (assuré, adresse, etc.). Les activités : saisir la <strong className="text-gray-200">liste complète</strong> à
              chaque enregistrement (séparées par des virgules).
            </p>

            <div className="space-y-6 mb-6 text-sm">
              <div>
                <h4 className="text-xs font-semibold uppercase tracking-wide text-sky-400/90 mb-3">Identité assuré</h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="sm:col-span-2">
                    <label className="block text-gray-200 mb-1">Raison sociale</label>
                    <input
                      value={editModal.form.raisonSociale}
                      onChange={(e) => setEditModal((m) => (m ? { ...m, form: { ...m.form, raisonSociale: e.target.value } } : m))}
                      className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-3 py-2 text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-gray-200 mb-1">SIRET</label>
                    <div className="space-y-2">
                      <input
                        value={editModal.form.siret}
                        onChange={(e) => {
                          setEditModalSireneError(null)
                          setEditModal((m) =>
                            m
                              ? {
                                  ...m,
                                  form: { ...m.form, siret: normalizeSiretForLookup(e.target.value) },
                                }
                              : m
                          )
                        }}
                        className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-3 py-2 text-white font-mono"
                      />
                      <div className="flex flex-wrap items-center gap-3">
                        <button
                          type="button"
                          onClick={handleEditModalSireneFill}
                          disabled={normalizeSiretForLookup(editModal.form.siret).length !== 14 || editModalSireneLoading}
                          className="rounded-lg border border-sky-500/70 px-3 py-2 text-xs font-medium text-sky-100 hover:bg-sky-900/40 disabled:opacity-50"
                        >
                          {editModalSireneLoading ? "Recherche Sirene…" : "Remplir via Sirene"}
                        </button>
                        <span className="text-xs text-gray-400">
                          Préremplit la raison sociale et l&apos;adresse depuis le SIRET.
                        </span>
                      </div>
                      {editModalSireneError ? <p className="text-xs text-red-400">{editModalSireneError}</p> : null}
                    </div>
                  </div>
                  <div>
                    <label className="block text-gray-200 mb-1">Civilité</label>
                    <select
                      value={editModal.form.civilite || ""}
                      onChange={(e) => setEditModal((m) => (m ? { ...m, form: { ...m.form, civilite: e.target.value } } : m))}
                      className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-3 py-2 text-white"
                    >
                      <option value="">—</option>
                      <option value="M.">M.</option>
                      <option value="Mme">Mme</option>
                      <option value="Société">Société</option>
                    </select>
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-gray-200 mb-1">Représentant légal</label>
                    <input
                      value={editModal.form.representantLegal}
                      onChange={(e) => setEditModal((m) => (m ? { ...m, form: { ...m.form, representantLegal: e.target.value } } : m))}
                      className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-3 py-2 text-white"
                    />
                  </div>
                </div>
              </div>

              <div>
                <h4 className="text-xs font-semibold uppercase tracking-wide text-sky-400/90 mb-3">Coordonnées</h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-gray-200 mb-1">Email</label>
                    <input
                      type="email"
                      autoComplete="off"
                      value={editModal.form.email}
                      onChange={(e) => setEditModal((m) => (m ? { ...m, form: { ...m.form, email: e.target.value } } : m))}
                      className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-3 py-2 text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-gray-200 mb-1">Téléphone</label>
                    <input
                      value={editModal.form.telephone}
                      onChange={(e) => setEditModal((m) => (m ? { ...m, form: { ...m.form, telephone: e.target.value } } : m))}
                      className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-3 py-2 text-white"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-gray-200 mb-1">Adresse</label>
                    <input
                      value={editModal.form.adresse}
                      onChange={(e) => setEditModal((m) => (m ? { ...m, form: { ...m.form, adresse: e.target.value } } : m))}
                      className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-3 py-2 text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-gray-200 mb-1">Code postal</label>
                    <input
                      value={editModal.form.codePostal}
                      onChange={(e) => setEditModal((m) => (m ? { ...m, form: { ...m.form, codePostal: e.target.value } } : m))}
                      className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-3 py-2 text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-gray-200 mb-1">Ville</label>
                    <input
                      value={editModal.form.ville}
                      onChange={(e) => setEditModal((m) => (m ? { ...m, form: { ...m.form, ville: e.target.value } } : m))}
                      className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-3 py-2 text-white"
                    />
                  </div>
                </div>
              </div>

              <div>
                <h4 className="text-xs font-semibold uppercase tracking-wide text-sky-400/90 mb-3">Montants & garanties (€)</h4>
                <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-gray-200 mb-1">Chiffre d&apos;affaires</label>
                    <input
                      inputMode="decimal"
                      value={editModal.form.chiffreAffaires}
                      onChange={(e) => setEditModal((m) => (m ? { ...m, form: { ...m.form, chiffreAffaires: e.target.value } } : m))}
                      placeholder="inchangé si vide"
                      className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-3 py-2 text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-gray-200 mb-1">Prime annuelle</label>
                    <input
                      inputMode="decimal"
                      value={editModal.form.primeAnnuelle}
                      onChange={(e) => setEditModal((m) => (m ? { ...m, form: { ...m.form, primeAnnuelle: e.target.value } } : m))}
                      placeholder="inchangé si vide"
                      className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-3 py-2 text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-gray-200 mb-1">Prime mensuelle</label>
                    <input
                      inputMode="decimal"
                      value={editModal.form.primeMensuelle}
                      onChange={(e) => setEditModal((m) => (m ? { ...m, form: { ...m.form, primeMensuelle: e.target.value } } : m))}
                      className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-3 py-2 text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-gray-200 mb-1">Prime trimestrielle</label>
                    <input
                      inputMode="decimal"
                      value={editModal.form.primeTrimestrielle}
                      onChange={(e) => setEditModal((m) => (m ? { ...m, form: { ...m.form, primeTrimestrielle: e.target.value } } : m))}
                      className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-3 py-2 text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-gray-200 mb-1">Franchise</label>
                    <input
                      inputMode="decimal"
                      value={editModal.form.franchise}
                      onChange={(e) => setEditModal((m) => (m ? { ...m, form: { ...m.form, franchise: e.target.value } } : m))}
                      className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-3 py-2 text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-gray-200 mb-1">Plafond garantie</label>
                    <input
                      inputMode="decimal"
                      value={editModal.form.plafond}
                      onChange={(e) => setEditModal((m) => (m ? { ...m, form: { ...m.form, plafond: e.target.value } } : m))}
                      className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-3 py-2 text-white"
                    />
                  </div>
                </div>
              </div>

              <div>
                <h4 className="text-xs font-semibold uppercase tracking-wide text-sky-400/90 mb-3">Paiement</h4>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-gray-200 mb-1">Mode</label>
                    <select
                      value={editModal.form.modePaiement || ""}
                      onChange={(e) => setEditModal((m) => (m ? { ...m, form: { ...m.form, modePaiement: e.target.value } } : m))}
                      className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-3 py-2 text-white"
                    >
                      <option value="">— inchangé —</option>
                      <option value="unique">Paiement unique</option>
                      <option value="prelevement">Prélèvement</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-gray-200 mb-1">Périodicité prélèvement</label>
                    <input
                      value={editModal.form.periodicitePrelevement}
                      onChange={(e) => setEditModal((m) => (m ? { ...m, form: { ...m.form, periodicitePrelevement: e.target.value } } : m))}
                      placeholder="ex. trimestriel"
                      className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-3 py-2 text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-gray-200 mb-1">Frais gestion (€)</label>
                    <input
                      inputMode="decimal"
                      value={editModal.form.fraisGestionPrelevement}
                      onChange={(e) => setEditModal((m) => (m ? { ...m, form: { ...m.form, fraisGestionPrelevement: e.target.value } } : m))}
                      className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-3 py-2 text-white"
                    />
                  </div>
                </div>
              </div>

              <div>
                <h4 className="text-xs font-semibold uppercase tracking-wide text-sky-400/90 mb-3">Activités garanties</h4>
                <textarea
                  rows={3}
                  value={editModal.form.activites}
                  onChange={(e) => setEditModal((m) => (m ? { ...m, form: { ...m.form, activites: e.target.value } } : m))}
                  placeholder="Ex. Plomberie, Chauffage, Zinguerie (liste complète, séparée par des virgules)"
                  className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-3 py-2 text-white placeholder-gray-500"
                />
              </div>

              {editModal.type === "avenant" && (
                <div>
                  <h4 className="text-xs font-semibold uppercase tracking-wide text-sky-400/90 mb-3">Avenant</h4>
                  <label className="block text-gray-200 mb-1">Motif de l&apos;avenant</label>
                  <textarea
                    rows={2}
                    value={editModal.form.motifAvenant}
                    onChange={(e) => setEditModal((m) => (m ? { ...m, form: { ...m.form, motifAvenant: e.target.value } } : m))}
                    placeholder="Modification contractuelle, extension d'activité…"
                    className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-3 py-2 text-white"
                  />
                </div>
              )}

              <div>
                <h4 className="text-xs font-semibold uppercase tracking-wide text-sky-400/90 mb-3">Période de couverture</h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-gray-200 mb-1">Date d&apos;effet</label>
                    <input
                      value={editModal.form.dateEffet}
                      onChange={(e) => setEditModal((m) => (m ? { ...m, form: { ...m.form, dateEffet: e.target.value } } : m))}
                      placeholder="JJ/MM/AAAA"
                      className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-3 py-2 text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-gray-200 mb-1">Date d&apos;échéance</label>
                    <input
                      value={editModal.form.dateEcheance}
                      onChange={(e) => setEditModal((m) => (m ? { ...m, form: { ...m.form, dateEcheance: e.target.value } } : m))}
                      placeholder="JJ/MM/AAAA"
                      className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-3 py-2 text-white"
                    />
                  </div>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap gap-3 justify-end pt-2 border-t border-gray-700">
              <button
                type="button"
                onClick={() => {
                  setEditModal(null)
                  setEditModalSireneError(null)
                  setEditModalSireneLoading(false)
                }}
                className="px-4 py-2 rounded-lg border border-gray-600 text-gray-200 hover:bg-gray-700"
              >
                Annuler
              </button>
              <button
                type="button"
                onClick={handleSaveEdit}
                disabled={editSubmitting}
                className="px-5 py-2 rounded-lg bg-[#2563eb] text-white hover:bg-[#1d4ed8] disabled:opacity-50 font-medium"
              >
                {editSubmitting ? "Enregistrement…" : "Enregistrer les modifications"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal autorisation annulation / résiliation */}
      {resiliationModal && (
        <div className="fixed inset-0 z-[130] flex items-center justify-center bg-black/60" onClick={() => setResiliationModal(null)}>
          <div
            className="bg-[#252525] border border-gray-600 rounded-xl p-6 max-w-md w-full mx-4"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-labelledby="resiliation-modal-title"
          >
            <h3 id="resiliation-modal-title" className="text-lg font-semibold text-white mb-4">Autoriser l&apos;annulation</h3>
            <p className="text-sm text-gray-200 mb-4">
              Le document sera marqué comme résilié. Un email de confirmation sera envoyé au client.
            </p>
            <div className="mb-6">
              <label className="block text-sm font-medium text-gray-200 mb-2">Motif (optionnel)</label>
              <input
                type="text"
                value={resiliationModal.motif}
                onChange={(e) => setResiliationModal((m) => m ? { ...m, motif: e.target.value } : m)}
                placeholder="Ex. demande client, fin d'activité..."
                className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-4 py-2 text-white placeholder-gray-500"
              />
            </div>
            <div className="flex gap-3 justify-end">
              <button
                type="button"
                onClick={() => setResiliationModal(null)}
                className="px-4 py-2 rounded-lg border border-gray-600 text-gray-200 hover:bg-gray-700"
              >
                Annuler
              </button>
              <button
                type="button"
                onClick={() => handleStatusChange(resiliationModal.docId, "resilie", resiliationModal.motif)}
                className="px-4 py-2 rounded-lg bg-[#2563eb] text-white hover:bg-[#1d4ed8]"
              >
                Confirmer la résiliation
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal proposition RC Fabriquant (e-mail au prospect) */}
      {rcFabEtudeModal && (
        <div
          className="fixed inset-0 z-[130] flex items-center justify-center bg-black/60 p-4"
          onClick={() => {
            if (!rcFabEtudeSubmitting) setRcFabEtudeModal(null)
          }}
        >
          <div
            className="bg-[#252525] border border-gray-600 rounded-xl p-6 max-w-lg w-full max-h-[90vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-lg font-semibold text-white mb-2">Créer dossier étude RC Fabriquant</h3>
            <p className="text-sm text-gray-200 mb-4">
              <strong>{rcFabEtudeModal.raisonSociale}</strong> — {rcFabEtudeModal.email}
            </p>
            <p className="text-xs text-gray-200 mb-4 leading-relaxed">
              Ce module génère automatiquement le <strong>devis RC Fabriquant</strong>, envoie la signature
              électronique, puis crée le <strong>contrat</strong> à la signature. L&apos;attestation sera disponible
              après paiement.
            </p>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-sm font-medium text-gray-200 mb-2">Référence dossier</label>
                <input
                  value={rcFabEtudeModal.devisReference}
                  onChange={(e) =>
                    setRcFabEtudeModal((m) => (m ? { ...m, devisReference: e.target.value } : m))
                  }
                  className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-3 py-2 text-white text-sm"
                  placeholder="RCFAB-1234"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-200 mb-2">Périodicité</label>
                <select
                  value={rcFabEtudeModal.periodicite}
                  onChange={(e) =>
                    setRcFabEtudeModal((m) =>
                      m
                        ? {
                            ...m,
                            periodicite: e.target.value as
                              | "mensuel"
                              | "trimestriel"
                              | "semestriel"
                              | "annuel",
                          }
                        : m
                    )
                  }
                  className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-3 py-2 text-white text-sm"
                >
                  <option value="mensuel">Mensuel (12 échéances)</option>
                  <option value="trimestriel">Trimestriel (4 échéances)</option>
                  <option value="semestriel">Semestriel (2 échéances)</option>
                  <option value="annuel">Annuel (1 échéance)</option>
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-200 mb-2">Prime annuelle TTC (€)</label>
                <input
                  type="number"
                  inputMode="decimal"
                  min={0}
                  step="0.01"
                  value={rcFabEtudeModal.primeAnnuelleTtc}
                  onChange={(e) =>
                    setRcFabEtudeModal((m) => (m ? { ...m, primeAnnuelleTtc: e.target.value } : m))
                  }
                  className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-3 py-2 text-white text-sm"
                  placeholder="Ex. 2400"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-200 mb-2">
                  Prime annuelle HT (€) <span className="text-gray-400 font-normal">optionnel</span>
                </label>
                <input
                  type="number"
                  inputMode="decimal"
                  min={0}
                  step="0.01"
                  value={rcFabEtudeModal.primeAnnuelleHt}
                  onChange={(e) =>
                    setRcFabEtudeModal((m) => (m ? { ...m, primeAnnuelleHt: e.target.value } : m))
                  }
                  className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-3 py-2 text-white text-sm"
                  placeholder="Ex. 2000"
                />
              </div>
            </div>

            <div className="mt-4">
              <label className="block text-sm font-medium text-gray-200 mb-2">Libellé produit (email)</label>
              <input
                value={rcFabEtudeModal.produitLabel}
                onChange={(e) =>
                  setRcFabEtudeModal((m) => (m ? { ...m, produitLabel: e.target.value } : m))
                }
                className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-3 py-2 text-white text-sm"
                placeholder="RC Fabriquant — étude personnalisée"
              />
            </div>

            <div className="flex flex-wrap gap-3 justify-end mt-6">
              <button
                type="button"
                disabled={rcFabEtudeSubmitting}
                onClick={() => setRcFabEtudeModal(null)}
                className="px-4 py-2 rounded-lg border border-gray-600 text-gray-200 hover:bg-gray-700"
              >
                Annuler
              </button>
              <button
                type="button"
                disabled={
                  rcFabEtudeSubmitting ||
                  Number(rcFabEtudeModal.primeAnnuelleTtc.replace(",", ".")) <= 0
                }
                onClick={async () => {
                  if (!rcFabEtudeModal) return
                  const primeTtc = Number(rcFabEtudeModal.primeAnnuelleTtc.replace(",", "."))
                  if (!Number.isFinite(primeTtc) || primeTtc <= 0) {
                    setToast({ message: "Prime annuelle TTC invalide", type: "error" })
                    return
                  }
                  const primeHtTrim = rcFabEtudeModal.primeAnnuelleHt.trim()
                  const primeHt =
                    primeHtTrim.length > 0 ? Number(primeHtTrim.replace(",", ".")) : undefined
                  if (primeHt != null && (!Number.isFinite(primeHt) || primeHt <= 0)) {
                    setToast({ message: "Prime annuelle HT invalide", type: "error" })
                    return
                  }
                  setRcFabEtudeSubmitting(true)
                  try {
                    const res = await fetch("/api/gestion/sign/send-rc-fabriquant-etude", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        leadId: rcFabEtudeModal.leadId,
                        userId: rcFabEtudeModal.userId,
                        devisReference: rcFabEtudeModal.devisReference.trim(),
                        primeAnnuelleTtc: primeTtc,
                        ...(primeHt != null ? { primeAnnuelleHt: primeHt } : {}),
                        periodicite: rcFabEtudeModal.periodicite,
                        produitLabel: rcFabEtudeModal.produitLabel.trim() || undefined,
                        afterSignNextPath: "/espace-client",
                      }),
                    })
                    const json = await readResponseJson<{
                      error?: string
                      message?: string
                      emailSent?: boolean
                      warning?: string
                    }>(res)
                    if (!res.ok) throw new Error(json.error || "Erreur")
                    if (json.emailSent === false) {
                      setToast({ message: json.warning || "Email non envoyé.", type: "warning" })
                      return
                    }
                    setToast({
                      message: json.message || "Dossier étude RC Fabriquant envoyé en signature.",
                      type: "success",
                    })
                    setRcFabEtudeModal(null)
                    const dashRes = await fetch("/api/gestion/dashboard")
                    if (dashRes.ok) setData(await readResponseJson<DashboardData>(dashRes))
                  } catch (err) {
                    setToast({ message: err instanceof Error ? err.message : "Erreur", type: "error" })
                  } finally {
                    setRcFabEtudeSubmitting(false)
                  }
                }}
                className="px-4 py-2 rounded-lg bg-emerald-600 text-white hover:bg-emerald-500 disabled:opacity-50 font-medium"
              >
                {rcFabEtudeSubmitting ? "Création…" : "Créer et envoyer la signature"}
              </button>
            </div>
          </div>
        </div>
      )}

      {rcFabPropositionModal && (
        <div
          className="fixed inset-0 z-[130] flex items-center justify-center bg-black/60 p-4"
          onClick={() => {
            if (!rcFabPropositionSubmitting) {
              setRcFabPropositionModal(null)
              setRcFabPropositionMessage("")
              setRcFabPropositionPrime("")
            }
          }}
        >
          <div
            className="bg-[#252525] border border-gray-600 rounded-xl p-6 max-w-lg w-full max-h-[90vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-lg font-semibold text-white mb-2">Proposition RC Fabriquant par e-mail</h3>
            <p className="text-sm text-gray-200 mb-4">
              <strong>{rcFabPropositionModal.raisonSociale}</strong> — {rcFabPropositionModal.email}
            </p>
            <p className="text-xs text-gray-200 mb-4 leading-relaxed">
              Rédigez le corps du message tel qu’il sera lu par le prospect (conditions, prochaines étapes, pièces à
              fournir…). Le statut du lead passera à « Proposition envoyée » et l’indication de prime sera mémorisée si
              vous en saisissez une. Réponse directe : l’e-mail part avec votre adresse en reply-to si elle est connue.
            </p>
            <div className="mb-4">
              <label className="block text-sm font-medium text-gray-200 mb-2">
                Prime annuelle indicative (€) <span className="text-gray-200 font-normal">— optionnel</span>
              </label>
              <input
                type="number"
                inputMode="decimal"
                min={0}
                value={rcFabPropositionPrime}
                onChange={(e) => setRcFabPropositionPrime(e.target.value)}
                placeholder="Ex. 2400"
                className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-4 py-2 text-white placeholder-gray-500"
              />
            </div>
            <div className="mb-6">
              <label className="block text-sm font-medium text-gray-200 mb-2">Message au client (min. 20 caractères)</label>
              <textarea
                rows={8}
                value={rcFabPropositionMessage}
                onChange={(e) => setRcFabPropositionMessage(e.target.value)}
                placeholder="Bonjour, suite à l’analyse de votre dossier…"
                className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-4 py-2 text-white placeholder-gray-500 text-sm"
              />
            </div>
            <div className="flex flex-wrap gap-3 justify-end">
              <button
                type="button"
                disabled={rcFabPropositionSubmitting}
                onClick={() => {
                  setRcFabPropositionModal(null)
                  setRcFabPropositionMessage("")
                  setRcFabPropositionPrime("")
                }}
                className="px-4 py-2 rounded-lg border border-gray-600 text-gray-200 hover:bg-gray-700"
              >
                Annuler
              </button>
              <button
                type="button"
                disabled={
                  rcFabPropositionSubmitting ||
                  rcFabPropositionMessage.trim().length < 20
                }
                onClick={async () => {
                  if (!rcFabPropositionModal) return
                  setRcFabPropositionSubmitting(true)
                  try {
                    const primeTrim = rcFabPropositionPrime.trim()
                    const body: {
                      leadId: string
                      messagePersonnalise: string
                      primeAnnuelle?: number
                    } = {
                      leadId: rcFabPropositionModal.id,
                      messagePersonnalise: rcFabPropositionMessage.trim(),
                    }
                    if (primeTrim !== "") {
                      const p = Number(primeTrim.replace(",", "."))
                      if (Number.isFinite(p) && p > 0) body.primeAnnuelle = p
                    }
                    const res = await fetch("/api/gestion/rc-fabriquant-lead/proposition", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify(body),
                    })
                    const json = await readResponseJson<{
                      error?: string
                      emailSent?: boolean
                      warning?: string
                    }>(res)
                    if (!res.ok) throw new Error(json.error || "Erreur")
                    if (json.emailSent === false) {
                      setToast({ message: json.warning || "Email non envoyé.", type: "warning" })
                      return
                    }
                    setToast({ message: "E-mail de proposition envoyé au prospect.", type: "success" })
                    setRcFabPropositionModal(null)
                    setRcFabPropositionMessage("")
                    setRcFabPropositionPrime("")
                    const dashRes = await fetch("/api/gestion/dashboard")
                    if (dashRes.ok) setData(await readResponseJson<DashboardData>(dashRes))
                  } catch (err) {
                    setToast({ message: err instanceof Error ? err.message : "Erreur", type: "error" })
                  } finally {
                    setRcFabPropositionSubmitting(false)
                  }
                }}
                className="px-4 py-2 rounded-lg bg-teal-600 text-white hover:bg-teal-500 disabled:opacity-50 font-medium"
              >
                {rcFabPropositionSubmitting ? "Envoi…" : "Envoyer l’e-mail"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal remise personnalisée étude */}
      {etudeMiseModal && (
        <div className="fixed inset-0 z-[130] flex items-center justify-center bg-black/60" onClick={() => setEtudeMiseModal(null)}>
          <div className="bg-[#252525] border border-gray-600 rounded-xl p-6 max-w-md w-full mx-4" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-lg font-semibold text-white mb-4">Faire une remise au client</h3>
            <p className="text-sm text-gray-200 mb-4">
              {etudeMiseModal.raisonSociale || etudeMiseModal.email} — Envoyez une proposition avec prime personnalisée. Le client recevra un email avec un lien pour finaliser sa souscription.
            </p>
            <div className="mb-6">
              <label className="block text-sm font-medium text-gray-200 mb-2">Prime annuelle personnalisée (€)</label>
              <input
                type="number"
                value={etudeMiseModal.primeAnnuelle}
                onChange={(e) => setEtudeMiseModal((m) => m ? { ...m, primeAnnuelle: e.target.value } : m)}
                placeholder="Ex. 1200"
                min={1}
                required
                className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-4 py-2 text-white placeholder-gray-500"
              />
            </div>
            <div className="flex gap-3 justify-end">
              <button
                onClick={() => setEtudeMiseModal(null)}
                className="px-4 py-2 rounded-lg border border-gray-600 text-gray-200 hover:bg-gray-700"
              >
                Annuler
              </button>
              <button
                onClick={async () => {
                  const prime = Number(etudeMiseModal.primeAnnuelle)
                  if (!prime || prime <= 0) return
                  setEtudeMiseSubmitting(true)
                  try {
                    const res = await fetch("/api/gestion/etude/remise", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ etudeLeadId: etudeMiseModal.id, primeAnnuelle: prime }),
                    })
                    const json = await readResponseJson<{
                      error?: string
                      emailSent?: boolean
                      warning?: string
                    }>(res)
                    if (!res.ok) throw new Error(json.error || "Erreur")
                    if (json.emailSent === false) {
                      setToast({ message: json.warning || "Email non envoyé.", type: "warning" })
                      return
                    }
                    setToast({ message: "Remise envoyée au client par email.", type: "success" })
                    setEtudeMiseModal(null)
                    const dashRes = await fetch("/api/gestion/dashboard")
                    if (dashRes.ok) setData(await readResponseJson<DashboardData>(dashRes))
                  } catch (err) {
                    setToast({ message: err instanceof Error ? err.message : "Erreur", type: "error" })
                  } finally {
                    setEtudeMiseSubmitting(false)
                  }
                }}
                disabled={etudeMiseSubmitting || !etudeMiseModal.primeAnnuelle || Number(etudeMiseModal.primeAnnuelle) <= 0}
                className="px-4 py-2 rounded-lg bg-[#2563eb] text-white hover:bg-[#1d4ed8] disabled:opacity-50"
              >
                {etudeMiseSubmitting ? "Envoi..." : "Envoyer la remise"}
              </button>
            </div>
          </div>
        </div>
      )}

      {toast && (
        <Toast
          message={toast.message}
          type={toast.type}
          onClose={() => setToast(null)}
        />
      )}
    </main>
  )
}
