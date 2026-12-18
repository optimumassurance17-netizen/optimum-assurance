"use client"

import { useState, useEffect } from "react"
import { useRouter } from "next/navigation"
import Link from "next/link"
import { useSession } from "next-auth/react"
import { Header } from "@/components/Header"
import { Stepper } from "@/components/Stepper"
import { Breadcrumb } from "@/components/Breadcrumb"
import { IncidentNotice } from "@/components/IncidentNotice"
import { reportClientIncident, type ClientIncident } from "@/lib/client-incident"
import type { SouscriptionData } from "@/lib/types"
import { STORAGE_KEYS, FRAIS_GESTION_PRELEVEMENT } from "@/lib/types"
import { inputFieldBg, inputTextDark } from "@/lib/form-input-styles"
import { getIbanValidationMessage, normalizeIban } from "@/lib/iban"
import { readResponseJson } from "@/lib/read-response-json"
import { trackConversion } from "@/lib/conversion-tracking"
import { safeRepriseHref } from "@/lib/decennale-reprise"
import { nombreEcheancesAnnuellesDecennale, periodiciteDecennale, primeEcheanceDecennale } from "@/lib/premium"
import { slimStoredSignature } from "@/lib/signature-session-storage"

export default function MandatSepaPage() {
  const router = useRouter()
  const { status: sessionStatus } = useSession()
  const [data, setData] = useState<(SouscriptionData & { signature?: string }) | null>(null)
  const [iban, setIban] = useState("")
  const [titulaire, setTitulaire] = useState("")
  const [accepteSepa, setAccepteSepa] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [incident, setIncident] = useState<ClientIncident | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const periodicite = periodiciteDecennale(data?.signedContractData?.periodicitePrelevement)
  const premierePeriode = periodicite === "trimestriel" ? "1er trimestre" : "1er mois"
  const nombreEcheances = nombreEcheancesAnnuellesDecennale(periodicite)

  useEffect(() => {
    if (typeof window === "undefined") return
    trackConversion("mandat_sepa_started", { product: "decennale", source: "mandat-sepa" })

    const applyPayload = (payload: SouscriptionData) => {
      const slim = slimStoredSignature(payload as SouscriptionData & Record<string, unknown>)
      try {
        sessionStorage.setItem(STORAGE_KEYS.signature, JSON.stringify(slim))
      } catch {
        // Le formulaire s'affiche même si le navigateur refuse d'enregistrer le dossier.
      }
      const holder =
        typeof slim.representantLegal === "string" && slim.representantLegal.trim()
          ? slim.representantLegal
          : typeof slim.raisonSociale === "string"
            ? slim.raisonSociale
            : ""
      queueMicrotask(() => {
        setLoadError(null)
        setData(slim)
        setTitulaire(holder)
        try {
          const saved = JSON.parse(sessionStorage.getItem(STORAGE_KEYS.mandatSepa) || "null") as {
            iban?: string; titulaireCompte?: string; contractNumero?: string
          } | null
          if (!saved || saved.contractNumero !== slim.signedContractNumero) return
          if (saved.iban) setIban(saved.iban)
          if (saved.titulaireCompte) setTitulaire(saved.titulaireCompte)
        } catch {
          // Un brouillon inaccessible ne doit pas empêcher la saisie.
        }
      })
    }

    if (sessionStatus === "loading") return
    try {
      const stored = JSON.parse(sessionStorage.getItem(STORAGE_KEYS.signature) || "null") as SouscriptionData | null
      if (stored?.signedContractNumero && Number(stored.tarif?.primeAnnuelle) > 0) {
        applyPayload(stored)
        return
      }
    } catch {
      // Reconstituer le dossier depuis le serveur si le brouillon est illisible.
    }

    if (sessionStatus === "unauthenticated") {
      router.replace(`/connexion?callbackUrl=${encodeURIComponent("/mandat-sepa")}`)
      return
    }

    let cancelled = false
    void (async () => {
      try {
        const res = await fetch("/api/client/decennale-paiement-session")
        const json = await readResponseJson<{
          available?: boolean
          reason?: string
          signaturePayload?: SouscriptionData
        }>(res)
        if (cancelled) return
        if (res.ok && json.available && json.signaturePayload) {
          applyPayload(json.signaturePayload)
          return
        }
        if (json.reason === "deja_paye") {
          router.replace("/espace-client")
          return
        }
        try {
          const reprise = await fetch("/api/client/decennale-reprise")
          const body = await readResponseJson<{ href?: string }>(reprise)
          if (cancelled) return
          if (
            reprise.ok &&
            body.href &&
            body.href !== "/mandat-sepa" &&
            body.href !== "/paiement"
          ) {
            router.replace(safeRepriseHref(body.href, "/mandat-sepa"))
            return
          }
        } catch {
          // On reste sur la page et on explique l'échec.
        }
        setLoadError("Le mandat SEPA n'a pas pu être ouvert. Réessayez.")
      } catch {
        if (!cancelled) setLoadError("Le mandat SEPA n'a pas pu être ouvert. Réessayez.")
      }
    })()

    return () => {
      cancelled = true
    }
  }, [router, sessionStatus, attempt])

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    setIncident(null)
    const primeAnnuelle = data?.tarif?.primeAnnuelle ?? 0
    if (!data?.signedContractNumero || !(primeAnnuelle > 0)) {
      setError("Le montant du contrat est introuvable. Réessayez depuis votre espace client.")
      return
    }

    const ibanClean = normalizeIban(iban)
    const ibanErr = getIbanValidationMessage(ibanClean)
    if (ibanErr) {
      setError(ibanErr)
      return
    }
    const titulaireTrim = titulaire.trim()
    if (!titulaireTrim) {
      setError("Le titulaire du compte est requis")
      return
    }
    if (titulaireTrim.length > 128) {
      setError("Le nom du titulaire doit comporter au maximum 128 caractères.")
      return
    }
    if (!accepteSepa) {
      setError("Vous devez accepter le mandat SEPA")
      return
    }

    try {
      sessionStorage.setItem(STORAGE_KEYS.mandatSepa, JSON.stringify({
        iban: ibanClean,
        titulaireCompte: titulaireTrim,
        accepteMandat: true,
        contractNumero: data.signedContractNumero,
      }))
    } catch {
      setError(null)
      setIncident(reportClientIncident("mandat-sepa"))
      return
    }
    setError(null)
    trackConversion("mandat_sepa_completed", {
      product: "decennale",
      source: "mandat-sepa",
      metadata: { primeAnnuelle },
    })
    router.push("/paiement")
  }

  if (!data) {
    return (
      <main className="min-h-screen bg-slate-50">
        <Header />
        <div className="max-w-2xl mx-auto px-6 py-16">
          {loadError ? (
            <>
              <h1 className="text-3xl font-semibold mb-4 text-black">IBAN et mandat SEPA</h1>
              <div className="p-4 bg-red-50 border border-red-200 rounded-xl text-red-700 text-sm">
                {loadError}
              </div>
              <button
                type="button"
                onClick={() => setAttempt((current) => current + 1)}
                className="mt-6 w-full bg-[#2563eb] text-white py-4 rounded-xl hover:bg-[#1d4ed8] transition font-medium"
              >
                Réessayer
              </button>
              <p className="text-center text-sm text-[#171717] mt-6">
                <Link href="/espace-client" className="text-[#2563eb] hover:underline">
                  Retour à l&apos;espace client
                </Link>
              </p>
              <p className="text-center text-sm mt-4">
                <Link href="/mandat-sepa/independant" className="text-[#2563eb] hover:underline">
                  Mon contrat a été activé en gestion : signer sans paiement
                </Link>
              </p>
            </>
          ) : (
            <p className="text-[#171717] text-center">Chargement...</p>
          )}
        </div>
      </main>
    )
  }

  const premierMontant = primeEcheanceDecennale(data.tarif?.primeAnnuelle ?? 0, periodicite) + FRAIS_GESTION_PRELEVEMENT

  return (
    <main className="min-h-screen bg-slate-50">
      <Header />

      <div className="max-w-2xl mx-auto px-6 py-12">
        <Breadcrumb items={[
          { label: "Accueil", href: "/" },
          { label: "Devis", href: "/devis" },
          { label: "Souscription", href: "/souscription" },
          { label: "Signature", href: "/signature" },
          { label: "IBAN & Mandat SEPA" },
        ]} />
        <Stepper currentStep="mandat-sepa" />
        <h1 className="text-3xl font-semibold mb-2 text-black">
          IBAN et mandat SEPA
        </h1>
        <p className="text-[#171717] mb-6">
          Renseignez l&apos;IBAN pour les <strong>prélèvements SEPA {periodicite}s</strong> (après le premier règlement par carte), avec reconduction automatique annuelle.
        </p>
        <p className="mb-6 text-sm">
          <Link href="/mandat-sepa/independant" className="text-[#2563eb] hover:underline">
            Mon contrat a été activé en gestion : signer sans paiement
          </Link>
        </p>

        <div className="bg-blue-50 border border-blue-200 rounded-2xl p-4 mb-6">
          <p className="text-sm text-blue-900 leading-relaxed">
            <strong>Information importante :</strong> pour obtenir votre attestation rapidement, le{" "}
            <strong>premier paiement doit être effectué par carte bancaire</strong> à l&apos;étape suivante.
            Les prélèvements SEPA concernent ensuite les échéances restantes.
          </p>
        </div>

        <div className="bg-[#f5f5f5] border border-[#d4d4d4] rounded-2xl p-6 mb-6">
          <h2 className="font-semibold text-black mb-3">Récapitulatif</h2>
          <dl className="grid gap-2 text-sm">
            <div className="flex justify-between">
              <dt className="text-[#171717]">Société</dt>
              <dd className="font-medium text-black">{data.raisonSociale}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-[#171717]">Prime annuelle</dt>
              <dd className="font-medium text-black">{data.tarif?.primeAnnuelle?.toLocaleString("fr-FR")} €</dd>
            </div>
          </dl>
        </div>

        <form onSubmit={handleSubmit} className="space-y-6">
          <div className="p-4 bg-slate-100 rounded-xl border border-slate-200">
            <h3 className="font-medium text-black mb-2">Paiement {periodicite}</h3>
            <p className="text-sm text-[#171717] mb-3">
              <strong>{nombreEcheances} échéances par an</strong> : le <strong>{premierePeriode}</strong> (avec {FRAIS_GESTION_PRELEVEMENT} € de frais de gestion) est réglé par <strong>carte bancaire</strong> à l&apos;étape suivante. Les <strong>échéances suivantes</strong> sont prélevées par <strong>SEPA {periodicite}</strong> sur l&apos;IBAN ci-dessous (1/{nombreEcheances} de la prime annuelle par échéance), avec <strong>reconduction automatique annuelle</strong>.
            </p>
            <p className="text-sm font-medium text-black">
              1er montant à régler par carte : {premierMontant.toLocaleString("fr-FR")} €
            </p>
          </div>

          <div className="p-4 bg-slate-100 rounded-xl border border-slate-200">
            <h3 className="font-medium text-black mb-3">Mandat SEPA</h3>
            <div>
              <label htmlFor="mandat-iban" className="block mb-2 text-sm font-medium text-black">IBAN *</label>
              <input
                id="mandat-iban"
                aria-describedby="mandat-iban-aide"
                type="text"
                value={iban}
                onChange={(e) => setIban(e.target.value.toUpperCase())}
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                placeholder="FR76 1234 5678 9012 3456 7890 123"
                className={`w-full rounded-xl px-4 py-3 font-mono ${inputFieldBg} ${inputTextDark}`}
              />
              <p id="mandat-iban-aide" className="mt-1 text-sm text-slate-700">
                Les IBAN français et non français de la zone SEPA peuvent être saisis. Mollie confirme ensuite la compatibilité avec le prélèvement.
              </p>
            </div>
            <div className="mt-4">
              <label htmlFor="mandat-titulaire" className="block mb-2 text-sm font-medium text-black">Titulaire du compte *</label>
              <input
                id="mandat-titulaire"
                type="text"
                value={titulaire}
                onChange={(e) => setTitulaire(e.target.value)}
                placeholder="Nom du titulaire ou raison sociale"
                className={`w-full rounded-xl px-4 py-3 ${inputFieldBg} ${inputTextDark}`}
              />
            </div>
            <div className="flex items-start gap-3 mt-4">
              <input
                type="checkbox"
                id="sepa-mandat"
                checked={accepteSepa}
                onChange={(e) => setAccepteSepa(e.target.checked)}
                className="w-5 h-5 mt-0.5 rounded border-[#E5E0D8] text-[#2563eb] focus:ring-[#2563eb]"
              />
              <label htmlFor="sepa-mandat" className="text-sm text-black">
                En signant ce mandat, vous autorisez Optimum Assurance à envoyer des instructions à votre banque pour débiter votre compte et votre banque à débiter votre compte conformément aux instructions d&apos;Optimum Assurance. Vous bénéficiez du droit d&apos;être remboursé par votre banque selon les conditions de votre accord avec elle.
              </label>
            </div>
          </div>

          {error && (
            <div role="alert" className="p-4 bg-red-50 border border-red-200 rounded-xl text-red-700 text-sm">
              {error}
            </div>
          )}
          {incident && <IncidentNotice incident={incident} />}

          <button
            type="submit"
            className="w-full bg-[#2563eb] text-white py-4 rounded-xl hover:bg-[#1d4ed8] transition font-medium"
          >
            Signer le mandat et continuer vers le paiement
          </button>
        </form>

        <p className="text-center text-sm text-[#171717] mt-6">
          <Link href="/signature" className="text-[#2563eb] hover:underline">
            Retour à la signature
          </Link>
        </p>
      </div>
    </main>
  )
}
