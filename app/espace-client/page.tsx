"use client"

import { useSession } from "next-auth/react"
import { useRouter } from "next/navigation"
import { useEffect, useRef, useState } from "react"
import Link from "next/link"
import { Header } from "@/components/Header"
import { Breadcrumb } from "@/components/Breadcrumb"
import { SkeletonCard, SkeletonDocumentRow } from "@/components/Skeleton"
import { GedUpload } from "@/components/GedUpload"
import { InstallPrompt } from "@/components/InstallPrompt"
import { CONTRACT_STATUS } from "@/lib/insurance-contract-status"
import type { InsuranceContractListItem } from "@/lib/insurance-contract-types"
import { PayInsuranceContractButton } from "@/components/insurance/PayInsuranceContractButton"
import { InsuranceContractPdfLinks } from "@/components/insurance/InsuranceContractPdfLinks"
import { primeMensuelle } from "@/lib/premium"
import { ProchaineEcheanceCard } from "@/components/espace-client/ProchaineEcheanceCard"
import {
  getInsuranceProductLabel,
  insuranceProductAllowsActiveInstallmentPayments,
} from "@/lib/insurance-product"
import { DO_DOSSIER_VALIDE_MESSAGE } from "@/lib/do-dossier-valide"
import { DeclarerSinistreCard } from "@/components/espace-client/DeclarerSinistreCard"
import { DemandesDocumentClient } from "@/components/espace-client/DemandesDocumentClient"
import { SupprimerDevisButton } from "@/components/espace-client/SupprimerDevisButton"
import { clientDocumentDeleteLabels, isClientDeletableQuoteDocument } from "@/lib/client-quote-delete"
import { frenchStatusLabel } from "@/lib/status-labels"
import { AjoutActiviteClient } from "@/components/espace-client/AjoutActiviteClient"
import { MandatPrelevementForm } from "@/components/espace-client/MandatPrelevementForm"
import { DownloadPdfLink } from "@/components/gestion/DownloadPdfLink"
import { DoProjects } from "@/components/espace-client/DoProjects"
import { NEW_DO_PROJECT_HREF, type DoProjectListItem } from "@/lib/do-project"

interface DocumentItem {
  id: string
  type: string
  numero: string
  status?: string
  createdAt: string
  href?: string
  generated?: boolean
  paymentStatus?: string
}

type PendingSignatureItem = {
  signatureRequestId: string
  contractNumero: string
  signatureFlow: "decennale" | "custom_pdf" | "do_quote"
  signatureFlowLabel?: string
  createdAt: string
  signatureLink: string
}

type AutonomyStatusAction = {
  id: string
  title: string
  description: string
  href: string
  priority: "high" | "medium" | "low"
}

type AutonomyStatusPayload = {
  pendingSignaturesTotal: number
  pendingSignaturesDecennale: number
  hasDecennaleContract: boolean
  manualDecennaleCoverage?: { inForce: boolean; label: string } | null
  decennaleCertificateAvailable: boolean
  firstDecennalePaymentDone: boolean
  approvedUnpaidContractsCount: number
  suspendedAttestationsCount: number
  sepaMandateRequired?: boolean
  sepaSubscription: {
    status: string
    nextSepaDue: string | null
    trimestresSepaPayes: number
    lastError: string | null
    mandatePresent?: boolean
  }
    | null
  advisories: string[]
  actions: AutonomyStatusAction[]
}

type DecennaleTimelineState = "done" | "current" | "blocked" | "todo"

type DecennaleTimelineStep = {
  id: string
  title: string
  description: string
  state: DecennaleTimelineState
  href: string
}

type SavedDevisDraftItem = {
  id: string
  token: string
  produit: string
  createdAt: string
  expiresAt: string
  raisonSociale?: string | null
  siret?: string | null
  primeAnnuelle?: number | null
}

type CaRegularisationDraft = {
  contractId: string
  contractNumber: string
  plannedCa: number
  declaredCa: number
  regularisation: number
  newAnnualPremium: number
}

const typeLabels: Record<string, string> = {
  devis: "Devis décennale",
  devis_do: "Devis dommage ouvrage",
  contrat: "Contrat",
  attestation: "Attestation décennale",
  attestation_annuelle: "Attestation décennale annuelle",
  attestation_nominative: "Attestation décennale nominative",
  attestation_do: "Attestation dommage ouvrage",
  attestation_non_sinistralite: "Attestation non sinistralité",
  avenant: "Avenant",
  facture_do: "Facture acquittée DO",
  facture_decennale: "Facture acquittée décennale",
  facture_rc: "Facture RC fabriquant",
  attestation_rc: "Attestation RC fabriquant",
  devis_cp: "Devis et conditions",
  conditions_particulieres: "Conditions particulières",
  facture: "Facture",
  echeancier: "Échéancier",
  fic: "FIC",
}

const typeIcons: Record<string, string> = {
  devis: "📋",
  devis_do: "🏗️",
  contrat: "📄",
  attestation: "✅",
  attestation_annuelle: "✅",
  attestation_nominative: "🪪",
  attestation_do: "🏠",
  attestation_non_sinistralite: "📜",
  avenant: "📝",
  facture_do: "🧾",
  facture_decennale: "🧾",
  facture_rc: "🧾",
  attestation_rc: "✅",
  devis_cp: "📋",
  conditions_particulieres: "📄",
  facture: "🧾",
  echeancier: "📆",
  fic: "🧾",
}

function isScheduleDownloadHref(href: string): boolean {
  return href.includes("/echeancier") || href.endsWith("/pdf/schedule")
}

function getDocumentStatusBadge(doc: DocumentItem): { label: string; className: string } | null {
  const status = doc.paymentStatus || doc.status
  if (!status) return null
  if (status === "paid") {
    return { label: "Payé", className: "bg-emerald-50 text-emerald-700 border-emerald-200" }
  }
  if (status === "active") {
    return { label: "Actif", className: "bg-emerald-50 text-emerald-700 border-emerald-200" }
  }
  if (status === "unpaid") {
    return { label: "À régler", className: "bg-amber-50 text-amber-800 border-amber-200" }
  }
  if (status === "inactive") {
    return { label: "Non actif", className: "bg-amber-50 text-amber-800 border-amber-200" }
  }
  if (status === "ready" || status === "approved" || status === "valide") {
    return { label: "Disponible", className: "bg-blue-50 text-blue-700 border-blue-200" }
  }
  if (status === "pending_validation") {
    return { label: "En validation", className: "bg-slate-50 text-slate-700 border-slate-200" }
  }
  if (status === "suspendu" || status === "failed" || status === "rejected") {
    return { label: status === "rejected" ? "Refusé" : "Suspendu", className: "bg-red-50 text-red-700 border-red-200" }
  }
  return { label: frenchStatusLabel(status), className: "bg-slate-50 text-slate-700 border-slate-200" }
}

function getActionPriorityWeight(priority: AutonomyStatusAction["priority"]): number {
  return priority === "high" ? 3 : priority === "medium" ? 2 : 1
}

function pickTopAutonomyAction(actions: AutonomyStatusAction[]): AutonomyStatusAction | null {
  if (!actions.length) return null
  const sorted = [...actions].sort((a, b) => getActionPriorityWeight(b.priority) - getActionPriorityWeight(a.priority))
  return sorted.find((action) => action.id !== "autonomy-ok") ?? null
}

function buildDecennaleTimeline(status: AutonomyStatusPayload): DecennaleTimelineStep[] {
  if (status.manualDecennaleCoverage) {
    return [{
      id: "attestation",
      title: status.manualDecennaleCoverage.label,
      description: status.manualDecennaleCoverage.inForce
        ? "L’attestation est disponible dans vos documents. Elle ne vaut pas quittance."
        : "L’attestation est disponible uniquement pendant la période de garantie.",
      state: status.manualDecennaleCoverage.inForce ? "done" : "todo",
      href: "#documents-client",
    }]
  }
  const pendingSignature = status.pendingSignaturesDecennale > 0
  const hasDecennaleJourney = status.hasDecennaleContract || pendingSignature || status.firstDecennalePaymentDone
  const sepaStatus = status.sepaSubscription?.status ?? null
  const sepaReady = sepaStatus === "active" || sepaStatus === "completed"
  const sepaBlocked = sepaStatus === "pending_mandate" || sepaStatus === "failed"
  const paymentDone = status.firstDecennalePaymentDone
  const certificateAvailable = status.decennaleCertificateAvailable
  const paymentStepOpen = hasDecennaleJourney && !pendingSignature && !paymentDone

  const hrefFor = (actionId: string, fallback: string) =>
    status.actions.find((action) => action.id === actionId && action.href.trim().length > 0)?.href ?? fallback

  return [
    {
      id: "devis",
      title: "Devis et souscription",
      description: "Simulation, validation des informations et création du dossier.",
      state: hasDecennaleJourney ? "done" : "current",
      href: "/devis?from=espace-client",
    },
    {
      id: "signature",
      title: "Signature électronique",
      description: "Signature du contrat décennale pour passer au mandat SEPA.",
      state: pendingSignature ? "current" : hasDecennaleJourney ? "done" : "todo",
      href: hrefFor("resume-signature-decennale", "/signature"),
    },
    {
      id: "sepa",
      title: "Mandat SEPA",
      description: status.sepaMandateRequired
        ? "Enregistrez l’IBAN : les échéances suivantes sont prélevées chez Mollie."
        : paymentDone && !sepaReady
          ? "Le mandat est ouvert. Le prélèvement part à la date de la prochaine échéance."
          : "Validation de l’IBAN pour activer les prélèvements mensuels.",
      state: status.sepaMandateRequired
        ? "current"
        : paymentDone
          ? sepaReady
            ? "done"
            : sepaBlocked
              ? "blocked"
              : "current"
          : paymentStepOpen
            ? "current"
            : "todo",
      href: status.sepaMandateRequired
        ? "#mandat-prelevement"
        : paymentDone && !sepaReady
          ? "/espace-client"
          : hrefFor("continue-sepa-and-payment", "/mandat-sepa"),
    },
    {
      id: "payment",
      title: "Paiement d’activation",
      description: "Paiement du premier mois et des frais de gestion.",
      state: paymentDone ? "done" : paymentStepOpen ? "current" : "todo",
      href: paymentDone
        ? "/espace-client"
        : paymentStepOpen
          ? "/paiement"
          : hrefFor("resume-signature-decennale", "/signature"),
    },
    {
      id: "attestation",
      title: "Attestation active",
      description: "Attestation disponible après paiement, contrôle du dossier et acceptation du risque.",
      state: status.suspendedAttestationsCount > 0
        ? "blocked"
        : certificateAvailable
          ? "done"
          : paymentDone
            ? "current"
            : "todo",
      href:
        status.suspendedAttestationsCount > 0
          ? hrefFor("regularize-suspended-attestation", "/espace-client/regularisation")
          : "/espace-client",
    },
  ]
}

export default function EspaceClientPage() {
  const { data: session, status } = useSession()
  const router = useRouter()
  const [documents, setDocuments] = useState<DocumentItem[]>([])
  const [payments, setPayments] = useState<{
    id: string
    amount: number
    status: string
    paidAt: string | null
    createdAt: string
    contractNumber?: string
    productType?: string
    echeanceLabel?: string | null
    methodLabel?: string | null
    statusLabel?: string | null
    virementReference?: string | null
  }[]>([])
  const [savedDevisDrafts, setSavedDevisDrafts] = useState<SavedDevisDraftItem[]>([])
  const [pendingSignatures, setPendingSignatures] = useState<PendingSignatureItem[]>([])
  const [autonomyStatus, setAutonomyStatus] = useState<AutonomyStatusPayload | null>(null)
  const [profile, setProfile] = useState<{ adresse?: string; codePostal?: string; ville?: string; telephone?: string; siret?: string } | null>(null)
  const [profileEditing, setProfileEditing] = useState(false)
  const [profileSaving, setProfileSaving] = useState(false)
  const [profileError, setProfileError] = useState<string | null>(null)
  const [summary, setSummary] = useState<{
    documentsCount: number
    attestationsCount: number
    suspendedCount: number
    paymentsCount: number
    paidTotal: number
    lastPayment?: { amount: number; paidAt: string }
  } | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [activeTab, setActiveTab] = useState<"documents" | "paiements" | "profil">("documents")
  const [exportingPdf, setExportingPdf] = useState(false)
  const [exportError, setExportError] = useState<string | null>(null)
  const [quoteDelete, setQuoteDelete] = useState<{ key: string; busy: boolean; error: string | null } | null>(null)
  const [quoteNotice, setQuoteNotice] = useState<{ kind: "document" | "draft"; message: string } | null>(null)
  const quoteDeleteLock = useRef(false)
  const [insuranceContracts, setInsuranceContracts] = useState<InsuranceContractListItem[]>([])
  const [doProjects, setDoProjects] = useState<DoProjectListItem[] | null>(null)
  const [doEtudeBanner, setDoEtudeBanner] = useState<{
    show: boolean
    hasSaved: boolean
    canContinueOnline: boolean
  } | null>(null)
  const [suiteDo, setSuiteDo] = useState(false)
  const [caDeclarationByContractId, setCaDeclarationByContractId] = useState<Record<string, string>>({})
  const [caCalcByContractId, setCaCalcByContractId] = useState<Record<string, CaRegularisationDraft | null>>({})
  const [caLoadingContractId, setCaLoadingContractId] = useState<string | null>(null)
  const [caErrorByContractId, setCaErrorByContractId] = useState<Record<string, string | null>>({})
  const [nominativeForm, setNominativeForm] = useState({
    beneficiaireNom: "",
    chantierAdresse: "",
    objetMission: "",
  })
  const [nominativeLoading, setNominativeLoading] = useState(false)
  const [nominativeError, setNominativeError] = useState<string | null>(null)
  const [nominativeSuccess, setNominativeSuccess] = useState<string | null>(null)
  const [titleEtudeBanner, setTitleEtudeBanner] = useState<{ show: boolean; hasSaved: boolean } | null>(null)

  useEffect(() => {
    if (typeof window === "undefined") return
    setSuiteDo(new URLSearchParams(window.location.search).get("suite") === "do")
  }, [])

  useEffect(() => {
    if (status !== "authenticated") return

    const fetchData = async () => {
      try {
        const [
          docsRes,
          summaryRes,
          paymentsRes,
          insRes,
          doqRes,
          draftsRes,
          pendingSignaturesRes,
          autonomyStatusRes,
          titleqRes,
          doProjectsRes,
        ] = await Promise.all([
          fetch("/api/documents/list"),
          fetch("/api/client/summary"),
          fetch("/api/client/payments"),
          fetch("/api/client/insurance-contracts"),
          fetch("/api/client/do-questionnaire"),
          fetch("/api/client/devis-drafts"),
          fetch("/api/client/pending-signatures"),
          fetch("/api/client/autonomy-status"),
          fetch("/api/client/title-questionnaire"),
          fetch("/api/client/do-projects").catch(() => null),
        ])
        if (docsRes.ok) setDocuments(await docsRes.json())
        if (summaryRes.ok) setSummary(await summaryRes.json())
        if (paymentsRes.ok) setPayments(await paymentsRes.json())
        if (insRes.ok) {
          const j = (await insRes.json()) as { contracts?: InsuranceContractListItem[] }
          setInsuranceContracts(Array.isArray(j.contracts) ? j.contracts : [])
        }
        if (doqRes.ok) {
          const dq = (await doqRes.json()) as {
            hasInitial?: boolean
            hasEtudeSaved?: boolean
            canContinueOnline?: boolean
          }
          setDoEtudeBanner({
            show: !!dq.hasInitial,
            hasSaved: !!dq.hasEtudeSaved,
            canContinueOnline: !!dq.canContinueOnline,
          })
        } else {
          setDoEtudeBanner(null)
        }
        if (draftsRes.ok) {
          const draftsPayload = (await draftsRes.json()) as { drafts?: SavedDevisDraftItem[] } | SavedDevisDraftItem[]
          if (Array.isArray(draftsPayload)) {
            setSavedDevisDrafts(draftsPayload)
          } else {
            setSavedDevisDrafts(Array.isArray(draftsPayload.drafts) ? draftsPayload.drafts : [])
          }
        } else {
          setSavedDevisDrafts([])
        }
        if (pendingSignaturesRes.ok) {
          const pendingPayload = (await pendingSignaturesRes.json()) as {
            items?: PendingSignatureItem[]
            pendingSignatures?: PendingSignatureItem[]
          }
          setPendingSignatures(
            Array.isArray(pendingPayload.items)
              ? pendingPayload.items
              : Array.isArray(pendingPayload.pendingSignatures)
                ? pendingPayload.pendingSignatures
                : []
          )
        } else {
          setPendingSignatures([])
        }
        if (autonomyStatusRes.ok) {
          const autonomyPayload = (await autonomyStatusRes.json()) as AutonomyStatusPayload
          setAutonomyStatus(autonomyPayload)
        } else {
          setAutonomyStatus(null)
        }
        if (titleqRes.ok) {
          const tq = (await titleqRes.json()) as { hasInitial?: boolean; hasEtudeSaved?: boolean }
          setTitleEtudeBanner({ show: !!tq.hasInitial, hasSaved: !!tq.hasEtudeSaved })
        } else {
          setTitleEtudeBanner(null)
        }
        if (doProjectsRes?.ok) {
          const json = (await doProjectsRes.json().catch(() => null)) as { projects?: DoProjectListItem[] } | null
          setDoProjects(Array.isArray(json?.projects) ? json.projects : null)
        }
        const profileRes = await fetch("/api/client/profile")
        if (profileRes.ok) setProfile(await profileRes.json())
      } catch (error) {
        setDocuments([])
        setLoadError(error instanceof Error ? error.message : "Erreur lors du chargement de l'espace client.")
      } finally {
        setLoading(false)
      }
    }

    fetchData()
  }, [status])

  const deleteClientQuote = async (
    target: { key: string; url: string; kind: "document" | "draft"; id: string; documentType?: string }
  ) => {
    if (quoteDeleteLock.current) return
    quoteDeleteLock.current = true
    setQuoteDelete({ key: target.key, busy: true, error: null })
    setQuoteNotice(null)
    const labels = clientDocumentDeleteLabels(target.documentType ?? "devis")
    try {
      const res = await fetch(target.url, { method: "DELETE" })
      let message = labels.failure
      try {
        const json = (await res.json()) as { error?: string }
        if (typeof json.error === "string" && json.error.trim()) message = json.error.trim()
      } catch {
        /* réponse vide */
      }
      if (!res.ok) {
        setQuoteDelete({ key: target.key, busy: false, error: message })
        return
      }
      if (target.kind === "document") {
        setDocuments((current) => current.filter((item) => item.id !== target.id))
      } else {
        setSavedDevisDrafts((current) => current.filter((item) => item.id !== target.id))
      }
      setQuoteDelete(null)
      setQuoteNotice({
        kind: target.kind,
        message: target.kind === "draft" ? "Devis enregistré supprimé." : labels.success,
      })
    } catch {
      setQuoteDelete({
        key: target.key,
        busy: false,
        error: labels.failure,
      })
    } finally {
      quoteDeleteLock.current = false
    }
  }

  if (status === "loading") {
    return (
      <main className="min-h-screen bg-[var(--background)] flex items-center justify-center">
        <p className="text-[#171717]">Chargement...</p>
      </main>
    )
  }

  if (status === "unauthenticated") {
    router.replace("/connexion?callbackUrl=/espace-client")
    return null
  }

  const topAutonomyAction = autonomyStatus ? pickTopAutonomyAction(autonomyStatus.actions) : null
  const decennaleTimeline = autonomyStatus ? buildDecennaleTimeline(autonomyStatus) : []
  const hasOpenDoContract = insuranceContracts.some(
    (c) =>
      c.productType === "do" && !c.doProjectId &&
      (c.status === CONTRACT_STATUS.pending_validation ||
        c.status === CONTRACT_STATUS.approved ||
        c.status === CONTRACT_STATUS.active ||
        c.status === CONTRACT_STATUS.paid)
  )
  const latestDoContract = insuranceContracts.find((c) => c.productType === "do" && !c.doProjectId) ?? null
  const doProjectContractIds = new Set(doProjects?.map((project) => project.contractId))
  const standaloneContracts = insuranceContracts.filter((contract) => !doProjectContractIds.has(contract.id))

  return (
    <main className="min-h-screen bg-[var(--background)]">
      <Header />

      <div className="max-w-4xl mx-auto px-6 py-14">
        <Breadcrumb items={[{ label: "Accueil", href: "/" }, { label: "Espace client" }]} />
        <h1 className="text-3xl md:text-4xl font-bold mb-2 text-[#0a0a0a]">
          Mon espace client
        </h1>
        <p className="text-[#171717] mb-6 text-lg">
          Bienvenue, {session?.user?.name || session?.user?.email}
        </p>

        <DoProjects projects={doProjects ?? []} contracts={insuranceContracts}
          pendingSignatures={pendingSignatures} unavailable={!loading && doProjects === null} />

        {!loading && autonomyStatus && (
          <div className="mb-8 rounded-2xl border border-[#0ea5e9]/35 bg-[#f0f9ff] p-6 text-[#0a0a0a]">
            <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
              <div>
                <h2 className="font-bold text-lg">Centre d&apos;autonomie client</h2>
                <p className="text-sm text-[#171717]">
                  Pilotez votre dossier de A à Z sans intervention manuelle.
                </p>
              </div>
              <span className="inline-flex rounded-lg bg-white border border-[#7dd3fc] px-3 py-1.5 text-xs font-semibold text-[#0c4a6e]">
                {autonomyStatus.actions.some((action) => action.priority === "high")
                  ? "Action requise"
                  : "Dossier autonome"}
              </span>
            </div>

            <div className="grid sm:grid-cols-3 gap-3 mb-4">
              <div className="rounded-xl border border-[#bae6fd] bg-white p-3">
                <p className="text-xs text-[#0c4a6e]">Signatures en attente</p>
                <p className="text-xl font-bold text-[#082f49]">{autonomyStatus.pendingSignaturesTotal}</p>
              </div>
              <div className="rounded-xl border border-[#bae6fd] bg-white p-3">
                <p className="text-xs text-[#0c4a6e]">Contrats approuvés non payés</p>
                <p className="text-xl font-bold text-[#082f49]">{autonomyStatus.approvedUnpaidContractsCount}</p>
              </div>
              <div className="rounded-xl border border-[#bae6fd] bg-white p-3">
                <p className="text-xs text-[#0c4a6e]">Attestations à régulariser</p>
                <p className="text-xl font-bold text-[#082f49]">{autonomyStatus.suspendedAttestationsCount}</p>
              </div>
            </div>

            {autonomyStatus.sepaMandateRequired ? (
              <MandatPrelevementForm
                onSaved={(nextSepaDue, status) => {
                  setAutonomyStatus((current) =>
                    current
                      ? {
                          ...current,
                          sepaMandateRequired: false,
                          actions: current.actions.filter((action) => action.id !== "open-sepa-mandate"),
                          sepaSubscription: {
                            status,
                            nextSepaDue,
                            trimestresSepaPayes: current.sepaSubscription?.trimestresSepaPayes ?? 0,
                            lastError: null,
                            mandatePresent: true,
                          },
                        }
                      : current
                  )
                }}
              />
            ) : null}

            {autonomyStatus.sepaSubscription && (
              <p className="text-xs text-[#155e75] mb-4">
                SEPA : <strong>{frenchStatusLabel(autonomyStatus.sepaSubscription.status)}</strong>
                {autonomyStatus.sepaSubscription.nextSepaDue
                  ? ` · prochaine échéance ${new Date(autonomyStatus.sepaSubscription.nextSepaDue).toLocaleDateString("fr-FR")}`
                  : ""}
                {autonomyStatus.sepaSubscription.lastError
                  ? ` · dernier incident : ${autonomyStatus.sepaSubscription.lastError}`
                  : ""}
              </p>
            )}

            {decennaleTimeline.length > 0 && (
              <div className="mb-4 rounded-xl border border-[#cbd5e1] bg-white p-4">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                  <h3 className="text-sm font-semibold text-[#0a0a0a]">Timeline dossier décennale</h3>
                  {topAutonomyAction &&
                    (topAutonomyAction.href.startsWith("#") ? (
                      <a
                        href={topAutonomyAction.href}
                        className="text-xs font-semibold text-[#0369a1] hover:underline"
                      >
                        Continuer mon parcours →
                      </a>
                    ) : (
                      <Link
                        href={topAutonomyAction.href}
                        className="text-xs font-semibold text-[#0369a1] hover:underline"
                      >
                        Continuer mon parcours →
                      </Link>
                    ))}
                </div>
                <ol className="space-y-3">
                  {decennaleTimeline.map((step, index) => {
                    const badge =
                      step.state === "done"
                        ? { label: "Terminé", dot: "bg-emerald-500", text: "text-emerald-700" }
                        : step.state === "current"
                          ? { label: "En cours", dot: "bg-sky-500", text: "text-sky-700" }
                          : step.state === "blocked"
                            ? { label: "À régulariser", dot: "bg-amber-500", text: "text-amber-700" }
                            : { label: "À venir", dot: "bg-slate-300", text: "text-slate-500" }
                    return (
                      <li key={step.id} className="flex gap-3">
                        <span className={`mt-1.5 h-2.5 w-2.5 rounded-full ${badge.dot}`} aria-hidden />
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-[#0a0a0a]">
                            {index + 1}. {step.title}{" "}
                            <span className={`text-xs font-medium ${badge.text}`}>({badge.label})</span>
                          </p>
                          <p className="text-xs text-[#334155]">{step.description}</p>
                          {step.state !== "done" &&
                            (step.href.startsWith("#") ? (
                              <a href={step.href} className="inline-flex mt-1 text-xs font-medium text-[#0284c7] hover:underline">
                                Aller à cette étape
                              </a>
                            ) : (
                              <Link href={step.href} className="inline-flex mt-1 text-xs font-medium text-[#0284c7] hover:underline">
                                Aller à cette étape
                              </Link>
                            ))}
                        </div>
                      </li>
                    )
                  })}
                </ol>
              </div>
            )}

            <div className="space-y-3">
              {autonomyStatus.actions.map((action) => (
                <div
                  key={action.id}
                  className="rounded-xl border border-[#cbd5e1] bg-white p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
                >
                  <div>
                    <p className="text-sm font-semibold text-[#0a0a0a]">{action.title}</p>
                    <p className="text-xs text-[#334155]">{action.description}</p>
                  </div>
                  {action.href.startsWith("#") ? (
                    <a
                      href={action.href === "#contrats-plateforme" && standaloneContracts.length === 0 && doProjects?.length
                        ? "#dossiers-do" : action.href}
                      className="inline-flex items-center justify-center rounded-xl bg-[#0284c7] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#0369a1]"
                    >
                      Continuer
                    </a>
                  ) : (
                    <Link
                      href={action.href}
                      className="inline-flex items-center justify-center rounded-xl bg-[#0284c7] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#0369a1]"
                    >
                      Continuer
                    </Link>
                  )}
                </div>
              ))}
            </div>

            {autonomyStatus.advisories.length > 0 && (
              <ul className="mt-4 list-disc pl-5 text-xs text-[#155e75] space-y-1">
                {autonomyStatus.advisories.map((advisory, index) => (
                  <li key={`advisory-${index}`}>{advisory}</li>
                ))}
              </ul>
            )}
          </div>
        )}

        {!loading && doEtudeBanner?.show && (
          <div className="mb-8 rounded-2xl border border-[#2563eb]/30 bg-[#eff6ff] p-5 text-[#0a0a0a]">
            <p className="font-semibold mb-1">Dommage ouvrage — suite du dossier</p>
            {suiteDo && hasOpenDoContract ? (
              <p className="text-sm text-[#171717] mb-3">
                Votre souscription est enregistrée. Signez le devis, puis réglez par un virement unique
                une fois le dossier accepté. Le bouton de virement apparaît dans la liste des contrats
                après la signature.
              </p>
            ) : null}
            {!hasOpenDoContract &&
            suiteDo &&
            latestDoContract?.status === CONTRACT_STATUS.rejected ? (
              <p className="text-sm text-[#171717] mb-3">
                La souscription a été refusée. Le motif figure sur le contrat, dans la liste ci-dessous.
              </p>
            ) : !hasOpenDoContract && (suiteDo || doEtudeBanner.canContinueOnline) ? (
              <p className="text-sm text-[#171717] mb-3">
                {suiteDo
                  ? "Le contrat n'a pas été ouvert. Reprenez la souscription : le devis se signe ensuite, avant le virement unique."
                  : "Prochaine étape : finaliser la souscription. Le devis se signe ensuite, avant le virement unique."}
              </p>
            ) : (
              <p className="text-sm text-[#171717] mb-3">
                {doEtudeBanner.hasSaved
                  ? "Vous pouvez mettre à jour le questionnaire d'étude (données préremplies depuis votre première demande)."
                  : "Le questionnaire d'étude complète le dossier technique. Les champs déjà connus sont repris de votre première demande."}
              </p>
            )}
            <div className="flex flex-wrap gap-x-4 gap-y-2">
              {doEtudeBanner.canContinueOnline && !hasOpenDoContract ? (
                <Link
                  href="/souscription-dommage-ouvrage"
                  className="inline-flex items-center rounded-xl bg-[#2563eb] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#1d4ed8]"
                >
                  Continuer la souscription
                </Link>
              ) : null}
              <Link
                href="/espace-client/questionnaire-do-etude"
                className="inline-flex items-center text-sm font-semibold text-[#2563eb] hover:underline"
              >
                {doEtudeBanner.hasSaved ? "Modifier le questionnaire d’étude →" : "Compléter le questionnaire d’étude →"}
              </Link>
            </div>
          </div>
        )}

        {!loading && (
          <section className="mb-8 rounded-2xl border border-[#bfdbfe] bg-white p-5 shadow-sm">
            <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-[#2563eb]">Créer un devis</p>
                <h2 className="mt-1 text-xl font-bold text-[#0a0a0a]">Nouveau dossier depuis votre espace client</h2>
                <p className="mt-1 text-sm text-[#171717]">
                  Lancez un nouveau parcours avec vos informations de compte, sans repasser par la gestion.
                </p>
                {savedDevisDrafts.length > 0 && (
                  <a href="#devis-enregistres" className="mt-2 inline-flex text-sm font-semibold text-[#2563eb] hover:underline">
                    {savedDevisDrafts.length} devis sauvegardé{savedDevisDrafts.length > 1 ? "s" : ""} à reprendre →
                  </a>
                )}
              </div>
              <div className="grid gap-2 sm:grid-cols-3 md:min-w-[520px]">
                <Link
                  href="/devis?from=espace-client"
                  className="inline-flex items-center justify-center rounded-xl bg-[#2563eb] px-4 py-3 text-sm font-semibold text-white hover:bg-[#1d4ed8]"
                >
                  Décennale
                </Link>
                <Link
                  href={NEW_DO_PROJECT_HREF}
                  className="inline-flex items-center justify-center rounded-xl border border-[#2563eb] px-4 py-3 text-sm font-semibold text-[#2563eb] hover:bg-[#eff6ff]"
                >
                  Dommage ouvrage
                </Link>
                <Link
                  href="/devis-rc-fabriquant?from=espace-client"
                  className="inline-flex items-center justify-center rounded-xl border border-[#2563eb] px-4 py-3 text-sm font-semibold text-[#2563eb] hover:bg-[#eff6ff]"
                >
                  RC fabricant
                </Link>
              </div>
            </div>
          </section>
        )}

        {!loading && titleEtudeBanner?.show && (
          <div className="mb-8 rounded-2xl border border-violet-300/40 bg-violet-50 p-5 text-[#0a0a0a]">
            <p className="mb-1 font-semibold">Assurance titre — dossier digital</p>
            <p className="mb-3 text-sm text-[#171717]">
              {titleEtudeBanner.hasSaved
                ? "Vous pouvez mettre à jour votre questionnaire d’étude Assurance titre et poursuivre le dépôt des pièces."
                : "Complétez le questionnaire d’étude Assurance titre pour centraliser les parties prenantes, le calendrier, les risques et les pièces du dossier."}
            </p>
            <Link
              href="/espace-client/assurance-titre"
              className="inline-flex text-sm font-semibold text-[#2563eb] hover:underline"
            >
              {titleEtudeBanner.hasSaved
                ? "Modifier le questionnaire Assurance titre →"
                : "Compléter le questionnaire Assurance titre →"}
            </Link>
          </div>
        )}

        {!loading ? <DemandesDocumentClient /> : null}

        {!loading ? (
          <DeclarerSinistreCard
            contracts={insuranceContracts.map((contract) => ({
              contractNumber: contract.contractNumber,
              productType: contract.productType,
            }))}
            documents={documents.map((document) => ({ numero: document.numero, type: document.type }))}
          />
        ) : null}

        {/* Onglets */}
        <div className="flex gap-1 p-1 bg-[#e4e4e4] rounded-xl mb-10 w-fit" role="tablist">
          <button
            role="tab"
            aria-selected={activeTab === "documents"}
            onClick={() => setActiveTab("documents")}
            className={`px-5 py-2.5 rounded-lg font-medium text-sm transition-all ${
              activeTab === "documents"
                ? "bg-white text-[#0a0a0a] shadow-sm"
                : "text-[#171717] hover:text-[#0a0a0a]"
            }`}
          >
            Documents
          </button>
          <button
            role="tab"
            aria-selected={activeTab === "paiements"}
            onClick={() => setActiveTab("paiements")}
            className={`px-5 py-2.5 rounded-lg font-medium text-sm transition-all ${
              activeTab === "paiements"
                ? "bg-white text-[#0a0a0a] shadow-sm"
                : "text-[#171717] hover:text-[#0a0a0a]"
            }`}
          >
            Paiements
          </button>
          <button
            role="tab"
            aria-selected={activeTab === "profil"}
            onClick={() => setActiveTab("profil")}
            className={`px-5 py-2.5 rounded-lg font-medium text-sm transition-all ${
              activeTab === "profil"
                ? "bg-white text-[#0a0a0a] shadow-sm"
                : "text-[#171717] hover:text-[#0a0a0a]"
            }`}
          >
            Profil
          </button>
        </div>

        {loading ? (
          <div className="grid sm:grid-cols-3 gap-5 mb-10">
            <SkeletonCard />
            <SkeletonCard />
            <SkeletonCard />
          </div>
        ) : summary ? (
          <div className="grid sm:grid-cols-3 gap-5 mb-10">
            <div className="bg-[#f5f5f5] border border-[#d4d4d4] rounded-2xl p-6 shadow-sm hover:shadow-md transition-all">
              <p className="text-sm font-medium text-[#171717] mb-1">Documents</p>
              <p className="text-3xl font-bold text-[#0a0a0a]">{summary.documentsCount}</p>
            </div>
            <div className="bg-[#f5f5f5] border border-[#d4d4d4] rounded-2xl p-6 shadow-sm hover:shadow-md transition-all">
              <p className="text-sm font-medium text-[#171717] mb-1">Attestations</p>
              <p className="text-3xl font-bold text-[#0a0a0a]">{summary.attestationsCount}</p>
            </div>
            <div className="bg-[#f5f5f5] border-2 border-[#2563eb]/30 rounded-2xl p-6 shadow-lg shadow-[#2563eb]/10">
              <p className="text-sm font-medium text-[#171717] mb-1">Total payé</p>
              <p className="text-3xl font-bold text-[#2563eb]">{summary.paidTotal.toLocaleString("fr-FR")} €</p>
            </div>
          </div>
        ) : null}

        {!loading && standaloneContracts.length > 0 && (
          <div id="contrats-plateforme" className="mb-10 p-6 bg-[#eff6ff] border border-[#2563eb]/25 rounded-2xl">
            <h2 className="font-bold text-[#0a0a0a] text-lg mb-4">Contrats plateforme (souscription en ligne)</h2>
            <ul className="space-y-4">
              {standaloneContracts.map((c) => (
                <li
                  key={c.id}
                  id={`contrat-plateforme-${c.id}`}
                  className="scroll-mt-24 p-4 rounded-xl bg-white border border-[#e5e5e5] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4"
                >
                  <div>
                    <p className="font-mono text-sm text-[#0a0a0a]">{c.contractNumber}</p>
                    <p className="text-sm text-[#171717]">{c.clientName}</p>
                    {c.productType === "do" && c.projectName && <p className="text-sm font-semibold">{c.projectName}</p>}
                    {c.productType === "do" && c.projectAddress && <p className="text-sm">{c.projectAddress}</p>}
                    <p className="text-xs text-[#666] mt-1">
                      {getInsuranceProductLabel(c.productType)}{" "}
                      ·{" "}
                      {c.manualCoverage ? (
                        <>{c.premium.toLocaleString("fr-FR")} € TTC{c.productType === "decennale" ? " / an" : ""} · </>
                      ) : c.productType === "rc_fabriquant" ? (
                        <>
                          {c.premium.toLocaleString("fr-FR")} € — montant de l&apos;échéance en cours (trimestriel) ·{" "}
                        </>
                      ) : c.productType === "assurance_titre" ? (
                        <>{c.premium.toLocaleString("fr-FR")} € TTC — règlement unique · </>
                      ) : c.productType === "decennale" ? (
                        <>
                          {c.premium.toLocaleString("fr-FR")} € / an — 1er mois CB puis SEPA{" "}
                          {primeMensuelle(c.premium).toLocaleString("fr-FR")} € / mois ·{" "}
                        </>
                      ) : (
                        <>{c.premium.toLocaleString("fr-FR")} € TTC · </>
                      )}
                      <span className="font-medium">{c.manualCoverage?.label ?? frenchStatusLabel(c.status)}</span>
                    </p>
                    {c.status === CONTRACT_STATUS.rejected && c.rejectedReason && (
                      <p className="text-xs text-red-700 mt-2">{c.rejectedReason}</p>
                    )}
                  </div>
                  <div className="flex flex-col gap-3 sm:items-end sm:text-right">
                    <InsuranceContractPdfLinks
                      contractId={c.id}
                      contractNumber={c.contractNumber}
                      status={c.status}
                      productType={c.productType}
                      paidAt={c.paidAt}
                      quoteSigned={c.quoteSigned}
                      signedQuoteAvailable={c.signedQuoteAvailable}
                      manualCoverage={c.manualCoverage}
                    />
                    {!c.manualCoverage && c.status === CONTRACT_STATUS.approved && c.productType === "decennale" && (
                      <Link
                        href="/mandat-sepa"
                        className="inline-flex items-center justify-center bg-[#2563eb] text-white px-5 py-2.5 rounded-xl hover:bg-[#1d4ed8] font-medium text-sm transition-colors"
                      >
                        Continuer mandat SEPA + paiement CB
                      </Link>
                    )}
                    {(!c.manualCoverage && ((c.status === CONTRACT_STATUS.approved &&
                      c.productType !== "decennale" &&
                      (c.productType !== "do" || c.quoteSigned)) ||
                      (c.status === CONTRACT_STATUS.active &&
                        insuranceProductAllowsActiveInstallmentPayments(c.productType)))) && (
                      <PayInsuranceContractButton
                        contractId={c.id}
                        label={
                          c.productType === "rc_fabriquant"
                            ? "Payer l\u2019échéance — virement Mollie"
                            : c.productType === "assurance_titre"
                              ? "Payer le dossier — virement Mollie"
                            : c.productType === "do"
                              ? "Payer par virement unique"
                              : "Payer (virement Mollie)"
                        }
                      />
                    )}
                    {c.productType === "do" &&
                    !c.quoteSigned &&
                    (c.status === CONTRACT_STATUS.pending_validation ||
                      c.status === CONTRACT_STATUS.approved) ? (
                      <div className="max-w-sm text-left sm:text-right">
                        <p className="text-xs leading-relaxed text-[#171717]">
                          Signez le devis avant le virement unique.
                        </p>
                        {pendingSignatures
                          .filter((item) => item.contractNumero === c.contractNumber)
                          .map((item) => (
                            <a
                              key={item.signatureRequestId}
                              href={item.signatureLink}
                              className="mt-2 inline-flex items-center justify-center rounded-xl bg-[#2563eb] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#1d4ed8]"
                            >
                              Signer le devis
                            </a>
                          ))}
                      </div>
                    ) : null}
                    {c.productType === "do" &&
                    c.quoteSigned &&
                    (c.status === CONTRACT_STATUS.approved || c.status === CONTRACT_STATUS.active) ? (
                      <p className="max-w-sm text-xs leading-relaxed text-[#171717]">{DO_DOSSIER_VALIDE_MESSAGE}</p>
                    ) : null}
                    {c.productType === "do" ? (
                      <a
                        href="/api/client/do-pv-reception"
                        className="inline-flex max-w-sm text-sm font-semibold text-[#2563eb] hover:underline"
                      >
                        Télécharger le procès-verbal de réception (modèle vierge)
                      </a>
                    ) : null}
                    {c.status === CONTRACT_STATUS.pending_validation && (
                      <span className="inline-block rounded-lg bg-blue-50 px-3 py-1.5 text-sm text-blue-900">
                        {c.productType === "do"
                          ? "En étude — signature du devis, puis virement unique après acceptation"
                          : "En examen assureur"}
                      </span>
                    )}
                  </div>
                </li>
              ))}
            </ul>
            <div className="mt-6 rounded-2xl border border-[#d4d4d4] bg-white p-5">
              <h3 className="text-base font-semibold text-[#0a0a0a] mb-2">Déclaration de chiffre d’affaires annuel</h3>
              <p className="text-sm text-[#171717] mb-4">
                Déclarez votre CA réel en fin d’exercice. La régularisation s’applique uniquement si le CA déclaré est
                supérieur au CA prévu au contrat. En dessous, votre cotisation ne change pas.
              </p>
              <div className="space-y-4">
                {insuranceContracts
                  .filter((c) => c.productType === "decennale")
                  .map((contract) => {
                    const currentInput = caDeclarationByContractId[contract.id] ?? ""
                    const calcResult = caCalcByContractId[contract.id]
                    const isLoading = caLoadingContractId === contract.id
                    const lineError = caErrorByContractId[contract.id]
                    return (
                      <div key={`ca-${contract.id}`} className="rounded-xl border border-[#e5e5e5] p-4">
                        <p className="font-mono text-xs text-[#171717] mb-1">{contract.contractNumber}</p>
                        <p className="text-sm text-[#171717] mb-3">
                          Cotisation annuelle actuelle : {contract.premium.toLocaleString("fr-FR")} €
                        </p>
                        <div className="flex flex-col sm:flex-row gap-2">
                          <input
                            type="number"
                            min={0}
                            step={1000}
                            value={currentInput}
                            onChange={(e) =>
                              setCaDeclarationByContractId((prev) => ({
                                ...prev,
                                [contract.id]: e.target.value,
                              }))
                            }
                            placeholder="CA annuel réel (ex: 125000)"
                            className="flex-1 rounded-xl border border-[#d4d4d4] bg-[#e4e4e4] px-4 py-2.5 text-[#0a0a0a]"
                          />
                          <button
                            type="button"
                            disabled={isLoading || !currentInput.trim()}
                            onClick={async () => {
                              const declaredCa = Number(currentInput)
                              if (!Number.isFinite(declaredCa) || declaredCa < 0) {
                                setCaErrorByContractId((prev) => ({
                                  ...prev,
                                  [contract.id]: "Veuillez saisir un CA valide.",
                                }))
                                return
                              }
                              setCaLoadingContractId(contract.id)
                              setCaErrorByContractId((prev) => ({ ...prev, [contract.id]: null }))
                              try {
                                const res = await fetch("/api/client/ca-regularisation", {
                                  method: "POST",
                                  headers: { "Content-Type": "application/json" },
                                  body: JSON.stringify({
                                    chiffreAffairesReel: declaredCa,
                                  }),
                                })
                                const json = (await res.json().catch(() => ({}))) as {
                                  error?: string
                                  baseline?: { chiffreAffairesPrevu?: number }
                                  declaredCa?: number
                                  regularisationAmount?: number
                                  newPrimeAnnuelle?: number
                                }
                                if (!res.ok) {
                                  throw new Error(json.error || "Erreur de calcul de régularisation.")
                                }
                                setCaCalcByContractId((prev) => ({
                                  ...prev,
                                  [contract.id]: {
                                    contractId: contract.id,
                                    contractNumber: contract.contractNumber,
                                    plannedCa: Number(json.baseline?.chiffreAffairesPrevu || 0),
                                    declaredCa: Number(json.declaredCa || declaredCa),
                                    regularisation: Number(json.regularisationAmount || 0),
                                    newAnnualPremium: Number(json.newPrimeAnnuelle || contract.premium),
                                  },
                                }))
                              } catch (error) {
                                setCaErrorByContractId((prev) => ({
                                  ...prev,
                                  [contract.id]:
                                    error instanceof Error
                                      ? error.message
                                      : "Erreur de calcul de régularisation.",
                                }))
                              } finally {
                                setCaLoadingContractId(null)
                              }
                            }}
                            className="rounded-xl bg-[#2563eb] px-4 py-2.5 text-white font-medium hover:bg-[#1d4ed8] disabled:opacity-50"
                          >
                            {isLoading ? "Calcul..." : "Calculer"}
                          </button>
                        </div>
                        {lineError && (
                          <p className="mt-2 text-sm text-red-700">{lineError}</p>
                        )}
                        {calcResult && (
                          <div className="mt-3 rounded-xl bg-[#f8fafc] border border-[#dbe3ee] p-3 text-sm text-[#0a0a0a]">
                            <p>CA prévu : {calcResult.plannedCa.toLocaleString("fr-FR")} €</p>
                            <p>CA déclaré : {calcResult.declaredCa.toLocaleString("fr-FR")} €</p>
                            {calcResult.regularisation > 0 ? (
                              <>
                                <p className="font-semibold text-amber-700">
                                  Régularisation due : +{calcResult.regularisation.toLocaleString("fr-FR")} €
                                </p>
                                <p>Nouvelle cotisation annuelle : {calcResult.newAnnualPremium.toLocaleString("fr-FR")} €</p>
                              </>
                            ) : (
                              <p className="font-semibold text-emerald-700">
                                Aucune régularisation : cotisation inchangée.
                              </p>
                            )}
                          </div>
                        )}
                      </div>
                    )
                  })}
              </div>
            </div>
          </div>
        )}

        {!loading && status === "authenticated" ? <AjoutActiviteClient /> : null}

        {/* Onglet Profil */}
        {activeTab === "profil" && !loading && status === "authenticated" && (
          <div className="mb-8 p-6 bg-[#f5f5f5] border border-[#d4d4d4] rounded-2xl shadow-sm">
            <h2 className="font-bold text-[#0a0a0a] mb-4 text-lg">Mes coordonnées</h2>
            {!profileEditing ? (
              <div className="space-y-2 text-[#171717]">
                {profile?.siret && <p>SIRET : {profile.siret}</p>}
                {profile && (profile.adresse || profile.codePostal || profile.ville) && (
                  <p>{[profile.adresse, profile.codePostal, profile.ville].filter(Boolean).join(", ")}</p>
                )}
                {profile?.telephone && <p>Tél. {profile.telephone}</p>}
                {(!profile || (!profile.adresse && !profile.telephone)) && <p className="text-[#333333]">Aucune coordonnée renseignée</p>}
                <button onClick={() => setProfileEditing(true)} className="text-[#2563eb] font-medium hover:underline text-sm">
                  Modifier
                </button>
              </div>
            ) : (
              <form
                onSubmit={async (e) => {
                  e.preventDefault()
                  const form = e.target as HTMLFormElement
                  const adresse = (form.querySelector('[name="adresse"]') as HTMLInputElement)?.value
                  const codePostal = (form.querySelector('[name="codePostal"]') as HTMLInputElement)?.value
                  const ville = (form.querySelector('[name="ville"]') as HTMLInputElement)?.value
                  const telephone = (form.querySelector('[name="telephone"]') as HTMLInputElement)?.value
                  const siret = (form.querySelector('[name="siret"]') as HTMLInputElement)?.value
                  setProfileSaving(true)
                  setProfileError(null)
                  try {
                    const res = await fetch("/api/client/profile", {
                      method: "PATCH",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ adresse, codePostal, ville, telephone, siret }),
                    })
                    const json = (await res.json().catch(() => ({}))) as { error?: string }
                    if (!res.ok) {
                      throw new Error(json.error || "Impossible de mettre à jour le profil.")
                    }
                    setProfile((p) => ({ ...(p || {}), adresse, codePostal, ville, telephone, siret }))
                    setProfileEditing(false)
                  } catch (error) {
                    setProfileError(error instanceof Error ? error.message : "Impossible de mettre à jour le profil.")
                  } finally {
                    setProfileSaving(false)
                  }
                }}
                className="space-y-4"
              >
                <div>
                  <label className="block text-sm font-medium text-[#0a0a0a] mb-1">SIRET</label>
                  <input name="siret" defaultValue={profile?.siret} placeholder="14 chiffres" maxLength={14} className="w-full border border-[#d4d4d4] rounded-xl px-4 py-2 bg-[#e4e4e4] text-[#0a0a0a] placeholder:text-[#404040]" />
                </div>
                <div>
                  <label className="block text-sm font-medium text-[#0a0a0a] mb-1">Adresse</label>
                  <input name="adresse" defaultValue={profile?.adresse} className="w-full border border-[#d4d4d4] rounded-xl px-4 py-2 bg-[#e4e4e4] text-[#0a0a0a] placeholder:text-[#404040]" />
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="block text-sm font-medium text-[#0a0a0a] mb-1">Code postal</label>
                    <input name="codePostal" defaultValue={profile?.codePostal} className="w-full border border-[#d4d4d4] rounded-xl px-4 py-2 bg-[#e4e4e4] text-[#0a0a0a] placeholder:text-[#404040]" />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-[#0a0a0a] mb-1">Ville</label>
                    <input name="ville" defaultValue={profile?.ville} className="w-full border border-[#d4d4d4] rounded-xl px-4 py-2 bg-[#e4e4e4] text-[#0a0a0a] placeholder:text-[#404040]" />
                  </div>
                </div>
                <div>
                  <label className="block text-sm font-medium text-[#0a0a0a] mb-1">Téléphone</label>
                  <input name="telephone" type="tel" defaultValue={profile?.telephone} className="w-full border border-[#d4d4d4] rounded-xl px-4 py-2 bg-[#e4e4e4] text-[#0a0a0a] placeholder:text-[#404040]" />
                </div>
                <div className="flex gap-2">
                  <button type="submit" disabled={profileSaving} className="bg-[#2563eb] text-white px-4 py-2 rounded-xl font-medium disabled:opacity-50">
                    {profileSaving ? "Enregistrement..." : "Enregistrer"}
                  </button>
                  <button type="button" onClick={() => setProfileEditing(false)} className="border border-[#d4d4d4] px-4 py-2 rounded-xl text-[#171717]">
                    Annuler
                  </button>
                </div>
                {profileError ? <p className="text-sm text-red-700">{profileError}</p> : null}
              </form>
            )}
          </div>
        )}

        {activeTab === "documents" && !loading && status === "authenticated" ? <ProchaineEcheanceCard /> : null}

        {/* Onglet Documents */}
        {activeTab === "documents" && !loading && documents.some((d) => d.type === "attestation" && d.status === "suspendu") && (
          <div className="mb-8 rounded-2xl border border-blue-200 bg-blue-50 p-6">
            <p className="mb-2 font-medium text-blue-900">Paiement décennale en attente</p>
            <p className="mb-3 text-sm text-blue-800">
              Une ou plusieurs attestations <strong>décennale</strong> sont suspendues pour défaut de paiement (échéances).
              Régularisez les échéances concernées par carte bancaire.
            </p>
            <Link
              href="/espace-client/regularisation"
              className="inline-block bg-[#2563eb] text-white px-4 py-2 rounded-xl hover:bg-[#1d4ed8] font-medium text-sm"
            >
              Régulariser le paiement par CB
            </Link>
          </div>
        )}

        {activeTab === "documents" && !loading && (
          <div className="mb-8 rounded-2xl border border-[#2563eb]/30 bg-[#eff6ff] p-6">
            <h2 className="text-lg font-bold text-[#0a0a0a] mb-2">Attestation décennale nominative</h2>
            <p className="text-sm text-[#171717] mb-4">
              Générez une attestation nominative pour un maître d&apos;ouvrage/client final, sans intervention manuelle.
              Le document est ajouté automatiquement dans vos documents.
            </p>
            <form
              onSubmit={async (e) => {
                e.preventDefault()
                setNominativeError(null)
                setNominativeSuccess(null)
                if (!nominativeForm.beneficiaireNom.trim()) {
                  setNominativeError("Le nom du bénéficiaire est requis.")
                  return
                }
                setNominativeLoading(true)
                try {
                  const res = await fetch("/api/client/attestation-nominative", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify(nominativeForm),
                  })
                  const json = (await res.json().catch(() => ({}))) as {
                    error?: string
                    id?: string
                    numero?: string
                  }
                  if (!res.ok || !json.id || !json.numero) {
                    throw new Error(json.error || "Impossible de créer l'attestation nominative.")
                  }
                  const createdAt = new Date().toISOString()
                  setDocuments((prev) => [
                    ...prev,
                    {
                      id: json.id!,
                      type: "attestation_nominative",
                      numero: json.numero!,
                      status: "valide",
                      createdAt,
                    },
                  ])
                  setSummary((prev) =>
                    prev
                      ? {
                          ...prev,
                          documentsCount: prev.documentsCount + 1,
                          attestationsCount: prev.attestationsCount + 1,
                        }
                      : prev
                  )
                  setNominativeSuccess(`Attestation nominative créée (${json.numero}).`)
                  setNominativeForm({
                    beneficiaireNom: "",
                    chantierAdresse: "",
                    objetMission: "",
                  })
                } catch (error) {
                  setNominativeError(
                    error instanceof Error
                      ? error.message
                      : "Impossible de créer l'attestation nominative."
                  )
                } finally {
                  setNominativeLoading(false)
                }
              }}
              className="space-y-3"
            >
              <input
                type="text"
                value={nominativeForm.beneficiaireNom}
                onChange={(e) =>
                  setNominativeForm((prev) => ({ ...prev, beneficiaireNom: e.target.value }))
                }
                placeholder="Nom du bénéficiaire (ex: Mairie de Lyon)"
                className="w-full rounded-xl border border-[#d4d4d4] bg-white px-4 py-2.5 text-[#0a0a0a]"
              />
              <input
                type="text"
                value={nominativeForm.chantierAdresse}
                onChange={(e) =>
                  setNominativeForm((prev) => ({ ...prev, chantierAdresse: e.target.value }))
                }
                placeholder="Adresse du chantier (optionnel)"
                className="w-full rounded-xl border border-[#d4d4d4] bg-white px-4 py-2.5 text-[#0a0a0a]"
              />
              <input
                type="text"
                value={nominativeForm.objetMission}
                onChange={(e) =>
                  setNominativeForm((prev) => ({ ...prev, objetMission: e.target.value }))
                }
                placeholder="Objet / lot concerné (optionnel)"
                className="w-full rounded-xl border border-[#d4d4d4] bg-white px-4 py-2.5 text-[#0a0a0a]"
              />
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="submit"
                  disabled={nominativeLoading}
                  className="rounded-xl bg-[#2563eb] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#1d4ed8] disabled:opacity-50"
                >
                  {nominativeLoading ? "Création..." : "Créer l’attestation nominative"}
                </button>
                {nominativeSuccess && <p className="text-sm text-emerald-700">{nominativeSuccess}</p>}
                {nominativeError && <p className="text-sm text-red-700">{nominativeError}</p>}
              </div>
            </form>
          </div>
        )}

        {activeTab === "documents" && !loading && (
          <div className="mb-8 rounded-2xl border border-[#f59e0b]/30 bg-[#fff7ed] p-6">
            <h2 className="text-lg font-bold text-[#0a0a0a] mb-2">Relevé de sinistralité</h2>
            <p className="text-sm text-[#171717] mb-4">
              Déposez votre relevé de sinistralité pour accélérer l’étude de dossier et les demandes de reprise du
              passé.
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => {
                  const input = document.getElementById("ged-upload-releve_sinistralite") as HTMLInputElement | null
                  if (input) {
                    input.click()
                    return
                  }
                  const target = document.getElementById("ged-doc-releve_sinistralite")
                  if (target) target.scrollIntoView({ behavior: "smooth", block: "center" })
                }}
                className="rounded-xl bg-[#2563eb] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#1d4ed8]"
              >
                Déposer mon relevé de sinistralité
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = document.getElementById("ged-doc-releve_sinistralite")
                  if (target) target.scrollIntoView({ behavior: "smooth", block: "center" })
                }}
                className="rounded-xl border border-[#d4d4d4] bg-white px-4 py-2.5 text-sm font-semibold text-[#171717] hover:border-[#2563eb]"
              >
                Voir dans ma GED
              </button>
            </div>
          </div>
        )}

        {activeTab === "documents" && (
        <div className="mb-10">
          <GedUpload />
          <p className="text-sm text-[#171717] mt-4">
            Décennale : KBIS, pièce d&apos;identité, justificatif d&apos;activité, qualification, RIB. Dommage ouvrage :
            permis de construire, DOC/DROC, plans, conventions, rapport étude de sol. Assurance titre : titre de
            propriété, projet d&apos;acte, état hypothécaire, plan cadastral, note du notaire.
          </p>
        </div>
        )}

        {activeTab === "documents" && !loading && (
          <div id="devis-enregistres" className="bg-[#f5f5f5] border border-[#d4d4d4] rounded-2xl p-6 mb-10 shadow-sm scroll-mt-24">
            <h2 className="font-bold text-[#0a0a0a] text-lg mb-3">Reprise de devis enregistrés</h2>
            {quoteNotice?.kind === "draft" ? (
              <p role="status" className="mb-3 text-sm font-medium text-emerald-700">
                {quoteNotice.message}
              </p>
            ) : null}
            {savedDevisDrafts.length === 0 ? (
              <p className="text-sm text-[#171717]">
                Aucun devis sauvegardé en attente de reprise.
              </p>
            ) : (
              <div className="space-y-3">
                {savedDevisDrafts.map((draft) => (
                  <div
                    key={draft.id}
                    className="rounded-xl border border-[#d4d4d4] bg-white p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
                  >
                    <div>
                      <p className="text-sm font-semibold text-[#0a0a0a]">
                        {draft.produit === "decennale" ? "Devis décennale" : "Devis dommage ouvrage"}
                      </p>
                      <p className="text-xs text-[#171717]">
                        Créé le {new Date(draft.createdAt).toLocaleDateString("fr-FR")} · expire le{" "}
                        {new Date(draft.expiresAt).toLocaleDateString("fr-FR")}
                      </p>
                      {(draft.raisonSociale || draft.siret || draft.primeAnnuelle != null) && (
                        <p className="text-xs text-[#171717] mt-1">
                          {draft.raisonSociale ? `${draft.raisonSociale}` : "Dossier sans raison sociale"}
                          {draft.siret ? ` · SIRET ${draft.siret}` : ""}
                          {draft.primeAnnuelle != null
                            ? ` · Prime ${Number(draft.primeAnnuelle).toLocaleString("fr-FR")} €/an`
                            : ""}
                        </p>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Link
                        href={`/devis/resume/${draft.token}`}
                        className="inline-flex items-center justify-center rounded-xl bg-[#2563eb] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#1d4ed8]"
                      >
                        Reprendre
                      </Link>
                      <SupprimerDevisButton
                        ariaLabel={`Supprimer le devis enregistré ${draft.raisonSociale?.trim() || "sans raison sociale"}`}
                        confirmAriaLabel={`Confirmer la suppression du devis enregistré ${draft.raisonSociale?.trim() || "sans raison sociale"}`}
                        cancelAriaLabel={`Annuler la suppression du devis enregistré ${draft.raisonSociale?.trim() || "sans raison sociale"}`}
                        busy={quoteDelete?.key === `draft:${draft.id}` && quoteDelete.busy}
                        locked={quoteDelete?.busy === true}
                        error={quoteDelete?.key === `draft:${draft.id}` ? quoteDelete.error : null}
                        onCancel={() => {
                          if (quoteDelete?.key === `draft:${draft.id}`) setQuoteDelete(null)
                        }}
                        onConfirm={() => {
                          void deleteClientQuote({
                            key: `draft:${draft.id}`,
                            url: `/api/client/devis-drafts/${draft.id}`,
                            kind: "draft",
                            id: draft.id,
                          })
                        }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {activeTab === "documents" && !loading && (
          <div className="bg-[#f5f5f5] border border-[#d4d4d4] rounded-2xl p-6 mb-10 shadow-sm">
            <h2 className="font-bold text-[#0a0a0a] text-lg mb-3">Signature électronique à reprendre</h2>
            {pendingSignatures.length === 0 ? (
              <p className="text-sm text-[#171717]">
                Aucune signature électronique en attente.
              </p>
            ) : (
              <div className="space-y-3">
                {pendingSignatures.map((item) => (
                  <div
                    key={item.signatureRequestId}
                    className="rounded-xl border border-[#d4d4d4] bg-white p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
                  >
                    <div>
                      <p className="text-sm font-semibold text-[#0a0a0a]">
                        {item.signatureFlowLabel ||
                          (item.signatureFlow === "do_quote"
                            ? "Devis dommage ouvrage"
                            : item.signatureFlow === "custom_pdf"
                              ? "Dossier personnalisé"
                              : "Contrat décennale")}
                      </p>
                      <p className="text-xs text-[#171717]">
                        Référence {item.contractNumero} · créé le{" "}
                        {new Date(item.createdAt).toLocaleDateString("fr-FR")}
                      </p>
                    </div>
                    <a
                      href={item.signatureLink}
                      className="inline-flex items-center justify-center rounded-xl bg-[#2563eb] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#1d4ed8]"
                    >
                      Reprendre la signature
                    </a>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Onglet Paiements */}
        {activeTab === "paiements" && (
        <div className="bg-[#f5f5f5] border border-[#d4d4d4] rounded-2xl p-6 mb-10 shadow-sm">
          <h2 className="font-bold text-[#0a0a0a] mb-6 text-lg">Historique des paiements</h2>
          {loading ? (
            <div className="space-y-3">
              <SkeletonDocumentRow />
              <SkeletonDocumentRow />
            </div>
          ) : payments.length === 0 ? (
            <p className="text-[#171717] leading-relaxed">Aucun paiement enregistré.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-[#d4d4d4]">
                    <th className="text-left py-3 font-medium text-[#0a0a0a]">Date</th>
                    <th className="text-left py-3 font-medium text-[#0a0a0a]">Échéance</th>
                    <th className="text-left py-3 font-medium text-[#0a0a0a]">Mode</th>
                    <th className="text-left py-3 font-medium text-[#0a0a0a]">Montant</th>
                    <th className="text-left py-3 font-medium text-[#0a0a0a]">Statut</th>
                  </tr>
                </thead>
                <tbody>
                  {payments.map((p) => {
                    const statusLabel = p.statusLabel
                      || (p.status === "paid"
                        ? "Payé"
                        : p.status === "pending" || p.status === "open" || p.status === "authorized"
                          ? "En attente"
                          : "Échoué")
                    const statusClass = statusLabel === "Payé"
                      ? "bg-emerald-100 text-emerald-800"
                      : statusLabel === "Échoué"
                        ? "bg-red-100 text-red-700"
                        : statusLabel === "Lien expiré"
                          ? "bg-amber-100 text-amber-900"
                          : "bg-blue-100 text-blue-900"
                    return (
                    <tr key={p.id} className="border-b border-[#d4d4d4]/50">
                      <td className="py-3 text-[#171717]">{new Date(p.paidAt || p.createdAt).toLocaleDateString("fr-FR")}</td>
                      <td className="py-3 text-[#171717]">{p.echeanceLabel || "—"}</td>
                      <td className="py-3 text-[#171717]">
                        <div>{p.methodLabel || "—"}</div>
                        {p.virementReference ? (
                          <div className="mt-1 text-xs text-[#666]">Réf. {p.virementReference}</div>
                        ) : null}
                      </td>
                      <td className="py-3 font-medium text-[#0a0a0a]">{p.amount.toLocaleString("fr-FR")} €</td>
                      <td className="py-3">
                        <span className={`px-2 py-1 rounded text-xs ${statusClass}`}>
                          {statusLabel}
                        </span>
                      </td>
                    </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
        )}

        {/* Onglet Documents - liste */}
        {activeTab === "documents" && (
        <>
        <div id="documents-client" className="scroll-mt-24 bg-[#f5f5f5] border border-[#d4d4d4] rounded-2xl p-6 mb-10 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-4 mb-6">
            <h2 className="font-bold text-[#0a0a0a] text-lg">Devis, contrats et attestations</h2>
            {documents.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {(["decennale", "do"] as const).map((assurance) => (
                  <button
                    key={assurance}
                    type="button"
                    disabled={exportingPdf}
                    onClick={async () => {
                      setExportingPdf(true)
                      setExportError(null)
                      try {
                        const res = await fetch(`/api/documents/export-all-pdf?assurance=${assurance}`)
                        if (!res.ok) throw new Error("Impossible de générer l’export PDF.")
                        const blob = await res.blob()
                        const url = URL.createObjectURL(blob)
                        const a = document.createElement("a")
                        a.href = url
                        a.download = `documents-optimum-${assurance}-${new Date().toISOString().slice(0, 10)}.pdf`
                        a.click()
                        URL.revokeObjectURL(url)
                      } catch (error) {
                        setExportError(error instanceof Error ? error.message : "Impossible de générer l’export PDF.")
                      } finally {
                        setExportingPdf(false)
                      }
                    }}
                    className="inline-flex items-center gap-2 bg-[#2563eb] text-white px-4 py-2.5 rounded-xl hover:bg-[#1d4ed8] font-medium text-sm transition-colors disabled:opacity-50"
                  >
                    {exportingPdf
                      ? "Génération..."
                      : assurance === "decennale"
                        ? "Exporter PDF Décennale"
                        : "Exporter PDF DO"}
                  </button>
                ))}
              </div>
            )}
          </div>
          {exportError ? <p className="mb-4 text-sm text-red-700">{exportError}</p> : null}
          {quoteNotice?.kind === "document" ? (
            <p role="status" className="mb-4 text-sm font-medium text-emerald-700">
              {quoteNotice.message}
            </p>
          ) : null}
          {loading ? (
            <div className="space-y-3">
              <SkeletonDocumentRow />
              <SkeletonDocumentRow />
              <SkeletonDocumentRow />
            </div>
          ) : documents.length === 0 ? (
            <p className="text-[#171717] leading-relaxed">
              Aucun document pour le moment. Vos devis, contrats et attestations apparaîtront ici après souscription.
            </p>
          ) : (
            <div className="space-y-3">
              {documents.map((doc) => {
                const href = doc.href || `/espace-client/documents/${doc.id}`
                const externalPdf = Boolean(doc.href)
                const scheduleDownload = isScheduleDownloadHref(href)
                const badge = getDocumentStatusBadge(doc)
                const canDeleteQuote = isClientDeletableQuoteDocument(doc)
                const deleteLabels = clientDocumentDeleteLabels(doc.type, doc.numero)
                const rowClassName = "flex min-w-0 flex-1 items-center justify-between gap-3 rounded-xl text-left transition-all hover:text-[#2563eb]"
                const rowBody = (
                  <>
                    <div className="flex items-center gap-3">
                      <span className="text-2xl">{typeIcons[doc.type] || "📄"}</span>
                      <div>
                        <p className="font-medium text-black">{typeLabels[doc.type] || doc.type}</p>
                        <div className="mt-1 flex flex-wrap items-center gap-2">
                          <p className="text-sm text-[#171717]">{doc.numero}</p>
                          {badge ? (
                            <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-semibold ${badge.className}`}>
                              {badge.label}
                            </span>
                          ) : null}
                        </div>
                        {doc.generated ? (
                          <p className="text-xs text-[#2563eb]">Document généré automatiquement</p>
                        ) : null}
                      </div>
                    </div>
                    <span className="text-[#2563eb] font-medium">{externalPdf ? "Télécharger" : "Voir →"}</span>
                  </>
                )
                return (
                <div
                  key={doc.id}
                  className="flex flex-col gap-3 rounded-xl border border-[#d4d4d4] bg-[#e4e4e4] p-4 sm:flex-row sm:items-center sm:justify-between"
                >
                  {scheduleDownload ? (
                    <DownloadPdfLink
                      href={href}
                      className={rowClassName}
                      onStart={() => setExportError(null)}
                      onError={setExportError}
                    >
                      {rowBody}
                    </DownloadPdfLink>
                  ) : externalPdf ? (
                  <a
                    href={href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={rowClassName}
                  >
                    {rowBody}
                  </a>
                  ) : (
                  <Link
                    href={href}
                    className={rowClassName}
                  >
                    {rowBody}
                  </Link>
                  )}
                  {canDeleteQuote ? (
                    <SupprimerDevisButton
                      idleLabel={deleteLabels.idle}
                      prompt={deleteLabels.prompt}
                      ariaLabel={deleteLabels.aria}
                      confirmAriaLabel={deleteLabels.confirm}
                      cancelAriaLabel={deleteLabels.cancel}
                      busy={quoteDelete?.key === `document:${doc.id}` && quoteDelete.busy}
                      locked={quoteDelete?.busy === true}
                      error={quoteDelete?.key === `document:${doc.id}` ? quoteDelete.error : null}
                      onCancel={() => {
                        if (quoteDelete?.key === `document:${doc.id}`) setQuoteDelete(null)
                      }}
                      onConfirm={() => {
                        void deleteClientQuote({
                          key: `document:${doc.id}`,
                          url: `/api/documents/${doc.id}`,
                          kind: "document",
                          id: doc.id,
                          documentType: doc.type,
                        })
                      }}
                    />
                  ) : null}
                </div>
                )
              })}
            </div>
          )}
        </div>

        <div className="space-y-4">
          <h2 className="font-bold text-[#0a0a0a] mb-2 text-lg">Nouveaux devis</h2>
          <p className="text-sm text-[#171717]">
            Lancez un nouveau parcours en conservant vos informations de compte.
          </p>
          {topAutonomyAction && (
            <div className="rounded-xl border border-[#7dd3fc] bg-[#f0f9ff] p-4">
              <p className="text-sm font-semibold text-[#0c4a6e] mb-1">Parcours en cours détecté</p>
              <p className="text-xs text-[#155e75] mb-3">
                Reprenez d&apos;abord votre étape bloquante pour finaliser votre dossier actuel.
              </p>
              {topAutonomyAction.href.startsWith("#") ? (
                <a
                  href={topAutonomyAction.href}
                  className="inline-flex items-center justify-center rounded-xl bg-[#0284c7] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#0369a1]"
                >
                  Continuer mon parcours
                </a>
              ) : (
                <Link
                  href={topAutonomyAction.href}
                  className="inline-flex items-center justify-center rounded-xl bg-[#0284c7] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#0369a1]"
                >
                  Continuer mon parcours
                </Link>
              )}
            </div>
          )}
          <div className="flex flex-wrap gap-4">
            <Link
              href="/devis?from=espace-client"
              className="inline-block bg-[#2563eb] text-white px-8 py-4 rounded-2xl hover:bg-[#1d4ed8] transition-all font-semibold shadow-lg shadow-[#2563eb]/20"
            >
              Nouveau devis décennale
            </Link>
            <Link
              href="/devis-dommage-ouvrage"
              className="inline-block border-2 border-[#2563eb] text-[#2563eb] px-8 py-4 rounded-2xl hover:bg-[#eff6ff] transition-all font-semibold"
            >
              Devis dommage ouvrage
            </Link>
          </div>
        </div>
        </>
        )}
      </div>

      <InstallPrompt />

        {loadError ? (
          <div className="mb-6 rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
            {loadError}
          </div>
        ) : null}
    </main>
  )
}
