"use client"

import { useState, useEffect, useCallback, useRef } from "react"
import Link from "next/link"
import {
  QUALITES_MAITRE_OUVRAGE,
  TYPES_OUVRAGE,
  GARANTIES_LABELS,
  TYPES_CONTRAT,
  type DevisDommageOuvrageData,
  type QualiteMaitreOuvrage,
  type TypeOuvrage,
  type GarantieSouhaitee,
  type TypeContrat,
} from "@/lib/dommage-ouvrage-types"
import {
  calculerTarifDommageOuvrage,
  LIBELLE_TAUX_RCMO,
  LIBELLE_TAUX_TRC,
} from "@/lib/tarification-dommage-ouvrage"
import { estClosEtCouvert, lotsParDefaut, normaliserLotsCouverts } from "@/lib/do-options-lots"
import { DoLotsCouvertsPicker } from "@/components/DoLotsCouvertsPicker"
import { AssistantQuestionnaire } from "@/components/devis/AssistantQuestionnaire"
import { IncidentNotice } from "@/components/IncidentNotice"
import { reportClientIncident, type ClientIncident } from "@/lib/client-incident"
import { buildDoSouscriptionInsurancePayload } from "@/lib/build-do-souscription-payload"
import { STORAGE_KEYS } from "@/lib/types"
import { DevoirConseil } from "@/components/DevoirConseil"
import { ClientSpaceCreationPanel } from "@/components/ClientSpaceCreationPanel"
import { AdresseAutocomplete } from "@/components/AdresseAutocomplete"
import { inputFieldBg, inputTextDark } from "@/lib/form-input-styles"
import { useClientSireneAutofill } from "@/lib/client-sirene"
import { readResponseJson } from "@/lib/read-response-json"
import { doProjectHref } from "@/lib/do-project"
import { isDoQuoteStep } from "@/lib/do-quote-funnel"
import {
  COOKIE_PREFERENCES_CHANGED,
  COOKIE_PREFERENCES_KEY,
  finishDoQuoteJourney,
  getDoQuoteJourney,
  trackDoQuoteStep,
} from "@/lib/do-quote-funnel-browser"
import {
  hasConversionTrackingContext,
  readConversionTrackingContext,
  type ConversionTrackingContext,
} from "@/lib/conversion-tracking"

const STEPS = [
  { id: 1, label: "Souscripteur" },
  { id: 2, label: "Opération" },
  { id: 3, label: "Ouvrage & coûts" },
  { id: 4, label: "Terrain & technique" },
  { id: 5, label: "Garanties & réalisateurs" },
]

const inputClass = `w-full rounded-xl px-4 py-3.5 font-semibold ${inputFieldBg} ${inputTextDark}`
const labelClass = "block mb-2 font-semibold text-black"
const sectionClass = "p-6 bg-[#f5f5f5] rounded-2xl border border-[#d4d4d4] shadow-sm"

const initialData: Partial<DevisDommageOuvrageData> = {
  qualiteMaitreOuvrage: "particulier_habitation",
  maitreOuvrageEstSouscripteur: true,
  typeOuvrage: "maison_individuelle",
  destinationConstruction: "location",
  operationClosCouvert: false,
  lotsCouverts: lotsParDefaut(false),
  habitationPrincipaleSecondaire: true,
  nbBatiments: 1,
  nbEtages: 0,
  nbSousSols: 0,
  garages: false,
  caves: false,
  piscines: false,
  photovoltaiques: false,
  coutTvaIncluse: true,
  etudeBetonArme: false,
  techniqueCourante: true,
  produitsAvisTechnique: false,
  vitragesAgrafesColles: false,
  distanceMerMoins300m: false,
  solRemblaiRecent: false,
  solRemblaisInstables: false,
  solArgileGonflante: false,
  solTourbeVaseArgile: false,
  solGaleriesMinesDecharges: false,
  altitudeSup1000m: false,
  merMoins500m: false,
  terrainEnPente: false,
  maitriseOeuvreMissionComplete: true,
  controleTechnique: true,
  etudeSol: true,
  typeContrat: "contractant_general",
  garanties: ["do"],
  dommagesBiensEquipement: false,
  dommagesExistants: false,
  reprisePasse: false,
  travauxNeufsAvecExistants: false,
}

const STORAGE_KEY = "optimum-devis-do-brouillon"

const QUALITES_PROFESSIONNELLES: QualiteMaitreOuvrage[] = ["promoteur", "mandataire"]

function isBlank(value?: string | null): boolean {
  return !value?.trim()
}

function isValidEmail(value?: string | null): boolean {
  const email = value?.trim() || ""
  return email.includes("@") && email.includes(".")
}

function getStepValidationError(
  step: number,
  data: Partial<DevisDommageOuvrageData>,
  coutTotal: number
): string | null {
  switch (step) {
    case 1:
      if (isBlank(data.raisonSociale)) return "Renseignez le nom ou la raison sociale du maître d'ouvrage."
      if (isBlank(data.adresse)) return "Renseignez l'adresse du maître d'ouvrage."
      if (isBlank(data.codePostal)) return "Renseignez le code postal du maître d'ouvrage."
      if (isBlank(data.ville)) return "Renseignez la ville du maître d'ouvrage."
      if (isBlank(data.telephone)) return "Renseignez un téléphone de contact."
      if (!isValidEmail(data.email)) return "Renseignez une adresse email valide."
      return null
    case 2:
      if (isBlank(data.adresseConstruction)) return "Renseignez l'adresse précise du chantier."
      if (isBlank(data.codePostalConstruction)) return "Renseignez le code postal du chantier."
      if (isBlank(data.villeConstruction)) return "Renseignez la ville du chantier."
      if ((Number(data.surfaceConstruction) || 0) <= 0) return "Renseignez la surface de la construction."
      return null
    case 3:
      if (!data.typeOuvrage) return "Sélectionnez le type d'ouvrage."
      if ((Number(data.superficieOuvrage) || 0) <= 0) return "Renseignez la superficie de l'ouvrage."
      if (normaliserLotsCouverts(data.lotsCouverts).length === 0) return "Choisissez au moins un lot couvert."
      if (coutTotal <= 0) return "Renseignez le coût prévisionnel de la construction pour obtenir un devis exploitable."
      return null
    case 5:
      if (((data.garanties as GarantieSouhaitee[] | undefined) ?? []).length === 0) {
        return "Sélectionnez au moins une garantie souhaitée."
      }
      return null
    default:
      return null
  }
}

function getFirstStepValidationError(
  data: Partial<DevisDommageOuvrageData>,
  coutTotal: number
): { step: number; error: string } | null {
  for (const step of STEPS) {
    const error = getStepValidationError(step.id, data, coutTotal)
    if (error) {
      return { step: step.id, error }
    }
  }
  return null
}

export function FormulaireDevisDommageOuvrage({ newProjectContact }: {
  newProjectContact?: Partial<DevisDommageOuvrageData>
}) {
  const isNewProject = newProjectContact !== undefined
  const [step, setStep] = useState(1)
  const [data, setData] = useState<Partial<DevisDommageOuvrageData>>(() => isNewProject
    ? { ...initialData, typeOuvrage: undefined, destinationConstruction: undefined, ...newProjectContact }
    : initialData)
  const [submitted, setSubmitted] = useState(false)
  const [projectId, setProjectId] = useState<string | null>(null)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [incident, setIncident] = useState<ClientIncident | null>(null)
  const [sending, setSending] = useState(false)
  const inFlight = useRef(false)
  const submissionKey = useRef<string | null>(null)
  const [devoirConseilAccepte, setDevoirConseilAccepte] = useState(false)
  const sirene = useClientSireneAutofill(data.siret || "", (result, source) => {
    const preferIncoming = (current: string | undefined, incoming: string) =>
      source === "retry" ? incoming || current : current || incoming
    setData((current) => ({
      ...current,
      raisonSociale: preferIncoming(current.raisonSociale, result.raisonSociale),
      adresse: preferIncoming(current.adresse, result.adresse),
      codePostal: preferIncoming(current.codePostal, result.codePostal),
      ville: preferIncoming(current.ville, result.ville),
    }))
  })
  const [eligibleOnlineDo, setEligibleOnlineDo] = useState(false)
  const [trackingContext, setTrackingContext] = useState<ConversionTrackingContext | null>(null)
  const [draftReady, setDraftReady] = useState(false)
  const lastMeasuredStep = useRef<{ id: string; step: number } | null>(null)

  useEffect(() => {
    if (typeof window === "undefined") return
    try {
      const saved = isNewProject ? null : localStorage.getItem(STORAGE_KEY)
      if (saved) {
        const parsed = JSON.parse(saved) as {
          data?: Partial<DevisDommageOuvrageData>
          step?: number
          tracking?: ConversionTrackingContext
        }
        if (parsed.data) setData((d) => ({ ...d, ...parsed.data }))
        if (typeof parsed.step === "number" && parsed.step >= 1 && parsed.step <= 5) setStep(parsed.step)
        if (parsed.tracking && typeof parsed.tracking === "object") {
          setTrackingContext(parsed.tracking)
        }
      }
    } catch {
      /* ignore */
    }

    const urlParams = new URLSearchParams(window.location.search)
    const tracking = readConversionTrackingContext(urlParams, document.referrer)
    if (hasConversionTrackingContext(tracking)) {
      setTrackingContext(tracking)
    }
    setDraftReady(true)
  }, [isNewProject])

  useEffect(() => {
    if (!draftReady || isNewProject || submitted || !isDoQuoteStep(step)) return
    const measure = () => {
      const journey = getDoQuoteJourney()
      if (!journey) return
      const last = lastMeasuredStep.current
      if (last?.id === journey.id && last.step >= step) return
      const pending = { id: journey.id, step }
      lastMeasuredStep.current = pending
      void trackDoQuoteStep(journey, step).then((ok) => {
        if (!ok && lastMeasuredStep.current === pending) lastMeasuredStep.current = last
      })
    }
    const onStorage = (event: StorageEvent) => {
      if (event.key === COOKIE_PREFERENCES_KEY) measure()
    }
    measure()
    window.addEventListener(COOKIE_PREFERENCES_CHANGED, measure)
    window.addEventListener("storage", onStorage)
    return () => {
      window.removeEventListener(COOKIE_PREFERENCES_CHANGED, measure)
      window.removeEventListener("storage", onStorage)
    }
  }, [draftReady, isNewProject, step, submitted])

  const saveBrouillon = useCallback((
    d: Partial<DevisDommageOuvrageData>,
    s?: number,
    tracking?: ConversionTrackingContext | null
  ) => {
    if (typeof window === "undefined") return
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          data: d,
          step: s,
          ...(hasConversionTrackingContext(tracking) ? { tracking } : {}),
        })
      )
    } catch {
      /* ignore */
    }
  }, [])

  useEffect(() => {
    if (!draftReady || submitted || isNewProject) return
    saveBrouillon(data, step, trackingContext)
  }, [draftReady, data, step, submitted, saveBrouillon, trackingContext, isNewProject])

  const update = (key: keyof DevisDommageOuvrageData, value: unknown) => {
    setData((d) => ({ ...d, [key]: value }))
  }

  const toggleGarantie = (g: GarantieSouhaitee) => {
    const current = (data.garanties || []) as GarantieSouhaitee[]
    const next = current.includes(g) ? current.filter((x) => x !== g) : [...current, g]
    update("garanties", next)
  }

  const coutTotal =
    (Number(data.coutTravauxVrd) || 0) +
    (Number(data.coutMateriauxMaitreOuvrage) || 0) +
    (Number(data.coutControleTechnique) || 0) +
    (Number(data.coutEtudeSol) || 0) +
    (Number(data.coutMaitriseOeuvre) || 0)

  const goToNextStep = () => {
    const validationError = getStepValidationError(step, data, coutTotal)
    if (validationError) {
      setSubmitError(validationError)
      return
    }
    setSubmitError(null)
    setStep((s) => Math.min(STEPS.length, s + 1))
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (inFlight.current) return
    const stepError = getFirstStepValidationError(data, coutTotal)
    if (stepError) {
      setStep(stepError.step)
      setSubmitError(stepError.error)
      return
    }
    if (!devoirConseilAccepte) {
      setSubmitError("Veuillez accepter le devoir de conseil avant d'envoyer votre demande.")
      return
    }
    setSubmitError(null)
    setIncident(null)
    inFlight.current = true
    setSending(true)
    try {
      await fetch("/api/devoir-conseil/log", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          page: "formulaire_do",
          produit: "dommage-ouvrage",
          email: data.email,
          sourcePage: "formulaire_do",
          sourcePath: "/devis-dommage-ouvrage",
          needsSummary:
            "Besoin DO pour opération déclarée (coût travaux, garanties souhaitées, caractéristiques chantier).",
          recommendedProduct: "dommage-ouvrage",
          suitabilityScore: 0.92,
          context: {
            parcours: "devis_do",
            finalite: "devis",
            requirementSummary:
              "Demande de devis dommages-ouvrage pour opération déclarée (coût, garanties, chantier).",
            recommendationSummary:
              "Proposition dommage-ouvrage soumise à étude et conformité des pièces techniques.",
            adequacyConfirmed: true,
          },
        }),
      })
    } catch {
      /* non bloquant */
    }
    let responseStatus: number | undefined
    try {
      if (isNewProject && !submissionKey.current) submissionKey.current = crypto.randomUUID()
      const quoteJourney = isNewProject ? null : getDoQuoteJourney()
      const res = await fetch("/api/devis-dommage-ouvrage", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: data.email,
          data,
          coutTotal,
          ...(submissionKey.current ? { submissionKey: submissionKey.current } : {}),
          ...(hasConversionTrackingContext(trackingContext) ? { tracking: trackingContext } : {}),
          ...(quoteJourney ? { quoteJourney } : {}),
        }),
      })
      responseStatus = res.status
      if (res.status === 400 || res.status === 422) {
        setSubmitError("Vérifiez votre adresse e-mail et les informations du formulaire avant de renvoyer votre demande.")
        return
      }
      if (!res.ok) throw new Error("Envoi non confirmé")
      const json = await readResponseJson<{ ok?: boolean; estimationEmail?: string; projectId?: string }>(res)
      if (json?.ok !== true || (isNewProject && !json.projectId)) throw new Error("Envoi non confirmé")
      const doPayload = buildDoSouscriptionInsurancePayload(data as DevisDommageOuvrageData, coutTotal)
      setEligibleOnlineDo(!!doPayload)
      setProjectId(json.projectId ?? null)
      setSubmitted(true)
      if (!isNewProject) finishDoQuoteJourney()
      if (json.estimationEmail === "unavailable") setIncident(reportClientIncident("estimation-do"))
      try {
        if (!isNewProject) {
          localStorage.removeItem(STORAGE_KEY)
          if (doPayload) {
            sessionStorage.setItem(STORAGE_KEYS.doSouscription, JSON.stringify(doPayload))
          } else {
            sessionStorage.removeItem(STORAGE_KEYS.doSouscription)
          }
        }
      } catch {
        // La demande est déjà enregistrée. Un refus de stockage ne doit pas faire croire à un échec d’envoi.
      }
    } catch {
      setIncident(reportClientIncident("envoi-devis-do", responseStatus))
    } finally {
      inFlight.current = false
      setSending(false)
    }
  }

  const tarifEstime = coutTotal > 0 ? calculerTarifDommageOuvrage(coutTotal, { garanties: (data.garanties as GarantieSouhaitee[]) ?? [] }) : null

  if (submitted) {
    return (
      <div className={sectionClass}>
        <h2 className="text-xl font-bold text-black mb-4">Demande envoyée</h2>
        <p className="text-black mb-4">
          {eligibleOnlineDo
            ? "Votre demande est enregistrée. Prochaine étape : finaliser la souscription en ligne avec cette adresse email, signer le devis, puis régler par un virement unique Mollie une fois le dossier accepté. Le montant ci-dessous est celui du virement."
            : "Votre demande de devis dommage ouvrage a bien été enregistrée. Notre équipe vous transmettra le prix définitif sous 24 h après étude de votre dossier."}
        </p>
        {incident && <div className="mb-4"><IncidentNotice incident={incident} nonBlocking /></div>}
        <div className="bg-[#dbeafe] border border-[#E8D5CF] rounded-xl p-4 mb-6">
          <p className="font-semibold text-black mb-2">Prochaines étapes :</p>
          <ol className="text-black text-sm space-y-1 list-decimal list-inside">
            {eligibleOnlineDo ? (
              <>
                <li>{isNewProject ? "Votre nouveau dossier est disponible dans votre espace client" : "Votre espace client s'ouvre automatiquement avec cette adresse"}</li>
                <li>Valider la souscription, puis signer le devis avant le virement unique Mollie</li>
                <li>L&apos;attestation est délivrée après réception des fonds</li>
              </>
            ) : (
              <>
                <li>Le devis sera ajouté manuellement à votre espace client</li>
                <li>Signature électronique du contrat</li>
                <li>Validation et paiement par virement bancaire (Mollie)</li>
              </>
            )}
          </ol>
          {!eligibleOnlineDo ? (
            <p className="text-sm text-black mt-3">
              La souscription en ligne nécessite des coordonnées complètes et un coût de travaux renseigné. Le{" "}
              <strong>SIRET est requis pour les sociétés / promoteurs / mandataires</strong>, mais reste optionnel pour
              un particulier maître d&apos;ouvrage sans société. Sinon, notre équipe vous recontacte sous 24 h.
            </p>
          ) : null}
        </div>
        {eligibleOnlineDo ? (
          <div className="mb-6">
            <Link
              href={projectId ? doProjectHref("/souscription-dommage-ouvrage", projectId) : "/souscription-dommage-ouvrage"}
              className="inline-flex items-center justify-center w-full sm:w-auto px-6 py-3.5 rounded-xl bg-[#2563eb] text-white font-semibold hover:bg-[#1d4ed8] transition"
            >
              Finaliser la souscription en ligne
            </Link>
          </div>
        ) : null}
        {projectId ? (
          <Link href="/espace-client#dossiers-do" className="mb-6 inline-flex font-medium text-[#2563eb] hover:underline">
            Retrouver mon dossier et déposer les pièces
          </Link>
        ) : data.email ? (
          <ClientSpaceCreationPanel
            email={data.email}
            raisonSociale={data.raisonSociale}
            siret={data.siret}
            telephone={data.telephone}
            adresse={data.adresse}
            codePostal={data.codePostal}
            ville={data.ville}
            redirectTo={eligibleOnlineDo ? "/souscription-dommage-ouvrage" : "/espace-client"}
            intro={
              eligibleOnlineDo
                ? "Le compte est créé automatiquement avec cette adresse. Le mot de passe arrive par email, puis la souscription continue."
                : "Le compte est créé automatiquement avec cette adresse. Le mot de passe arrive par email, pour déposer les pièces."
            }
          />
        ) : null}
        <p className="text-sm text-black mb-2">
          Coût prévisionnel déclaré : <strong>{coutTotal.toLocaleString("fr-FR")} €</strong>
        </p>
        {tarifEstime && (
          <p className="text-sm text-black mb-4">
            Virement unique : <strong>{tarifEstime.primeAnnuelle.toLocaleString("fr-FR")} €</strong>
            {(tarifEstime.remiseWeb ?? 0) > 0 && (
              <> (remise web 5 % : -{tarifEstime.remiseWeb!.toLocaleString("fr-FR")} €)</>
            )}
            {(tarifEstime.supplementTrc ?? 0) > 0 && (
              <>{(tarifEstime.remiseWeb ?? 0) > 0 ? ", " : " "}(dont TRC +{LIBELLE_TAUX_TRC} : +{tarifEstime.supplementTrc!.toLocaleString("fr-FR")} €)</>
            )}
            {(tarifEstime.supplementRcmo ?? 0) > 0 && (
              <>{(tarifEstime.remiseWeb ?? 0) > 0 || (tarifEstime.supplementTrc ?? 0) > 0 ? ", " : " "}(dont RCMO +{LIBELLE_TAUX_RCMO} : +{tarifEstime.supplementRcmo!.toLocaleString("fr-FR")} €)</>
            )}
          </p>
        )}
        <div className="flex gap-4">
          <Link href="/" className="text-[#2563eb] font-medium hover:underline">
            Retour à l&apos;accueil
          </Link>
          <Link href="/devis" className="text-[#2563eb] font-medium hover:underline">
            Devis décennale BTP
          </Link>
        </div>
      </div>
    )
  }

  return (
    <>
    <AssistantQuestionnaire
      product="do"
      initial={{
        qualiteMaitreOuvrage: data.qualiteMaitreOuvrage || "",
        typeOuvrage: data.typeOuvrage || "",
        surfaceConstruction: String(data.surfaceConstruction ?? ""),
        superficieOuvrage: String(data.superficieOuvrage ?? ""),
        coutTravauxVrd: String(data.coutTravauxVrd ?? ""),
      }}
      onApply={(answers) => {
        const qualite = QUALITES_MAITRE_OUVRAGE.find(({ value }) => value === answers.qualiteMaitreOuvrage)?.value
        const type = TYPES_OUVRAGE.find(({ value }) => value === answers.typeOuvrage)?.value
        setData((current) => ({
          ...current,
          ...(qualite ? { qualiteMaitreOuvrage: qualite } : {}),
          ...(type ? { typeOuvrage: type } : {}),
          ...(typeof answers.surfaceConstruction === "string" ? { surfaceConstruction: Number(answers.surfaceConstruction) } : {}),
          ...(typeof answers.superficieOuvrage === "string" ? { superficieOuvrage: Number(answers.superficieOuvrage) } : {}),
          ...(typeof answers.coutTravauxVrd === "string" ? { coutTravauxVrd: Number(answers.coutTravauxVrd) } : {}),
        }))
      }}
    />
    <form onSubmit={handleSubmit} className="space-y-8 text-black">
      {/* Stepper + progression */}
      <div className="space-y-3">
        <p className="text-sm font-semibold text-[#171717]" aria-live="polite">
          Étape {step} sur {STEPS.length}
        </p>
        <p className="text-xs text-[#171717]">
          Brouillon auto-sauvegardé sur cet appareil pendant la saisie.
        </p>
        <div className="flex gap-2 overflow-x-auto pb-2" role="tablist" aria-label="Étapes du formulaire">
          {STEPS.map((s) => (
            <button
              key={s.id}
              type="button"
              role="tab"
              aria-selected={step === s.id}
              aria-label={`Étape ${s.id}: ${s.label}`}
              onClick={() => {
                if (s.id <= step) {
                  setSubmitError(null)
                  setStep(s.id)
                  return
                }
                goToNextStep()
              }}
              className={`shrink-0 px-4 py-2 rounded-xl text-sm font-medium transition ${
                step === s.id ? "bg-[#2563eb] text-white" : "bg-[#e4e4e4] border border-[#d4d4d4] text-black font-medium hover:border-[#2563eb]/50"
              }`}
            >
              {s.id}. {s.label}
            </button>
          ))}
        </div>
        <div className="h-1.5 bg-[#e4e4e4] rounded-full overflow-hidden" role="progressbar" aria-valuenow={step} aria-valuemin={1} aria-valuemax={STEPS.length} aria-label="Progression">
          <div className="h-full bg-[#2563eb] rounded-full transition-all duration-300" style={{ width: `${(step / STEPS.length) * 100}%` }} />
        </div>
      </div>

      {/* Step 1: Souscripteur */}
      {step === 1 && (
        <div className="space-y-6">
          <div className={sectionClass}>
            <h3 className="font-semibold text-black mb-4">1. Présentation du souscripteur</h3>
            <div className="space-y-4">
              <div>
                <label htmlFor="do-qualite" className={labelClass}>Qualité du maître d&apos;ouvrage *</label>
                <select
                  id="do-qualite"
                  value={data.qualiteMaitreOuvrage || ""}
                  onChange={(e) => update("qualiteMaitreOuvrage", e.target.value as QualiteMaitreOuvrage)}
                  className={inputClass}
                  required
                >
                  {QUALITES_MAITRE_OUVRAGE.map((q) => (
                    <option key={q.value} value={q.value}>
                      {q.label}
                    </option>
                  ))}
                </select>
              </div>
              {QUALITES_PROFESSIONNELLES.includes(data.qualiteMaitreOuvrage as QualiteMaitreOuvrage) && (
                <div>
                  <label className={labelClass}>Numéro SIRET</label>
                  <div className="flex gap-3">
                    <input
                      type="text"
                      value={data.siret || ""}
                      onChange={(e) => update("siret", e.target.value.replace(/\D/g, "").slice(0, 14))}
                      placeholder="12345678900012"
                      maxLength={14}
                      className={`flex-1 ${inputClass} font-mono`}
                    />
                    <button
                      type="button"
                      onClick={() => sirene.retry()}
                      disabled={(data.siret || "").replace(/\s/g, "").length !== 14 || sirene.loading}
                      className="bg-[#2563eb] text-white px-5 py-3.5 rounded-xl hover:bg-[#1d4ed8] disabled:bg-[#d4d4d4] font-semibold shrink-0 transition-all"
                    >
                      {sirene.loading ? "..." : "Remplir"}
                    </button>
                  </div>
                  <p className="text-xs text-[#171717] mt-1">
                    Les 14 chiffres remplissent automatiquement la raison sociale et l&apos;adresse.
                  </p>
                  {sirene.error && (
                    <p className="mt-2 text-sm text-red-600 font-medium">{sirene.error}</p>
                  )}
                  <AdresseAutocomplete
                    show={!!sirene.error}
                    onPick={(a) => {
                      update("adresse", a.adresse)
                      update("codePostal", a.codePostal)
                      update("ville", a.ville)
                      sirene.setError(null)
                    }}
                  />
                </div>
              )}
              <div>
                <label className={labelClass}>Nom ou raison sociale du maître d&apos;ouvrage *</label>
                <input
                  type="text"
                  value={data.raisonSociale || ""}
                  onChange={(e) => update("raisonSociale", e.target.value)}
                  required
                  className={inputClass}
                  placeholder="Ex: SCI Dupont"
                />
              </div>
              <div>
                <label className={labelClass}>Adresse *</label>
                <input
                  type="text"
                  value={data.adresse || ""}
                  onChange={(e) => update("adresse", e.target.value)}
                  required
                  className={inputClass}
                />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className={labelClass}>Code postal *</label>
                  <input
                    type="text"
                    value={data.codePostal || ""}
                    onChange={(e) => update("codePostal", e.target.value)}
                    required
                    maxLength={5}
                    className={inputClass}
                  />
                </div>
                <div>
                  <label className={labelClass}>Ville *</label>
                  <input
                    type="text"
                    value={data.ville || ""}
                    onChange={(e) => update("ville", e.target.value)}
                    required
                    className={inputClass}
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className={labelClass}>Téléphone *</label>
                  <input
                    type="tel"
                    value={data.telephone || ""}
                    onChange={(e) => update("telephone", e.target.value)}
                    required
                    className={inputClass}
                  />
                </div>
                <div>
                  <label htmlFor="do-email" className={labelClass}>Email *</label>
                  <input
                    id="do-email"
                    type="email"
                    value={data.email || ""}
                    onChange={(e) => update("email", e.target.value)}
                    readOnly={isNewProject}
                    required
                    className={inputClass}
                  />
                </div>
              </div>
              {(data.qualiteMaitreOuvrage as QualiteMaitreOuvrage) === "autre" && (
                <div>
                  <label className={labelClass}>Précisez la qualité</label>
                  <input
                    type="text"
                    value={data.qualiteAutre || ""}
                    onChange={(e) => update("qualiteAutre", e.target.value)}
                    className={inputClass}
                  />
                </div>
              )}
              <div className="flex items-center gap-3">
                <input
                  type="checkbox"
                  id="moSouscripteur"
                  checked={data.maitreOuvrageEstSouscripteur ?? true}
                  onChange={(e) => update("maitreOuvrageEstSouscripteur", e.target.checked)}
                  className="w-5 h-5 rounded border-[#d4d4d4] text-[#2563eb]"
                />
                <label htmlFor="moSouscripteur" className="text-black font-semibold cursor-pointer">
                  Le maître d&apos;ouvrage est le souscripteur
                </label>
              </div>
              {!data.maitreOuvrageEstSouscripteur && (
                <div>
                  <label className={labelClass}>Coordonnées du proposant</label>
                  <textarea
                    value={data.proposantCoordonnees || ""}
                    onChange={(e) => update("proposantCoordonnees", e.target.value)}
                    className={inputClass}
                    rows={3}
                  />
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Step 2: Opération */}
      {step === 2 && (
        <div className="space-y-6">
          <div className={sectionClass}>
            <h3 className="font-semibold text-black mb-4">2. Caractéristiques de l&apos;opération</h3>
            <div className="space-y-4">
              <div>
                <label htmlFor="do-adresse-construction" className={labelClass}>Adresse précise de construction *</label>
                <input
                  id="do-adresse-construction"
                  type="text"
                  value={data.adresseConstruction || ""}
                  onChange={(e) => update("adresseConstruction", e.target.value)}
                  required
                  className={inputClass}
                />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className={labelClass}>Code postal *</label>
                  <input
                    type="text"
                    value={data.codePostalConstruction || ""}
                    onChange={(e) => update("codePostalConstruction", e.target.value)}
                    required
                    maxLength={5}
                    className={inputClass}
                  />
                </div>
                <div>
                  <label className={labelClass}>Ville *</label>
                  <input
                    type="text"
                    value={data.villeConstruction || ""}
                    onChange={(e) => update("villeConstruction", e.target.value)}
                    required
                    className={inputClass}
                  />
                </div>
              </div>
              <div>
                <label className={labelClass}>N° permis de construire</label>
                <input
                  type="text"
                  value={data.permisConstruireNumero || ""}
                  onChange={(e) => update("permisConstruireNumero", e.target.value)}
                  className={inputClass}
                />
              </div>
              <div className="grid grid-cols-3 gap-4">
                <div>
                  <label className={labelClass}>Date DROC prévue</label>
                  <input
                    type="date"
                    value={data.dateDroc || ""}
                    onChange={(e) => update("dateDroc", e.target.value)}
                    className={inputClass}
                  />
                </div>
                <div>
                  <label className={labelClass}>Début travaux</label>
                  <input
                    type="date"
                    value={data.dateDebutTravaux || ""}
                    onChange={(e) => update("dateDebutTravaux", e.target.value)}
                    className={inputClass}
                  />
                </div>
                <div>
                  <label className={labelClass}>Achèvement travaux</label>
                  <input
                    type="date"
                    value={data.dateAchevementTravaux || ""}
                    onChange={(e) => update("dateAchevementTravaux", e.target.value)}
                    className={inputClass}
                  />
                </div>
              </div>
              <div>
                <label className={labelClass}>Surface de la construction (m²) *</label>
                <input
                  type="number"
                  value={data.surfaceConstruction ?? ""}
                  onChange={(e) => update("surfaceConstruction", e.target.value ? Number(e.target.value) : 0)}
                  required
                  min={1}
                  className={inputClass}
                />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Step 3: Ouvrage & coûts */}
      {step === 3 && (
        <div className="space-y-6">
          <div className={sectionClass}>
            <h3 className="font-semibold text-black mb-4">3. Type d&apos;ouvrage</h3>
            <div className="space-y-4">
              <div>
                <label htmlFor="do-type-ouvrage" className={labelClass}>Type d&apos;ouvrage *</label>
                <select
                  id="do-type-ouvrage"
                  value={data.typeOuvrage || ""}
                  onChange={(e) => update("typeOuvrage", e.target.value as TypeOuvrage)}
                  className={inputClass}
                  required
                >
                  {isNewProject && <option value="" disabled>Sélectionnez le type d’ouvrage</option>}
                  {TYPES_OUVRAGE.map((t) => (
                    <option key={t.value} value={t.value}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className={labelClass}>Superficie (m²) *</label>
                <input
                  type="number"
                  value={data.superficieOuvrage ?? ""}
                  onChange={(e) => update("superficieOuvrage", e.target.value ? Number(e.target.value) : 0)}
                  required
                  min={1}
                  className={inputClass}
                />
              </div>
              {["immeuble_logements", "immeuble_logements_commerces"].includes(data.typeOuvrage || "") && (
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className={labelClass}>Nombre de logements</label>
                    <input
                      type="number"
                      value={data.nbLogements ?? ""}
                      onChange={(e) => update("nbLogements", e.target.value ? Number(e.target.value) : undefined)}
                      min={0}
                      className={inputClass}
                    />
                  </div>
                  {(data.typeOuvrage as TypeOuvrage) === "immeuble_logements_commerces" && (
                    <div>
                      <label className={labelClass}>Surface commerces (m²)</label>
                      <input
                        type="number"
                        value={data.superficieCommerces ?? ""}
                        onChange={(e) => update("superficieCommerces", e.target.value ? Number(e.target.value) : undefined)}
                        min={0}
                        className={inputClass}
                      />
                    </div>
                  )}
                </div>
              )}
              <div>
                <label className={labelClass}>Destination de la construction</label>
                <div className="flex gap-6 mt-2">
                  {(["location", "vente", "exploitation_directe"] as const).map((d) => (
                    <label key={d} className="flex items-center gap-2 cursor-pointer text-black font-semibold">
                      <input
                        type="radio"
                        name="destination"
                        checked={data.destinationConstruction === d}
                        onChange={() => update("destinationConstruction", d)}
                        className="text-[#2563eb]"
                      />
                      <span className="text-black capitalize">{d === "exploitation_directe" ? "Exploitation directe" : d}</span>
                    </label>
                  ))}
                </div>
              </div>
              <div className="flex flex-wrap gap-4">
                <label className="flex items-center gap-2 cursor-pointer text-black font-semibold">
                  <input
                    type="checkbox"
                    checked={data.operationClosCouvert ?? false}
                    onChange={(e) => {
                      const checked = e.target.checked
                      setData((current) => ({
                        ...current,
                        operationClosCouvert: checked,
                        lotsCouverts: lotsParDefaut(checked),
                      }))
                    }}
                    className="w-5 h-5 rounded text-[#2563eb]"
                  />
                  <span>Opération clos et couvert</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer text-black font-semibold">
                  <input
                    type="checkbox"
                    checked={data.habitationPrincipaleSecondaire ?? true}
                    onChange={(e) => update("habitationPrincipaleSecondaire", e.target.checked)}
                    className="w-5 h-5 rounded text-[#2563eb]"
                  />
                  <span>Habitation principale ou secondaire</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer text-black font-semibold">
                  <input
                    type="checkbox"
                    checked={data.piscines ?? false}
                    onChange={(e) => update("piscines", e.target.checked)}
                    className="w-5 h-5 rounded text-[#2563eb]"
                  />
                  <span>Piscine(s)</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer text-black font-semibold">
                  <input
                    type="checkbox"
                    checked={data.photovoltaiques ?? false}
                    onChange={(e) => update("photovoltaiques", e.target.checked)}
                    className="w-5 h-5 rounded text-[#2563eb]"
                  />
                  <span>Photovoltaïques</span>
                </label>
              </div>
              <DoLotsCouvertsPicker
                lots={normaliserLotsCouverts(data.lotsCouverts)}
                onChange={(lots) =>
                  setData((current) => ({
                    ...current,
                    lotsCouverts: lots,
                    operationClosCouvert: estClosEtCouvert(lots),
                  }))
                }
              />
              <div className="grid grid-cols-4 gap-4">
                <div>
                  <label className={labelClass}>Bâtiments</label>
                  <input
                    type="number"
                    value={data.nbBatiments ?? 1}
                    onChange={(e) => update("nbBatiments", Number(e.target.value) || 1)}
                    min={1}
                    className={inputClass}
                  />
                </div>
                <div>
                  <label className={labelClass}>Étages (R+)</label>
                  <input
                    type="number"
                    value={data.nbEtages ?? 0}
                    onChange={(e) => update("nbEtages", Number(e.target.value) || 0)}
                    min={0}
                    className={inputClass}
                  />
                </div>
                <div>
                  <label className={labelClass}>Sous-sols (R-)</label>
                  <input
                    type="number"
                    value={data.nbSousSols ?? 0}
                    onChange={(e) => update("nbSousSols", Number(e.target.value) || 0)}
                    min={0}
                    className={inputClass}
                  />
                </div>
                <div className="flex items-end gap-2">
                  <label className="flex items-center gap-2 cursor-pointer text-black font-semibold">
                    <input
                      type="checkbox"
                      checked={data.garages ?? false}
                      onChange={(e) => update("garages", e.target.checked)}
                      className="w-5 h-5 rounded text-[#2563eb]"
                    />
                    <span>Garages</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer text-black font-semibold">
                    <input
                      type="checkbox"
                      checked={data.caves ?? false}
                      onChange={(e) => update("caves", e.target.checked)}
                      className="w-5 h-5 rounded text-[#2563eb]"
                    />
                    <span>Caves</span>
                  </label>
                </div>
              </div>
            </div>
          </div>

          <div className={sectionClass}>
            <h3 className="font-semibold text-black mb-4">Coût prévisionnel de la construction (€)</h3>
            <p className="text-sm text-black mb-4">
              Ce montant sert d&apos;assiette de prime et de limite en cas de sinistre.
            </p>
            <div className="space-y-4">
              <div>
                <label htmlFor="do-cout-travaux" className={labelClass}>a) Travaux y compris VRD privatifs</label>
                <input
                  id="do-cout-travaux"
                  type="number"
                  value={data.coutTravauxVrd ?? ""}
                  onChange={(e) => update("coutTravauxVrd", e.target.value ? Number(e.target.value) : 0)}
                  min={0}
                  step={1000}
                  className={inputClass}
                />
              </div>
              <div>
                <label className={labelClass}>b) Matériaux fournis par le maître d&apos;ouvrage</label>
                <input
                  type="number"
                  value={data.coutMateriauxMaitreOuvrage ?? ""}
                  onChange={(e) => update("coutMateriauxMaitreOuvrage", e.target.value ? Number(e.target.value) : 0)}
                  min={0}
                  step={1000}
                  className={inputClass}
                />
              </div>
              <div>
                <label className={labelClass}>c) Honoraires Contrôle technique</label>
                <input
                  type="number"
                  value={data.coutControleTechnique ?? ""}
                  onChange={(e) => update("coutControleTechnique", e.target.value ? Number(e.target.value) : 0)}
                  min={0}
                  step={100}
                  className={inputClass}
                />
              </div>
              <div>
                <label className={labelClass}>d) Honoraires Étude de sol</label>
                <input
                  type="number"
                  value={data.coutEtudeSol ?? ""}
                  onChange={(e) => update("coutEtudeSol", e.target.value ? Number(e.target.value) : 0)}
                  min={0}
                  step={100}
                  className={inputClass}
                />
              </div>
              <div>
                <label className={labelClass}>e) Honoraires Maîtrise d&apos;œuvre</label>
                <input
                  type="number"
                  value={data.coutMaitriseOeuvre ?? ""}
                  onChange={(e) => update("coutMaitriseOeuvre", e.target.value ? Number(e.target.value) : 0)}
                  min={0}
                  step={1000}
                  className={inputClass}
                />
              </div>
              <div className="flex items-center gap-3">
                <input
                  type="checkbox"
                  id="tvaIncluse"
                  checked={data.coutTvaIncluse ?? true}
                  onChange={(e) => update("coutTvaIncluse", e.target.checked)}
                  className="w-5 h-5 rounded text-[#2563eb]"
                />
                <label htmlFor="tvaIncluse" className="text-black font-semibold cursor-pointer">Les montants comprennent la TVA</label>
              </div>
              <div className="bg-[#dbeafe] border border-[#E8D5CF] rounded-xl p-4">
                <p className="font-semibold text-black">
                  Coût total : {coutTotal.toLocaleString("fr-FR")} € {data.coutTvaIncluse ? "TTC" : "HT"}
                </p>
              </div>
              {coutTotal > 0 && (() => {
                const tarif = calculerTarifDommageOuvrage(coutTotal, { garanties: (data.garanties as GarantieSouhaitee[]) ?? [] })
                if (!tarif) return null
                return (
                  <div className="bg-[#eff6ff] border border-[#2563eb]/30 rounded-xl p-5">
                    <p className="font-semibold text-black mb-1">Montant du virement unique</p>
                    {tarif.remiseWeb != null && tarif.remiseWeb > 0 && (
                      <p className="text-sm text-emerald-800 font-medium mb-1">Remise web 5 % sur DO : -{tarif.remiseWeb.toLocaleString("fr-FR")} €</p>
                    )}
                    <p className="text-2xl font-bold text-[#2563eb]">{tarif.primeAnnuelle.toLocaleString("fr-FR")} €</p>
                    {tarif.supplementTrc != null && tarif.supplementTrc > 0 && (
                      <p className="text-sm text-black mt-1">Dont TRC (+{LIBELLE_TAUX_TRC} du chantier) : +{tarif.supplementTrc.toLocaleString("fr-FR")} €</p>
                    )}
                    {tarif.supplementRcmo != null && tarif.supplementRcmo > 0 && (
                      <p className="text-sm text-black mt-1">Dont RCMO (+{LIBELLE_TAUX_RCMO} du chantier) : +{tarif.supplementRcmo.toLocaleString("fr-FR")} €</p>
                    )}
                    <p className="text-sm text-black mt-1">Tranche : {tarif.tranche}</p>
                    <p className="text-sm text-black mt-2 font-medium">
                      Ce montant est réglé en une fois par virement après l&apos;envoi de la demande.
                    </p>
                  </div>
                )
              })()}
            </div>
          </div>
        </div>
      )}

      {/* Step 4: Terrain & technique */}
      {step === 4 && (
        <div className="space-y-6">
          <div className={sectionClass}>
            <h3 className="font-semibold text-black mb-4">Caractéristiques techniques</h3>
            <div className="space-y-3">
              {[
                { key: "etudeBetonArme" as const, label: "Un bureau d'étude technique effectue-t-il une étude béton armé ?" },
                { key: "techniqueCourante" as const, label: "Les travaux sont-ils réalisés avec des matériaux ou procédés de technique courante ?" },
                { key: "produitsAvisTechnique" as const, label: "Les produits mis en œuvre font-ils l'objet d'un avis technique, ATex ou enquête spécialisée ?" },
                { key: "vitragesAgrafesColles" as const, label: "Les travaux comportent-ils des vitrages extérieurs agrafés ou collés ?" },
              ].map(({ key, label }) => (
                <div key={key} className="flex items-center justify-between py-2 border-b border-[#d4d4d4] last:border-0">
                  <span className="text-black text-sm font-semibold">{label}</span>
                  <div className="flex gap-4">
                    <label className="flex items-center gap-2 cursor-pointer text-black font-semibold">
                      <input
                        type="radio"
                        name={key}
                        checked={(data[key] as boolean) === true}
                        onChange={() => update(key, true)}
                        className="text-[#2563eb]"
                      />
                      <span>Oui</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer text-black font-semibold">
                      <input
                        type="radio"
                        name={key}
                        checked={(data[key] as boolean) === false}
                        onChange={() => update(key, false)}
                        className="text-[#2563eb]"
                      />
                      <span>Non</span>
                    </label>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className={sectionClass}>
            <h3 className="font-semibold text-black mb-4">Caractéristiques du terrain</h3>
            <div className="space-y-3">
              {[
                { key: "distanceMerMoins300m" as const, label: "L'ouvrage est-il à moins de 300 m de la mer ?" },
                { key: "solRemblaiRecent" as const, label: "Le sol est-il constitué de remblai récent ?" },
                { key: "solRemblaisInstables" as const, label: "Le sol est-il constitué de remblais instables ou non compactés ?" },
                { key: "solArgileGonflante" as const, label: "Le sol est-il constitué d'argile gonflante ?" },
                { key: "solTourbeVaseArgile" as const, label: "Présence de tourbe, vase, argiles en couches importantes ou nappe phréatique élevée ?" },
                { key: "solGaleriesMinesDecharges" as const, label: "Sol d'assise sur anciennes galeries (mines…) ou décharges ?" },
                { key: "altitudeSup1000m" as const, label: "Altitude supérieure à 1000 m ?" },
                { key: "merMoins500m" as const, label: "Présence de la mer à moins de 500 m ?" },
                { key: "terrainEnPente" as const, label: "Le terrain est-il en pente ?" },
              ].map(({ key, label }) => (
                <div key={key} className="flex items-center justify-between py-2 border-b border-[#d4d4d4] last:border-0">
                  <span className="text-black text-sm font-semibold">{label}</span>
                  <div className="flex gap-4">
                    <label className="flex items-center gap-2 cursor-pointer text-black font-semibold">
                      <input
                        type="radio"
                        name={key}
                        checked={(data[key] as boolean) === true}
                        onChange={() => update(key, true)}
                        className="text-[#2563eb]"
                      />
                      <span>Oui</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer text-black font-semibold">
                      <input
                        type="radio"
                        name={key}
                        checked={(data[key] as boolean) === false}
                        onChange={() => update(key, false)}
                        className="text-[#2563eb]"
                      />
                      <span>Non</span>
                    </label>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className={sectionClass}>
            <h3 className="font-semibold text-black mb-4">Travaux neufs avec existants</h3>
            <div className="flex items-center gap-4 mb-4">
              <label className="flex items-center gap-2 cursor-pointer text-black font-semibold">
                <input
                  type="radio"
                  name="existants"
                  checked={(data.travauxNeufsAvecExistants as boolean) === true}
                  onChange={() => update("travauxNeufsAvecExistants", true)}
                  className="text-[#2563eb]"
                />
                <span>Oui</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer text-black font-semibold">
                <input
                  type="radio"
                  name="existants"
                  checked={(data.travauxNeufsAvecExistants as boolean) === false}
                  onChange={() => update("travauxNeufsAvecExistants", false)}
                  className="text-[#2563eb]"
                />
                <span>Non</span>
              </label>
            </div>
            {data.travauxNeufsAvecExistants && (
              <p className="text-sm text-black">
                Si oui, merci de préciser les interventions dans les commentaires en fin de formulaire. Une annexe détaillée pourra vous être demandée.
              </p>
            )}
          </div>
        </div>
      )}

      {/* Step 5: Garanties & réalisateurs */}
      {step === 5 && (
        <div className="space-y-6">
          <div className={sectionClass}>
            <h3 className="font-semibold text-black mb-4">Garanties souhaitées</h3>
            <div className="space-y-3">
              {(Object.keys(GARANTIES_LABELS) as GarantieSouhaitee[]).map((g) => (
                <label key={g} className="flex items-center gap-3 cursor-pointer text-black font-semibold">
                  <input
                    type="checkbox"
                    checked={(data.garanties as GarantieSouhaitee[])?.includes(g)}
                    onChange={() => toggleGarantie(g)}
                    className="w-5 h-5 rounded text-[#2563eb]"
                  />
                  <span>{GARANTIES_LABELS[g]}</span>
                </label>
              ))}
              <div className="flex gap-6 mt-4">
                <label className="flex items-center gap-2 cursor-pointer text-black font-semibold">
                  <input
                    type="checkbox"
                    checked={data.dommagesBiensEquipement ?? false}
                    onChange={(e) => update("dommagesBiensEquipement", e.target.checked)}
                    className="w-5 h-5 rounded text-[#2563eb]"
                  />
                  <span>Dommages aux biens d&apos;équipement</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer text-black font-semibold">
                  <input
                    type="checkbox"
                    checked={data.dommagesExistants ?? false}
                    onChange={(e) => update("dommagesExistants", e.target.checked)}
                    className="w-5 h-5 rounded text-[#2563eb]"
                  />
                  <span>Dommages aux existants</span>
                </label>
              </div>
              <div className="mt-4 pt-4 border-t border-[#d4d4d4]">
                <label className="flex items-start gap-3 cursor-pointer text-black font-semibold">
                  <input
                    type="checkbox"
                    checked={data.reprisePasse ?? false}
                    onChange={(e) => update("reprisePasse", e.target.checked)}
                    className="w-5 h-5 rounded text-[#2563eb] mt-0.5"
                  />
                  <div>
                    <span>Reprise du passé (jusqu&apos;à 2 ans en arrière)</span>
                    <p className="text-sm font-normal text-black mt-1">
                      Couverture rétroactive des ouvrages jusqu&apos;à 2 ans en arrière, sous réserve de non sinistralité. <strong>Soumis à étude</strong> — pas de tarification immédiate.
                    </p>
                    {data.reprisePasse && (
                      <p className="text-sm text-[#2563eb] font-medium mt-1">
                        Vous devrez fournir une attestation de non sinistralité sur la période (à déposer dans votre espace client GED).
                      </p>
                    )}
                  </div>
                </label>
              </div>
            </div>
          </div>

          <div className={sectionClass}>
            <h3 className="font-semibold text-black mb-4">Maîtrise d&apos;œuvre</h3>
            <div className="space-y-4">
              <div>
                <label className={labelClass}>Nom et adresse du maître d&apos;œuvre</label>
                <input
                  type="text"
                  value={data.maitriseOeuvreNom || ""}
                  onChange={(e) => update("maitriseOeuvreNom", e.target.value)}
                  className={inputClass}
                  placeholder="Société ou architecte"
                />
              </div>
              <div>
                <label className={labelClass}>Adresse complète</label>
                <input
                  type="text"
                  value={data.maitriseOeuvreAdresse || ""}
                  onChange={(e) => update("maitriseOeuvreAdresse", e.target.value)}
                  className={inputClass}
                />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className={labelClass}>Code postal / Ville</label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={data.maitriseOeuvreCodePostal || ""}
                      onChange={(e) => update("maitriseOeuvreCodePostal", e.target.value)}
                      maxLength={5}
                      className={inputClass}
                      placeholder="CP"
                    />
                    <input
                      type="text"
                      value={data.maitriseOeuvreVille || ""}
                      onChange={(e) => update("maitriseOeuvreVille", e.target.value)}
                      className={inputClass}
                      placeholder="Ville"
                    />
                  </div>
                </div>
                <div>
                  <label className={labelClass}>Téléphone</label>
                  <input
                    type="tel"
                    value={data.maitriseOeuvreTelephone || ""}
                    onChange={(e) => update("maitriseOeuvreTelephone", e.target.value)}
                    className={inputClass}
                  />
                </div>
              </div>
              <div className="flex flex-wrap gap-4">
                <label className="flex items-center gap-2 cursor-pointer text-black font-semibold">
                  <input
                    type="checkbox"
                    checked={data.maitriseOeuvreConception ?? false}
                    onChange={(e) => update("maitriseOeuvreConception", e.target.checked)}
                    className="w-5 h-5 rounded text-[#2563eb]"
                  />
                  <span>Conception</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer text-black font-semibold">
                  <input
                    type="checkbox"
                    checked={data.maitriseOeuvreDirectionSurveillance ?? false}
                    onChange={(e) => update("maitriseOeuvreDirectionSurveillance", e.target.checked)}
                    className="w-5 h-5 rounded text-[#2563eb]"
                  />
                  <span>Direction et surveillance</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer text-black font-semibold">
                  <input
                    type="checkbox"
                    checked={data.maitriseOeuvreMissionComplete ?? true}
                    onChange={(e) => update("maitriseOeuvreMissionComplete", e.target.checked)}
                    className="w-5 h-5 rounded text-[#2563eb]"
                  />
                  <span>Mission complète</span>
                </label>
              </div>
              <div className="flex items-center gap-3">
                <input
                  type="checkbox"
                  id="moRealiseTravaux"
                  checked={data.maitreOuvrageRealiseTravaux ?? false}
                  onChange={(e) => update("maitreOuvrageRealiseTravaux", e.target.checked)}
                  className="w-5 h-5 rounded text-[#2563eb]"
                />
                <label htmlFor="moRealiseTravaux" className="text-black font-semibold cursor-pointer">Le maître d&apos;ouvrage réalise-t-il lui-même certains travaux ?</label>
              </div>
              {data.maitreOuvrageRealiseTravaux && (
                <div>
                  <label className={labelClass}>Lesquels ? (le MO ne peut pas intervenir sur le gros œuvre T1–T9, T14)</label>
                  <input
                    type="text"
                    value={data.maitreOuvrageQuelsTravaux || ""}
                    onChange={(e) => update("maitreOuvrageQuelsTravaux", e.target.value)}
                    className={inputClass}
                  />
                </div>
              )}
            </div>
          </div>

          <div className={sectionClass}>
            <h3 className="font-semibold text-black mb-4">Contrôle technique & étude de sol</h3>
            <div className="space-y-4">
              <div className="flex items-center gap-3">
                <input
                  type="checkbox"
                  id="ct"
                  checked={data.controleTechnique ?? true}
                  onChange={(e) => update("controleTechnique", e.target.checked)}
                  className="w-5 h-5 rounded text-[#2563eb]"
                />
                <label htmlFor="ct" className="text-black font-semibold cursor-pointer">Intervention d&apos;un contrôleur technique</label>
              </div>
              {data.controleTechnique && (
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className={labelClass}>Nom du contrôleur</label>
                    <input
                      type="text"
                      value={data.controleTechniqueNom || ""}
                      onChange={(e) => update("controleTechniqueNom", e.target.value)}
                      className={inputClass}
                    />
                  </div>
                  <div>
                    <label htmlFor="do-type-controle" className={labelClass}>Type de contrôle</label>
                    <select
                      id="do-type-controle"
                      value={data.controleTechniqueType || ""}
                      onChange={(e) => update("controleTechniqueType", e.target.value as "L" | "L+E" | "A" | "E")}
                      className={inputClass}
                    >
                      <option value="">—</option>
                      <option value="L">L</option>
                      <option value="L+E">L+E</option>
                      <option value="A">A</option>
                      <option value="E">E</option>
                    </select>
                  </div>
                </div>
              )}
              <div className="flex items-center gap-3">
                <input
                  type="checkbox"
                  id="etudeSol"
                  checked={data.etudeSol ?? true}
                  onChange={(e) => update("etudeSol", e.target.checked)}
                  className="w-5 h-5 rounded text-[#2563eb]"
                />
                <label htmlFor="etudeSol" className="text-black font-semibold cursor-pointer">Une étude de sol est réalisée</label>
              </div>
            </div>
          </div>

          <div className={sectionClass}>
            <h3 className="font-semibold text-black mb-4">Organisation des travaux</h3>
            <div>
              <label htmlFor="do-type-contrat" className={labelClass}>L&apos;opération est confiée à</label>
              <select
                id="do-type-contrat"
                value={data.typeContrat || ""}
                onChange={(e) => update("typeContrat", e.target.value as TypeContrat)}
                className={inputClass}
              >
                {TYPES_CONTRAT.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className={sectionClass}>
            <label className={labelClass}>Commentaires complémentaires</label>
            <textarea
              value={data.commentaires || ""}
              onChange={(e) => update("commentaires", e.target.value)}
              className={inputClass}
              rows={4}
              placeholder="Informations supplémentaires, existants, annexes..."
            />
          </div>
        </div>
      )}

      {step === 5 && (
        <DevoirConseil
          produit="dommage-ouvrage"
          checkboxId="devoir-conseil-do"
          checked={devoirConseilAccepte}
          onCheckedChange={setDevoirConseilAccepte}
          labelCheckbox="J'ai pris connaissance des garanties et conditions. Ma demande correspond à ma situation de maître d'ouvrage."
          compact
        />
      )}

      {submitError && (
        <div role="alert" className="p-4 bg-red-50 border border-red-200 rounded-xl text-red-700 text-sm">
          {submitError}
        </div>
      )}
      {incident && <IncidentNotice incident={incident} />}

      {/* Navigation */}
      <div className="flex justify-between items-center pt-4">
        <button
          type="button"
          onClick={() => setStep((s) => Math.max(1, s - 1))}
          disabled={step === 1}
          className="px-6 py-3 rounded-xl border border-[#d4d4d4] font-semibold text-black disabled:opacity-50 disabled:cursor-not-allowed hover:border-[#2563eb]/50 transition bg-[#e4e4e4]"
        >
          ← Précédent
        </button>
        {step < 5 ? (
          <button
            type="button"
            onClick={goToNextStep}
            className="px-6 py-3 bg-[#2563eb] text-white rounded-xl hover:bg-[#1d4ed8] font-semibold transition"
          >
            Suivant →
          </button>
        ) : (
          <button
            type="submit"
            disabled={!devoirConseilAccepte || sending}
            className="px-8 py-3 bg-[#2563eb] text-white rounded-xl hover:bg-[#1d4ed8] font-semibold transition shadow-md shadow-[#2563eb]/20 disabled:bg-[#d4d4d4] disabled:cursor-not-allowed"
          >
            {sending ? "Envoi en cours…" : "Envoyer ma demande"}
          </button>
        )}
      </div>
    </form>
    </>
  )
}
