"use client"

import { useEffect, useState } from "react"
import { useParams, useRouter } from "next/navigation"
import Link from "next/link"
import { useSession } from "next-auth/react"
import { ClientQuickSearch } from "@/components/gestion/ClientQuickSearch"
import { DownloadPdfLink } from "@/components/gestion/DownloadPdfLink"
import {
  DocumentRequestButton,
  type DocumentRequestResult,
} from "@/components/gestion/DocumentRequestButton"
import { adminActivityLabel } from "@/lib/admin-activity-label"
import { ddaPageLabel, ddaProductLabel, ddaTargetTypeLabel } from "@/lib/dda-labels"
import { documentRequestActivityLabel } from "@/lib/document-request"
import { labelGedDocument } from "@/lib/user-document-types"
import { DO_DEVIS_LEADS_SECTION_ID, doDevisLeadRowId } from "@/lib/devis-do-lead"
import { describePendingDoQuote } from "@/lib/do-quote-pending"
import { isoToFrenchDate, reprisePasseWindow } from "@/lib/decennale-reprise-passe"
import {
  getInsuranceProductLabel,
  insuranceProductHasBundledQuotePolicy,
  insuranceProductHasFic,
  insuranceContractScheduleDownloadable,
} from "@/lib/insurance-product"
import { CONTRACT_STATUS } from "@/lib/insurance-contract-status"
import {
  canValidateDoPaymentManually,
  ValidateDoPaymentButton,
} from "@/components/gestion/ValidateDoPaymentButton"
import {
  ClientContractActivation,
  getManualCoverageState,
  type ClientContractManualActivation,
  type ClientContractManualActivationAvailability,
} from "@/components/gestion/ClientContractActivation"
import { ExistingDecennaleSignatureButton } from "@/components/gestion/ExistingDecennaleSignatureButton"
import { ValidateRcPaymentButton } from "@/components/gestion/ValidateRcPaymentButton"
import { ClientPaymentPanel, type ClientPaymentHistoryRow } from "@/components/gestion/ClientPaymentPanel"
import { ClientManualPaymentPanel } from "@/components/gestion/ClientManualPaymentPanel"
import { ClientEcheancePanel, type EcheanceAction, type GestionEcheance } from "@/components/gestion/ClientEcheancePanel"
import { GestionClientSepaPanel } from "@/components/gestion/GestionClientSepaPanel"
import { CrmNewDoProject } from "@/components/gestion/CrmNewDoProject"
import { ClientWorkspaceTabs, clientTabId, clientWorkspaceTabForAnchor, type ClientWorkspaceTab } from "@/components/gestion/ClientWorkspaceTabs"
import { ClientLedgerExport } from "@/components/gestion/ClientLedgerExport"
import type { GestionPaymentLink } from "@/lib/gestion-payment-history"
import type { PaymentReconciliation } from "@/lib/gestion-payment-reconciliation"
import { rcManualPaymentAction } from "@/lib/rc-manual-payment"
import { readResponseJson } from "@/lib/read-response-json"
import { fetchClientSireneLookup, normalizeSiretForLookup } from "@/lib/client-sirene"
import { Toast } from "@/components/Toast"
import { AutoriserDevisButton } from "@/components/gestion/AutoriserDevisButton"
import { ModifierDevisButton } from "@/components/gestion/ModifierDevisButton"
import { DeleteErroneousContractButton } from "@/components/gestion/DeleteErroneousContractButton"
import { EditDoDecennaleContractButton } from "@/components/gestion/EditDoDecennaleContractButton"
import { isPerDocumentDevisEditionType } from "@/lib/devis-edition"
import { frenchStatusLabel } from "@/lib/status-labels"
import { QUOTE_EXPIRED_ERROR, isDisplayedQuoteExpired } from "@/lib/quote-validity"
import { isReplacedDecennaleQuote } from "@/lib/decennale-quote-replacement-rules"
import { nextCertificateYear } from "@/lib/annual-certificate-period"

function prettyQuestionnaireJson(raw: string | null | undefined): string {
  if (!raw?.trim()) return ""
  try {
    return JSON.stringify(JSON.parse(raw), null, 2)
  } catch {
    return raw
  }
}

type ProfileForm = {
  email: string
  raisonSociale: string
  siret: string
  adresse: string
  codePostal: string
  ville: string
  telephone: string
}

function profilePatch(form: ProfileForm, user: ClientData["user"]) {
  const expectedProfile: Partial<ProfileForm> = {}
  const fields: Partial<ProfileForm> = {}
  for (const key of Object.keys(form) as (keyof ProfileForm)[]) {
    const before = user[key] ?? ""
    const after = form[key].trim()
    if (after !== before) {
      expectedProfile[key] = before
      fields[key] = after
    }
  }
  return { ...fields, expectedProfile }
}

function profileFromUser(user: ClientData["user"]): ProfileForm {
  return {
    email: user.email,
    raisonSociale: user.raisonSociale ?? "",
    siret: user.siret ?? "",
    adresse: user.adresse ?? "",
    codePostal: user.codePostal ?? "",
    ville: user.ville ?? "",
    telephone: user.telephone ?? "",
  }
}

type DevisAutonomyForm = {
  allowDevisEdition: boolean
  allowForcedActivities: boolean
  forcedActivitiesText: string
  note: string
  clientAutonome: boolean
}

type QuestionnaireProfilePrefill = ProfileForm & {
  sources: string[]
}

const COMMUNICATION_ACTIONS = new Set([
  "email_sent", "user_client_access_sent", "document_request_sent",
  "signature_relance_manuelle", "signature_send_from_devis",
  "impaye_relance_email", "cron_echeance_reminder_10d_sent", "echeance_refus_sepa_prevenu",
])

function parseQuestionnaireJson(raw: string | null | undefined): Record<string, unknown> | null {
  if (!raw?.trim()) return null
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null
    return parsed as Record<string, unknown>
  } catch {
    return null
  }
}

function nestedRecord(source: Record<string, unknown> | null, key: string): Record<string, unknown> | null {
  const value = source?.[key]
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function stringField(source: Record<string, unknown> | null, key: string): string {
  const value = source?.[key]
  return typeof value === "string" ? value.trim() : ""
}

function hasProfileValues(form: ProfileForm): boolean {
  return Object.values(form).some((value) => value.trim().length > 0)
}

function buildQuestionnaireProfilePrefill(user: ClientData["user"]): QuestionnaireProfilePrefill | null {
  const initial = parseQuestionnaireJson(user.doInitialQuestionnaireJson)
  const etude = parseQuestionnaireJson(user.doEtudeQuestionnaireJson)
  const souscripteurEtude = nestedRecord(etude, "souscripteur")

  const fromInitial: ProfileForm = {
    email: stringField(initial, "email"),
    raisonSociale: stringField(initial, "raisonSociale"),
    siret: stringField(initial, "siret").replace(/\s/g, ""),
    adresse: stringField(initial, "adresse"),
    codePostal: stringField(initial, "codePostal"),
    ville: stringField(initial, "ville"),
    telephone: stringField(initial, "telephone"),
  }
  const fromEtude: ProfileForm = {
    email: stringField(souscripteurEtude, "email"),
    raisonSociale: stringField(souscripteurEtude, "nomRaisonSociale"),
    siret: "",
    adresse: stringField(souscripteurEtude, "adresse"),
    codePostal: stringField(souscripteurEtude, "codePostal"),
    ville: stringField(souscripteurEtude, "ville"),
    telephone: stringField(souscripteurEtude, "telephone"),
  }

  const titleInitial = parseQuestionnaireJson(user.titleInitialQuestionnaireJson)
  const titleEtude = parseQuestionnaireJson(user.titleEtudeQuestionnaireJson)
  const fromTitle: ProfileForm = {
    email: stringField(titleEtude, "email") || stringField(titleInitial, "email"),
    raisonSociale:
      stringField(titleEtude, "raisonSociale") ||
      stringField(titleInitial, "raisonSociale") ||
      stringField(titleEtude, "nomComplet") ||
      stringField(titleInitial, "nomComplet"),
    siret: (stringField(titleEtude, "siret") || stringField(titleInitial, "siret")).replace(/\s/g, ""),
    adresse: stringField(titleEtude, "adresse") || stringField(titleInitial, "adresse"),
    codePostal: stringField(titleEtude, "codePostal") || stringField(titleInitial, "codePostal"),
    ville: stringField(titleEtude, "ville") || stringField(titleInitial, "ville"),
    telephone: stringField(titleEtude, "telephone") || stringField(titleInitial, "telephone"),
  }

  const sources = [
    hasProfileValues(fromInitial) ? "premier devis DO" : "",
    hasProfileValues(fromEtude) ? "questionnaire d'étude DO" : "",
    hasProfileValues(fromTitle) ? "questionnaire assurance titre" : "",
  ].filter(Boolean)
  if (sources.length === 0) return null

  const merged: QuestionnaireProfilePrefill = {
    email: fromEtude.email || fromTitle.email || fromInitial.email || user.email || "",
    raisonSociale: fromEtude.raisonSociale || fromTitle.raisonSociale || fromInitial.raisonSociale || "",
    siret: fromInitial.siret || fromTitle.siret,
    adresse: fromEtude.adresse || fromTitle.adresse || fromInitial.adresse || "",
    codePostal: fromEtude.codePostal || fromTitle.codePostal || fromInitial.codePostal || "",
    ville: fromEtude.ville || fromTitle.ville || fromInitial.ville || "",
    telephone: fromEtude.telephone || fromTitle.telephone || fromInitial.telephone || "",
    sources,
  }

  return merged
}

interface ClientData {
  user: {
    id: string
    email: string
    raisonSociale: string | null
    siret: string | null
    adresse?: string | null
    codePostal?: string | null
    ville?: string | null
    telephone?: string | null
    createdAt: string
    doInitialQuestionnaireJson?: string | null
    doEtudeQuestionnaireJson?: string | null
    titleInitialQuestionnaireJson?: string | null
    titleEtudeQuestionnaireJson?: string | null
  }
  doLeadId?: string | null
  documents: {
    id: string
    type: string
    numero: string
    status: string
    createdAt: string
    allowDevisEdition?: boolean
    devisEditionSource?: "document" | "fiche" | "aucune"
    scheduleDownload?: boolean
  }[]
  signature?: {
    signed: boolean
    summary: "Contrat signé" | "Contrat non signé"
    contracts: { label: string; numero: string; signedAt: string }[]
    pending: {
      signatureRequestId: string
      label: string
      numero: string
      createdAt: string
      signatureLink?: string
      remindedAt?: string | null
      expired?: boolean
    }[]
  }
  activity?: { id: string; action: string; actionLabel: string; adminEmail: string; createdAt: string }[]
  documentRequests?: {
    id: string
    message: string
    assuranceLabel: string
    sentTo: string
    adminEmail: string
    createdAt: string
    depositedFilename?: string | null
    depositedAt?: string | null
    userDocumentId?: string | null
  }[]
  insuranceContracts?: {
    id: string
    contractNumber: string
    productType: string
    doProjectId?: string | null
    createdAt: string
    status?: string
    premium?: number
    paidAt?: string | null
    validFrom?: string | null
    hasCertificate?: boolean
    manualActivation?: ClientContractManualActivation | null
    manualActivationAvailability?: ClientContractManualActivationAvailability
    clientName?: string
    siret?: string | null
    address?: string | null
    activitiesJson?: string | null
    projectName?: string | null
    projectAddress?: string | null
    constructionNature?: string | null
  }[]
  canGenerateDecennaleAttestation?: boolean
  legacyDecennaleContracts?: {
    id: string
    certificateId: string | null
    contractNumber: string
    status: string
    paidAt: string | null
    validFrom: string | null
    manualActivation: ClientContractManualActivation | null
    manualActivationAvailability?: ClientContractManualActivationAvailability
  }[]
  payments: ClientPaymentHistoryRow[]
  otherPaymentLinks?: GestionPaymentLink[]
  avenantFees: { id: string; amount: number; status: string; createdAt: string }[]
  echeances?: GestionEcheance[]
  sepa?: {
    present: boolean
    status: string | null
    mandatePresent: boolean
    nextDue: string | null
    lastError: string | null
    pendingPaymentId: string | null
    pendingLabel?: "aucun" | "Lien carte" | "Prélèvement SEPA"
    trimestresSepaPayes: number
    amount: number | null
    cronWouldCharge: boolean
    summary: string
  }
  notes?: { id: string; content: string; adminEmail: string; createdAt: string }[]
  sinistres?: { id: string; dateSinistre: string; montantIndemnisation: number | null; description: string | null; userDocument: { id: string; filename: string; type: string } | null }[]
  userDocuments?: { id: string; type: string; filename: string; size?: number; createdAt?: string; doProjectScope?: string }[]
  userDocumentReviews?: Record<
    string,
    { status: "valid" | "invalid"; reason: string | null; updatedAt: string }
  >
  devisAutonomy?: {
    allowDevisEdition: boolean
    allowForcedActivities: boolean
    forcedActivities: string[]
    clientAutonome: boolean
    note: string | null
    updatedAt: string | null
    updatedBy: string | null
  }
  dda?: {
    consents: {
      id: string
      page: string
      produit: string
      acceptedAt: string
      email: string | null
      userId: string | null
    }[]
    events: {
      id: string
      adminEmail: string
      action: string
      targetType: string | null
      targetId: string | null
      targetLabel: string | null
      details: Record<string, unknown>
      createdAt: string
    }[]
  }
}

function asMaybeString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null
}

const typeLabels: Record<string, string> = {
  devis: "Devis",
  devis_do: "Devis DO",
  contrat: "Contrat",
  attestation: "Attestation",
  attestation_nominative: "Attestation nominative",
  attestation_do: "Attestation DO",
  attestation_non_sinistralite: "Attestation non sinistralité",
  avenant: "Avenant",
  facture_do: "Facture acquittée DO",
  facture_decennale: "Facture acquittée décennale",
}

function contractPdfLinks(contract: NonNullable<ClientData["insuranceContracts"]>[number]): { href: string; label: string }[] {
  const links: { href: string; label: string }[] = []
  const separateDoPolicy = contract.productType === "do" && contract.status === CONTRACT_STATUS.active
  if (insuranceProductHasBundledQuotePolicy(contract.productType) && !separateDoPolicy) {
    links.push({ href: `/api/contracts/${contract.id}/pdf/quote`, label: "PDF devis + CP" })
  } else {
    links.push({ href: `/api/contracts/${contract.id}/pdf/quote`, label: "PDF devis" })
    links.push({ href: `/api/contracts/${contract.id}/pdf/policy`, label: "PDF CP" })
  }
  if (insuranceContractScheduleDownloadable(contract.productType, contract.status)) {
    links.push({ href: `/api/contracts/${contract.id}/pdf/schedule`, label: "Télécharger l'échéancier" })
  }
  if (insuranceProductHasFic(contract.productType)) {
    links.push({ href: `/api/contracts/${contract.id}/pdf/fic`, label: "FIC" })
  }
  if (contract.status === CONTRACT_STATUS.active) {
    if (!contract.manualActivation || getManualCoverageState(contract.manualActivation, contract.status) === "in-force") {
      links.push({ href: `/api/contracts/${contract.id}/pdf/certificate`, label: "Attestation" })
    }
    if (!contract.manualActivation || contract.paidAt) {
      links.push({ href: `/api/contracts/${contract.id}/pdf/invoice`, label: "Facture" })
    }
  }
  return links
}

function toDevisAutonomyForm(
  config: ClientData["devisAutonomy"] | null | undefined
): DevisAutonomyForm {
  return {
    allowDevisEdition: config?.allowDevisEdition === true,
    allowForcedActivities: config?.allowForcedActivities === true,
    clientAutonome: config?.clientAutonome === true,
    forcedActivitiesText: Array.isArray(config?.forcedActivities)
      ? config!.forcedActivities.join("\n")
      : "",
    note: config?.note ?? "",
  }
}

export default function ClientDetailPage() {
  const params = useParams()
  const safeParams = params ?? {}
  const router = useRouter()
  const { status, data: authSession } = useSession()
  const clientId = typeof safeParams.id === "string" ? safeParams.id : ""
  const [data, setData] = useState<ClientData | null>(null)
  const [notes, setNotes] = useState<{ id: string; content: string; adminEmail: string; createdAt: string }[]>([])
  const [noteInput, setNoteInput] = useState("")
  const [noteLoading, setNoteLoading] = useState(false)
  const [emailSubject, setEmailSubject] = useState("")
  const [emailBody, setEmailBody] = useState("")
  const [emailPresetLabel, setEmailPresetLabel] = useState<string | null>(null)
  const [emailModal, setEmailModal] = useState(false)
  const [emailLoading, setEmailLoading] = useState(false)
  const [sinistreModal, setSinistreModal] = useState(false)
  const [sinistreLoading, setSinistreLoading] = useState(false)
  const [sinistres, setSinistres] = useState<{
    id: string
    dateSinistre: string
    montantIndemnisation: number | null
    description: string | null
    userDocument: { id: string; filename: string; type: string } | null
  }[]>([])
  const [userDocuments, setUserDocuments] = useState<NonNullable<ClientData["userDocuments"]>>([])
  const [userDocumentReviews, setUserDocumentReviews] = useState<
    Record<string, { status: "valid" | "invalid"; reason: string | null; updatedAt: string }>
  >({})
  const [reviewReasonByDocumentId, setReviewReasonByDocumentId] = useState<Record<string, string>>({})
  const [reviewLoadingByDocumentId, setReviewLoadingByDocumentId] = useState<Record<string, boolean>>({})
  const [sinistreForm, setSinistreForm] = useState({ dateSinistre: "", montantIndemnisation: "", description: "", userDocumentId: "" })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [profileForm, setProfileForm] = useState<ProfileForm>({
    email: "",
    raisonSociale: "",
    siret: "",
    adresse: "",
    codePostal: "",
    ville: "",
    telephone: "",
  })
  const [profileSaving, setProfileSaving] = useState(false)
  const [profileSireneLoading, setProfileSireneLoading] = useState(false)
  const [profileSireneError, setProfileSireneError] = useState<string | null>(null)
  const [coordonneesOuvertes, setCoordonneesOuvertes] = useState(false)
  const [dossierComplet, setDossierComplet] = useState(false)
  const [workspaceTab, setWorkspaceTab] = useState<ClientWorkspaceTab>("vue-generale")
  const [devisAutonomySaving, setDevisAutonomySaving] = useState(false)
  const [doQuoteChantier, setDoQuoteChantier] = useState("")
  const [doQuoteCost, setDoQuoteCost] = useState("")
  const [doQuoteSaving, setDoQuoteSaving] = useState(false)
  const [devisAutonomyForm, setDevisAutonomyForm] = useState<DevisAutonomyForm>({
    allowDevisEdition: false,
    allowForcedActivities: false,
    forcedActivitiesText: "",
    note: "",
    clientAutonome: false,
  })
  const [attestationGenerating, setAttestationGenerating] = useState(false)
  const [repriseModal, setRepriseModal] = useState(false)
  const [repriseDate, setRepriseDate] = useState("")
  const [repriseLoading, setRepriseLoading] = useState(false)
  const [repriseError, setRepriseError] = useState<string | null>(null)
  const [suspendingQrId, setSuspendingQrId] = useState<string | null>(null)
  const [signatureBusyId, setSignatureBusyId] = useState<string | null>(null)
  const [clientAccessLoading, setClientAccessLoading] = useState(false)
  const [toast, setToast] = useState<{ message: string; type?: "success" | "warning" | "error" } | null>(null)
  const [echeanceBusy, setEcheanceBusy] = useState<string | null>(null)
  const [virementModal, setVirementModal] = useState<{ echeanceId: string; label: string; amountLabel: string; action: "virement" | "regler" } | null>(null)
  const [virementReference, setVirementReference] = useState("")
  const [virementError, setVirementError] = useState<string | null>(null)
  const [revisionPointage, setRevisionPointage] = useState<{ row: GestionEcheance; action: "corriger" | "relancer" } | null>(null)
  const [correctionMotif, setCorrectionMotif] = useState("")
  const [reconciliation, setReconciliation] = useState<PaymentReconciliation | null>(null)
  const [reconciliationLoading, setReconciliationLoading] = useState(false)
  const [correctionError, setCorrectionError] = useState<string | null>(null)
  const [deleteModal, setDeleteModal] = useState(false)
  const [deleteConfirmEmail, setDeleteConfirmEmail] = useState("")
  const [deleteLoading, setDeleteLoading] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)

  useEffect(() => {
    if (status === "unauthenticated") {
      router.replace("/connexion?callbackUrl=/gestion")
      return
    }
    if (status !== "authenticated") return

    const fetchData = async () => {
      if (!clientId) {
        setError("Client introuvable")
        setLoading(false)
        return
      }
      try {
        const res = await fetch(`/api/gestion/clients/${clientId}`)
        if (res.status === 403) {
          setError("Accès refusé")
          return
        }
        if (!res.ok) throw new Error("Erreur chargement")
        const json = await readResponseJson<ClientData>(res)
        setData(json)
        setProfileForm(profileFromUser(json.user))
        setNotes(json.notes ?? [])
        setSinistres(json.sinistres ?? [])
        setUserDocuments(json.userDocuments ?? [])
        setUserDocumentReviews(json.userDocumentReviews ?? {})
        setDevisAutonomyForm(toDevisAutonomyForm(json.devisAutonomy))
        const pendingQuote = describePendingDoQuote({
          hasDoContract: (json.insuranceContracts ?? []).some((contract) => contract.productType === "do" && !contract.doProjectId),
          initialJson: json.user.doInitialQuestionnaireJson,
          etudeJson: json.user.doEtudeQuestionnaireJson,
        })
        setDoQuoteChantier(pendingQuote?.chantier ?? "")
        setDoQuoteCost(pendingQuote?.constructionCost != null ? String(pendingQuote.constructionCost) : "")
      } catch {
        setError("Client introuvable")
      } finally {
        setLoading(false)
      }
    }

    fetchData()
  }, [clientId, status, router])

  const ficheReady = status === "authenticated" && !loading && !!data
  useEffect(() => {
    if (!ficheReady) return
    let timer: number | undefined
    function openAnchor() {
      window.clearTimeout(timer)
      const id = window.location.hash.slice(1)
      const tab = clientWorkspaceTabForAnchor(id)
      setWorkspaceTab(tab)
      if (!id || id === clientTabId(tab)) return
      timer = window.setTimeout(() => {
        const target = document.getElementById(id) ??
          (id.startsWith("echeance-") ? document.getElementById("echeances-client")
            : id.startsWith("assurance-client-") ? document.getElementById("assurances-client") : null)
        target?.scrollIntoView({ behavior: "auto", block: "start" })
      }, 80)
    }
    openAnchor()
    window.addEventListener("hashchange", openAnchor)
    return () => {
      window.removeEventListener("hashchange", openAnchor)
      window.clearTimeout(timer)
    }
  }, [clientId, ficheReady])

  function selectWorkspaceTab(tab: ClientWorkspaceTab) {
    setWorkspaceTab(tab)
    const hash = `#${clientTabId(tab)}`
    if (window.location.hash !== hash) window.history.pushState(null, "", hash)
  }

  if (status === "loading" || loading) {
    return (
      <main className="gestion-app min-h-screen bg-[#1a1a1a] flex items-center justify-center">
        <p className="text-gray-200">Chargement...</p>
      </main>
    )
  }

  if (error || !data) {
    return (
      <main className="gestion-app min-h-screen bg-[#1a1a1a] flex items-center justify-center">
        <div className="text-center">
          <p className="text-red-400 mb-4">{error || "Client introuvable"}</p>
          <Link href="/gestion" className="text-[#2563eb] hover:underline">← Retour au dashboard</Link>
        </div>
      </main>
    )
  }

  const { user, documents, payments, avenantFees } = data
  const visibleIn = (...tabs: ClientWorkspaceTab[]) => workspaceTab === "vue-generale" || tabs.includes(workspaceTab)
  const shownDocuments = workspaceTab === "devis"
    ? documents.filter(({ type }) => type === "devis" || type.startsWith("devis_"))
    : workspaceTab === "contrats" ? documents.filter(({ type }) => type === "contrat" || type === "avenant") : documents
  const echeances = data.echeances ?? []
  const echeanceLinks = echeances.flatMap(({ id, label, amount, paid, sepaInProgress, cardLinkStatus, checkoutUrl }) =>
    !paid && !sepaInProgress && cardLinkStatus === "open" && checkoutUrl ? [{ id, label, amount, checkoutUrl }] : []
  )
  const liensPaiement = [...new Map([...echeanceLinks, ...(data.otherPaymentLinks ?? [])]
    .map((link) => [link.checkoutUrl, link])).values()]
  const prochaineEcheance = echeances.find((echeance) => !echeance.paid && echeance.amount > 0) ?? null
  const sepaEnCours = data.sepa?.pendingLabel === "Prélèvement SEPA"
  const prochaineEcheanceImpayee = prochaineEcheance && liensPaiement.length === 0 &&
    !prochaineEcheance.sepaInProgress && !(prochaineEcheance.id.startsWith("decennale:") && sepaEnCours)
    ? prochaineEcheance : null
  const refreshPaymentHistory = async () => {
    const response = await fetch(`/api/gestion/clients/${encodeURIComponent(clientId)}`, { cache: "no-store" })
    const body = await readResponseJson<Pick<ClientData, "user" | "payments"> & { error?: string }>(response)
    if (!response.ok || body?.user?.id !== clientId || !Array.isArray(body.payments)) {
      throw new Error(body?.error || "Impossible d’actualiser l’historique principal des paiements.")
    }
    setData((current) => current?.user.id === clientId ? { ...current, payments: body.payments } : current)
  }
  const copyPaymentLink = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url)
      setToast({ message: "Lien de paiement copié.", type: "success" })
    } catch {
      setToast({ message: `Lien de paiement : ${url}`, type: "warning" })
    }
  }
  const documentRequests = data.documentRequests ?? []
  const insuranceContracts = data.insuranceContracts ?? []
  const legacyContracts = data.legacyDecennaleContracts ?? []
  async function rememberManualActivation(contractId: string, activation: ClientContractManualActivation, source: "platform" | "document" = "platform") {
    const collection = source === "document" ? "legacyDecennaleContracts" : "insuranceContracts"
    setData((current) => current?.user.id === clientId ? {
      ...current,
      [collection]: current[collection]?.map((row) => row.id === contractId
        ? { ...row, status: CONTRACT_STATUS.active, manualActivation: activation } : row),
    } : current)
    try {
      const response = await fetch(`/api/gestion/clients/${encodeURIComponent(clientId)}`, { cache: "no-store" })
      if (!response.ok) return
      const updated = await readResponseJson<ClientData>(response)
      if (updated.user?.id === clientId && updated[collection]?.some((row) => row.id === contractId && row.manualActivation)) {
        setData((current) => current?.user.id === clientId ? {
          ...current,
          [collection]: updated[collection],
          activity: updated.activity,
        } : current)
      }
    } catch {
      // L’activation est déjà confirmée par le POST. La conserver si la lecture de la fiche échoue.
    }
  }
  const pendingDoQuote = describePendingDoQuote({
    hasDoContract: insuranceContracts.some((contract) => contract.productType === "do" && !contract.doProjectId),
    initialJson: user.doInitialQuestionnaireJson,
    etudeJson: user.doEtudeQuestionnaireJson,
  })
  const doLeadAnchor = data.doLeadId ? doDevisLeadRowId(data.doLeadId) : DO_DEVIS_LEADS_SECTION_ID

  const rememberDocumentRequest = (result: DocumentRequestResult) => {
    setToast({ message: result.message, type: result.type })
    const request = result.request
    if (result.type !== "success" || !request) return
    setData((prev) =>
      prev
        ? {
            ...prev,
            documentRequests: [...(prev.documentRequests ?? []).filter((row) => row.id !== request.id), request],
            activity: [
              {
                id: request.id,
                action: "document_request_sent",
                actionLabel: documentRequestActivityLabel(
                  JSON.stringify({
                    message: request.message,
                    assuranceLabel: request.assuranceLabel,
                    sentTo: request.sentTo,
                  })
                ),
                adminEmail: request.adminEmail,
                createdAt: request.createdAt,
              },
              ...(prev.activity ?? []).filter((item) => item.id !== request.id),
            ],
          }
        : prev
    )
  }

  const copySignatureLink = async (signatureLink: string) => {
    try {
      await navigator.clipboard.writeText(signatureLink)
      setToast({ message: "Lien de signature copié.", type: "success" })
    } catch {
      setToast({ message: `Lien existant : ${signatureLink}`, type: "warning" })
    }
  }

  const relanceSignature = async (signatureRequestId: string) => {
    const confirmed = window.confirm(
      "Relancer la signature électronique ? Le lien déjà ouvert sera renvoyé au client. Aucune nouvelle demande ne sera créée."
    )
    if (!confirmed) return
    setSignatureBusyId(signatureRequestId)
    try {
      const res = await fetch(`/api/gestion/clients/${clientId}/relance-signature`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ signatureRequestId }),
      })
      const body = await readResponseJson<{
        error?: string
        warning?: string
        emailSent?: boolean
        sentTo?: string
        signatureLink?: string
      }>(res)
      if (!res.ok) throw new Error(body.error || "Impossible de relancer la signature.")
      if (body.emailSent) {
        setToast({ message: `Signature relancée vers ${body.sentTo || "le client"}.`, type: "success" })
      } else {
        setToast({
          message: body.signatureLink
            ? `${body.warning || "L'email n'a pas été envoyé."} Lien existant : ${body.signatureLink}`
            : body.warning || "L'email n'a pas été envoyé.",
          type: "warning",
        })
      }
    } catch (err) {
      setToast({
        message: err instanceof Error ? err.message : "Impossible de relancer la signature.",
        type: "error",
      })
    } finally {
      setSignatureBusyId(null)
    }
  }

  const suspendAttestationQr = async (documentId: string, numero: string) => {
    const confirmed = window.confirm(
      `Suspendre l'attestation décennale ${numero} ? Le QR code affichera une attestation suspendue. Un email d'impayé sera envoyé au client.`
    )
    if (!confirmed) return
    setSuspendingQrId(documentId)
    try {
      const res = await fetch(`/api/gestion/documents/${documentId}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "suspendu" }),
      })
      const body = await readResponseJson<{ error?: string; warning?: string; emailSent?: boolean }>(res)
      if (!res.ok) throw new Error(body.error || "Impossible de suspendre l'attestation.")
      const reload = await fetch(`/api/gestion/clients/${clientId}`)
      if (reload.ok) {
        setData(await readResponseJson<ClientData>(reload))
      } else {
        setData((current) =>
          current
            ? {
                ...current,
                documents: current.documents.map((document) =>
                  document.id === documentId ? { ...document, status: "suspendu" } : document
                ),
              }
            : current
        )
      }
      setToast({
        message:
          body.emailSent === false
            ? body.warning || `QR code suspendu pour ${numero}. L'email d'impayé n'a pas pu être envoyé.`
            : `QR code suspendu pour ${numero}. Email d'impayé envoyé au client.`,
        type: body.emailSent === false ? "warning" : "success",
      })
    } catch (error) {
      setToast({
        message: error instanceof Error ? error.message : "Impossible de suspendre l'attestation.",
        type: "error",
      })
    } finally {
      setSuspendingQrId(null)
    }
  }

  const restoreAttestationQr = async (documentId: string, numero: string) => {
    const confirmed = window.confirm(
      `Remettre en service l'attestation décennale ${numero} ? Le QR code affichera de nouveau une attestation valide. Aucun email ne sera envoyé.`
    )
    if (!confirmed) return
    setSuspendingQrId(documentId)
    try {
      const res = await fetch(`/api/gestion/documents/${documentId}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "valide" }),
      })
      const body = await readResponseJson<{ error?: string }>(res)
      if (!res.ok) throw new Error(body.error || "Impossible de remettre l'attestation en service.")
      const reload = await fetch(`/api/gestion/clients/${clientId}`)
      if (reload.ok) {
        setData(await readResponseJson<ClientData>(reload))
      } else {
        setData((current) =>
          current
            ? {
                ...current,
                documents: current.documents.map((document) =>
                  document.id === documentId ? { ...document, status: "valide" } : document
                ),
              }
            : current
        )
      }
      setToast({
        message: `QR code remis en service pour ${numero}.`,
        type: "success",
      })
    } catch (error) {
      setToast({
        message: error instanceof Error ? error.message : "Impossible de remettre l'attestation en service.",
        type: "error",
      })
    } finally {
      setSuspendingQrId(null)
    }
  }

  const handleEcheance = async (
    echeanceId: string,
    action: EcheanceAction,
    reference?: string,
    sendEmail = true,
  ) => {
    if (action === "virement" && !reference?.trim()) {
      setVirementError("Indiquez le libellé ou la date du virement.")
      return
    }
    const revising = action === "corriger" || action === "relancer"
    if (revising) setCorrectionError(null)
    setEcheanceBusy(`${echeanceId}:${action}`)
    try {
      const res = await fetch(`/api/gestion/clients/${clientId}/echeances`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          echeanceId,
          action,
          ...(action === "virement" ? { virementReference: reference } : action === "regler" ? { justificatif: reference } : {}),
          ...(revising ? {
            motif: reference, paymentId: revisionPointage?.row.manualPointageId, rapprochement: reconciliation?.snapshot,
          } : {}),
          ...(revising && !sendEmail ? { sendEmail: false } : {}),
        }),
      })
      const body = await readResponseJson<{
        error?: string
        ok?: boolean
        alreadyPaid?: boolean
        reused?: boolean
        sentTo?: string
        checkoutUrl?: string
        emailSent?: boolean
        warning?: string
        reconciliation?: PaymentReconciliation
        echeances?: ClientData["echeances"]
      }>(res)
      if (!res.ok && !body.checkoutUrl) {
        if (body.reconciliation) setReconciliation(body.reconciliation)
        throw new Error(body.error || "Action impossible")
      }
      if (body.echeances) {
        setData((current) => (current ? { ...current, echeances: body.echeances } : current))
      }
      if (revising) setRevisionPointage(null)
      try {
        const reload = await fetch(`/api/gestion/clients/${clientId}`)
        if (reload.ok) setData(await readResponseJson<ClientData>(reload))
      } catch {
        // Le résultat de l'action reste affiché même si le rechargement de la fiche échoue.
      }
      if (action === "lien") {
        setToast({
          message: body.alreadyPaid ? "Cette échéance est déjà réglée."
            : body.reused ? "Lien de paiement existant récupéré. Aucun e-mail envoyé."
              : "Lien de paiement créé. Aucun e-mail envoyé.",
          type: "success",
        })
        return
      }
      if (action === "prevenir") {
        setToast({
          message: body.emailSent === false
            ? body.warning || "Email non envoyé."
            : `Information envoyée à ${body.sentTo || user.email}.`,
          type: body.emailSent === false ? "warning" : "success",
        })
        return
      }
      if (revising && !sendEmail && !body.alreadyPaid) {
        setToast({
          message: action === "corriger"
            ? "Pointage corrigé. Lien de paiement disponible sur l’échéance. Aucun e-mail envoyé."
            : "Lien de paiement disponible sur l’échéance. Aucun e-mail envoyé.",
          type: "success",
        })
        return
      }
      if ((action === "carte" || revising) && body.checkoutUrl && body.emailSent === false) {
        setToast({
          message: `${action === "corriger" ? "Pointage corrigé. " : ""}Email non envoyé. Lien de paiement : ${body.checkoutUrl}`,
          type: "warning",
        })
        return
      }
      if (action === "regler" || action === "virement") {
        setVirementModal(null)
        setVirementReference("")
        setVirementError(null)
        if (body.alreadyPaid) {
          setToast({ message: "Cette échéance est déjà réglée.", type: "success" })
          return
        }
        const recorded = action === "virement" ? "Virement direct enregistré" : "Règlement manuel enregistré"
        setToast({
          message: body.emailSent === false
            ? body.warning || `${recorded}. Le reçu n'a pas pu être envoyé.`
            : `${recorded}. Reçu envoyé à ${body.sentTo || user.email}.`,
          type: body.emailSent === false ? "warning" : "success",
        })
        return
      }
      const lien = body.checkoutUrl ? ` Lien : ${body.checkoutUrl}` : ""
      setToast({
        message: body.alreadyPaid
          ? "Cette échéance est déjà réglée. Aucune relance n’a été envoyée."
          : action === "corriger"
            ? `Pointage corrigé. Lien de paiement envoyé à ${body.sentTo || user.email}.${lien}`
            : body.reused
            ? `Lien déjà ouvert, renvoyé à ${body.sentTo || user.email}.${lien}`
            : `Lien de paiement envoyé à ${body.sentTo || user.email}.${lien}`,
        type: "success",
      })
    } catch (err) {
      const message = err instanceof Error ? err.message : "Erreur sur l'échéance"
      if (action === "virement" || action === "regler") setVirementError(message)
      if (revising) setCorrectionError(message)
      setToast({
        message,
        type: "error",
      })
    } finally {
      setEcheanceBusy(null)
    }
  }
  const totalPointe = payments.filter((p) => p.status === "paid").reduce((a, p) => a + p.amount, 0)
  const verifierRapprochement = async (row: GestionEcheance, action: "corriger" | "relancer") => {
    setReconciliationLoading(true)
    setReconciliation(null)
    setCorrectionError(null)
    try {
      const query = new URLSearchParams({ echeanceId: row.id, rapprochement: action })
      const response = await fetch(`/api/gestion/clients/${clientId}/echeances?${query}`, { cache: "no-store" })
      const result = await readResponseJson<PaymentReconciliation & { error?: string }>(response)
      if (!response.ok || !result.snapshot) throw new Error(result.error || "Le rapprochement n’a pas pu être vérifié.")
      setReconciliation(result)
    } catch (error) {
      setCorrectionError(error instanceof Error ? error.message : "Le rapprochement n’a pas pu être vérifié.")
    } finally {
      setReconciliationLoading(false)
    }
  }
  const isOwnAdminAccount = authSession?.user?.id === clientId
  const ddaConsents = data.dda?.consents ?? []
  const ddaEvents = data.dda?.events ?? []
  const canGenerateDecennaleAttestation = data.canGenerateDecennaleAttestation === true
  const questionnaireProfilePrefill = buildQuestionnaireProfilePrefill(user)
  const profileOpen = coordonneesOuvertes || workspaceTab === "informations"
  const recentCommunications = data.activity?.filter(({ action }) => COMMUNICATION_ACTIONS.has(action)) ?? []

  const handleProfileSireneFill = async () => {
    setProfileSireneError(null)
    setProfileSireneLoading(true)
    try {
      const siret = normalizeSiretForLookup(profileForm.siret)
      const sirene = await fetchClientSireneLookup(siret)
      setProfileForm((current) => ({
        ...current,
        siret,
        raisonSociale: sirene.raisonSociale || current.raisonSociale,
        adresse: sirene.adresse || current.adresse,
        codePostal: sirene.codePostal || current.codePostal,
        ville: sirene.ville || current.ville,
      }))
      setToast({
        message: "Coordonnées Sirene préremplies. Vérifiez puis enregistrez la fiche.",
        type: "success",
      })
    } catch (err) {
      setProfileSireneError(err instanceof Error ? err.message : "Erreur Sirene")
    } finally {
      setProfileSireneLoading(false)
    }
  }

  const nextAnnualYear = nextCertificateYear()
  const offer2027 = nextAnnualYear === 2027 || nextAnnualYear === 2028
  const annualRenewalsHref = `/gestion/renouvellements-attestations?client=${encodeURIComponent(clientId)}`

  return (
    <main className="gestion-app min-h-screen bg-[#1a1a1a] text-gray-200">
      <header className="border-b border-gray-700 px-6 py-4">
        <div className="max-w-4xl mx-auto flex justify-between items-center">
          <Link href="/gestion" className="text-gray-200 hover:text-white text-sm">← Dashboard</Link>
        </div>
      </header>

      <div className="max-w-4xl mx-auto px-6 py-8 space-y-8">
        <section className="bg-[#252525] rounded-xl p-6 border border-gray-700">
          <div className="mb-4 space-y-3">
            <h1 className="text-xl font-semibold text-white">Fiche client</h1>
            <div className="flex flex-wrap gap-2 [&_button]:max-w-full [&_button]:whitespace-normal [&_button]:text-left" role="toolbar" aria-label="Actions de la fiche client">
              <Link
                href={offer2027 ? `${annualRenewalsHref}&year=2027` : annualRenewalsHref}
                className="rounded-lg border border-blue-600 bg-blue-950 px-3 py-2 text-sm font-medium text-blue-100 hover:bg-blue-900"
              >
                {offer2027 ? "Générer l’attestation 2027" : "Générer l’attestation de l’année suivante"}
              </Link>
              <a
                href="#assurances-client"
                className="rounded-lg border border-blue-600 bg-blue-950 px-3 py-2 text-sm font-medium text-blue-100 hover:bg-blue-900"
              >
                Activation manuelle des contrats
              </a>
              <button
                type="button"
                onClick={async () => {
                  setClientAccessLoading(true)
                  try {
                    const res = await fetch(`/api/gestion/clients/${clientId}/send-client-access`, {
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
                      throw new Error(json.error || "Impossible de créer l'accès client.")
                    }
                    const prefix =
                      json.warning?.trim() ||
                      `Accès espace client ${json.emailSent === false ? "généré" : "envoyé"} à ${json.sentTo || user.email}`
                    setToast({
                      message: json.temporaryPassword
                        ? `${prefix}${/[.!?]$/.test(prefix) ? "" : "."} Mot de passe temporaire : ${json.temporaryPassword}`
                        : prefix,
                      type: json.emailSent === false ? "warning" : "success",
                    })
                  } catch (err) {
                    setToast({
                      message: err instanceof Error ? err.message : "Erreur création accès client",
                      type: "error",
                    })
                  } finally {
                    setClientAccessLoading(false)
                  }
                }}
                disabled={clientAccessLoading}
                className="rounded-lg border border-emerald-700/70 bg-emerald-950/40 px-3 py-2 text-sm font-medium text-emerald-200 hover:bg-emerald-900/50 disabled:opacity-50"
              >
                {clientAccessLoading ? "Création accès..." : "Créer / renvoyer accès client"}
              </button>
              <button
                type="button"
                onClick={() => {
                  setEmailPresetLabel(null)
                  setSinistreForm({ dateSinistre: "", montantIndemnisation: "", description: "", userDocumentId: "" })
                  setSinistreModal(true)
                }}
                className="rounded-lg border border-[#2563eb]/70 bg-[#1e3a8a]/30 px-3 py-2 text-sm font-medium text-[#93c5fd] hover:bg-[#1e3a8a]/50"
              >
                Sinistre
              </button>
              <button
                type="button"
                disabled={attestationGenerating || !canGenerateDecennaleAttestation}
                title={
                  canGenerateDecennaleAttestation
                    ? undefined
                    : "Aucun contrat décennale trouvé pour ce client."
                }
                onClick={async () => {
                  if (!canGenerateDecennaleAttestation) return
                  setAttestationGenerating(true)
                  try {
                    const res = await fetch(
                      `/api/gestion/clients/${clientId}/attestation-decennale`,
                      { method: "POST" }
                    )
                    const json = await readResponseJson<{
                      ok?: boolean
                      error?: string
                      warning?: string
                      emailSent?: boolean
                      document?: {
                        id: string
                        type: string
                        numero: string
                        status: string
                        createdAt: string
                      }
                    }>(res)
                    if (!res.ok || !json.ok || !json.document) {
                      throw new Error(
                        json.error ||
                          "Impossible de générer l'attestation décennale."
                      )
                    }
                    setData((prev) =>
                      prev
                        ? {
                            ...prev,
                            documents: [json.document!, ...prev.documents],
                          }
                        : prev
                    )
                    const emailInfo = json.emailSent
                      ? "Email client envoyé."
                      : "Attestation créée, mais email client non envoyé."
                    setToast({
                      message: json.warning
                        ? `${emailInfo} ${json.warning}`
                        : `Attestation ${json.document.numero} générée. ${emailInfo}`,
                      type: json.emailSent ? "success" : "warning",
                    })
                  } catch (err) {
                    setToast({
                      message:
                        err instanceof Error
                          ? err.message
                          : "Erreur génération attestation décennale",
                      type: "error",
                    })
                  } finally {
                    setAttestationGenerating(false)
                  }
                }}
                className="rounded-lg border border-cyan-700/70 bg-cyan-950/40 px-3 py-2 text-sm font-medium text-cyan-200 hover:bg-cyan-900/50 disabled:opacity-50"
              >
                {attestationGenerating
                  ? "Génération attestation..."
                  : canGenerateDecennaleAttestation
                    ? "Générer attestation décennale"
                    : "Aucun contrat décennale"}
              </button>
              <button
                type="button"
                disabled={repriseLoading || !canGenerateDecennaleAttestation || sinistres.length > 0}
                title={
                  sinistres.length > 0
                    ? "La reprise du passé n'est pas disponible : un sinistre est déjà déclaré."
                    : canGenerateDecennaleAttestation
                      ? "Autoriser une reprise jusqu'à 3 mois en arrière"
                      : "Aucun contrat décennale trouvé pour ce client."
                }
                onClick={() => {
                  if (!canGenerateDecennaleAttestation || sinistres.length > 0) return
                  const windowDates = reprisePasseWindow()
                  setRepriseDate(windowDates.latest)
                  setRepriseError(null)
                  setRepriseModal(true)
                }}
                className="rounded-lg border border-violet-700/70 bg-violet-950/40 px-3 py-2 text-sm font-medium text-violet-200 hover:bg-violet-900/50 disabled:opacity-50"
              >
                Autoriser la reprise du passé
              </button>
              <button
                type="button"
                disabled={devisAutonomySaving}
                title="Autorise le client à ajouter une activité décennale, avec régularisation"
                onClick={async () => {
                  const next = !devisAutonomyForm.clientAutonome
                  setDevisAutonomySaving(true)
                  try {
                    const res = await fetch(`/api/gestion/clients/${clientId}`, {
                      method: "PATCH",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        devisAutonomy: {
                          allowDevisEdition: devisAutonomyForm.allowDevisEdition,
                          allowForcedActivities: devisAutonomyForm.allowForcedActivities,
                          forcedActivities: devisAutonomyForm.forcedActivitiesText,
                          clientAutonome: next,
                          note: devisAutonomyForm.note,
                        },
                      }),
                    })
                    const json = await readResponseJson<{
                      error?: string
                      devisAutonomy?: ClientData["devisAutonomy"]
                    }>(res)
                    if (!res.ok || !json.devisAutonomy) {
                      throw new Error(json.error || "Impossible d'enregistrer le client autonome.")
                    }
                    setData((prev) => (prev ? { ...prev, devisAutonomy: json.devisAutonomy } : prev))
                    setDevisAutonomyForm(toDevisAutonomyForm(json.devisAutonomy))
                    setToast({
                      message: next
                        ? "Client autonome autorisé. Il peut ajouter une activité avec régularisation."
                        : "Autorisation de client autonome retirée.",
                      type: "success",
                    })
                  } catch (err) {
                    setToast({
                      message: err instanceof Error ? err.message : "Impossible d'enregistrer le client autonome.",
                      type: "error",
                    })
                  } finally {
                    setDevisAutonomySaving(false)
                  }
                }}
                className={`rounded-lg border px-3 py-2 text-sm font-medium disabled:opacity-50 ${
                  devisAutonomyForm.clientAutonome
                    ? "border-emerald-600/70 bg-emerald-950/40 text-emerald-200 hover:bg-emerald-900/50"
                    : "border-gray-600 bg-[#1a1a1a] text-gray-100 hover:border-[#2563eb]"
                }`}
              >
                {devisAutonomySaving
                  ? "Enregistrement..."
                  : devisAutonomyForm.clientAutonome
                    ? "Client autonome autorisé"
                    : "Autoriser le client autonome"}
              </button>
              <button
                type="button"
                onClick={() => {
                  if (window.location.hash === "#demande-document") {
                    document.getElementById("demande-document")?.scrollIntoView({ block: "start" })
                  } else {
                    window.location.hash = "demande-document"
                  }
                }}
                className="rounded-lg border border-amber-700/70 bg-amber-950/40 px-3 py-2 text-sm font-medium text-amber-200 hover:bg-amber-900/50"
              >
                Demander un document
              </button>
              <button
                type="button"
                onClick={() => {
                  const subject = "Demande de relevé de sinistralité"
                  const body = [
                    `Bonjour ${user.raisonSociale || user.email},`,
                    "",
                    "Merci de déposer votre relevé de sinistralité à jour dans votre espace client (rubrique GED).",
                    "Ce document est nécessaire pour finaliser l'analyse de votre dossier.",
                    "",
                    "Cordialement,",
                    "Service Gestion Optimum Assurance",
                  ].join("\n")
                  setEmailSubject(subject)
                  setEmailBody(body)
                  setEmailPresetLabel("Demande relevé de sinistralité")
                  setEmailModal(true)
                }}
                className="rounded-lg border border-amber-700/70 bg-amber-950/40 px-3 py-2 text-sm font-medium text-amber-200 hover:bg-amber-900/50"
              >
                Demander relevé sinistralité
              </button>
              <button
                type="button"
                onClick={() => {
                  setEmailPresetLabel(null)
                  setEmailModal(true)
                }}
                className="rounded-lg border border-[#2563eb]/70 bg-[#1e3a8a]/30 px-3 py-2 text-sm font-medium text-[#93c5fd] hover:bg-[#1e3a8a]/50"
              >
                Envoyer un email
              </button>
            </div>
          </div>
          <p className="text-xs text-gray-200 mb-4">
            Client depuis le {new Date(user.createdAt).toLocaleDateString("fr-FR")}. La fiche s&apos;ouvre sur le
            dossier. Les coordonnées et les questionnaires restent à un clic.
          </p>
          <nav className="mb-4 flex flex-wrap gap-2" aria-label="Accès rapide de la fiche">
            <a href="#signature-contrat" className="text-xs sm:text-sm px-2.5 py-1 rounded-md bg-[#2d2d2d] text-gray-200 border border-gray-600 hover:text-white">
              Signature
            </a>
            <a href="#documents-client" className="text-xs sm:text-sm px-2.5 py-1 rounded-md bg-[#2d2d2d] text-gray-200 border border-gray-600 hover:text-white">
              Documents
            </a>
            {insuranceContracts.length > 0 ? (
              <a href="#assurances-client" className="text-xs sm:text-sm px-2.5 py-1 rounded-md bg-[#2d2d2d] text-gray-200 border border-gray-600 hover:text-white">
                Assurances
              </a>
            ) : null}
            <a href="#echeances-client" className="text-xs sm:text-sm px-2.5 py-1 rounded-md bg-[#2d2d2d] text-gray-200 border border-gray-600 hover:text-white">
              Échéancier
            </a>
            <a href="#paiements-client" className="text-xs sm:text-sm px-2.5 py-1 rounded-md bg-[#2d2d2d] text-gray-200 border border-gray-600 hover:text-white">
              Paiements
            </a>
            <a href="#supprimer-fiche" className="text-xs sm:text-sm px-2.5 py-1 rounded-md bg-red-950/40 text-red-100 border border-red-800/70 hover:bg-red-900/40">
              Supprimer
            </a>
          </nav>
        </section>
        <div className="sticky top-0 z-20 space-y-3 rounded-xl border border-gray-700 bg-[#1a1a1a] p-3">
          <div className="flex flex-wrap gap-2 text-sm" role="group" aria-label="Raccourcis opérationnels">
            <a className="rounded border border-gray-600 px-2 py-1" href="#echeances-client">Relances CB et pointages</a>
            <a className="rounded border border-gray-600 px-2 py-1" href="#suivi-sepa-client">Consulter les mandats SEPA</a>
            <button type="button" className="rounded border border-gray-600 px-2 py-1" onClick={() => selectWorkspaceTab("informations")}>Modifier la fiche</button>
            <button type="button" className="rounded border border-gray-600 px-2 py-1" onClick={() => { setEmailPresetLabel(null); setEmailModal(true) }}>Écrire au client</button>
          </div>
        </div>
        <section aria-label="Identité du client" className="bg-[#252525] rounded-xl p-6 border border-gray-700">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-gray-700 bg-[#1a1a1a] px-3 py-3">
            <div className="min-w-0">
              <p className="text-sm font-medium text-white">{user.raisonSociale || "Sans raison sociale"}</p>
              <p className="text-xs text-gray-300 break-all">
                {user.email}
                {user.siret ? ` · ${user.siret}` : ""}
              </p>
            </div>
            <button
              type="button"
              aria-pressed={profileOpen}
              onClick={() => {
                if (workspaceTab === "informations") {
                  setCoordonneesOuvertes(false)
                  selectWorkspaceTab("vue-generale")
                } else if (workspaceTab !== "vue-generale") {
                  selectWorkspaceTab("informations")
                } else {
                  setCoordonneesOuvertes((open) => !open)
                }
              }}
              className="text-xs sm:text-sm px-3 py-2 rounded-lg border border-[#2563eb]/70 text-[#93c5fd] hover:bg-[#2563eb]/20"
            >
              {profileOpen ? "Masquer les coordonnées" : "Modifier les coordonnées"}
            </button>
          </div>
          <CrmNewDoProject key={clientId} clientId={clientId} />
        </section>
        <ClientWorkspaceTabs current={workspaceTab} onSelect={selectWorkspaceTab} />
        <div
          id="fiche-client-contenu"
          role="tabpanel"
          aria-labelledby={clientTabId(workspaceTab)}
          tabIndex={0}
          className="space-y-8"
        >
        <div hidden={!visibleIn("paiements")}>
          <ClientPaymentPanel
            key={clientId}
            payments={payments}
            links={liensPaiement}
            nextEcheance={prochaineEcheanceImpayee}
            busy={echeanceBusy !== null}
            creating={Boolean(prochaineEcheanceImpayee && echeanceBusy === `${prochaineEcheanceImpayee.id}:carte`)}
            sepaInProgress={sepaEnCours}
            canPayFromClientSpace={insuranceContracts.some(({ status, productType, manualActivation, paidAt }) =>
              status === CONTRACT_STATUS.approved ||
              (status === CONTRACT_STATUS.active && productType === "rc_fabriquant" && (!manualActivation || paidAt))
            )}
            onCopy={(url) => void copyPaymentLink(url)}
            onCreate={() => {
              if (prochaineEcheanceImpayee) void handleEcheance(prochaineEcheanceImpayee.id, "carte")
            }}
          />
        </div>
        <div id="demandes-reglement-client" hidden={!visibleIn("paiements", "demandes-reglement")} className="scroll-mt-24">
          {user.id === clientId && <ClientManualPaymentPanel
            key={`demandes-paiement-${clientId}`}
            clientId={clientId}
            clientEmail={user.email}
            onRefreshPayments={refreshPaymentHistory}
          />}
        </div>
        <div hidden={!visibleIn("rib-sepa")}>
          <GestionClientSepaPanel key={`sepa-${clientId}`} clientId={clientId} />
        </div>
        <div hidden={!visibleIn("comptabilite")}>
          <ClientEcheancePanel
            clientId={clientId}
            rows={echeances}
            busy={echeanceBusy}
            onAction={(id, action) => void handleEcheance(id, action)}
            onCopy={(url) => void copyPaymentLink(url)}
            onReview={(row, action) => {
              setCorrectionMotif("")
              setCorrectionError(null)
              setRevisionPointage({ row, action })
              void verifierRapprochement(row, action)
            }}
            onVirement={(row, action) => {
              setVirementReference("")
              setVirementError(null)
              setVirementModal({
                echeanceId: row.id,
                label: row.label,
                amountLabel: `${row.amount.toLocaleString("fr-FR")} €`,
                action,
              })
            }}
          />
        </div>
        {workspaceTab === "comptabilite" && <ClientLedgerExport key={clientId} clientId={clientId} />}
        <section hidden={!visibleIn("informations")} className="rounded-xl border border-gray-700 bg-[#252525] p-6">
          <div className="mb-4 rounded-xl border border-gray-700 bg-[#202020] p-4">
            <ClientQuickSearch
              label="Recherche rapide d'une autre fiche client"
              placeholder="Nom, email ou SIRET"
              helperText="Ouvre une autre fiche client sans revenir au dashboard."
            />
          </div>
          {profileOpen ? (
          <>
          <p className="mb-3 text-sm text-gray-300">Les changements s’appliquent à la fiche client. Ils ne modifient pas les contrats déjà émis.</p>
          {questionnaireProfilePrefill && questionnaireProfilePrefill.sources.length > 0 ? (
            <div className="mb-4 rounded-lg border border-sky-800/60 bg-sky-950/20 p-3">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="text-sm font-medium text-sky-100">
                    Données déjà remplies détectées
                  </p>
                  <p className="mt-1 text-xs text-sky-200/80">
                    Source : {questionnaireProfilePrefill.sources.join(" + ")}. Cliquez pour préremplir la fiche client avec les coordonnées du questionnaire.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={profileSaving}
                  onClick={async () => {
                    const nextProfile = {
                      ...profileForm,
                      email: questionnaireProfilePrefill.email || profileForm.email,
                      raisonSociale: questionnaireProfilePrefill.raisonSociale || profileForm.raisonSociale,
                      siret: questionnaireProfilePrefill.siret || profileForm.siret,
                      adresse: questionnaireProfilePrefill.adresse || profileForm.adresse,
                      codePostal: questionnaireProfilePrefill.codePostal || profileForm.codePostal,
                      ville: questionnaireProfilePrefill.ville || profileForm.ville,
                      telephone: questionnaireProfilePrefill.telephone || profileForm.telephone,
                    }
                    setProfileSaving(true)
                    setProfileForm(nextProfile)
                    try {
                      const patch = profilePatch(nextProfile, user)
                      if (Object.keys(patch.expectedProfile).length === 0) {
                        setToast({ message: "La fiche contient déjà ces coordonnées.", type: "warning" })
                        return
                      }
                      const res = await fetch(`/api/gestion/clients/${clientId}`, {
                        method: "PATCH",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify(patch),
                      })
                      const json = await readResponseJson<{
                        error?: string
                        user?: ClientData["user"]
                      }>(res)
                      if (!res.ok || !json.user) throw new Error(json.error || "Reprise automatique impossible")
                      setData((d) => (d ? { ...d, user: json.user! } : d))
                      setProfileForm(profileFromUser(json.user))
                      setToast({
                        message: "Coordonnées reprises et enregistrées.",
                        type: "success",
                      })
                    } catch (err) {
                      setToast({
                        message: err instanceof Error ? err.message : "Erreur reprise automatique",
                        type: "error",
                      })
                    } finally {
                      setProfileSaving(false)
                    }
                  }}
                  className="shrink-0 rounded-lg border border-sky-500/70 px-3 py-2 text-xs font-medium text-sky-100 hover:bg-sky-900/40 disabled:opacity-50"
                >
                  {profileSaving ? "Reprise..." : "Reprendre et enregistrer"}
                </button>
              </div>
              <dl className="mt-3 grid grid-cols-1 gap-2 text-xs sm:grid-cols-2">
                {questionnaireProfilePrefill.raisonSociale ? (
                  <div>
                    <dt className="text-sky-300/70">Raison sociale</dt>
                    <dd className="text-gray-100">{questionnaireProfilePrefill.raisonSociale}</dd>
                  </div>
                ) : null}
                {questionnaireProfilePrefill.siret ? (
                  <div>
                    <dt className="text-sky-300/70">SIRET</dt>
                    <dd className="font-mono text-gray-100">{questionnaireProfilePrefill.siret}</dd>
                  </div>
                ) : null}
                {questionnaireProfilePrefill.adresse || questionnaireProfilePrefill.codePostal || questionnaireProfilePrefill.ville ? (
                  <div className="sm:col-span-2">
                    <dt className="text-sky-300/70">Adresse</dt>
                    <dd className="text-gray-100">
                      {[questionnaireProfilePrefill.adresse, questionnaireProfilePrefill.codePostal, questionnaireProfilePrefill.ville]
                        .filter(Boolean)
                        .join(" ")}
                    </dd>
                  </div>
                ) : null}
                {questionnaireProfilePrefill.telephone ? (
                  <div>
                    <dt className="text-sky-300/70">Téléphone</dt>
                    <dd className="text-gray-100">{questionnaireProfilePrefill.telephone}</dd>
                  </div>
                ) : null}
                {questionnaireProfilePrefill.email ? (
                  <div>
                    <dt className="text-sky-300/70">Email</dt>
                    <dd className="text-gray-100">{questionnaireProfilePrefill.email}</dd>
                  </div>
                ) : null}
              </dl>
            </div>
          ) : null}
          <form
            className="space-y-4"
            onSubmit={async (e) => {
              e.preventDefault()
              setProfileSaving(true)
              try {
                const patch = profilePatch(profileForm, user)
                if (Object.keys(patch.expectedProfile).length === 0) {
                  setToast({ message: "Aucune coordonnée n’a changé.", type: "warning" })
                  return
                }
                const res = await fetch(`/api/gestion/clients/${clientId}`, {
                  method: "PATCH",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify(patch),
                })
                const json = await readResponseJson<{
                  error?: string
                  user?: ClientData["user"]
                }>(res)
                if (!res.ok || !json.user) throw new Error(json.error || "La fiche n’a pas pu être enregistrée.")
                setData((d) => (d ? { ...d, user: json.user! } : d))
                setProfileForm(profileFromUser(json.user))
                setToast({
                  message: "Fiche enregistrée",
                  type: "success",
                })
              } catch (err) {
                setToast({ message: err instanceof Error ? err.message : "Erreur", type: "error" })
              } finally {
                setProfileSaving(false)
              }
            }}
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
              <div>
                <label className="block text-gray-200 mb-1">Raison sociale</label>
                <input
                  value={profileForm.raisonSociale}
                  onChange={(e) => setProfileForm((f) => ({ ...f, raisonSociale: e.target.value }))}
                  className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-3 py-2 text-white"
                />
              </div>
              <div>
                <label className="block text-gray-200 mb-1">Email (connexion)</label>
                <input
                  type="email"
                  required
                  autoComplete="off"
                  value={profileForm.email}
                  onChange={(e) => setProfileForm((f) => ({ ...f, email: e.target.value }))}
                  className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-3 py-2 text-white"
                />
              </div>
              <div>
                <label className="block text-gray-200 mb-1">SIRET</label>
                <div className="space-y-2">
                  <input
                    value={profileForm.siret}
                    onChange={(e) => {
                      setProfileSireneError(null)
                      setProfileForm((f) => ({ ...f, siret: normalizeSiretForLookup(e.target.value) }))
                    }}
                    className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-3 py-2 text-white font-mono"
                  />
                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      onClick={handleProfileSireneFill}
                      disabled={normalizeSiretForLookup(profileForm.siret).length !== 14 || profileSireneLoading}
                      className="rounded-lg border border-sky-500/70 px-3 py-2 text-xs font-medium text-sky-100 hover:bg-sky-900/40 disabled:opacity-50"
                    >
                      {profileSireneLoading ? "Recherche Sirene…" : "Remplir via Sirene"}
                    </button>
                    <span className="text-xs text-gray-400">
                      Préremplit la raison sociale et l&apos;adresse depuis le SIRET.
                    </span>
                  </div>
                  {profileSireneError ? <p className="text-xs text-red-400">{profileSireneError}</p> : null}
                </div>
              </div>
              <div>
                <label className="block text-gray-200 mb-1">Téléphone</label>
                <input
                  value={profileForm.telephone}
                  onChange={(e) => setProfileForm((f) => ({ ...f, telephone: e.target.value }))}
                  className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-3 py-2 text-white"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-gray-200 mb-1">Adresse</label>
                <input
                  value={profileForm.adresse}
                  onChange={(e) => setProfileForm((f) => ({ ...f, adresse: e.target.value }))}
                  className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-3 py-2 text-white"
                />
              </div>
              <div>
                <label className="block text-gray-200 mb-1">Code postal</label>
                <input
                  value={profileForm.codePostal}
                  onChange={(e) => setProfileForm((f) => ({ ...f, codePostal: e.target.value }))}
                  className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-3 py-2 text-white"
                />
              </div>
              <div>
                <label className="block text-gray-200 mb-1">Ville</label>
                <input
                  value={profileForm.ville}
                  onChange={(e) => setProfileForm((f) => ({ ...f, ville: e.target.value }))}
                  className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-3 py-2 text-white"
                />
              </div>
            </div>
            <div className="flex justify-end pt-2">
              <button
                type="submit"
                disabled={profileSaving}
                className="bg-[#2563eb] text-white px-5 py-2 rounded-lg hover:bg-[#1d4ed8] disabled:opacity-50 font-medium text-sm"
              >
                {profileSaving ? "Enregistrement…" : "Enregistrer la fiche"}
              </button>
            </div>
          </form>
          </>
          ) : null}
        </section>

        <div hidden={workspaceTab === "devis" || !visibleIn("informations", "actions")}>
          <button
            type="button"
            aria-pressed={dossierComplet}
            onClick={() => setDossierComplet((open) => !open)}
            className="text-sm px-3 py-2 rounded-lg border border-gray-600 text-gray-100 hover:border-[#2563eb]"
          >
            {dossierComplet ? "Masquer questionnaires et conformité" : "Questionnaires et conformité"}
          </button>
        </div>
        <div hidden={!visibleIn("devis", "informations", "actions")} className="space-y-8">
        {dossierComplet || workspaceTab === "devis" ? (
        <section id="questionnaires-conformite" className="scroll-mt-24 bg-[#252525] rounded-xl p-6 border border-gray-700">
          <h2 className="text-lg font-semibold text-white mb-2">
            Autorisation de modification du devis
          </h2>
          <p className="text-xs text-gray-300 mb-4">
            Un devis décennale se modifie dans l&apos;espace client. Le client peut aussi supprimer
            un devis ou un contrat tant que le paiement n&apos;est pas effectué.
            Chaque devis dommage ouvrage a sa propre autorisation, dans la liste des documents.
            Sans cette autorisation, le client ne peut pas modifier ce devis.
            Les activités forcées restent ajoutées à l&apos;enregistrement.
          </p>
          <div className="space-y-4">
            <label className="flex items-start gap-3 text-sm text-gray-200">
              <input
                type="checkbox"
                checked={devisAutonomyForm.allowForcedActivities}
                onChange={(e) =>
                  setDevisAutonomyForm((prev) => ({
                    ...prev,
                    allowForcedActivities: e.target.checked,
                  }))
                }
                className="mt-1 h-4 w-4 rounded border-gray-500 bg-[#1a1a1a]"
              />
              <span>
                <span className="font-medium text-white">Activer le forçage d&apos;activités</span>
                <br />
                <span className="text-xs text-gray-400">
                  Les activités ci-dessous sont automatiquement ajoutées à la sauvegarde du devis.
                </span>
              </span>
            </label>

            <div>
              <label className="block text-gray-200 mb-1 text-sm">
                Activités forcées (une par ligne ou séparées par virgule)
              </label>
              <textarea
                rows={4}
                value={devisAutonomyForm.forcedActivitiesText}
                onChange={(e) =>
                  setDevisAutonomyForm((prev) => ({
                    ...prev,
                    forcedActivitiesText: e.target.value,
                  }))
                }
                disabled={!devisAutonomyForm.allowForcedActivities}
                placeholder="Ex: Maçonnerie&#10;Étanchéité"
                className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-3 py-2 text-white disabled:opacity-60"
              />
            </div>

            <div>
              <label className="block text-gray-200 mb-1 text-sm">Note interne (optionnelle)</label>
              <input
                type="text"
                value={devisAutonomyForm.note}
                onChange={(e) =>
                  setDevisAutonomyForm((prev) => ({ ...prev, note: e.target.value }))
                }
                className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-3 py-2 text-white"
                placeholder="Motif de l'autoautorisation / forçage"
              />
            </div>

            {data.devisAutonomy?.updatedAt ? (
              <p className="text-xs text-gray-400">
                Dernière mise à jour: {new Date(data.devisAutonomy.updatedAt).toLocaleString("fr-FR")}
                {data.devisAutonomy.updatedBy ? ` par ${data.devisAutonomy.updatedBy}` : ""}
              </p>
            ) : (
              <p className="text-xs text-gray-400">Aucune règle personnalisée enregistrée.</p>
            )}

            <div className="flex justify-end">
              <button
                type="button"
                disabled={devisAutonomySaving}
                onClick={async () => {
                  if (
                    devisAutonomyForm.allowForcedActivities &&
                    !devisAutonomyForm.forcedActivitiesText.trim()
                  ) {
                    setToast({
                      message: "Renseignez au moins une activité forcée, ou décochez le forçage.",
                      type: "error",
                    })
                    return
                  }
                  setDevisAutonomySaving(true)
                  try {
                    const payload = {
                      devisAutonomy: {
                        allowDevisEdition: devisAutonomyForm.allowDevisEdition,
                        allowForcedActivities: devisAutonomyForm.allowForcedActivities,
                        forcedActivities: devisAutonomyForm.forcedActivitiesText,
                        clientAutonome: devisAutonomyForm.clientAutonome,
                        note: devisAutonomyForm.note,
                      },
                    }
                    const res = await fetch(`/api/gestion/clients/${clientId}`, {
                      method: "PATCH",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify(payload),
                    })
                    const json = await readResponseJson<{
                      error?: string
                      devisAutonomy?: ClientData["devisAutonomy"]
                    }>(res)
                    if (!res.ok) {
                      throw new Error(json.error || "Erreur mise à jour autonomie devis")
                    }
                    if (json.devisAutonomy) {
                      setData((prev) =>
                        prev
                          ? {
                              ...prev,
                              devisAutonomy: json.devisAutonomy,
                            }
                          : prev
                      )
                      setDevisAutonomyForm(toDevisAutonomyForm(json.devisAutonomy))
                    }
                    setToast({
                      message: "Paramétrage autonomie devis enregistré pour ce client.",
                      type: "success",
                    })
                  } catch (err) {
                    setToast({
                      message:
                        err instanceof Error
                          ? err.message
                          : "Erreur enregistrement autonomie devis",
                      type: "error",
                    })
                  } finally {
                    setDevisAutonomySaving(false)
                  }
                }}
                className="bg-[#2563eb] text-white px-5 py-2 rounded-lg hover:bg-[#1d4ed8] disabled:opacity-50 font-medium text-sm"
              >
                {devisAutonomySaving ? "Enregistrement..." : "Enregistrer autonomie devis"}
              </button>
            </div>
          </div>
        </section>
        ) : null}

        {dossierComplet && (user.doInitialQuestionnaireJson?.trim() || user.doEtudeQuestionnaireJson?.trim()) && (
          <section className="bg-[#252525] rounded-xl p-6 border border-gray-700 space-y-4">
            <h2 className="text-lg font-semibold text-white">Questionnaires dommage ouvrage</h2>
            <p className="text-xs text-gray-400">
              Données issues du premier devis en ligne et du questionnaire d&apos;étude (espace client). Lecture seule.
            </p>
            {user.doInitialQuestionnaireJson?.trim() ? (
              <details className="group">
                <summary className="cursor-pointer text-sm font-medium text-[#93c5fd] hover:text-[#bfdbfe]">
                  Premier questionnaire (devis en ligne)
                </summary>
                <pre className="mt-2 max-h-80 overflow-auto rounded-lg bg-[#1a1a1a] p-3 text-xs text-gray-300 border border-gray-600 whitespace-pre-wrap break-words">
                  {prettyQuestionnaireJson(user.doInitialQuestionnaireJson)}
                </pre>
              </details>
            ) : null}
            {user.doEtudeQuestionnaireJson?.trim() ? (
              <details className="group">
                <summary className="cursor-pointer text-sm font-medium text-[#93c5fd] hover:text-[#bfdbfe]">
                  Questionnaire d&apos;étude (espace client)
                </summary>
                <pre className="mt-2 max-h-80 overflow-auto rounded-lg bg-[#1a1a1a] p-3 text-xs text-gray-300 border border-gray-600 whitespace-pre-wrap break-words">
                  {prettyQuestionnaireJson(user.doEtudeQuestionnaireJson)}
                </pre>
              </details>
            ) : null}
          </section>
        )}

        {pendingDoQuote ? (
          <section className="bg-[#252525] rounded-xl p-6 border border-amber-800/60 space-y-3">
            <h2 className="text-lg font-semibold text-white">Devis DO à préparer</h2>
            <p className="text-sm text-gray-300">
              La fiche existe et la demande est enregistrée. Le contrat dommage ouvrage n&apos;est pas encore créé.
              La demande ne peut pas être activée à cette étape.
              La prime affichée est indicative.
            </p>
            <ul className="text-sm text-gray-200 space-y-1">
              <li>Source : {pendingDoQuote.sourceLabel}</li>
              <li>
                Coût de construction :{" "}
                {pendingDoQuote.constructionCost != null
                  ? `${pendingDoQuote.constructionCost.toLocaleString("fr-FR")} €`
                  : "non renseigné"}
              </li>
              <li>
                Prime indicative :{" "}
                {pendingDoQuote.indicativePremium != null
                  ? `${pendingDoQuote.indicativePremium.toLocaleString("fr-FR")} €`
                  : "non calculée"}
              </li>
              <li>Chantier : {pendingDoQuote.chantier || "adresse non renseignée"}</li>
              {pendingDoQuote.lotsCouverture ? <li>{pendingDoQuote.lotsCouverture}</li> : null}
            </ul>
            <form
              className="space-y-3"
              onSubmit={async (event) => {
                event.preventDefault()
                setDoQuoteSaving(true)
                try {
                  const res = await fetch(`/api/gestion/clients/${clientId}/devis-do`, {
                    method: "PATCH",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                      chantier: doQuoteChantier,
                      constructionCost: doQuoteCost,
                    }),
                  })
                  const json = await readResponseJson<{
                    error?: string
                    sourceKey?: "doEtudeQuestionnaireJson" | "doInitialQuestionnaireJson"
                    questionnaireJson?: string
                    leadId?: string | null
                    chantier?: string
                    constructionCost?: number
                  }>(res)
                  if (!res.ok || !json.sourceKey || typeof json.questionnaireJson !== "string") {
                    throw new Error(json.error || "Erreur lors de l'enregistrement")
                  }
                  const sourceKey = json.sourceKey
                  const questionnaireJson = json.questionnaireJson
                  setData((prev) =>
                    prev
                      ? {
                          ...prev,
                          doLeadId: json.leadId ?? prev.doLeadId ?? null,
                          user: { ...prev.user, [sourceKey]: questionnaireJson },
                        }
                      : prev
                  )
                  if (json.chantier) setDoQuoteChantier(json.chantier)
                  if (json.constructionCost != null) setDoQuoteCost(String(json.constructionCost))
                  setToast({ message: "Devis DO à préparer mis à jour.", type: "success" })
                } catch (err) {
                  setToast({
                    message: err instanceof Error ? err.message : "Erreur lors de l'enregistrement",
                    type: "error",
                  })
                } finally {
                  setDoQuoteSaving(false)
                }
              }}
            >
              <div>
                <label className="block text-gray-200 mb-1 text-sm" htmlFor="do-quote-chantier">
                  Adresse du chantier
                </label>
                <input
                  id="do-quote-chantier"
                  value={doQuoteChantier}
                  onChange={(event) => setDoQuoteChantier(event.target.value)}
                  placeholder="Adresse du chantier"
                  className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-3 py-2 text-white text-sm"
                />
              </div>
              <div>
                <label className="block text-gray-200 mb-1 text-sm" htmlFor="do-quote-cost">
                  Coût de construction
                </label>
                <input
                  id="do-quote-cost"
                  value={doQuoteCost}
                  inputMode="decimal"
                  onChange={(event) => setDoQuoteCost(event.target.value)}
                  placeholder="Coût de construction"
                  className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-3 py-2 text-white text-sm"
                />
              </div>
              <p className="text-xs text-gray-400">
                La correction reste sur la demande. Elle ne crée ni numéro de contrat ni paiement.
              </p>
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="submit"
                  disabled={doQuoteSaving}
                  className="rounded-lg bg-amber-700 px-3 py-1.5 text-sm font-semibold text-white hover:bg-amber-600 disabled:opacity-50"
                >
                  {doQuoteSaving ? "Enregistrement…" : "Enregistrer le devis DO"}
                </button>
                <Link
                  href={`/gestion#${doLeadAnchor}`}
                  className="inline-flex text-sm font-medium text-amber-200 hover:text-amber-100"
                >
                  Ouvrir la demande DO
                </Link>
              </div>
            </form>
          </section>
        ) : null}

        {dossierComplet && (ddaConsents.length > 0 || ddaEvents.length > 0) && (
          <section className="bg-[#252525] rounded-xl p-6 border border-gray-700 space-y-5">
            <div>
              <h2 className="text-lg font-semibold text-white">Conformité DDA</h2>
              <p className="text-xs text-gray-400 mt-1">
                Journal des consentements devoir de conseil et contrôles d&apos;adéquation produit.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="rounded-lg border border-gray-700 bg-[#1a1a1a] p-3">
                <p className="text-[11px] uppercase tracking-wide text-gray-400">Consentements DDA</p>
                <p className="mt-1 text-xl font-semibold text-white">{ddaConsents.length}</p>
              </div>
              <div className="rounded-lg border border-gray-700 bg-[#1a1a1a] p-3">
                <p className="text-[11px] uppercase tracking-wide text-gray-400">Contrôles adéquation</p>
                <p className="mt-1 text-xl font-semibold text-white">{ddaEvents.length}</p>
              </div>
              <div className="rounded-lg border border-gray-700 bg-[#1a1a1a] p-3">
                <p className="text-[11px] uppercase tracking-wide text-gray-400">Dernière preuve</p>
                <p className="mt-1 text-sm font-medium text-gray-200">
                  {(() => {
                    const latest = [
                      ...ddaConsents.map((entry) => entry.acceptedAt),
                      ...ddaEvents.map((entry) => entry.createdAt),
                    ]
                      .sort()
                      .at(-1)
                    return latest ? new Date(latest).toLocaleString("fr-FR") : "—"
                  })()}
                </p>
              </div>
            </div>

            {ddaConsents.length > 0 && (
              <div>
                <h3 className="text-sm font-semibold text-sky-200 mb-2">Consentements devoir de conseil</h3>
                <div className="bg-[#1a1a1a] rounded-lg border border-gray-700 overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-gray-700">
                        <th className="text-left p-3 font-medium text-gray-300">Date</th>
                        <th className="text-left p-3 font-medium text-gray-300">Produit</th>
                        <th className="text-left p-3 font-medium text-gray-300">Étape</th>
                        <th className="text-left p-3 font-medium text-gray-300">Email</th>
                      </tr>
                    </thead>
                    <tbody>
                      {ddaConsents.map((row) => (
                        <tr key={row.id} className="border-b border-gray-800/80">
                          <td className="p-3 text-gray-200">{new Date(row.acceptedAt).toLocaleString("fr-FR")}</td>
                          <td className="p-3">
                            <span className="rounded bg-sky-900/40 px-2 py-1 text-sky-200">
                              {ddaProductLabel(row.produit)}
                            </span>
                          </td>
                          <td className="p-3 text-gray-200">{ddaPageLabel(row.page)}</td>
                          <td className="p-3 text-gray-400">{row.email || "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {ddaEvents.length > 0 && (
              <div>
                <h3 className="text-sm font-semibold text-emerald-200 mb-2">Preuves d&apos;adéquation et contrôles</h3>
                <div className="space-y-3">
                  {ddaEvents.map((event) => (
                    <div key={event.id} className="rounded-lg border border-gray-700 bg-[#1a1a1a] p-3">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="rounded bg-emerald-900/40 px-2 py-1 text-emerald-200">
                          {adminActivityLabel(event.action)}
                        </span>
                        <span className="text-gray-300">{new Date(event.createdAt).toLocaleString("fr-FR")}</span>
                        {!event.targetLabel && ddaTargetTypeLabel(event.targetType) ? (
                          <span className="text-gray-400">{ddaTargetTypeLabel(event.targetType)}</span>
                        ) : null}
                      </div>
                      {event.targetLabel ? (
                        <p className="mt-1 text-xs text-gray-400">
                          Cible : <span className="text-gray-300">{event.targetLabel}</span>
                        </p>
                      ) : null}
                      <p className="mt-2 text-xs text-gray-300">
                        Produit :{" "}
                        <span className="text-white">
                          {ddaProductLabel(
                            asMaybeString(event.details.product) ||
                              asMaybeString(event.details.produit) ||
                              asMaybeString(event.details.recommendedProduct)
                          )}
                        </span>
                      </p>
                      {asMaybeString(event.details.needsSummary) && (
                        <p className="mt-1 text-xs text-gray-200">
                          <span className="text-gray-400">Besoins :</span> {asMaybeString(event.details.needsSummary)}
                        </p>
                      )}
                      {asMaybeString(event.details.suitability) && (
                        <p className="mt-1 text-xs text-gray-200">
                          <span className="text-gray-400">Adéquation :</span> {asMaybeString(event.details.suitability)}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>
        )}

        {dossierComplet && (user.titleInitialQuestionnaireJson?.trim() || user.titleEtudeQuestionnaireJson?.trim()) && (
          <section className="bg-[#252525] rounded-xl p-6 border border-gray-700 space-y-4">
            <h2 className="text-lg font-semibold text-white">Questionnaires Assurance titre</h2>
            <p className="text-xs text-gray-400">
              Données issues du formulaire public et du questionnaire d’étude en espace client. Lecture seule.
            </p>
            <p className="text-xs text-violet-200">
              <Link href="/assurance-titre/referentiel-couverture" className="font-medium hover:underline">
                Ouvrir le référentiel couverture / exclusions Assurance titre
              </Link>
            </p>
            {user.titleInitialQuestionnaireJson?.trim() ? (
              <details className="group">
                <summary className="cursor-pointer text-sm font-medium text-[#c4b5fd] hover:text-[#ddd6fe]">
                  Premier questionnaire (page publique)
                </summary>
                <pre className="mt-2 max-h-80 overflow-auto rounded-lg bg-[#1a1a1a] p-3 text-xs text-gray-300 border border-gray-600 whitespace-pre-wrap break-words">
                  {prettyQuestionnaireJson(user.titleInitialQuestionnaireJson)}
                </pre>
              </details>
            ) : null}
            {user.titleEtudeQuestionnaireJson?.trim() ? (
              <details className="group">
                <summary className="cursor-pointer text-sm font-medium text-[#c4b5fd] hover:text-[#ddd6fe]">
                  Questionnaire d&apos;étude (espace client)
                </summary>
                <pre className="mt-2 max-h-80 overflow-auto rounded-lg bg-[#1a1a1a] p-3 text-xs text-gray-300 border border-gray-600 whitespace-pre-wrap break-words">
                  {prettyQuestionnaireJson(user.titleEtudeQuestionnaireJson)}
                </pre>
              </details>
            ) : null}
          </section>
        )}

        </div>

        <section hidden={!visibleIn("signatures")} id="signature-contrat" className="scroll-mt-24 bg-[#252525] rounded-xl p-6 border border-gray-700 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-semibold text-white">Signature du contrat</h2>
            <span
              className={`inline-flex items-center rounded-full px-3 py-1 text-xs font-semibold ${
                data.signature?.signed ? "bg-green-900/50 text-green-300" : "bg-amber-900/40 text-amber-200"
              }`}
            >
              {data.signature?.summary ?? "Contrat non signé"}
            </span>
          </div>
          {(data.signature?.contracts.length ?? 0) === 0 ? (
            <p className="text-sm text-gray-300">Aucun contrat signé sur cette fiche.</p>
          ) : (
            <ul className="space-y-2">
              {data.signature?.contracts.map((contract) => (
                <li key={`${contract.label}-${contract.numero}-${contract.signedAt}`} className="text-sm text-gray-200">
                  <span className="font-medium text-white">{contract.label}</span>
                  {" · "}
                  {contract.numero}
                  {" · signé le "}
                  {new Date(contract.signedAt).toLocaleDateString("fr-FR")}
                </li>
              ))}
            </ul>
          )}
          {(data.signature?.pending.length ?? 0) === 0 ? (
            <p className="text-sm text-gray-400">Aucune signature en attente à relancer.</p>
          ) : (
            <ul className="space-y-3">
              {data.signature?.pending.map((row) => {
                const expired = isDisplayedQuoteExpired(row.createdAt)
                return (
                <li
                  key={row.signatureRequestId}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-gray-700 bg-[#1a1a1a] p-3"
                >
                  <div className="text-sm text-gray-200">
                    <p className="font-medium text-white">
                      {row.label} · {row.numero}
                      {expired ? (
                        <span className="ml-2 inline-block rounded bg-amber-900/50 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-200">
                          Expirée
                        </span>
                      ) : null}
                    </p>
                    <p className="text-xs text-gray-400">
                      {expired ? "Émise le" : "En attente depuis le"}{" "}
                      {new Date(row.createdAt).toLocaleDateString("fr-FR")}
                    </p>
                    {expired ? (
                      <p className="mt-1 text-xs text-amber-200">{QUOTE_EXPIRED_ERROR}</p>
                    ) : (
                      <p className="text-xs text-gray-400">
                        {row.remindedAt
                          ? `Relancé le ${new Date(row.remindedAt).toLocaleString("fr-FR")}`
                          : "Pas encore relancé"}
                      </p>
                    )}
                  </div>
                  {expired ? null : (
                  <div className="flex flex-wrap gap-2">
                    {row.signatureLink ? (
                      <button
                        type="button"
                        onClick={() => void copySignatureLink(row.signatureLink || "")}
                        className="rounded-lg border border-gray-500 px-3 py-1.5 text-xs font-semibold text-gray-100 hover:border-gray-300"
                      >
                        Copier le lien
                      </button>
                    ) : null}
                    <button
                      type="button"
                      disabled={signatureBusyId !== null}
                      onClick={() => void relanceSignature(row.signatureRequestId)}
                      className="rounded-lg bg-[#2563eb] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1d4ed8] disabled:opacity-50"
                    >
                      {signatureBusyId === row.signatureRequestId ? "Envoi…" : "Relancer la signature"}
                    </button>
                  </div>
                  )}
                </li>
                )
              })}
            </ul>
          )}
        </section>

        <section hidden={!visibleIn("historique")} className="bg-[#252525] rounded-xl p-6 border border-gray-700 space-y-3">
          <h2 className="text-lg font-semibold text-white">Dernières actions</h2>
          {(data.activity?.length ?? 0) === 0 ? (
            <p className="text-sm text-gray-400">Aucune action enregistrée sur cette fiche.</p>
          ) : (
            <ul className="space-y-2">
              {data.activity?.map((item) => (
                <li
                  key={item.id}
                  className="flex flex-wrap items-baseline justify-between gap-2 border-b border-gray-700/60 pb-2 text-sm"
                >
                  <span className="text-white" title={item.action}>
                    {item.actionLabel}
                  </span>
                  <span className="text-xs text-gray-400">
                    {new Date(item.createdAt).toLocaleString("fr-FR")}
                    {item.adminEmail ? ` · ${item.adminEmail}` : ""}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className={visibleIn("comptabilite") ? "grid grid-cols-2 sm:grid-cols-4 gap-4" : "hidden"}>
          <div className="bg-[#252525] rounded-xl p-4 border border-gray-700">
            <p className="text-gray-200 text-sm">Documents</p>
            <p className="text-2xl font-bold text-white">{documents.length}</p>
          </div>
          <div className="bg-[#252525] rounded-xl p-4 border border-gray-700">
            <p className="text-gray-200 text-sm">Paiements</p>
            <p className="text-2xl font-bold text-white">{payments.length}</p>
          </div>
          <div className="bg-[#252525] rounded-xl p-4 border border-gray-700">
            <p className="text-gray-200 text-sm">Paiements pointés en interne</p>
            <p className="text-2xl font-bold text-green-400">{totalPointe.toLocaleString("fr-FR")} €</p>
            <p className="text-xs text-gray-400">Montant local non rapproché, distinct du chiffre d’affaires.</p>
          </div>
          <div className="bg-[#252525] rounded-xl p-4 border border-gray-700">
            <p className="text-gray-200 text-sm">Frais avenant en attente</p>
            <p className="text-2xl font-bold text-sky-400">{avenantFees.filter((f) => f.status === "pending").length}</p>
          </div>
        </section>

        <section hidden={!visibleIn("communications")} id="demande-document" className="scroll-mt-24 bg-[#252525] rounded-xl p-6 border border-gray-700 space-y-4">
          {workspaceTab === "communications" && (
            <div className="space-y-2 border-b border-gray-700 pb-4">
              <h2 className="text-lg font-semibold text-white">Communications récentes</h2>
              <p className="text-sm text-gray-300">Envois consignés dans les dernières actions de la fiche. Ce journal ne confirme pas la réception.</p>
              {recentCommunications.length ? (
                <ul className="space-y-2">
                  {recentCommunications.map(({ id, actionLabel, adminEmail, createdAt }) => (
                    <li key={id} className="text-sm">
                      {actionLabel} · {new Date(createdAt).toLocaleString("fr-FR", { timeZone: "Europe/Paris" })}{adminEmail && ` · ${adminEmail}`}
                    </li>
                  ))}
                </ul>
              ) : <p className="text-sm text-gray-400">Aucune communication dans les dernières actions chargées.</p>}
            </div>
          )}
          <div>
            <h2 className="text-lg font-semibold text-white">Demander un document</h2>
            <p className="mt-1 text-sm text-gray-300">
              Le message part par email au client et reste visible sur cette fiche. Il précise le document attendu.
              L&apos;envoi ne confirme pas la garantie.
            </p>
          </div>
          <DocumentRequestButton variant="card" userId={clientId} onResult={rememberDocumentRequest} />
          {documentRequests.length === 0 ? (
            <p className="text-sm text-gray-400">Aucune demande envoyée.</p>
          ) : (
            <ul className="space-y-2">
              {documentRequests.map((request) => (
                <li key={request.id} className="rounded-lg border border-gray-700 bg-[#1a1a1a] p-3">
                  <p className="text-sm text-white">{request.message}</p>
                  <p className="mt-1 text-xs text-gray-400">
                    {request.assuranceLabel}
                    {request.sentTo ? ` · ${request.sentTo}` : ""}
                    {" · "}
                    {new Date(request.createdAt).toLocaleString("fr-FR")}
                    {request.adminEmail ? ` · ${request.adminEmail}` : ""}
                    {request.depositedFilename
                      ? ` · Pièce déposée : ${request.depositedFilename}`
                      : " · En attente de la pièce"}
                  </p>
                  {request.userDocumentId ? (
                    <a
                      href={`/api/gestion/clients/${clientId}/documents/${request.userDocumentId}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-2 inline-block text-sm font-medium text-[#2563eb] hover:text-[#1d4ed8]"
                    >
                      Ouvrir la pièce
                    </a>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </section>

        {(insuranceContracts.length > 0 || legacyContracts.length > 0 || workspaceTab === "contrats") && (
          <section hidden={!visibleIn("contrats")} id="assurances-client" className="scroll-mt-24 space-y-3">
            <h2 className="text-lg font-semibold text-white">Assurances</h2>
            <p className="text-sm text-gray-300">
              L’activation manuelle nécessite un contrat signé et l’accord de l’assureur. Elle ne s’applique pas sur les demandes ou les devis.
              Pour un règlement séparé, ouvrez{" "}
              <a href="#demandes-reglement-client" className="font-medium text-sky-300 underline">Demandes de règlement</a>.
            </p>
            {insuranceContracts.length > 0 ? (
            <div className="bg-[#252525] rounded-xl overflow-x-auto border border-gray-700">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-gray-700">
                    <th className="text-left p-4 font-medium">Assurance</th>
                    <th className="text-left p-4 font-medium">N°</th>
                    <th className="text-left p-4 font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {insuranceContracts.map((contract) => {
                    const payable = canValidateDoPaymentManually({
                      productType: contract.productType,
                      status: contract.status ?? "",
                      paidAt: contract.paidAt ?? null,
                      hasCertificate: contract.hasCertificate,
                    })
                    const rcAction = rcManualPaymentAction({
                      productType: contract.productType,
                      status: contract.status ?? "",
                      paidAt: contract.paidAt ?? null,
                      hasCertificate: contract.hasCertificate,
                    })
                    return (
                    <tr key={contract.id} id={`assurance-client-${contract.id}`} className="scroll-mt-24 border-b border-gray-700/50">
                      <td className="p-4">
                        <p>{getInsuranceProductLabel(contract.productType)}</p>
                        {contract.status || typeof contract.premium === "number" ? (
                          <p className="mt-1 text-xs text-gray-400">
                            {contract.manualActivation ? "Activation manuelle" : frenchStatusLabel(contract.status)}
                            {typeof contract.premium === "number"
                              ? `${contract.status ? " · " : ""}${contract.premium.toLocaleString("fr-FR")} €`
                              : ""}
                          </p>
                        ) : null}
                        <ClientContractActivation
                          key={`${clientId}:${contract.id}`}
                          clientId={clientId}
                          contractId={contract.id}
                          contractNumber={contract.contractNumber}
                          status={contract.status}
                          paidAt={contract.paidAt}
                          validFrom={contract.validFrom}
                          activation={contract.manualActivation}
                          availability={contract.manualActivationAvailability}
                          allowRetroactive={contract.productType === "decennale"}
                          sepa={contract.productType === "decennale" ? data.sepa : undefined}
                          onActivated={(activation) => void rememberManualActivation(contract.id, activation)}
                        />
                      </td>
                      <td className="p-4 font-mono">{contract.contractNumber}</td>
                      <td className="p-4">
                        <div className="flex flex-col items-start gap-2">
                          {contract.productType === "decennale" && contract.manualActivationAvailability === "signature_required" && (
                            <ExistingDecennaleSignatureButton key={`${clientId}:${contract.id}`} clientId={clientId} contractId={contract.id} />
                          )}
                          <DocumentRequestButton
                            insuranceContractId={contract.id}
                            onResult={rememberDocumentRequest}
                          />
                          {contractPdfLinks(contract).map((link) =>
                            link.href.endsWith("/pdf/schedule") ? (
                              <DownloadPdfLink
                                key={link.href}
                                href={link.href}
                                className="text-xs font-medium text-sky-300 hover:text-sky-200"
                                onError={(message) => setToast({ message, type: "error" })}
                              >
                                {link.label}
                              </DownloadPdfLink>
                            ) : (
                              <a
                                key={link.href}
                                href={link.href}
                                target="_blank"
                                rel="noreferrer"
                                className="text-xs font-medium text-sky-300 hover:text-sky-200"
                              >
                                {link.label}
                              </a>
                            )
                          )}
                          {contract.productType === "do" && contract.status === CONTRACT_STATUS.pending_validation ? (
                            <button
                              type="button"
                              className="text-xs font-medium text-green-300 hover:text-green-200"
                              onClick={async () => {
                                try {
                                  const res = await fetch("/api/contracts/validate", {
                                    method: "POST",
                                    headers: { "Content-Type": "application/json" },
                                    body: JSON.stringify({ contractId: contract.id, approve: true }),
                                  })
                                  const body = await readResponseJson<{ error?: string }>(res)
                                  if (!res.ok) {
                                    setToast({ message: body.error || "Impossible d'approuver le contrat.", type: "error" })
                                    return
                                  }
                                  const reload = await fetch(`/api/gestion/clients/${clientId}`, { cache: "no-store" })
                                  if (reload.ok) setData(await readResponseJson<ClientData>(reload))
                                  setToast({ message: "Contrat approuvé. Vous pouvez valider le paiement.", type: "success" })
                                } catch (error) {
                                  setToast({
                                    message: error instanceof Error ? error.message : "Impossible d'approuver le contrat.",
                                    type: "error",
                                  })
                                }
                              }}
                            >
                              Approuver
                            </button>
                          ) : null}
                          {payable ? (
                            <ValidateDoPaymentButton
                              contractId={contract.id}
                              contractNumber={contract.contractNumber}
                              premium={contract.premium ?? 0}
                              awaitingPayment={contract.status === CONTRACT_STATUS.approved && !contract.paidAt}
                              onResult={async (result) => {
                                setToast(result)
                                const reload = await fetch(`/api/gestion/clients/${clientId}`, { cache: "no-store" })
                                if (reload.ok) setData(await readResponseJson<ClientData>(reload))
                              }}
                            />
                          ) : null}
                          {rcAction ? (
                            <ValidateRcPaymentButton
                              contractId={contract.id}
                              contractNumber={contract.contractNumber}
                              premium={contract.premium ?? 0}
                              action={rcAction}
                              onResult={async (result) => {
                                setToast(result)
                                const reload = await fetch(`/api/gestion/clients/${clientId}`, { cache: "no-store" })
                                if (reload.ok) setData(await readResponseJson<ClientData>(reload))
                              }}
                            />
                          ) : null}
                          <EditDoDecennaleContractButton
                            contract={{
                              id: contract.id,
                              contractNumber: contract.contractNumber,
                              productType: contract.productType,
                              clientName: contract.clientName || getInsuranceProductLabel(contract.productType),
                              siret: contract.siret,
                              address: contract.address,
                              activitiesJson: contract.activitiesJson,
                              projectName: contract.projectName,
                              projectAddress: contract.projectAddress,
                              constructionNature: contract.constructionNature,
                              premium: contract.premium ?? 0,
                            }}
                            onSaved={async () => {
                              const reload = await fetch(`/api/gestion/clients/${clientId}`, { cache: "no-store" })
                              if (reload.ok) setData(await readResponseJson<ClientData>(reload))
                              setToast({ message: `Contrat ${contract.contractNumber} modifié.`, type: "success" })
                            }}
                            onError={(message) => setToast({ message, type: "error" })}
                          />
                          <DeleteErroneousContractButton
                            contractNumber={contract.contractNumber}
                            endpoint={`/api/gestion/insurance-contracts/${contract.id}`}
                            paid={Boolean(contract.paidAt)}
                            onDeleted={async () => {
                              const reload = await fetch(`/api/gestion/clients/${clientId}`, { cache: "no-store" })
                              if (reload.ok) setData(await readResponseJson<ClientData>(reload))
                              setToast({ message: `Contrat ${contract.contractNumber} supprimé.`, type: "success" })
                            }}
                            onError={(message) => setToast({ message, type: "error" })}
                          />
                        </div>
                      </td>
                    </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            ) : legacyContracts.length === 0 ? <p>Aucun contrat admissible sur cette fiche.</p> : null}
            {legacyContracts.map((contract) => (
              <article key={contract.id} className="rounded-xl border border-gray-700 bg-[#252525] p-4">
                <h3 className="font-medium">RC Décennale · {contract.contractNumber}</h3>
                <ClientContractActivation
                  {...contract}
                  clientId={clientId}
                  contractId={contract.id}
                  source="document"
                  activation={contract.manualActivation}
                  availability={contract.manualActivationAvailability}
                  sepa={data.sepa}
                  onActivated={(activation) => void rememberManualActivation(contract.id, activation, "document")}
                />
                {contract.certificateId && contract.manualActivation && getManualCoverageState(contract.manualActivation, contract.status) === "in-force" && (
                  <a className="mt-2 inline-block text-xs font-medium text-sky-300 underline"
                    href={`/api/documents/${encodeURIComponent(contract.certificateId)}/pdf`}>Télécharger l’attestation</a>
                )}
              </article>
            ))}
          </section>
        )}

        <section hidden={!visibleIn("documents", "devis", "contrats")} id="documents-client" className="scroll-mt-24">
          <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
            <h2 className="text-lg font-semibold text-white">
              {workspaceTab === "devis" ? "Devis enregistrés" : workspaceTab === "contrats" ? "Contrats et avenants archivés" : "Documents"}
            </h2>
            {data.devisAutonomy?.allowDevisEdition ? (
              <div className="flex flex-wrap items-center gap-3">
                <p className="text-sm text-gray-300">
                  Une autorisation générale est encore active. Elle ouvre aussi les nouveaux devis.
                  Le réglage d&apos;un devis prime sur cette règle.
                </p>
                <button
                  type="button"
                  disabled={devisAutonomySaving}
                  onClick={async () => {
                    setDevisAutonomySaving(true)
                    try {
                      const res = await fetch(`/api/gestion/clients/${clientId}`, {
                        method: "PATCH",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({
                          devisAutonomy: {
                            allowDevisEdition: false,
                            allowForcedActivities: devisAutonomyForm.allowForcedActivities,
                            forcedActivities: devisAutonomyForm.forcedActivitiesText,
                            clientAutonome: devisAutonomyForm.clientAutonome,
                            note: devisAutonomyForm.note,
                          },
                        }),
                      })
                      const json = await readResponseJson<{ error?: string }>(res)
                      if (!res.ok) {
                        throw new Error(json.error || "Erreur lors du retrait")
                      }
                      const reload = await fetch(`/api/gestion/clients/${clientId}`, { cache: "no-store" })
                      if (!reload.ok) {
                        throw new Error("Autorisation générale retirée. Rechargez la fiche pour voir les devis.")
                      }
                      const next = await readResponseJson<ClientData>(reload)
                      setData(next)
                      setDevisAutonomyForm(toDevisAutonomyForm(next.devisAutonomy))
                      setToast({ message: "Autorisation générale retirée.", type: "success" })
                    } catch (err) {
                      setToast({
                        message: err instanceof Error ? err.message : "Erreur lors du retrait",
                        type: "error",
                      })
                    } finally {
                      setDevisAutonomySaving(false)
                    }
                  }}
                  className="rounded-lg border border-amber-600 px-3 py-1.5 text-xs font-semibold text-amber-200 hover:border-amber-400 disabled:opacity-50"
                >
                  {devisAutonomySaving ? "Enregistrement…" : "Retirer l'autorisation générale"}
                </button>
              </div>
            ) : (
              <p className="text-sm text-gray-300">
                Un devis décennale se modifie dans l&apos;espace client. Un devis dommage ouvrage a sa propre autorisation.
              </p>
            )}
          </div>
          <div className="bg-[#252525] rounded-xl overflow-hidden border border-gray-700">
            {shownDocuments.length === 0 ? (
              <p className="p-4 text-gray-200">{workspaceTab === "devis" ? "Aucun devis enregistré" : "Aucun document"}</p>
            ) : (
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-gray-700">
                    <th className="text-left p-4 font-medium">Type</th>
                    <th className="text-left p-4 font-medium">N°</th>
                    <th className="text-left p-4 font-medium">Statut</th>
                    <th className="text-left p-4 font-medium">Date</th>
                    <th className="text-left p-4 font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {shownDocuments.map((d) => {
                    const quoteReplaced = isReplacedDecennaleQuote(d)
                    const quoteExpired = !quoteReplaced &&
                      (d.type === "devis" || d.type === "devis_do") && isDisplayedQuoteExpired(d.createdAt)
                    return (
                    <tr key={d.id} className="border-b border-gray-700/50">
                      <td className="p-4">{typeLabels[d.type] || d.type}</td>
                      <td className="p-4 font-mono">{d.numero}</td>
                      <td className="p-4">
                        <span className={`px-2 py-1 rounded text-xs ${
                          quoteExpired ? "bg-amber-900/50 text-amber-200" :
                          d.status === "valide" ? "bg-green-900/50 text-green-300" :
                          d.status === "suspendu" ? "bg-red-900/50 text-red-300" :
                          d.status === "resilie" ? "bg-gray-700 text-gray-200" :
                          "bg-blue-900/50 text-sky-200"
                        }`}>
                          {quoteExpired ? "Expiré" : frenchStatusLabel(d.status)}
                        </span>
                      </td>
                      <td className="p-4">{new Date(d.createdAt).toLocaleDateString("fr-FR")}</td>
                      <td className="p-4">
                        <div className="flex flex-wrap items-center gap-3">
                          {!quoteReplaced && <DocumentRequestButton
                            documentId={d.id}
                            onResult={rememberDocumentRequest}
                          />}
                          {!quoteReplaced && isPerDocumentDevisEditionType(d.type) ? (
                            <>
                              {d.allowDevisEdition ? (
                                d.devisEditionSource === "fiche" ? (
                                  <span className="text-xs text-amber-300">
                                    {"Ouvert par l'autorisation générale"}
                                  </span>
                                ) : (
                                  <span className="text-xs text-emerald-300">Modification autorisée</span>
                                )
                              ) : null}
                              <AutoriserDevisButton
                                documentId={d.id}
                                allowed={d.allowDevisEdition === true}
                                onDone={(message, type, allowed) => {
                                  setToast({ message, type })
                                  if (type !== "success") return
                                  setData((prev) =>
                                    prev
                                      ? {
                                          ...prev,
                                          documents: prev.documents.map((doc) =>
                                            doc.id === d.id
                                              ? {
                                                  ...doc,
                                                  allowDevisEdition: allowed,
                                                  devisEditionSource: "document",
                                                }
                                              : doc
                                          ),
                                        }
                                      : prev
                                  )
                                }}
                              />
                            </>
                          ) : null}
                          {!quoteReplaced && (d.type === "devis" || d.type === "devis_do") ? (
                            <ModifierDevisButton
                              documentId={d.id}
                              documentType={d.type}
                              numero={d.numero}
                              onDone={(message, type) => setToast({ message, type })}
                            />
                          ) : null}
                          <Link
                            href={`/gestion/documents/${d.id}`}
                            className="text-[#2563eb] hover:text-[#1d4ed8] text-sm"
                          >
                            Voir
                          </Link>
                          {d.scheduleDownload ? (
                            <DownloadPdfLink
                              href={`/api/documents/${d.id}/echeancier`}
                              className="text-sky-300 hover:text-sky-200 text-sm"
                              onError={(message) => setToast({ message, type: "error" })}
                            >
                              Échéancier
                            </DownloadPdfLink>
                          ) : null}
                          {d.type === "contrat" ? (
                            <Link
                              href={`/gestion?editDoc=${d.id}`}
                              className="text-sky-400 hover:text-sky-300 text-sm"
                            >
                              Modifier
                            </Link>
                          ) : null}
                          {d.type === "contrat" ? (
                            <DeleteErroneousContractButton
                              contractNumber={d.numero}
                              endpoint={`/api/gestion/documents/${d.id}`}
                              className="text-red-400 hover:text-red-300 text-sm"
                              onDeleted={async () => {
                                const reload = await fetch(`/api/gestion/clients/${clientId}`, { cache: "no-store" })
                                if (reload.ok) setData(await readResponseJson<ClientData>(reload))
                                setToast({ message: `Contrat ${d.numero} supprimé.`, type: "success" })
                              }}
                              onError={(message) => setToast({ message, type: "error" })}
                            />
                          ) : null}
                          {(d.type === "attestation" || d.type === "attestation_nominative") && d.status === "valide" ? (
                            <button
                              type="button"
                              disabled={suspendingQrId !== null}
                              onClick={() => void suspendAttestationQr(d.id, d.numero)}
                              className="rounded-lg border border-red-500 px-3 py-1.5 text-xs font-semibold text-red-200 hover:border-red-300 disabled:opacity-50"
                            >
                              {suspendingQrId === d.id ? "Suspension…" : "Suspendre le QR code"}
                            </button>
                          ) : null}
                          {(d.type === "attestation" || d.type === "attestation_nominative") && d.status === "suspendu" ? (
                            <>
                              <span className="text-xs font-semibold text-red-300">QR suspendu</span>
                              <button
                                type="button"
                                disabled={suspendingQrId !== null}
                                onClick={() => void restoreAttestationQr(d.id, d.numero)}
                                className="rounded-lg border border-emerald-500 px-3 py-1.5 text-xs font-semibold text-emerald-100 hover:border-emerald-300 disabled:opacity-50"
                              >
                                {suspendingQrId === d.id ? "Remise…" : "Remettre en service"}
                              </button>
                            </>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                    )
                  })}
                </tbody>
              </table>
            )}
          </div>
        </section>

        <section hidden={!visibleIn("documents")}>
          <h2 className="text-lg font-semibold text-white mb-4">Documents GED déposés par le client</h2>
          <div className="bg-[#252525] rounded-xl overflow-x-auto border border-gray-700">
            {userDocuments.length === 0 ? (
              <p className="p-4 text-gray-200">Aucun document GED déposé</p>
            ) : (
              <table className="w-full min-w-[720px] text-sm">
                <thead>
                  <tr className="border-b border-gray-700">
                    <th className="text-left p-4 font-medium">Type GED</th>
                    <th className="text-left p-4 font-medium">Fichier</th>
                    <th className="text-left p-4 font-medium">Date dépôt</th>
                    <th className="text-left p-4 font-medium">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {userDocuments.map((doc) => (
                    <tr key={doc.id} className="border-b border-gray-700/50">
                      <td className="p-4">
                        {labelGedDocument(doc.type, documentRequests)}
                        {doc.doProjectScope && (
                          <Link href={`/gestion#${doDevisLeadRowId(doc.doProjectScope)}`} className="block text-xs text-[#93c5fd] hover:underline">
                            Demande DO {doc.doProjectScope}
                          </Link>
                        )}
                      </td>
                      <td className="p-4">{doc.filename}</td>
                      <td className="p-4">
                        {doc.createdAt
                          ? new Date(doc.createdAt).toLocaleDateString("fr-FR")
                          : "—"}
                      </td>
                      <td className="p-4">
                        <div className="flex flex-wrap items-center gap-3">
                          <a
                            href={`/api/gestion/clients/${clientId}/documents/${doc.id}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-[#2563eb] hover:text-[#1d4ed8] text-sm"
                          >
                            Ouvrir
                          </a>
                          <button
                            type="button"
                            disabled={!!reviewLoadingByDocumentId[doc.id]}
                            onClick={async () => {
                              setReviewLoadingByDocumentId((prev) => ({ ...prev, [doc.id]: true }))
                              try {
                                const res = await fetch(
                                  `/api/gestion/clients/${clientId}/documents/${doc.id}/review`,
                                  {
                                    method: "POST",
                                    headers: { "Content-Type": "application/json" },
                                    body: JSON.stringify({ status: "valid" }),
                                  }
                                )
                                const json = await readResponseJson<{
                                  error?: string
                                  review?: { status: "valid" | "invalid"; reason: string | null; updatedAt: string }
                                }>(res)
                                if (!res.ok || !json.review) {
                                  throw new Error(json.error || "Impossible de valider le document.")
                                }
                                setUserDocumentReviews((prev) => ({ ...prev, [doc.id]: json.review! }))
                                setReviewReasonByDocumentId((prev) => ({ ...prev, [doc.id]: "" }))
                                setToast({ message: "Document GED validé", type: "success" })
                              } catch (error) {
                                setToast({
                                  message:
                                    error instanceof Error
                                      ? error.message
                                      : "Impossible de valider le document.",
                                  type: "error",
                                })
                              } finally {
                                setReviewLoadingByDocumentId((prev) => ({ ...prev, [doc.id]: false }))
                              }
                            }}
                            className="px-2 py-1 rounded bg-emerald-900/40 text-emerald-200 text-xs hover:bg-emerald-900/60 disabled:opacity-50"
                          >
                            Valide
                          </button>
                          <div className="flex items-center gap-2">
                            <input
                              type="text"
                              value={reviewReasonByDocumentId[doc.id] ?? userDocumentReviews[doc.id]?.reason ?? ""}
                              onChange={(e) =>
                                setReviewReasonByDocumentId((prev) => ({
                                  ...prev,
                                  [doc.id]: e.target.value,
                                }))
                              }
                              placeholder="Motif refus"
                              className="bg-[#1a1a1a] border border-gray-600 rounded px-2 py-1 text-xs text-white w-40"
                            />
                            <button
                              type="button"
                              disabled={!!reviewLoadingByDocumentId[doc.id]}
                              onClick={async () => {
                                const reason = (
                                  reviewReasonByDocumentId[doc.id] ??
                                  userDocumentReviews[doc.id]?.reason ??
                                  ""
                                ).trim()
                                if (!reason) {
                                  setToast({
                                    message: "Le motif est obligatoire pour marquer un document invalide.",
                                    type: "error",
                                  })
                                  return
                                }
                                setReviewLoadingByDocumentId((prev) => ({ ...prev, [doc.id]: true }))
                                try {
                                  const res = await fetch(
                                    `/api/gestion/clients/${clientId}/documents/${doc.id}/review`,
                                    {
                                      method: "POST",
                                      headers: { "Content-Type": "application/json" },
                                      body: JSON.stringify({ status: "invalid", reason }),
                                    }
                                  )
                                  const json = await readResponseJson<{
                                    error?: string
                                    review?: { status: "valid" | "invalid"; reason: string | null; updatedAt: string }
                                  }>(res)
                                  if (!res.ok || !json.review) {
                                    throw new Error(json.error || "Impossible de marquer le document en invalide.")
                                  }
                                  setUserDocumentReviews((prev) => ({ ...prev, [doc.id]: json.review! }))
                                  setToast({ message: "Document GED marqué invalide", type: "success" })
                                } catch (error) {
                                  setToast({
                                    message:
                                      error instanceof Error
                                        ? error.message
                                        : "Impossible de marquer le document en invalide.",
                                    type: "error",
                                  })
                                } finally {
                                  setReviewLoadingByDocumentId((prev) => ({ ...prev, [doc.id]: false }))
                                }
                              }}
                              className="px-2 py-1 rounded bg-red-900/40 text-red-200 text-xs hover:bg-red-900/60 disabled:opacity-50"
                            >
                              Invalide
                            </button>
                          </div>
                          {userDocumentReviews[doc.id] && (
                            <span
                              className={`text-xs ${
                                userDocumentReviews[doc.id].status === "valid"
                                  ? "text-emerald-300"
                                  : "text-red-300"
                              }`}
                            >
                              {userDocumentReviews[doc.id].status === "valid"
                                ? "Validé"
                                : `Invalide${
                                    userDocumentReviews[doc.id].reason
                                      ? `: ${userDocumentReviews[doc.id].reason}`
                                      : ""
                                  }`}
                            </span>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </section>

        <section hidden={!visibleIn("sinistres")}>
          <h2 className="text-lg font-semibold text-white mb-4">Sinistres</h2>
          <div className="bg-[#252525] rounded-xl overflow-hidden border border-gray-700">
            {sinistres.length === 0 ? (
              <p className="p-4 text-gray-200">Aucun sinistre enregistré</p>
            ) : (
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-gray-700">
                    <th className="text-left p-4 font-medium">Date</th>
                    <th className="text-left p-4 font-medium">Montant indemnisé</th>
                    <th className="text-left p-4 font-medium">Description</th>
                    <th className="text-left p-4 font-medium">Relevé lié</th>
                  </tr>
                </thead>
                <tbody>
                  {sinistres.map((s) => (
                    <tr key={s.id} className="border-b border-gray-700/50">
                      <td className="p-4">{new Date(s.dateSinistre).toLocaleDateString("fr-FR")}</td>
                      <td className="p-4">{s.montantIndemnisation != null ? `${s.montantIndemnisation.toLocaleString("fr-FR")} €` : "—"}</td>
                      <td className="p-4">{s.description || "—"}</td>
                      <td className="p-4">{s.userDocument?.filename || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </section>

        <section hidden={!visibleIn("historique", "actions")}>
          <h2 className="text-lg font-semibold text-white mb-4">Notes internes</h2>
          <div className="bg-[#252525] rounded-xl p-4 border border-gray-700 space-y-4">
            <form
              onSubmit={async (e) => {
                e.preventDefault()
                if (!noteInput.trim()) return
                setNoteLoading(true)
                try {
                  const res = await fetch(`/api/gestion/clients/${clientId}/notes`, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ content: noteInput }),
                  })
                  const note = await readResponseJson<{
                    id?: string
                    content?: string
                    adminEmail?: string
                    createdAt?: string
                    error?: string
                  }>(res)
                  if (!res.ok || !note.id || !note.content || !note.adminEmail || !note.createdAt) {
                    throw new Error(note.error || "Impossible d’ajouter la note.")
                  }
                  setNotes((n) => [
                    {
                      id: note.id!,
                      content: note.content!,
                      adminEmail: note.adminEmail!,
                      createdAt: note.createdAt!,
                    },
                    ...n,
                  ])
                  setNoteInput("")
                  setToast({ message: "Note ajoutée", type: "success" })
                } catch (error) {
                  setToast({
                    message: error instanceof Error ? error.message : "Impossible d’ajouter la note.",
                    type: "error",
                  })
                } finally {
                  setNoteLoading(false)
                }
              }}
              className="flex gap-2"
            >
              <input
                type="text"
                value={noteInput}
                onChange={(e) => setNoteInput(e.target.value)}
                placeholder="Ajouter une note..."
                className="flex-1 bg-[#1a1a1a] border border-gray-600 rounded-lg px-4 py-2 text-white placeholder-gray-500"
              />
              <button
                type="submit"
                disabled={noteLoading || !noteInput.trim()}
                className="bg-[#2563eb] text-white px-4 py-2 rounded-lg hover:bg-[#1d4ed8] disabled:opacity-50 font-medium"
              >
                {noteLoading ? "..." : "Ajouter"}
              </button>
            </form>
            <div className="space-y-2">
              {notes.length === 0 ? (
                <p className="text-gray-200 text-sm">Aucune note</p>
              ) : (
                notes.map((n) => (
                  <div key={n.id} className="p-3 bg-[#1a1a1a] rounded-lg border border-gray-700">
                    <p className="text-white text-sm">{n.content}</p>
                    <p className="text-gray-200 text-xs mt-1">{n.adminEmail} — {new Date(n.createdAt).toLocaleString("fr-FR")}</p>
                  </div>
                ))
              )}
            </div>
          </div>
        </section>

        <section hidden={!visibleIn("rib-sepa")} aria-label="Suivi du prélèvement SEPA">
          {data.sepa ? (
            <div className="mb-4 rounded-xl border border-gray-700 bg-[#252525] p-4 text-sm text-gray-200">
              <p className="font-medium text-white">Prélèvement SEPA</p>
              <p className="mt-1 text-gray-300">
                Lecture en base uniquement. Aucun prélèvement n&apos;est lancé depuis cette fiche.
              </p>
              <p className="mt-2 text-white">{data.sepa.summary}</p>
              {data.sepa.present ? (
                <ul className="mt-3 space-y-1 text-gray-300">
                  <li>Mandat : {data.sepa.mandatePresent ? "enregistré" : "absent"}</li>
                  <li>
                    Prochaine échéance :{" "}
                    {data.sepa.nextDue ? new Date(data.sepa.nextDue).toLocaleDateString("fr-FR") : "—"}
                    {data.sepa.amount != null ? ` · ${data.sepa.amount.toLocaleString("fr-FR")} €` : ""}
                  </li>
                  <li>Échéances SEPA déjà prélevées : {data.sepa.trimestresSepaPayes}</li>
                  <li>Paiement en attente : {data.sepa.pendingLabel ?? "aucun"}</li>
                  <li className="break-words">Dernier incident : {data.sepa.lastError ?? "aucun"}</li>
                  <li>Le cron prélèverait maintenant : {data.sepa.cronWouldCharge ? "oui" : "non"}</li>
                </ul>
              ) : null}
            </div>
          ) : null}
        </section>

        <section hidden={!visibleIn("actions")} id="supprimer-fiche" className="scroll-mt-24 border border-red-900/60 rounded-xl p-6 bg-red-950/20">
          <h2 className="text-lg font-semibold text-red-200 mb-2">Zone sensible</h2>
          <p className="text-sm text-gray-200 mb-4">
            La suppression concerne uniquement les fiches sans dossier d’assurance, document contractuel ni historique
            financier. Elle retire définitivement l’accès client et les fichiers déposés dans la GED.
          </p>
          {isOwnAdminAccount ? (
            <p className="text-sm text-amber-200">Impossible de supprimer votre propre compte depuis cette fiche.</p>
          ) : (
            <button
              type="button"
              onClick={() => {
                setDeleteConfirmEmail("")
                setDeleteError(null)
                setDeleteModal(true)
              }}
              className="text-sm font-medium px-4 py-2 rounded-lg bg-red-900/80 text-white hover:bg-red-800 border border-red-700"
            >
              Supprimer la fiche et l’espace client
            </button>
          )}
        </section>
        </div>
      </div>

      {repriseModal && data && (
        <div className="fixed inset-0 z-[130] flex items-center justify-center bg-black/60" onClick={() => setRepriseModal(false)}>
          <div
            className="bg-[#252525] border border-gray-600 rounded-xl p-6 max-w-md w-full mx-4"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-labelledby="reprise-passe-title"
          >
            <h3 id="reprise-passe-title" className="text-lg font-semibold text-white mb-2">
              Reprise du passé — assurance décennale
            </h3>
            <p className="text-sm text-gray-200 mb-4">
              La date peut remonter jusqu&apos;au {isoToFrenchDate(reprisePasseWindow().earliest)}. L&apos;attestation
              décennale commence à cette date. Une attestation sur l&apos;honneur de non-sinistralité est créée pour
              la période reprise.
            </p>
            <form
              onSubmit={async (event) => {
                event.preventDefault()
                setRepriseLoading(true)
                setRepriseError(null)
                try {
                  const res = await fetch(`/api/gestion/clients/${clientId}/reprise-passe`, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ dateReprise: repriseDate }),
                  })
                  const json = await readResponseJson<{
                    ok?: boolean
                    error?: string
                    warning?: string
                    emailSent?: boolean
                    dateRepriseLabel?: string
                    attestation?: {
                      id: string
                      type: string
                      numero: string
                      status: string
                      createdAt: string
                    }
                    honneur?: {
                      id: string
                      type: string
                      numero: string
                      status: string
                      createdAt: string
                    }
                  }>(res)
                  if (!res.ok || !json.ok || !json.attestation || !json.honneur) {
                    throw new Error(json.error || "Impossible d'autoriser la reprise du passé.")
                  }
                  const incoming = [json.attestation, json.honneur]
                  const incomingIds = new Set(incoming.map((document) => document.id))
                  setData((prev) =>
                    prev
                      ? {
                          ...prev,
                          documents: [
                            ...incoming,
                            ...prev.documents.filter((document) => !incomingIds.has(document.id)),
                          ],
                        }
                      : prev
                  )
                  setRepriseModal(false)
                  setToast({
                    message: json.warning
                      ? `${json.warning} Attestation ${json.attestation.numero} au ${json.dateRepriseLabel}.`
                      : `Reprise autorisée au ${json.dateRepriseLabel}. Attestation ${json.attestation.numero} et déclaration sur l'honneur ${json.honneur.numero}.`,
                    type: json.emailSent === false ? "warning" : "success",
                  })
                } catch (err) {
                  setRepriseError(err instanceof Error ? err.message : "Erreur lors de la reprise du passé.")
                } finally {
                  setRepriseLoading(false)
                }
              }}
            >
              <label htmlFor="date-reprise-passe" className="block text-sm font-medium text-gray-200 mb-2">
                Date de reprise
              </label>
              <input
                id="date-reprise-passe"
                type="date"
                required
                min={reprisePasseWindow().earliest}
                max={reprisePasseWindow().latest}
                value={repriseDate}
                onChange={(event) => setRepriseDate(event.target.value)}
                className="w-full rounded-lg border border-gray-600 bg-[#1a1a1a] px-3 py-2 text-white"
              />
              {repriseError ? <p className="mt-3 text-sm text-red-300">{repriseError}</p> : null}
              <div className="mt-5 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setRepriseModal(false)}
                  className="rounded-lg border border-gray-600 px-3 py-2 text-sm text-gray-200"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={repriseLoading || !repriseDate}
                  className="rounded-lg bg-violet-700 px-3 py-2 text-sm font-medium text-white disabled:opacity-50"
                >
                  {repriseLoading ? "Autorisation..." : "Autoriser et générer"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {sinistreModal && data && (
        <div className="fixed inset-0 z-[130] flex items-center justify-center bg-black/60" onClick={() => setSinistreModal(false)}>
          <div
            className="bg-[#252525] border border-gray-600 rounded-xl p-6 max-w-md w-full mx-4"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-labelledby="sinistre-modal-title"
          >
            <h3 id="sinistre-modal-title" className="text-lg font-semibold text-white mb-4">Lier un sinistre à un relevé de sinistralité</h3>
            <form
              onSubmit={async (e) => {
                e.preventDefault()
                if (!sinistreForm.dateSinistre) return
                setSinistreLoading(true)
                try {
                  const res = await fetch(`/api/gestion/clients/${clientId}/sinistres`, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                      dateSinistre: sinistreForm.dateSinistre,
                      montantIndemnisation: sinistreForm.montantIndemnisation ? Number(sinistreForm.montantIndemnisation) : undefined,
                      description: sinistreForm.description || undefined,
                      userDocumentId: sinistreForm.userDocumentId || undefined,
                    }),
                  })
                  const created = await readResponseJson<{
                    id?: string
                    dateSinistre?: string
                    montantIndemnisation?: number | null
                    description?: string | null
                    userDocument?: { id: string; filename: string; type: string } | null
                    error?: string
                  }>(res)
                  if (!res.ok || !created.id || !created.dateSinistre) {
                    throw new Error(created.error || "Impossible d’enregistrer le sinistre.")
                  }
                  setSinistres((prev) => [
                    {
                      id: created.id!,
                      dateSinistre: created.dateSinistre!,
                      montantIndemnisation: created.montantIndemnisation ?? null,
                      description: created.description ?? null,
                      userDocument: created.userDocument ?? null,
                    },
                    ...prev,
                  ])
                  setSinistreModal(false)
                  setSinistreForm({ dateSinistre: "", montantIndemnisation: "", description: "", userDocumentId: "" })
                  setToast({ message: "Sinistre enregistré", type: "success" })
                } catch (error) {
                  setToast({
                    message: error instanceof Error ? error.message : "Impossible d’enregistrer le sinistre.",
                    type: "error",
                  })
                } finally {
                  setSinistreLoading(false)
                }
              }}
              className="space-y-4 mb-6"
            >
              <div>
                <label className="block text-sm text-gray-200 mb-1">Date du sinistre *</label>
                <input
                  type="date"
                  required
                  value={sinistreForm.dateSinistre}
                  onChange={(e) => setSinistreForm((f) => ({ ...f, dateSinistre: e.target.value }))}
                  className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-4 py-2 text-white"
                />
              </div>
              <div>
                <label className="block text-sm text-gray-200 mb-1">Montant indemnisé (€)</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={sinistreForm.montantIndemnisation}
                  onChange={(e) => setSinistreForm((f) => ({ ...f, montantIndemnisation: e.target.value }))}
                  placeholder="Optionnel"
                  className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-4 py-2 text-white placeholder-gray-500"
                />
              </div>
              <div>
                <label className="block text-sm text-gray-200 mb-1">Description</label>
                <textarea
                  value={sinistreForm.description}
                  onChange={(e) => setSinistreForm((f) => ({ ...f, description: e.target.value }))}
                  placeholder="Optionnel"
                  rows={2}
                  className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-4 py-2 text-white placeholder-gray-500 resize-none"
                />
              </div>
              <div>
                <label className="block text-sm text-gray-200 mb-1">Relevé de sinistralité</label>
                <select
                  value={sinistreForm.userDocumentId}
                  onChange={(e) => setSinistreForm((f) => ({ ...f, userDocumentId: e.target.value }))}
                  className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-4 py-2 text-white"
                >
                  <option value="">— Aucun —</option>
                  {userDocuments.filter((d) => d.type === "releve_sinistralite").map((d) => (
                    <option key={d.id} value={d.id}>{d.filename}</option>
                  ))}
                  {userDocuments.filter((d) => d.type === "releve_sinistralite").length === 0 && (
                    <option value="" disabled>Le client n&apos;a pas encore uploadé de relevé</option>
                  )}
                </select>
                <p className="text-xs text-gray-200 mt-1">Le client doit avoir déposé un relevé dans son espace GED</p>
              </div>
              <div className="flex gap-3 justify-end">
                <button type="button" onClick={() => setSinistreModal(false)} className="px-4 py-2 rounded-lg border border-gray-600 text-gray-200 hover:bg-gray-700">
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={sinistreLoading || !sinistreForm.dateSinistre}
                  className="px-4 py-2 rounded-lg bg-[#2563eb] text-white hover:bg-[#1d4ed8] disabled:opacity-50"
                >
                  {sinistreLoading ? "Enregistrement..." : "Enregistrer"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {deleteModal && data && (
        <div
          className="fixed inset-0 z-[130] flex items-center justify-center bg-black/60"
          onClick={() => !deleteLoading && setDeleteModal(false)}
        >
          <div
            className="bg-[#252525] border border-red-900/50 rounded-xl p-6 max-w-md w-full mx-4"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-lg font-semibold text-red-200 mb-2">Confirmer la suppression</h3>
            <p className="text-sm text-gray-200 mb-4">
              Cette action est irréversible. Saisissez l’email du client pour confirmer :{" "}
              <span className="text-white font-mono text-xs break-all">{data.user.email}</span>
            </p>
            <input
              type="email"
              autoComplete="off"
              value={deleteConfirmEmail}
              onChange={(e) => setDeleteConfirmEmail(e.target.value)}
              placeholder="Email du client"
              className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-4 py-2 text-white mb-4"
            />
            {deleteError ? <p className="mb-4 text-sm text-red-300">{deleteError}</p> : null}
            <div className="flex gap-3 justify-end">
              <button
                type="button"
                disabled={deleteLoading}
                onClick={() => setDeleteModal(false)}
                className="px-4 py-2 rounded-lg border border-gray-600 text-gray-200 hover:bg-gray-700 disabled:opacity-50"
              >
                Annuler
              </button>
              <button
                type="button"
                disabled={
                  deleteLoading ||
                  deleteConfirmEmail.trim().toLowerCase() !== data.user.email.toLowerCase()
                }
                onClick={async () => {
                  setDeleteLoading(true)
                  try {
                    const res = await fetch(`/api/gestion/clients/${clientId}`, {
                      method: "DELETE",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ confirmEmail: deleteConfirmEmail }),
                    })
                    const json = await readResponseJson<{ error?: string }>(res)
                    if (!res.ok) {
                      const message = json.error || "Suppression impossible"
                      setDeleteError(message)
                      setToast({ message, type: "error" })
                      return
                    }
                    setDeleteModal(false)
                    router.replace("/gestion")
                  } catch (error) {
                    const message =
                      error instanceof Error ? error.message : "Erreur lors de la suppression de la fiche."
                    setDeleteError(message)
                    setToast({
                      message,
                      type: "error",
                    })
                  } finally {
                    setDeleteLoading(false)
                  }
                }}
                className="px-4 py-2 rounded-lg bg-red-700 text-white hover:bg-red-600 disabled:opacity-50"
              >
                {deleteLoading ? "Suppression…" : "Supprimer définitivement"}
              </button>
            </div>
          </div>
        </div>
      )}

      {emailModal && data && (
        <div className="fixed inset-0 z-[130] flex items-center justify-center bg-black/60" onClick={() => setEmailModal(false)}>
          <div className="bg-[#252525] border border-gray-600 rounded-xl p-6 max-w-md w-full mx-4" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-lg font-semibold text-white mb-4">Envoyer un email à {data.user.email}</h3>
            {emailPresetLabel ? (
              <p className="mb-3 inline-flex rounded border border-amber-700/60 bg-amber-950/30 px-2 py-1 text-xs text-amber-200">
                Modèle: {emailPresetLabel}
              </p>
            ) : null}
            <div className="space-y-4 mb-6">
              <div>
                <label className="block text-sm text-gray-200 mb-1">Objet</label>
                <input
                  type="text"
                  value={emailSubject}
                  onChange={(e) => setEmailSubject(e.target.value)}
                  placeholder="Objet de l'email"
                  className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-4 py-2 text-white"
                />
              </div>
              <div>
                <label className="block text-sm text-gray-200 mb-1">Message</label>
                <textarea
                  value={emailBody}
                  onChange={(e) => setEmailBody(e.target.value)}
                  placeholder="Votre message..."
                  rows={4}
                  className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-4 py-2 text-white resize-none"
                />
              </div>
            </div>
            <div className="flex gap-3 justify-end">
              <button
                type="button"
                onClick={() => {
                  setEmailPresetLabel(null)
                  setEmailModal(false)
                }}
                className="px-4 py-2 rounded-lg border border-gray-600 text-gray-200 hover:bg-gray-700"
              >
                Annuler
              </button>
              <button
                type="button"
                onClick={async () => {
                  if (!emailSubject.trim() || !emailBody.trim()) return
                  setEmailLoading(true)
                  try {
                    const res = await fetch("/api/gestion/clients/send-email", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ userId: data.user.id, subject: emailSubject, body: emailBody }),
                    })
                    const json = await readResponseJson<{
                      ok?: boolean
                      sentTo?: string
                      error?: string
                      emailSent?: boolean
                      warning?: string
                    }>(res)
                    if (res.ok && json.emailSent === false) {
                      setToast({
                        message: json.warning || "Email non envoyé.",
                        type: "warning",
                      })
                    } else if (res.ok && json.ok) {
                      setEmailModal(false)
                      setEmailSubject("")
                      setEmailBody("")
                      setEmailPresetLabel(null)
                      setToast({
                        message: `Email envoyé à ${json.sentTo ?? data.user.email}`,
                        type: "success",
                      })
                    } else {
                      setToast({
                        message: json.error || "Échec de l’envoi",
                        type: "error",
                      })
                    }
                  } catch (error) {
                    setToast({
                      message:
                        error instanceof Error
                          ? error.message
                          : "Erreur lors de l’envoi de l’email.",
                      type: "error",
                    })
                  } finally {
                    setEmailLoading(false)
                  }
                }}
                disabled={emailLoading || !emailSubject.trim() || !emailBody.trim()}
                className="px-4 py-2 rounded-lg bg-[#2563eb] text-white hover:bg-[#1d4ed8] disabled:opacity-50"
              >
                {emailLoading ? "Envoi..." : "Envoyer"}
              </button>
            </div>
          </div>
        </div>
      )}

      {revisionPointage && (
        <div className="fixed inset-0 z-[130] flex items-center justify-center bg-black/60">
          <div role="dialog" aria-modal="true" aria-labelledby="titre-correction-pointage" className="mx-4 w-full max-w-xl rounded-xl border border-gray-600 bg-[#252525] p-6">
            <h3 id="titre-correction-pointage" className="mb-2 text-lg font-semibold text-white">
              Corriger le statut et relancer le paiement
            </h3>
            <p className="mb-4 text-sm text-gray-200">
              {revisionPointage.row.label} · {revisionPointage.row.amount.toLocaleString("fr-FR")} €.{" "}
              {revisionPointage.action === "corriger"
                ? "Vérifiez sur le relevé bancaire que le règlement n’a pas été reçu. Le pointage erroné sera annulé lorsque le lien sera disponible."
                : "Le statut est vérifié auprès de Mollie avant de préparer ou d’envoyer un lien. Aucun lien n’est envoyé si un encaissement est confirmé ou si un débit est encore en cours."}
            </p>
            {reconciliationLoading && <p role="status" className="mb-3 text-sm text-gray-200">Rapprochement Mollie et règlements locaux en cours…</p>}
            {reconciliation && (
              <div className="mb-4 rounded-lg border border-gray-600 p-3 text-sm text-gray-200" aria-label="Résultat du rapprochement">
                <p>{({
                  ready: "Aucun règlement concurrent confirmé. Vous pouvez préparer un lien après validation.",
                  reuse: "Un lien est toujours ouvert. Seul ce lien peut être réutilisé.",
                  paid: "Un règlement a été confirmé : aucune nouvelle demande possible.",
                  partial: "Un règlement partiel est confirmé. Affectez le solde avant toute nouvelle demande.",
                  pending: "Une demande ou un prélèvement est encore en cours.",
                  uncertain: "Impossible de confirmer tous les règlements. La relance est bloquée.",
                  duplicate: "Plusieurs règlements possibles : vérification administrative nécessaire.",
                })[reconciliation.status]}</p>
                <p>Règlements retenus : {reconciliation.confirmed.toLocaleString("fr-FR")} € · Solde : {reconciliation.remaining === null ? "à confirmer" : `${reconciliation.remaining.toLocaleString("fr-FR")} €`}</p>
                <ul className="mt-2 max-h-32 overflow-auto text-xs">
                  {reconciliation.entries.map((entry, index) => (
                    <li key={`${entry.reference}:${index}`} className="break-all">
                      {entry.reference} · {entry.amount.toLocaleString("fr-FR")} € · {({
                        closed: "clos sans encaissement", paid: "encaissé chez Mollie", open: "en cours",
                        unknown: "à vérifier", manual: "règlement externe enregistré", "manual-to-correct": "pointage manuel à corriger",
                      })[entry.status]}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <form onSubmit={(event) => {
              event.preventDefault()
              if (!reconciliation || !["ready", "reuse"].includes(reconciliation.status) || !correctionMotif.trim()) return
              const submitter = (event.nativeEvent as SubmitEvent).submitter
              const sendEmail = submitter instanceof HTMLButtonElement && submitter.value === "envoyer"
              void handleEcheance(revisionPointage.row.id, revisionPointage.action, correctionMotif, sendEmail)
            }}>
              <label htmlFor="motif-correction-pointage" className="mb-2 block text-sm text-gray-200">Motif de la correction</label>
              <textarea id="motif-correction-pointage" required maxLength={300} value={correctionMotif}
                onChange={(event) => setCorrectionMotif(event.target.value)} className="w-full rounded-lg border border-gray-600 bg-[#1a1a1a] p-2 text-white" />
              {correctionError ? <p role="alert" className="mt-2 text-sm text-red-200">{correctionError}</p> : null}
              {echeanceBusy ? <p role="status" className="mt-2 text-sm text-gray-200">Vérification en cours…</p> : null}
              <div className="mt-4 flex flex-wrap justify-end gap-2">
                <button type="button" disabled={echeanceBusy !== null || reconciliationLoading} onClick={() => setRevisionPointage(null)} className="rounded-lg border border-gray-500 px-4 py-2 text-white">Annuler</button>
                <button type="button" disabled={echeanceBusy !== null || reconciliationLoading} onClick={() => void verifierRapprochement(revisionPointage.row, revisionPointage.action)} className="rounded-lg border border-gray-500 px-4 py-2 text-white">Revérifier</button>
                <button type="submit" value="preparer" disabled={echeanceBusy !== null || reconciliationLoading || !["ready", "reuse"].includes(reconciliation?.status ?? "") || !correctionMotif.trim()}
                  className="rounded-lg border border-gray-500 px-4 py-2 text-white disabled:opacity-50">
                  Préparer le lien sans e-mail
                </button>
                <button type="submit" value="envoyer" disabled={echeanceBusy !== null || reconciliationLoading || !["ready", "reuse"].includes(reconciliation?.status ?? "") || !correctionMotif.trim()}
                  className="rounded-lg bg-[#2563eb] px-4 py-2 text-white disabled:opacity-50">
                  Confirmer et envoyer le lien
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {virementModal && (
        <div className="fixed inset-0 z-[130] flex items-center justify-center bg-black/60" onClick={() => setVirementModal(null)}>
          <div role="dialog" aria-modal="true" aria-labelledby="pointage-manuel-titre" className="bg-[#252525] border border-gray-600 rounded-xl p-6 max-w-md w-full mx-4" onClick={(e) => e.stopPropagation()}>
            <h3 id="pointage-manuel-titre" className="text-lg font-semibold text-white mb-2">{virementModal.action === "virement" ? "Virement reçu" : "Règlement manuel reçu"}</h3>
            <p className="text-sm text-gray-300 mb-4">
              {virementModal.label} · {virementModal.amountLabel}. Aucun paiement Mollie ne sera créé.
              Confirmez uniquement si vous avez réellement reçu le règlement ; le client recevra un reçu.
            </p>
            <form
              onSubmit={(event) => {
                event.preventDefault()
                void handleEcheance(virementModal.echeanceId, virementModal.action, virementReference)
              }}
            >
              <label className="block text-sm text-gray-200 mb-2" htmlFor="virement-reference">
                {virementModal.action === "virement" ? "Libellé ou date de la banque" : "Motif et référence du justificatif"}
              </label>
              <input
                id="virement-reference"
                type="text"
                maxLength={80}
                value={virementReference}
                onChange={(event) => {
                  setVirementReference(event.target.value)
                  setVirementError(null)
                }}
                placeholder={virementModal.action === "virement" ? "Ex. VIR SEPA 08/10/2026" : "Ex. Chèque encaissé, référence du reçu"}
                className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-4 py-2 text-white placeholder-gray-500"
                autoFocus
              />
              {virementError ? <p className="mt-2 text-sm text-red-300">{virementError}</p> : null}
              <div className="mt-4 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setVirementModal(null)}
                  className="px-4 py-2 rounded-lg border border-gray-600 text-gray-200 hover:bg-gray-700"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={echeanceBusy !== null || !virementReference.trim()}
                  className="px-4 py-2 rounded-lg bg-emerald-700 text-white hover:bg-emerald-600 disabled:opacity-50"
                >
                  {echeanceBusy === `${virementModal.echeanceId}:${virementModal.action}` ? "…" : virementModal.action === "virement" ? "Valider le virement" : "Valider le règlement"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {toast && (
        <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />
      )}
    </main>
  )
}
