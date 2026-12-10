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
import { readResponseJson } from "@/lib/read-response-json"
import { trackConversion } from "@/lib/conversion-tracking"
import { safeRepriseHref } from "@/lib/decennale-reprise"
import { nombreEcheancesAnnuellesDecennale, periodiciteDecennale, primeEcheanceDecennale } from "@/lib/premium"
import { slimStoredSignature } from "@/lib/signature-session-storage"
import { getIbanValidationMessage, normalizeIban } from "@/lib/iban"

interface MandatSepaStored {
  iban: string
  titulaireCompte: string
}

function normalizeMandat(raw: unknown, contractNumero: string): MandatSepaStored | null {
  if (!raw || typeof raw !== "object") return null
  const m = raw as Record<string, unknown>
  if (m.accepteMandat !== true || m.contractNumero !== contractNumero ||
    typeof m.iban !== "string" || typeof m.titulaireCompte !== "string") return null
  const titulaireCompte = m.titulaireCompte.trim()
  if (!titulaireCompte || titulaireCompte.length > 128 || getIbanValidationMessage(m.iban)) return null
  return { iban: normalizeIban(m.iban), titulaireCompte }
}

export default function PaiementPage() {
  const router = useRouter()
  const { data: authSession, status: sessionStatus } = useSession()
  const [data, setData] = useState<(SouscriptionData & { signature?: string }) | null>(null)
  const [mandat, setMandat] = useState<MandatSepaStored | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [incident, setIncident] = useState<ClientIncident | null>(null)
  const periodicite = periodiciteDecennale(data?.signedContractData?.periodicitePrelevement)
  const premierePeriode = periodicite === "trimestriel" ? "1er trimestre" : "1er mois"
  const primeAnnuelle = data?.tarif?.primeAnnuelle ?? 0
  const montantEcheance = primeEcheanceDecennale(primeAnnuelle, periodicite)
  const premierMontant = montantEcheance + FRAIS_GESTION_PRELEVEMENT

  useEffect(() => {
    if (typeof window === "undefined") return
    trackConversion("payment_started", { product: "decennale", source: "payment-page" })

    if (sessionStatus === "loading") return
    if (sessionStatus === "unauthenticated") {
      router.replace("/connexion?callbackUrl=/paiement")
      return
    }

    let cancelled = false
    void (async () => {
      let payload: SouscriptionData | null = null
      try {
        payload = JSON.parse(sessionStorage.getItem(STORAGE_KEYS.signature) || "null") as SouscriptionData | null
      } catch {
        // Les anciens brouillons illisibles sont reconstruits côté serveur.
      }
      if (!payload?.signedContractNumero || !((payload.tarif?.primeAnnuelle ?? 0) > 0)) {
        try {
          const res = await fetch("/api/client/decennale-paiement-session")
          const json = await readResponseJson<{
            available?: boolean
            reason?: string
            signaturePayload?: SouscriptionData
          }>(res)
          if (cancelled) return
          if (json.reason === "deja_paye") {
            router.replace("/espace-client")
            return
          }
          if (res.ok && json.available && json.signaturePayload?.signedContractNumero) {
            payload = slimStoredSignature(json.signaturePayload as SouscriptionData & Record<string, unknown>)
            sessionStorage.setItem(STORAGE_KEYS.signature, JSON.stringify(payload))
          } else {
            const reprise = await fetch("/api/client/decennale-reprise")
            const body = await readResponseJson<{ href?: string }>(reprise)
            if (!cancelled) router.replace(reprise.ok ? safeRepriseHref(body.href, "/paiement") : "/espace-client")
            return
          }
        } catch {
          if (!cancelled) router.replace("/mandat-sepa")
          return
        }
      }

      if (cancelled) return
      let normalized: MandatSepaStored | null = null
      try {
        normalized = normalizeMandat(
          JSON.parse(sessionStorage.getItem(STORAGE_KEYS.mandatSepa) || "null"),
          payload.signedContractNumero || "",
        )
      } catch {
        // Le mandat doit être signé de nouveau si le brouillon est illisible.
      }
      if (!normalized) {
        router.replace("/mandat-sepa")
        return
      }
      setMandat(normalized)
      setData(payload)
    })()
    return () => { cancelled = true }
  }, [router, sessionStatus])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!data?.tarif || !mandat) return
    if (!authSession?.user?.id) {
      window.location.assign(`/connexion?callbackUrl=${encodeURIComponent("/paiement")}`)
      return
    }

    setLoading(true)
    setError(null)
    setIncident(null)

    let responseStatus: number | undefined
    try {
      const baseUrl = typeof window !== "undefined" ? window.location.origin : ""
      const amount = premierMontant

      const payload: Record<string, unknown> = {
        amount,
        description: `Assurance décennale — ${premierePeriode} (CB) - ${data.raisonSociale}`,
        redirectUrl: `${baseUrl}/confirmation`,
        metadata: {
          /** Webhook : crée Document facture_decennale + email (ne pas réutiliser pour le flux DO). */
          type: "decennale_premier_trimestre",
          siret: data.siret,
          raisonSociale: data.raisonSociale,
          email: data.email,
          periodicite,
          primeAnnuelle: String(primeAnnuelle),
          fraisGestion: String(FRAIS_GESTION_PRELEVEMENT),
          premierPaiementCarte: "true",
          contractNumero: data.signedContractNumero || "",
          prelevementsSuivantsSepa: periodicite,
          /** Pour création mandat SEPA Mollie (webhook) — métadonnées Mollie = chaînes */
          iban: mandat.iban,
          titulaireCompte: mandat.titulaireCompte,
          accepteMandat: true,
          userId: authSession.user.id,
        },
        customerEmail: data.email,
        method: "creditcard",
      }
      sessionStorage.setItem(
        STORAGE_KEYS.paiementOptions,
        JSON.stringify({
          periodicite,
          primeAnnuelle,
          premierPaiementCarte: true,
        })
      )

      const res = await fetch("/api/mollie/create-payment", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      })
      responseStatus = res.status

      if (res.status === 401) {
        window.location.assign(`/connexion?callbackUrl=${encodeURIComponent("/paiement")}`)
        return
      }

      const result = await readResponseJson<{
        error?: string
        checkoutUrl?: string
        id?: string
        alreadyPaid?: boolean
      }>(res)

      if (result.alreadyPaid) {
        window.location.assign("/espace-client")
        return
      }

      if (!res.ok) {
        if (res.status >= 500) throw new Error("Paiement non confirmé")
        setError(result.error || "Le paiement ne peut pas être ouvert. Vérifiez votre dossier dans votre espace client.")
        return
      }

      if (result.checkoutUrl) {
        sessionStorage.setItem("mollie_payment_id", result.id ?? "")
        trackConversion("payment_redirected", {
          product: "decennale",
          source: "mollie-creditcard",
          metadata: { amount },
        })
        window.location.href = result.checkoutUrl
      } else {
        setIncident(reportClientIncident("paiement", responseStatus))
      }
    } catch {
      setIncident(reportClientIncident("paiement", responseStatus))
    } finally {
      setLoading(false)
    }
  }

  if (!data || !mandat) {
    return (
      <main className="min-h-screen bg-slate-50 flex items-center justify-center">
        <p className="text-[#171717]">Chargement...</p>
      </main>
    )
  }

  return (
    <main className="min-h-screen bg-slate-50">
      <Header />

      <div className="max-w-2xl mx-auto px-6 py-12">
        <Breadcrumb items={[
          { label: "Accueil", href: "/" },
          { label: "Devis", href: "/devis" },
          { label: "Souscription", href: "/souscription" },
          { label: "Signature", href: "/signature" },
          { label: "IBAN & SEPA", href: "/mandat-sepa" },
          { label: "Paiement" },
        ]} />
        <Stepper currentStep="paiement" />
        <h1 className="text-3xl font-semibold mb-2 text-black">
          Paiement
        </h1>
        <p className="text-black mb-6">
          Le {premierePeriode} (avec frais de gestion) est réglé par <strong>carte bancaire</strong> (Mollie). Les échéances suivantes sont prélevées par <strong>SEPA {periodicite}</strong> sur l’IBAN du mandat, avec <strong>reconduction automatique annuelle</strong>.
        </p>

        <div className="bg-[#f5f5f5] border border-[#d4d4d4] rounded-2xl p-6 mb-6">
          <h2 className="font-semibold text-black mb-3">Récapitulatif de votre souscription</h2>
          <dl className="grid gap-2 text-sm">
            <div className="flex justify-between">
              <dt className="text-black">Société</dt>
              <dd className="font-medium text-black">{data.raisonSociale}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-black">SIRET</dt>
              <dd className="font-mono text-black">{data.siret}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-black">Activités</dt>
              <dd className="text-black text-right">
                {Array.isArray(data.activites)
                  ? data.activites.filter((item) => typeof item === "string" && item.trim()).join(", ") || "—"
                  : "—"}
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-black">Prime annuelle</dt>
              <dd className="font-medium text-black">{data.tarif?.primeAnnuelle?.toLocaleString("fr-FR")} €</dd>
            </div>
          </dl>
        </div>

        <div className="bg-[#f5f5f5] border border-[#d4d4d4] rounded-2xl p-6 mb-6">
          <h3 className="font-semibold text-black mb-3">Coordonnées bancaires (prélèvements suivants et reconduction)</h3>
          <dl className="grid gap-2 text-sm">
            <div className="flex justify-between">
              <dt className="text-black">IBAN</dt>
              <dd className="font-mono text-black">{mandat.iban.replace(/(.{4})/g, "$1 ").trim()}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-black">Titulaire</dt>
              <dd className="font-medium text-black">{mandat.titulaireCompte}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-black">Périodicité</dt>
              <dd className="font-medium text-black capitalize">{periodicite} ({nombreEcheancesAnnuellesDecennale(periodicite)} échéances / an)</dd>
            </div>
          </dl>
          <Link href="/mandat-sepa" className="text-sm text-[#2563eb] font-medium hover:underline mt-3 inline-block">
            Modifier les coordonnées bancaires
          </Link>
        </div>

        <div className="bg-[#f5f5f5] border border-[#d4d4d4] rounded-2xl p-6 mb-8">
          <p className="text-2xl font-bold text-black">
            {premierMontant.toLocaleString("fr-FR")} €
          </p>
          <p className="text-sm text-black">
            1er règlement par <strong>carte bancaire</strong> ({premierePeriode} + {FRAIS_GESTION_PRELEVEMENT} € de frais de gestion)
          </p>
          <p className="text-sm text-black mt-1">
            Puis <strong>prélèvements SEPA {periodicite}s</strong> de {montantEcheance.toLocaleString("fr-FR")} € sur l’IBAN ci-dessus (mandat SEPA), en reconduction automatique annuelle.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-6">
          <p className="text-sm text-black">
            Paiement sécurisé : {premierePeriode} par carte bancaire (Mollie), puis prélèvements SEPA {periodicite}s automatiques sur l’IBAN indiqué.
          </p>

          {error && (
            <div role="alert" className="p-4 bg-red-50 border border-red-200 rounded-xl text-red-700">
              {error}
            </div>
          )}
          {incident && <IncidentNotice incident={incident} />}

          <button
            type="submit"
            disabled={loading || !mandat}
            className="w-full bg-[#2563eb] text-white py-4 rounded-xl hover:bg-[#1d4ed8] transition font-medium disabled:bg-slate-300 disabled:cursor-not-allowed"
          >
            {loading ? "Redirection vers Mollie..." : `Payer le ${premierePeriode} par carte`}
          </button>
        </form>

        <p className="text-center text-sm text-black mt-6">
          Paiement sécurisé par Mollie
        </p>
      </div>
    </main>
  )
}
