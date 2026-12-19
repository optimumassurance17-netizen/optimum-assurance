"use client"

import { useState, useEffect, useCallback } from "react"
import { QUOTE_VALIDITY_DAYS } from "@/lib/quote-validity"
import dynamic from "next/dynamic"
import { useRouter } from "next/navigation"
import Link from "next/link"
import { useSession } from "next-auth/react"
import { Header } from "@/components/Header"
import { Stepper } from "@/components/Stepper"
import { Breadcrumb } from "@/components/Breadcrumb"
import { AssistantQuestionnaire } from "@/components/devis/AssistantQuestionnaire"
import { IncidentNotice } from "@/components/IncidentNotice"
import { reportClientIncident, type ClientIncident } from "@/lib/client-incident"
import { DecennaleDevisJsonLd } from "@/app/devis/DecennaleDevisJsonLd"
import { calculerTarif, type DevisResult } from "@/lib/tarification"
import type { DevisData } from "@/lib/types"
import { STORAGE_KEYS } from "@/lib/types"
import { ACTIVITES_AVEC_TARIFS } from "@/lib/activites-btp"
import { ACTIVITES_SUR_ETUDE, TAUX_ACTIVITES_SUR_ETUDE_LIBELLE } from "@/lib/activites-sur-etude"
import { CA_MINIMUM } from "@/lib/tarification"
import { inputFieldBg, inputTextDark } from "@/lib/form-input-styles"
import { getMetierPrefillActivites } from "@/lib/metier-devis-prefill"
import { useClientSireneAutofill } from "@/lib/client-sirene"
import { buildOptimizedExclusionSummary } from "@/lib/optimized-exclusions"
import {
  trackConversion,
  hasConversionTrackingContext,
  readConversionTrackingContext,
  type ConversionTrackingContext,
} from "@/lib/conversion-tracking"

const AdresseAutocomplete = dynamic(
  () => import("@/components/AdresseAutocomplete").then((m) => m.AdresseAutocomplete),
  { ssr: false },
)

const DevisFaq = dynamic(
  () => import("@/components/devis/DevisFaq").then((m) => m.DevisFaq),
  { ssr: false },
)

const ALL_CATEGORIES_DEVIS = "__all__"
const ACTIVITES_LISTING = ACTIVITES_AVEC_TARIFS.map((item) => item.activite)
const CATEGORIES_DEVIS = (() => {
  const out: string[] = []
  const seen = new Set<string>()
  for (const item of ACTIVITES_AVEC_TARIFS) {
    if (!seen.has(item.categorie)) {
      seen.add(item.categorie)
      out.push(item.categorie)
    }
  }
  return out
})()

function activitesDansCategorieDevis(categorie: string) {
  if (categorie === ALL_CATEGORIES_DEVIS) return ACTIVITES_AVEC_TARIFS
  return ACTIVITES_AVEC_TARIFS.filter((item) => item.categorie === categorie)
}

function formatActiviteTarifLabel(item: {
  activite: string
  taux_base: number
  prime_min: number
}) {
  if (item.activite === "Nettoyage toiture et peinture résine (I3 à I5)") {
    return `${item.activite} — 1.7% / 2% au-dessus de 250k€`
  }
  if (item.activite === "Forage micropieux") {
    return `${item.activite} — 2.4% à 3.5% selon risque`
  }
  if (item.taux_base > 0) {
    return `${item.activite} — ${item.taux_base} % (min ${item.prime_min} €/an)`
  }
  return `${item.activite} — forfait ${item.prime_min} €/an`
}

function DevisPageContent() {
  const router = useRouter()
  const { data: session, status: sessionStatus } = useSession()
  const [fromEspaceClient, setFromEspaceClient] = useState(false)
  const [metierParam, setMetierParam] = useState<string | null>(null)
  const [resumeParam, setResumeParam] = useState<string | null>(null)
  const [activites, setActivites] = useState<string[]>([])
  const [categorieSelectionnee, setCategorieSelectionnee] = useState<string>(CATEGORIES_DEVIS[0] ?? "")
  const [activiteRecherche, setActiviteRecherche] = useState("")
  const [activiteSelectionnee, setActiviteSelectionnee] = useState("")
  const [siret, setSiret] = useState("")
  const [chiffreAffaires, setChiffreAffaires] = useState<string>("")
  const [sinistres, setSinistres] = useState<string>("0")
  const [montantIndemnisations, setMontantIndemnisations] = useState<string>("")
  const [releveSinistralite, setReleveSinistralite] = useState<File | null>(null)
  const [jamaisAssure, setJamaisAssure] = useState(false)
  const [resilieNonPaiement, setResilieNonPaiement] = useState(false)
  const [reprisePasse, setReprisePasse] = useState(false)
  const [tarif, setTarif] = useState<DevisResult | null>(null)
  const [loading, setLoading] = useState(false)
  const [siretPrefill, setSiretPrefill] = useState<{ raisonSociale?: string; adresse?: string; codePostal?: string; ville?: string; dateCreationSociete?: string } | null>(null)
  const [dateCreationSociete, setDateCreationSociete] = useState("")
  const sirene = useClientSireneAutofill(siret, (result, source) => {
    setSiretPrefill((prev) => ({
      raisonSociale: source === "retry" ? result.raisonSociale || prev?.raisonSociale : prev?.raisonSociale || result.raisonSociale,
      adresse: source === "retry" ? result.adresse || prev?.adresse : prev?.adresse || result.adresse,
      codePostal: source === "retry" ? result.codePostal || prev?.codePostal : prev?.codePostal || result.codePostal,
      ville: source === "retry" ? result.ville || prev?.ville : prev?.ville || result.ville,
      dateCreationSociete:
        source === "retry"
          ? result.dateCreationSociete || prev?.dateCreationSociete
          : prev?.dateCreationSociete || result.dateCreationSociete,
    }))
    if (result.dateCreationSociete) {
      setDateCreationSociete((prev) => (source === "retry" ? result.dateCreationSociete || prev : prev || result.dateCreationSociete || ""))
    }
  })
  const [emailDevis, setEmailDevis] = useState("")
  const [sendEmailLoading, setSendEmailLoading] = useState(false)
  const [sendEmailDone, setSendEmailDone] = useState(false)
  const [sendEmailIncident, setSendEmailIncident] = useState<ClientIncident | null>(null)
  const [resumeIncident, setResumeIncident] = useState<ClientIncident | null>(null)
  const [trackingContext, setTrackingContext] = useState<ConversionTrackingContext | null>(null)

  useEffect(() => {
    if (sessionStatus !== "authenticated" || session?.user?.isAdmin) return
    let active = true
    ;(async () => {
      try {
        const res = await fetch("/api/client/profile")
        if (!res.ok || !active) return
        const profile = (await res.json()) as {
          email?: string | null
          siret?: string | null
          raisonSociale?: string | null
          adresse?: string | null
          codePostal?: string | null
          ville?: string | null
        }
        if (!active) return
        if (profile.email) setEmailDevis((prev) => prev || String(profile.email))
        if (profile.siret) setSiret((prev) => prev || String(profile.siret).replace(/\D/g, "").slice(0, 14))
        if (profile.raisonSociale || profile.adresse || profile.codePostal || profile.ville) {
          setSiretPrefill((prev) => ({
            raisonSociale: profile.raisonSociale || prev?.raisonSociale,
            adresse: profile.adresse || prev?.adresse,
            codePostal: profile.codePostal || prev?.codePostal,
            ville: profile.ville || prev?.ville,
            dateCreationSociete: prev?.dateCreationSociete,
          }))
        }
      } catch {
        // non bloquant
      }
    })()
    return () => {
      active = false
    }
  }, [sessionStatus, session?.user?.isAdmin])

  useEffect(() => {
    if (typeof window === "undefined") return
    const urlParams = new URLSearchParams(window.location.search)
    setMetierParam(urlParams.get("metier"))
    setResumeParam(urlParams.get("resume"))
    setFromEspaceClient(urlParams.get("from") === "espace-client")
    trackConversion("devis_started", {
      product: "decennale",
      source: urlParams.get("from") || urlParams.get("metier") || "direct",
    })
    const tracking = readConversionTrackingContext(urlParams, document.referrer)
    if (hasConversionTrackingContext(tracking)) {
      setTrackingContext(tracking)
    }
  }, [])

  const nbSinistres = Number(sinistres) || 0
  const offreNettoyageToiture = activites.some(
    (a) => a.toLowerCase().includes("nettoyage toiture et peinture résine")
  )
  const besoinEtude = nbSinistres > 1 && !offreNettoyageToiture
  const aDesSinistres = nbSinistres >= 1

  const calculer = useCallback(() => {
    const ca = Number(chiffreAffaires) || 0
    const nbSinistresCount = Number(sinistres) || 0
    if (activites.length === 0) {
      setTarif(null)
      return
    }
    const offreNettoyage = activites.some(
      (a) => a.toLowerCase().includes("nettoyage toiture et peinture résine")
    )
    if (offreNettoyage) {
      const result = calculerTarif({
        chiffreAffaires: Math.max(ca, CA_MINIMUM),
        sinistres: nbSinistresCount,
        jamaisAssure,
        resilieNonPaiement,
        activites,
        reprisePasse,
      })
      setTarif(result)
      return
    }
    if (ca < CA_MINIMUM || nbSinistresCount > 1) {
      setTarif(null)
      return
    }
    const result = calculerTarif({
      chiffreAffaires: ca,
      sinistres: nbSinistresCount,
      jamaisAssure,
      resilieNonPaiement,
      activites,
      reprisePasse,
    })
    setTarif(result)
  }, [chiffreAffaires, sinistres, jamaisAssure, resilieNonPaiement, activites, reprisePasse])

  useEffect(() => {
    calculer()
  }, [calculer])

  /** Préremplissage activité(s) depuis /assurance-decennale/[metier] (?metier=slug) */
  useEffect(() => {
    const slug = metierParam
    if (!slug || typeof window === "undefined") return
    const prefill = getMetierPrefillActivites(slug)
    if (prefill.length === 0) return
    setActivites((prev) => {
      if (prev.length > 0) return prev
      const merged = prefill.filter((a) => ACTIVITES_LISTING.includes(a))
      const firstCategory = ACTIVITES_AVEC_TARIFS.find((item) => item.activite === merged[0])?.categorie
      if (firstCategory) {
        setCategorieSelectionnee(firstCategory)
      }
      return merged.slice(0, 8)
    })
  }, [metierParam])

  useEffect(() => {
    if (resumeParam === "1" && typeof window !== "undefined") {
      try {
        const saved = sessionStorage.getItem("optimum-devis-resume")
        if (saved) {
          const d = JSON.parse(saved) as Record<string, unknown>
          if (d.siret) setSiret(String(d.siret))
          if (d.chiffreAffaires != null) setChiffreAffaires(String(d.chiffreAffaires))
          if (d.sinistres != null) setSinistres(String(d.sinistres))
          if (d.jamaisAssure != null) setJamaisAssure(Boolean(d.jamaisAssure))
          if (d.resilieNonPaiement != null) setResilieNonPaiement(Boolean(d.resilieNonPaiement))
          if (d.reprisePasse != null) setReprisePasse(Boolean(d.reprisePasse))
          if (Array.isArray(d.activites)) setActivites(d.activites as string[])
          if (d.tarif) setTarif(d.tarif as DevisResult)
          if (d.raisonSociale || d.adresse) setSiretPrefill({
            raisonSociale: d.raisonSociale as string,
            adresse: d.adresse as string,
            codePostal: d.codePostal as string,
            ville: d.ville as string,
            dateCreationSociete: d.dateCreationSociete as string,
          })
          if (d.dateCreationSociete) setDateCreationSociete(String(d.dateCreationSociete))
          if (d.email) setEmailDevis(String(d.email))
          if (d.tracking && typeof d.tracking === "object") {
            setTrackingContext(d.tracking as ConversionTrackingContext)
          }
          sessionStorage.removeItem("optimum-devis-resume")
          router.replace("/devis", { scroll: false })
        }
      } catch {
        /* ignore */
      }
    }
  }, [resumeParam, router])

  const ajouterActivite = () => {
    if (activiteSelectionnee && activites.length < 8 && !activites.includes(activiteSelectionnee)) {
      setActivites([...activites, activiteSelectionnee])
      setActiviteSelectionnee("")
    }
  }

  const supprimerActivite = (index: number) => {
    setActivites(activites.filter((_, i) => i !== index))
  }

  const activitesCategorieSelectionnee = activitesDansCategorieDevis(categorieSelectionnee).filter((item) =>
    item.activite.toLowerCase().includes(activiteRecherche.trim().toLowerCase())
  )

  function storeForNextStep(key: string, value: Record<string, unknown>) {
    try {
      sessionStorage.setItem(key, JSON.stringify(value))
      return true
    } catch {
      setResumeIncident(reportClientIncident("reprise-devis-decennale"))
      return false
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setResumeIncident(null)
    if (besoinEtude) {
      const dataEtude: Record<string, unknown> = {
        siret,
        raisonSociale: siretPrefill?.raisonSociale,
        chiffreAffaires: Number(chiffreAffaires),
        sinistres: Number(sinistres),
        jamaisAssure,
        activites,
        montantIndemnisations: Number(montantIndemnisations) || 0,
        releveSinistraliteNom: releveSinistralite?.name,
      }
      if (hasConversionTrackingContext(trackingContext)) {
        dataEtude.tracking = trackingContext
      }
      if (!storeForNextStep("optimum-etude", dataEtude)) return
      trackConversion("devis_completed", {
        product: "decennale",
        source: "manual_review",
        metadata: {
          activitiesCount: activites.length,
          chiffreAffaires: Number(chiffreAffaires) || 0,
          sinistres: Number(sinistres) || 0,
        },
      })
      router.push("/etude")
      return
    }
    if (!tarif || Number(chiffreAffaires) < CA_MINIMUM) return
    if (jamaisAssure && !dateCreationSociete.trim()) {
      alert("Veuillez renseigner la date de création de votre société. Elle se remplit automatiquement avec un SIRET complet.")
      return
    }
    setLoading(true)

    const optimizedExclusions = buildOptimizedExclusionSummary(activites)
    const data: DevisData & Record<string, unknown> = {
      siret,
      chiffreAffaires: Number(chiffreAffaires),
      sinistres: Number(sinistres),
      jamaisAssure,
      resilieNonPaiement,
      activites,
      exclusionsOptimisees: optimizedExclusions.lines,
      exclusionScore: optimizedExclusions.score,
      tarif,
      reprisePasse: reprisePasse && nbSinistres === 0,
      montantIndemnisations: Number(montantIndemnisations) || 0,
      releveSinistraliteNom: releveSinistralite?.name,
    }
    if (siretPrefill) {
      Object.assign(data, siretPrefill)
    }
    if (jamaisAssure && dateCreationSociete.trim()) {
      data.dateCreationSociete = dateCreationSociete.trim()
    }
    if (hasConversionTrackingContext(trackingContext)) {
      data.tracking = trackingContext
    }
    if (!storeForNextStep(STORAGE_KEYS.devis, data)) {
      setLoading(false)
      return
    }
    trackConversion("devis_completed", {
      product: "decennale",
      source: fromEspaceClient ? "espace-client" : "public",
      metadata: {
        activitiesCount: activites.length,
        chiffreAffaires: Number(chiffreAffaires) || 0,
        primeAnnuelle: tarif.primeAnnuelle,
      },
    })
    const nextSouscriptionPath = fromEspaceClient ? "/souscription?from=espace-client" : "/souscription"
    router.push(nextSouscriptionPath)
    setLoading(false)
  }

  return (
    <main className="min-h-screen bg-slate-50/80">
      <DecennaleDevisJsonLd />
      <Header />

      <div className="mx-auto max-w-2xl px-4 sm:px-6 py-10 sm:py-14">
        <Breadcrumb items={[{ label: "Accueil", href: "/" }, { label: "Devis décennale" }]} />
        <Stepper currentStep="devis" />
        <h1 className="text-3xl md:text-4xl font-bold mb-3 text-slate-900">
          Demande de devis décennale
        </h1>
        <p className="text-[#171717] mb-10 text-lg">
          Renseignez vos informations pour obtenir une tarification automatique.
        </p>
        <p className="text-sm text-slate-700 -mt-6 mb-8">
          Vous cherchez une version express ?{" "}
          <Link href="/devis-assurance-decennale-en-ligne" className="text-blue-600 font-semibold hover:underline">
            Accéder à la page devis assurance décennale en ligne
          </Link>
          .
        </p>
        <section className="mb-8 space-y-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4">
              <p className="text-sm font-semibold text-emerald-900">Réponse rapide</p>
              <p className="text-xs text-emerald-800 mt-1">Tarification immédiate pour les dossiers éligibles.</p>
            </div>
            <div className="rounded-xl border border-blue-200 bg-blue-50 p-4">
              <p className="text-sm font-semibold text-blue-900">Parcours 100 % en ligne</p>
              <p className="text-xs text-blue-800 mt-1">SIRET, souscription, signature électronique et paiement sécurisé.</p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-sm font-semibold text-slate-900">Sans engagement</p>
              <p className="text-xs text-slate-700 mt-1">Vous visualisez votre tarif avant toute validation contractuelle.</p>
            </div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <p className="text-sm text-slate-900 font-semibold mb-2">Cas fréquents traités</p>
            <div className="flex flex-wrap gap-2 text-xs">
              <span className="rounded-full bg-slate-100 px-3 py-1 text-slate-700">Jamais assuré</span>
              <span className="rounded-full bg-slate-100 px-3 py-1 text-slate-700">Résilié non-paiement</span>
              <span className="rounded-full bg-slate-100 px-3 py-1 text-slate-700">Sinistres récents</span>
              <span className="rounded-full bg-slate-100 px-3 py-1 text-slate-700">Reprise du passé</span>
            </div>
          </div>
        </section>

        <div className="grid gap-3 sm:grid-cols-3 mb-8">
          {[
            ["Tarif indicatif immédiat", "Après saisie du SIRET, du CA et d'au moins une activité."],
            ["Coordonnées préremplies", "Saisissez les 14 chiffres de votre SIRET pour retrouver automatiquement les coordonnées de votre entreprise."],
            ["Reprise par email", `Après calcul du tarif, sauvegardez votre devis ${QUOTE_VALIDITY_DAYS} jours pour revenir plus tard.`],
          ].map(([title, body]) => (
            <div key={title} className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-sm">
              <p className="text-sm font-semibold text-slate-900 mb-1">{title}</p>
              <p className="text-sm text-[#171717] leading-relaxed">{body}</p>
            </div>
          ))}
        </div>

        <div className="mb-8 rounded-2xl border border-blue-100 bg-blue-50 p-5">
          <p className="text-sm font-semibold text-slate-900 mb-2">Avant de commencer</p>
          <p className="text-sm text-[#171717] leading-relaxed">
            Préparez votre <strong>SIRET</strong>, votre <strong>chiffre d&apos;affaires annuel</strong> et la{" "}
            <strong>liste exacte des activités à assurer</strong>. Le tarif affiché n&apos;est fiable que si au moins une
            activité est sélectionnée.
          </p>
        </div>

        <AssistantQuestionnaire
          product="decennale"
          initial={{ chiffreAffaires, activites, sinistres, jamaisAssure: jamaisAssure ? "oui" : "" }}
          onApply={(answers) => {
            if (typeof answers.chiffreAffaires === "string") setChiffreAffaires(answers.chiffreAffaires)
            if (Array.isArray(answers.activites)) setActivites(answers.activites)
            if (typeof answers.sinistres === "string") setSinistres(answers.sinistres)
            if (answers.jamaisAssure === "oui" || answers.jamaisAssure === "non") setJamaisAssure(answers.jamaisAssure === "oui")
          }}
        />
        <form onSubmit={handleSubmit} className="space-y-8">
          <div className="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-sm">
            <label className="block mb-3 font-semibold text-slate-900">
              Numéro SIRET
            </label>
            <div className="flex flex-col sm:flex-row gap-3">
              <input
                type="text"
                value={siret}
                onChange={(e) => setSiret(e.target.value.replace(/\D/g, "").slice(0, 14))}
                placeholder="12345678900012"
                maxLength={14}
                className={`flex-1 rounded-xl px-4 py-3.5 font-mono transition-all ${inputFieldBg} ${inputTextDark}`}
              />
              <button
                type="button"
                onClick={() => sirene.retry()}
                disabled={siret.length !== 14 || sirene.loading}
                className="bg-blue-600 text-white px-5 py-3.5 rounded-xl hover:bg-blue-700 disabled:bg-slate-300 font-semibold shrink-0 transition-all"
              >
                {sirene.loading ? "..." : "Remplir"}
              </button>
            </div>
            <p className="text-sm text-[#171717] mt-2">
              La recherche démarre dès que les 14 chiffres sont saisis. Cliquez sur « Remplir » pour la relancer.
            </p>
            {sirene.error && (
              <p className="mt-3 text-sm text-red-600 font-medium">
                {sirene.error}
              </p>
            )}
            <AdresseAutocomplete
              show={!!sirene.error}
              onPick={(a) => {
                setSiretPrefill((prev) => ({
                  raisonSociale: prev?.raisonSociale,
                  dateCreationSociete: prev?.dateCreationSociete,
                  adresse: a.adresse,
                  codePostal: a.codePostal,
                  ville: a.ville,
                }))
                sirene.setError(null)
              }}
            />
            {siretPrefill?.raisonSociale && (
              <div className="mt-3 p-4 bg-emerald-50 border border-emerald-200 rounded-xl">
                <p className="text-sm font-semibold text-emerald-900 mb-2">
                  ✓ Données pré-remplies depuis l&apos;API Sirene
                </p>
                <div className="space-y-1 text-sm text-black">
                  <p><strong>Raison sociale :</strong> {siretPrefill.raisonSociale}</p>
                  {siretPrefill.adresse && (
                    <p><strong>Adresse :</strong> {siretPrefill.adresse}</p>
                  )}
                  {(siretPrefill.codePostal || siretPrefill.ville) && (
                    <p>
                      <strong>Localisation :</strong>{" "}
                      {[siretPrefill.codePostal, siretPrefill.ville].filter(Boolean).join(" ")}
                    </p>
                  )}
                </div>
              </div>
            )}
          </div>

          <div className="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-sm">
            <label htmlFor="devis-chiffre-affaires" className="block mb-3 font-semibold text-slate-900">
              Chiffre d&apos;affaires annuel (€)
            </label>
            <input
              id="devis-chiffre-affaires"
              type="number"
              value={chiffreAffaires}
              onChange={(e) => setChiffreAffaires(e.target.value)}
              min={CA_MINIMUM}
              step="1000"
              className={`w-full rounded-xl px-4 py-3.5 transition-all ${inputFieldBg} ${inputTextDark}`}
            />
            <p className="text-sm text-slate-900 mt-2">
              Minimum déclaratif : 40 000 €
            </p>
            <p className="text-sm text-slate-900 mt-1.5 italic">
              Les déclarations de CA sont contrôlées chaque année auprès du greffe et des impôts. Pour éviter les régularisations, pensez à bien indiquer votre CA réel.
            </p>
            {chiffreAffaires && Number(chiffreAffaires) > 0 && Number(chiffreAffaires) < CA_MINIMUM && (
              <p className="text-sm text-red-600 mt-1">
                Le chiffre d&apos;affaires minimum est de 40 000 €
              </p>
            )}
          </div>

          <div className="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-sm">
            <label htmlFor="devis-sinistres" className="block mb-3 font-semibold text-slate-900">
              Nombre de sinistres sur les 5 dernières années
            </label>
            <input
              id="devis-sinistres"
              type="number"
              value={sinistres}
              onChange={(e) => setSinistres(e.target.value)}
              min="0"
              className={`w-full rounded-xl px-4 py-3.5 transition-all ${inputFieldBg} ${inputTextDark}`}
            />
            {besoinEtude && (
              <p className="text-sm text-blue-600 mt-1 font-medium">
                Plus d&apos;un sinistre : votre dossier sera transmis à notre équipe pour une étude personnalisée. Pas de tarification immédiate.
              </p>
            )}
          </div>

          {aDesSinistres && (
            <div className="space-y-5 p-6 bg-blue-50 rounded-2xl border border-blue-600/20">
              <h3 className="font-semibold text-slate-900">
                Informations sinistres requises
              </h3>
              <div>
                <label className="block mb-2 text-sm font-medium text-slate-900">
                  Montant total des indemnisations (€) *
                </label>
                <input
                  type="number"
                  value={montantIndemnisations}
                  onChange={(e) => setMontantIndemnisations(e.target.value)}
                  min="0"
                  step="1"
                  placeholder="Ex: 15000"
                  className={`w-full rounded-xl px-4 py-3 ${inputFieldBg} ${inputTextDark}`}
                />
              </div>
              <div>
                <label className="block mb-2 text-sm font-medium text-slate-900">
                  Relevé de sinistralité *
                </label>
                <input
                  type="file"
                  accept=".pdf"
                  onChange={(e) => setReleveSinistralite(e.target.files?.[0] ?? null)}
                  className={`w-full rounded-xl px-4 py-3 ${inputFieldBg} ${inputTextDark} file:mr-4 file:py-2 file:px-4 file:rounded-lg file:border-0 file:bg-blue-600 file:text-white file:font-medium`}
                />
                <p className="text-xs text-[#171717] mt-1">
                  Document fourni par votre ancien assureur. Format PDF. Vous pourrez le transmettre à notre conseiller lors du contact.
                </p>
                {releveSinistralite && (
                  <p className="text-sm text-blue-600 mt-1 font-medium">
                    ✓ {releveSinistralite.name}
                  </p>
                )}
              </div>
            </div>
          )}

          <div className="space-y-4 rounded-2xl border border-slate-200/90 bg-white p-6 shadow-sm">
            <div className="flex items-center gap-3">
              <input
                type="checkbox"
                id="jamais"
                checked={jamaisAssure}
                onChange={(e) => setJamaisAssure(e.target.checked)}
                className="w-5 h-5 rounded border-[#d4d4d4] text-blue-600 focus:ring-blue-600"
              />
              <label htmlFor="jamais" className="text-slate-900 font-medium">
                Je n&apos;ai jamais été assuré
              </label>
            </div>
            {jamaisAssure && (
              <div className="ml-8 mt-2">
                <label htmlFor="dateCreationSociete" className="block text-sm font-medium text-slate-900 mb-1">
                  Date de création de votre société
                </label>
                <input
                  type="date"
                  id="dateCreationSociete"
                  value={dateCreationSociete}
                  onChange={(e) => setDateCreationSociete(e.target.value)}
                  className={`rounded-xl px-4 py-2.5 ${inputFieldBg} ${inputTextDark}`}
                />
                <p className="text-xs text-[#171717] mt-1">
                  Une attestation de non sinistralité sera générée automatiquement de cette date au jour de prise d&apos;effet.
                </p>
              </div>
            )}
            <div className="flex items-center gap-3">
              <input
                type="checkbox"
                id="resilie"
                checked={resilieNonPaiement}
                onChange={(e) => setResilieNonPaiement(e.target.checked)}
                className="w-5 h-5 rounded border-[#d4d4d4] text-blue-600 focus:ring-blue-600"
              />
              <label htmlFor="resilie" className="text-slate-900 font-medium">
                Ma société a été résiliée pour non-paiement
              </label>
            </div>
            <p className="text-sm text-[#171717] leading-relaxed">
              Nous acceptons les sociétés résiliées pour non-paiement pour toutes les activités. Une majoration de 10 % s&apos;applique en cas de résiliation pour non-paiement. Nous acceptons également les sociétés de nettoyage toiture.
            </p>
            <div className="flex items-start gap-3 pt-2">
              <input
                type="checkbox"
                id="reprisePasse"
                checked={reprisePasse}
                onChange={(e) => setReprisePasse(e.target.checked)}
                disabled={nbSinistres > 0}
                className="w-5 h-5 rounded border-[#d4d4d4] text-blue-600 focus:ring-blue-600 mt-0.5"
              />
              <div>
                <label htmlFor="reprisePasse" className="text-slate-900 font-medium cursor-pointer">
                  Reprise du passé (jusqu&apos;à 3 mois en arrière)
                </label>
                <p className="text-sm text-[#171717] mt-1">
                  Couverture rétroactive de vos ouvrages des 3 derniers mois, sous réserve de non sinistralité. Majoration de 40 % sur ces 3 mois.
                </p>
                {reprisePasse && nbSinistres === 0 && (
                  <p className="text-sm text-blue-600 mt-1 font-medium">
                    Une attestation de non sinistralité sera générée automatiquement sur la période reprise (3 mois).
                  </p>
                )}
                {nbSinistres > 0 && (
                  <p className="text-sm text-blue-600 mt-1 font-medium">
                    Non disponible en cas de sinistre déclaré
                  </p>
                )}
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-sm">
            <label htmlFor="activite-selection" className="block mb-4 font-semibold text-slate-900">
              Activités à assurer (max 8)
            </label>
            <div className="mb-4">
              <label htmlFor="categorie-selection" className="block mb-2 text-sm font-medium text-slate-900">
                Catégorie
              </label>
              <select
                id="categorie-selection"
                value={categorieSelectionnee}
                onChange={(e) => {
                  setCategorieSelectionnee(e.target.value)
                  setActiviteSelectionnee("")
                }}
                className={`w-full rounded-xl px-4 py-3.5 transition-all ${inputFieldBg} ${inputTextDark}`}
              >
                <option value={ALL_CATEGORIES_DEVIS}>Toutes les catégories</option>
                {CATEGORIES_DEVIS.map((categorie) => (
                  <option key={categorie} value={categorie}>
                    {categorie}
                  </option>
                ))}
              </select>
            </div>
            <div className="mb-4">
              <label htmlFor="activite-recherche" className="block mb-2 text-sm font-medium text-slate-900">
                Rechercher une activité
              </label>
              <input
                id="activite-recherche"
                type="search"
                value={activiteRecherche}
                onChange={(e) => {
                  setActiviteRecherche(e.target.value)
                  setActiviteSelectionnee("")
                }}
                placeholder="Ex : électricité, maçonnerie, étanchéité…"
                className={`w-full rounded-xl px-4 py-3.5 transition-all ${inputFieldBg} ${inputTextDark}`}
              />
            </div>
            <div className="flex flex-col sm:flex-row gap-3 mb-4">
              <select
                id="activite-selection"
                value={activiteSelectionnee}
                onChange={(e) => setActiviteSelectionnee(e.target.value)}
                className={`flex-1 rounded-xl px-4 py-3.5 transition-all ${inputFieldBg} ${inputTextDark}`}
              >
                <option value="">Sélectionnez une activité</option>
                {activitesCategorieSelectionnee.map((item) => (
                  <option key={item.activite} value={item.activite} disabled={activites.includes(item.activite)}>
                    {formatActiviteTarifLabel(item)}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={ajouterActivite}
                disabled={!activiteSelectionnee || activites.length >= 8}
                className="bg-blue-600 text-white px-6 py-3.5 rounded-xl hover:bg-blue-700 disabled:bg-slate-300 font-semibold transition-all min-h-[44px] shrink-0"
              >
                Ajouter
              </button>
            </div>
            <p className="text-xs text-slate-600 mb-3">
              {activitesCategorieSelectionnee.length} activité(s) trouvée(s).{" "}
              <Link href="/assurance-decennale/activites" className="text-blue-700 font-medium hover:underline">
                Voir le descriptif et les exclusions de chaque activité
              </Link>
            </p>
            <div className="space-y-2">
              {activites.map((act, index) => (
                <div
                  key={index}
                  className="flex justify-between items-center bg-[#e4e4e4] border border-[#d4d4d4] rounded-xl px-4 py-3"
                >
                  <span className="text-black font-medium">{act}</span>
                  <button
                    type="button"
                    onClick={() => supprimerActivite(index)}
                    className="text-blue-600 text-sm hover:underline py-2 px-3 -my-1 min-h-[44px] flex items-center"
                  >
                    Supprimer
                  </button>
                </div>
              ))}
            </div>
            {activites.length === 0 && (
              <p className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
                Sélectionnez au moins une activité pour obtenir un tarif cohérent et continuer vers la souscription.
              </p>
            )}
            <div className="mt-5 p-4 rounded-xl border border-blue-600/30 bg-blue-50">
              <p className="text-sm font-semibold text-slate-900 mb-1">Activités sur étude personnalisée</p>
              <p className="text-sm text-[#171717] mb-3">
                Pour les activités ci-dessous, le tarif indicatif est de {TAUX_ACTIVITES_SUR_ETUDE_LIBELLE} du chiffre d&apos;affaires annuel.
                Le devis définitif et les garanties sont soumis à étude.
              </p>
              <ul className="mb-3 list-disc space-y-1 pl-5 text-sm text-slate-900">
                {ACTIVITES_SUR_ETUDE.map(({ id, label, exemples }) => (
                  <li key={id}>
                    <Link href={`/etude/domaine?activite=${id}`} className="font-semibold text-blue-700 hover:underline">
                      {label}
                    </Link>
                    {" — "}{exemples}
                  </li>
                ))}
              </ul>
              <p className="mb-3 text-sm">
                <Link href="/assurance-decennale/activites#activites-sur-etude" className="font-medium text-blue-700 hover:underline">
                  Consulter les fiches de ces activités
                </Link>
              </p>
              <Link
                href="/etude/domaine"
                className="inline-flex items-center gap-2 text-blue-600 font-semibold text-sm hover:underline"
              >
                Faire une demande d&apos;étude pour une activité non listée
                <span aria-hidden>→</span>
              </Link>
            </div>
          </div>

          {besoinEtude && chiffreAffaires && Number(chiffreAffaires) >= CA_MINIMUM && (
            <div className="bg-blue-50 border border-blue-600/30 rounded-2xl p-6">
              <h3 className="font-semibold text-black mb-2">
                Étude personnalisée requise
              </h3>
              <p className="text-[#171717] text-sm">
                Avec plus d&apos;un sinistre déclaré, votre dossier nécessite une étude par notre équipe. Un conseiller vous contactera sous 24 h avec une proposition sur mesure.
              </p>
            </div>
          )}

          {!besoinEtude && tarif && chiffreAffaires && Number(chiffreAffaires) >= CA_MINIMUM && (
            <div className="bg-blue-50 border-2 border-blue-600/30 rounded-2xl p-6 shadow-lg shadow-blue-600/10">
              <h3 className="font-semibold text-black mb-4">
                Votre tarification
              </h3>
              <div className="flex items-baseline gap-2 mb-2">
                <span className="text-4xl font-bold text-blue-600 tracking-tight">
                  {tarif.primeMensuelle.toLocaleString("fr-FR")} €
                </span>
                <span className="text-[#171717]">/ mois</span>
              </div>
              <p className="text-sm text-[#171717] mb-2">
                Soit {tarif.primeAnnuelle.toLocaleString("fr-FR")} €/an — prélevé chaque mois (hors 1er paiement CB + frais)
              </p>
              {tarif.reprisePasse && tarif.supplementReprisePasse && (
                <p className="text-sm text-blue-600 mb-2 font-medium">
                  Dont reprise du passé (3 mois à +40 %) : +{tarif.supplementReprisePasse.toLocaleString("fr-FR")} €
                </p>
              )}
              <div className="text-sm text-[#171717] space-y-1">
                <p>Franchise : {tarif.franchise.toLocaleString("fr-FR")} €</p>
                <p>Plafond : {tarif.plafond.toLocaleString("fr-FR")} €</p>
              </div>
              <div className="mt-4 pt-4 border-t border-blue-600/20">
                <label htmlFor="email-devis-save" className="block text-sm font-medium text-slate-900 mb-2">Sauvegarder et recevoir un lien pour reprendre ce devis (valable {QUOTE_VALIDITY_DAYS} jours)</label>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    id="email-devis-save"
                    type="email"
                    value={emailDevis}
                    onChange={(e) => {
                      setEmailDevis(e.target.value)
                      setSendEmailDone(false)
                      setSendEmailIncident(null)
                    }}
                    placeholder="votre@email.com"
                    className={`flex-1 rounded-xl px-4 py-2.5 text-sm ${inputFieldBg} ${inputTextDark}`}
                  />
                  <button
                    type="button"
                    onClick={async (event) => {
                      if (!emailDevis) return
                      const input = event.currentTarget.form?.querySelector<HTMLInputElement>("#email-devis-save")
                      if (input && !input.reportValidity()) return
                      setSendEmailLoading(true)
                      setSendEmailDone(false)
                      setSendEmailIncident(null)
                      try {
                        const devisData = {
                          siret,
                          chiffreAffaires: Number(chiffreAffaires),
                          sinistres: Number(sinistres),
                          jamaisAssure,
                          resilieNonPaiement,
                          reprisePasse,
                          activites,
                          tarif,
                          montantIndemnisations: Number(montantIndemnisations) || 0,
                          ...(siretPrefill || {}),
                          ...(hasConversionTrackingContext(trackingContext) ? { tracking: trackingContext } : {}),
                        }
                        const res = await fetch("/api/devis/send-email", {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({
                            email: emailDevis,
                            devis: devisData,
                          }),
                        })
                        if (res.ok) setSendEmailDone(true)
                        else setSendEmailIncident(reportClientIncident("email-devis-decennale", res.status))
                      } catch {
                        setSendEmailIncident(reportClientIncident("email-devis-decennale"))
                      } finally {
                        setSendEmailLoading(false)
                      }
                    }}
                    disabled={!emailDevis || sendEmailLoading}
                    className="bg-blue-600 text-white px-4 py-2.5 rounded-xl text-sm font-semibold disabled:bg-slate-300 transition-all"
                  >
                    {sendEmailLoading ? "Envoi..." : sendEmailDone ? "Envoyé ✓" : "Sauvegarder et recevoir le lien"}
                  </button>
                </div>
                {sendEmailIncident && <div className="mt-3"><IncidentNotice incident={sendEmailIncident} /></div>}
              </div>
            </div>
          )}

          {resumeIncident && <IncidentNotice incident={resumeIncident} />}
          <button
            type="submit"
            disabled={
              loading ||
              Number(chiffreAffaires) < CA_MINIMUM ||
              activites.length === 0 ||
              (!besoinEtude && !tarif) ||
              (aDesSinistres && (!montantIndemnisations || !releveSinistralite))
            }
            className="w-full bg-blue-600 text-white py-4 rounded-2xl hover:bg-blue-700 transition-all font-semibold disabled:bg-slate-300 disabled:cursor-not-allowed shadow-lg shadow-blue-600/20"
          >
            {loading
              ? "Redirection..."
              : besoinEtude
                ? "Demander une étude"
                : "Continuer vers la souscription"}
          </button>
        </form>
        <section className="mt-10 rounded-2xl border border-slate-200 bg-white p-6">
          <h2 className="text-lg font-semibold text-slate-900 mb-2">Avant de finaliser : guides utiles</h2>
          <p className="text-sm text-slate-700 mb-4">
            Ces pages répondent aux questions les plus fréquentes avant signature (obligations, résiliation, sinistre).
          </p>
          <div className="grid gap-2 sm:grid-cols-3 text-sm">
            <Link href="/guides/obligation-decennale" className="text-blue-600 hover:underline">
              Obligation décennale
            </Link>
            <Link href="/guides/resiliation-decennale" className="text-blue-600 hover:underline">
              Résilier sa décennale
            </Link>
            <Link href="/guides/declaration-sinistre" className="text-blue-600 hover:underline">
              Déclarer un sinistre
            </Link>
          </div>
        </section>

        <DevisFaq />

        <p className="text-center text-sm text-[#171717] mt-8">
          <Link href="/" className="text-blue-600 font-medium hover:underline">
            Retour à l&apos;accueil
          </Link>
        </p>
      </div>
    </main>
  )
}

export default function DevisPage() {
  return <DevisPageContent />
}
