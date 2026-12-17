"use client"

import { Suspense, useState, type FormEvent } from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { Header } from "@/components/Header"
import { ClientSpaceCreationPanel } from "@/components/ClientSpaceCreationPanel"
import {
  ACTIVITES_SUR_ETUDE,
  METHODES_NUISIBLES_SUR_ETUDE,
  TAUX_ACTIVITES_SUR_ETUDE,
  TAUX_ACTIVITES_SUR_ETUDE_LIBELLE,
} from "@/lib/activites-sur-etude"
import { readResponseJson } from "@/lib/read-response-json"

const MIN_DESCRIPTION = 20
const formatEuros = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" })

type ActiviteSurEtudeId = (typeof ACTIVITES_SUR_ETUDE)[number]["id"]
type ChiffreAffairesProps = {
  caSaisi: string
  caAnnuel: number | undefined
  setCaSaisi: (valeur: string) => void
}

function ActivitesSurEtudeInputs(props: ChiffreAffairesProps) {
  const activitePresaisie = useSearchParams()?.get("activite") ?? null
  const activiteInitiale = ACTIVITES_SUR_ETUDE.find(({ id }) => id === activitePresaisie)?.id
  return <ActivitesSurEtudeChoix key={activiteInitiale} activiteInitiale={activiteInitiale} {...props} />
}

function ActivitesSurEtudeChoix({ activiteInitiale, caAnnuel, caSaisi, setCaSaisi }: ChiffreAffairesProps & {
  activiteInitiale: ActiviteSurEtudeId | undefined
}) {
  const [activites, setActivites] = useState<ActiviteSurEtudeId[]>(activiteInitiale ? [activiteInitiale] : [])
  return (
    <div className="space-y-4 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-900">
      <fieldset className="space-y-2">
        <legend className="mb-2 font-semibold">Lutte contre les nuisibles et traitement des bois</legend>
        {ACTIVITES_SUR_ETUDE.map(({ id, label, exemples }) => (
          <label key={id} className="flex items-start gap-2">
            <input
              type="checkbox"
              name="activiteSurEtude"
              value={id}
              checked={activites.includes(id)}
              onChange={(e) => {
                const checked = e.target.checked
                setActivites((actuelles) => checked ? [...actuelles, id] : actuelles.filter((actuelle) => actuelle !== id))
              }}
              className="mt-1"
            />
            <span>{label} <span className="text-slate-600">— {exemples}</span></span>
          </label>
        ))}
      </fieldset>
      <fieldset className="flex flex-wrap gap-x-4 gap-y-2">
        <legend className="mb-2 font-semibold">Méthodes utilisées (facultatif)</legend>
        {METHODES_NUISIBLES_SUR_ETUDE.map((methode) => (
          <label key={methode} className="flex items-center gap-2">
            <input type="checkbox" name="methodeNuisibles" value={methode} />
            {methode}
          </label>
        ))}
      </fieldset>
      <div>
        <label htmlFor="ca-domaine" className="block text-sm font-medium text-black mb-2">
          Chiffre d&apos;affaires annuel estimé (€) <span className="text-[#333333] font-normal">(facultatif)</span>
        </label>
        <input
          id="ca-domaine"
          type="text"
          inputMode="numeric"
          value={caSaisi}
          onChange={(e) => setCaSaisi(e.target.value.replace(/[^\d\s]/g, ""))}
          placeholder="Ex. 120000"
          className="w-full border border-[#d4d4d4] rounded-xl px-4 py-3 focus:ring-2 focus:ring-[#2563eb]/50 focus:border-[#2563eb] outline-none bg-[#e4e4e4] text-[#0a0a0a]"
        />
      </div>
      {activites.length > 0 && (
        <div className="border-t border-slate-200 pt-3">
          <p>Tarif indicatif : {TAUX_ACTIVITES_SUR_ETUDE_LIBELLE} du chiffre d&apos;affaires annuel, appliqué une seule fois.</p>
          <p role="status" className="mt-1 font-semibold">
            {caAnnuel === undefined
              ? "Renseignez votre chiffre d’affaires pour obtenir une estimation."
              : `Estimation annuelle : ${formatEuros.format(caAnnuel * TAUX_ACTIVITES_SUR_ETUDE)}`}
          </p>
          <p className="mt-1 text-slate-600">Le devis définitif et les garanties sont soumis à étude.</p>
        </div>
      )}
    </div>
  )
}

export default function EtudeDomainePage() {
  const [email, setEmail] = useState("")
  const [telephone, setTelephone] = useState("")
  const [raisonSociale, setRaisonSociale] = useState("")
  const [siret, setSiret] = useState("")
  const [descriptionActivite, setDescriptionActivite] = useState("")
  const [chiffreAffairesApprox, setChiffreAffairesApprox] = useState("")
  const [commentaire, setCommentaire] = useState("")
  const [submitting, setSubmitting] = useState(false)
  const [submitted, setSubmitted] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const caSaisi = Number(chiffreAffairesApprox.replace(/\s/g, ""))
  const caAnnuel = Number.isSafeInteger(caSaisi) && caSaisi > 0 ? caSaisi : undefined

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (!email.trim() || !email.includes("@")) {
      setError("Veuillez entrer une adresse email valide.")
      return
    }
    const formData = new FormData(e.currentTarget)
    const activitesCochees = formData.getAll("activiteSurEtude")
    const methodesCochees = formData.getAll("methodeNuisibles")
    const activites = ACTIVITES_SUR_ETUDE.filter(({ id }) => activitesCochees.includes(id))
    const methodes = METHODES_NUISIBLES_SUR_ETUDE.filter((methode) => methodesCochees.includes(methode))
    const description = descriptionActivite.trim()
    if (activites.length === 0 && description.length < MIN_DESCRIPTION) {
      setError(`Décrivez votre activité ou domaine en au moins ${MIN_DESCRIPTION} caractères pour que nous puissions étudier votre dossier.`)
      return
    }
    const descriptionPourEtude = [
      activites.length > 0 ? `Activités déclarées : ${activites.map(({ label }) => label).join(", ")}.` : "",
      methodes.length > 0 ? `Méthodes utilisées : ${methodes.join(", ")}.` : "",
      description,
    ].filter(Boolean).join("\n")
    setError(null)
    setSubmitting(true)
    try {
      const res = await fetch("/api/etude", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: email.trim(),
          raisonSociale: raisonSociale.trim() || undefined,
          siret: siret.replace(/\D/g, "").slice(0, 14) || undefined,
          data: {
            type: "domaine_non_liste",
            descriptionActivite: descriptionPourEtude,
            telephone: telephone.trim() || undefined,
            chiffreAffairesApprox: caAnnuel,
            commentaire: commentaire.trim() || undefined,
          },
        }),
      })
      const json = await readResponseJson<{ error?: string }>(res)
      if (!res.ok) throw new Error(json.error || "Erreur lors de l'envoi")
      setSubmitted(true)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erreur lors de l'envoi")
    } finally {
      setSubmitting(false)
    }
  }

  if (submitted) {
    return (
      <main className="min-h-screen bg-slate-50">
        <Header />
        <div className="max-w-2xl mx-auto px-6 py-12">
          <div className="bg-white border border-slate-200 rounded-2xl p-8 shadow-sm">
            <div className="w-16 h-16 bg-emerald-100 rounded-full flex items-center justify-center mx-auto mb-6">
              <svg className="w-8 h-8 text-emerald-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
              </svg>
            </div>
            <h1 className="text-2xl font-semibold text-black text-center mb-4">Demande enregistrée</h1>
            <p className="text-[#171717] text-center mb-8">
              Notre équipe va étudier la faisabilité de votre assurance décennale pour votre activité. Nous vous recontactons{" "}
              <strong>sous 24 h</strong> à l&apos;adresse <strong>{email}</strong>.
            </p>
            <Link
              href="/"
              className="block w-full bg-[#2563eb] text-white py-3 rounded-xl hover:bg-[#1d4ed8] transition text-center font-medium"
            >
              Retour à l&apos;accueil
            </Link>
            <ClientSpaceCreationPanel
              email={email}
              raisonSociale={raisonSociale}
              siret={siret}
              telephone={telephone}
              intro="Le compte est créé automatiquement avec cet e-mail. Le mot de passe arrive par email."
            />
          </div>
        </div>
      </main>
    )
  }

  return (
    <main className="min-h-screen bg-slate-50">
      <Header />

      <div className="max-w-2xl mx-auto px-4 sm:px-6 py-10 sm:py-12">
        <nav className="text-sm text-[#333333] mb-6">
          <Link href="/" className="text-[#2563eb] hover:underline">
            Accueil
          </Link>
          <span className="mx-2">/</span>
          <Link href="/devis" className="text-[#2563eb] hover:underline">
            Devis décennale
          </Link>
          <span className="mx-2">/</span>
          <span className="text-[#0a0a0a]">Activité non listée</span>
        </nav>

        <div className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 shadow-sm">
          <div className="w-14 h-14 bg-[#dbeafe] rounded-full flex items-center justify-center mb-5">
            <svg className="w-7 h-7 text-[#2563eb]" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M8.228 9c.549-1.165 2.03-2 3.772-2 2.21 0 4 1.343 4 3 0 1.4-1.278 2.575-3.006 2.907-.542.104-.994.54-.994 1.093m0 3h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
              />
            </svg>
          </div>

          <h1 className="text-2xl sm:text-3xl font-semibold text-black mb-3">Vous ne trouvez pas votre domaine d&apos;activité ?</h1>
          <p className="text-[#171717] mb-6 leading-relaxed">
            Notre liste couvre plus de 100 métiers du BTP, mais chaque situation est unique. Décrivez votre activité : nous vérifions la faisabilité
            d&apos;une assurance décennale et vous proposons une étude personnalisée.
          </p>

          <form onSubmit={handleSubmit} className="space-y-5">
            <Suspense fallback={null}>
              <ActivitesSurEtudeInputs caSaisi={chiffreAffairesApprox} setCaSaisi={setChiffreAffairesApprox} caAnnuel={caAnnuel} />
            </Suspense>
            <div>
              <label htmlFor="desc" className="block text-sm font-medium text-black mb-2">
                Décrivez votre activité ou métier
              </label>
              <textarea
                id="desc"
                value={descriptionActivite}
                onChange={(e) => setDescriptionActivite(e.target.value)}
                rows={5}
                aria-describedby="desc-aide"
                placeholder="Ex. : traitement de punaises de lit, intervention sur charpente, rénovation de monuments historiques…"
                className="w-full border border-[#d4d4d4] rounded-xl px-4 py-3 focus:ring-2 focus:ring-[#2563eb]/50 focus:border-[#2563eb] outline-none bg-[#e4e4e4] text-[#0a0a0a] placeholder:text-[#404040]"
              />
              <p id="desc-aide" className="text-xs text-[#333333] mt-1">
                Si vous n’avez pas coché d’activité, saisissez au moins {MIN_DESCRIPTION} caractères.
              </p>
            </div>

            <div>
              <label htmlFor="email-domaine" className="block text-sm font-medium text-black mb-2">
                Email professionnel <span className="text-[#2563eb]">*</span>
              </label>
              <input
                id="email-domaine"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                autoComplete="email"
                className="w-full border border-[#d4d4d4] rounded-xl px-4 py-3 focus:ring-2 focus:ring-[#2563eb]/50 focus:border-[#2563eb] outline-none bg-[#e4e4e4] text-[#0a0a0a]"
              />
            </div>

            <div>
              <label htmlFor="tel-domaine" className="block text-sm font-medium text-black mb-2">
                Téléphone <span className="text-[#333333] font-normal">(facultatif)</span>
              </label>
              <input
                id="tel-domaine"
                type="tel"
                value={telephone}
                onChange={(e) => setTelephone(e.target.value)}
                autoComplete="tel"
                className="w-full border border-[#d4d4d4] rounded-xl px-4 py-3 focus:ring-2 focus:ring-[#2563eb]/50 focus:border-[#2563eb] outline-none bg-[#e4e4e4] text-[#0a0a0a]"
              />
            </div>

            <div className="grid sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="rs-domaine" className="block text-sm font-medium text-black mb-2">
                  Raison sociale <span className="text-[#333333] font-normal">(facultatif)</span>
                </label>
                <input
                  id="rs-domaine"
                  type="text"
                  value={raisonSociale}
                  onChange={(e) => setRaisonSociale(e.target.value)}
                  className="w-full border border-[#d4d4d4] rounded-xl px-4 py-3 focus:ring-2 focus:ring-[#2563eb]/50 focus:border-[#2563eb] outline-none bg-[#e4e4e4] text-[#0a0a0a]"
                />
              </div>
              <div>
                <label htmlFor="siret-domaine" className="block text-sm font-medium text-black mb-2">
                  SIRET <span className="text-[#333333] font-normal">(facultatif)</span>
                </label>
                <input
                  id="siret-domaine"
                  type="text"
                  inputMode="numeric"
                  value={siret}
                  onChange={(e) => setSiret(e.target.value.replace(/\D/g, "").slice(0, 14))}
                  className="w-full border border-[#d4d4d4] rounded-xl px-4 py-3 focus:ring-2 focus:ring-[#2563eb]/50 focus:border-[#2563eb] outline-none bg-[#e4e4e4] text-[#0a0a0a] font-mono"
                />
              </div>
            </div>

            <div>
              <label htmlFor="com-domaine" className="block text-sm font-medium text-black mb-2">
                Précisions <span className="text-[#333333] font-normal">(facultatif)</span>
              </label>
              <textarea
                id="com-domaine"
                value={commentaire}
                onChange={(e) => setCommentaire(e.target.value)}
                rows={3}
                placeholder="Contexte du chantier, zone d'intervention, contraintes particulières…"
                className="w-full border border-[#d4d4d4] rounded-xl px-4 py-3 focus:ring-2 focus:ring-[#2563eb]/50 focus:border-[#2563eb] outline-none bg-[#e4e4e4] text-[#0a0a0a] placeholder:text-[#404040]"
              />
            </div>

            {error && <p className="text-sm text-red-600">{error}</p>}

            <button
              type="submit"
              disabled={submitting}
              className="w-full bg-[#2563eb] text-white py-3.5 rounded-xl hover:bg-[#1d4ed8] disabled:bg-gray-400 transition font-semibold"
            >
              {submitting ? "Envoi en cours…" : "Envoyer ma demande d'étude"}
            </button>
          </form>

          <p className="text-xs text-[#333333] mt-6 text-center">
            En envoyant ce formulaire, vous acceptez d&apos;être recontacté par Optimum Assurance concernant votre demande.
          </p>

          <Link href="/devis" className="block text-center text-[#2563eb] text-sm mt-6 font-medium hover:underline">
            ← Retour au devis décennale
          </Link>
        </div>
      </div>
    </main>
  )
}
