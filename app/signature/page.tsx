"use client"

import { useState, useEffect } from "react"
import { useRouter } from "next/navigation"
import { useSession } from "next-auth/react"
import Link from "next/link"
import { Header } from "@/components/Header"
import { Stepper } from "@/components/Stepper"
import { Breadcrumb } from "@/components/Breadcrumb"
import { IncidentNotice } from "@/components/IncidentNotice"
import { reportClientIncident, type ClientIncident } from "@/lib/client-incident"
import { DevoirConseil } from "@/components/DevoirConseil"
import type { SouscriptionData } from "@/lib/types"
import { STORAGE_KEYS } from "@/lib/types"
import { InsuranceContractParcoursBanner } from "@/components/insurance/InsuranceContractParcoursBanner"
import type { InsuranceContractSnapshot } from "@/lib/insurance-contract-types"
import { readResponseJson } from "@/lib/read-response-json"
import { trackConversion } from "@/lib/conversion-tracking"
import { safeRepriseHref } from "@/lib/decennale-reprise"
import { SignatureCommitmentNotice } from "@/components/esign/SignatureCommitmentNotice"

export default function SignaturePage() {
  const router = useRouter()
  const { status } = useSession()
  const [insuranceSnapshot, setInsuranceSnapshot] = useState<InsuranceContractSnapshot | null>(null)
  const [souscription, setSouscription] = useState<SouscriptionData | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [incident, setIncident] = useState<ClientIncident | null>(null)
  const [devoirConseilAccepte, setDevoirConseilAccepte] = useState(false)

  useEffect(() => {
    if (status === "loading") return
    if (status === "unauthenticated") {
      router.replace("/connexion?callbackUrl=/signature")
      return
    }
    if (typeof window === "undefined") return
    let snapshotProduct: InsuranceContractSnapshot["productType"] | undefined
    try {
      const insRaw = sessionStorage.getItem(STORAGE_KEYS.insuranceContract)
      if (insRaw) {
        const parsed = JSON.parse(insRaw) as InsuranceContractSnapshot
        if (parsed?.contractId && parsed?.contractNumber && parsed?.status) {
          setInsuranceSnapshot(parsed)
          snapshotProduct = parsed.productType
        }
      }
    } catch {
      /* ignore */
    }
    const stored = sessionStorage.getItem(STORAGE_KEYS.signature) || sessionStorage.getItem(STORAGE_KEYS.souscription)
    if (!stored) {
      const doRaw = sessionStorage.getItem(STORAGE_KEYS.doSouscription)
      if (doRaw) {
        router.replace("/souscription-dommage-ouvrage")
        return
      }
      if (snapshotProduct === "do") {
        router.replace("/espace-client?suite=do")
        return
      }
      void (async () => {
        try {
          const res = await fetch("/api/client/decennale-reprise")
          const body = await readResponseJson<{ href?: string }>(res)
          router.replace(res.ok ? safeRepriseHref(body.href, "/signature") : "/devis?from=espace-client")
        } catch {
          router.replace("/devis?from=espace-client")
        }
      })()
      return
    }
    void (async () => {
      try {
        const data = JSON.parse(stored) as SouscriptionData
        if (data.insuranceProduct !== "do") {
          try {
            const pendingRes = await fetch("/api/client/pending-signatures")
            const pendingBody = await readResponseJson<{
              items?: { signatureFlow?: string; signatureLink?: string }[]
            }>(pendingRes)
            const resume = pendingRes.ok
              ? pendingBody.items?.find((item) => item.signatureFlow === "decennale" && item.signatureLink)
              : null
            if (resume?.signatureLink) {
              router.replace(resume.signatureLink)
              return
            }
          } catch {
            /* le formulaire reste utilisable */
          }
        }
        setSouscription(data)
        trackConversion("signature_started", {
          product: data.insuranceProduct === "do" ? "do" : "decennale",
          source: "signature-page",
        })
      } catch {
        router.replace("/devis?from=espace-client")
      }
    })()
  }, [router, status])

  const handleSignContract = async () => {
    if (!souscription) return
    if (souscription.insuranceProduct === "do") {
      router.push("/espace-client")
      return
    }

    setLoading(true)
    setError(null)
    setIncident(null)

    try {
      await fetch("/api/devoir-conseil/log", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          page: "signature",
          produit: "decennale",
          sourcePage: "signature_page",
          sourcePath: "/signature",
          needsSummary:
            "Signature du parcours décennale après validation activités, garanties et exclusions.",
          recommendedProduct: "decennale",
          suitabilityScore: 0.96,
          context: {
            source: "signature_page",
            finalStepBeforeSign: true,
            insuranceProduct: "decennale",
            activitesCount: Array.isArray(souscription.activites) ? souscription.activites.length : 0,
            hasDoProject: Boolean(souscription.doProjectName),
          },
        }),
      })
    } catch {
      /* non bloquant */
    }

    let responseStatus: number | undefined
    try {
      const res = await fetch("/api/sign/create-request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ souscription }),
      })
      responseStatus = res.status

      const result = await readResponseJson<{
        error?: string
        signatureRequestId?: string
        contractNumero?: string
        contractData?: string
        signatureLink?: string
      }>(res)

      if (!res.ok) {
        if (res.status >= 500) throw new Error("Signature non confirmée")
        setError(result.error || "La signature ne peut pas être ouverte. Vérifiez votre dossier dans votre espace client.")
        setLoading(false)
        return
      }

      const dataWithSignature = {
        ...souscription,
        signatureRequestId: result.signatureRequestId,
        signedContractNumero: result.contractNumero,
        signedContractData: result.contractData,
        dateSignature: new Date().toISOString(),
      }
      try {
        sessionStorage.setItem(STORAGE_KEYS.signature, JSON.stringify(dataWithSignature))
      } catch {
        // Le lien de signature suffit si le navigateur refuse le dossier.
      }
      trackConversion("signature_completed", {
        product: "decennale",
        source: "signature-request-created",
        metadata: { contractNumero: result.contractNumero || "" },
      })

      if (result.signatureLink) {
        window.location.href = result.signatureLink
      } else {
        throw new Error("Lien de signature non reçu")
      }
    } catch {
      setIncident(reportClientIncident("signature", responseStatus))
      setLoading(false)
    }
  }

  if (status === "loading" || !souscription) {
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
        <Breadcrumb
          items={
            souscription.insuranceProduct === "do"
              ? [
                  { label: "Accueil", href: "/" },
                  { label: "Devis DO", href: "/devis-dommage-ouvrage" },
                  { label: "Souscription DO", href: "/souscription-dommage-ouvrage" },
                  { label: "Espace client" },
                ]
              : [
                  { label: "Accueil", href: "/" },
                  { label: "Devis", href: "/devis" },
                  { label: "Souscription", href: "/souscription" },
                  { label: "Signature" },
                ]
          }
        />
        <Stepper
          parcours={souscription.insuranceProduct === "do" ? "do" : "decennale"}
          currentStep={souscription.insuranceProduct === "do" ? "virement" : "signature"}
        />
        <h1 className="text-3xl font-semibold mb-2 text-black">
          {souscription.insuranceProduct === "do" ? "Prochaine étape" : "Signature numérique"}
        </h1>
        <p className="text-[#171717] mb-8">
          {souscription.insuranceProduct === "do"
            ? "Signez le devis dommage ouvrage, puis réglez par un virement unique Mollie depuis l'espace client une fois le dossier accepté."
            : "Signez électroniquement votre contrat d’assurance décennale sur notre page de signature sécurisée."}
        </p>

        {insuranceSnapshot ? (
          <InsuranceContractParcoursBanner
            snapshot={insuranceSnapshot}
            souscriptionProduct={souscription.insuranceProduct === "do" ? "do" : "decennale"}
          />
        ) : null}

        <div className="bg-[#f5f5f5] border border-[#d4d4d4] rounded-2xl p-6 mb-8">
          <h3 className="font-medium text-black mb-4">
            Récapitulatif du contrat
          </h3>
          <ul className="space-y-2 text-[#171717] text-sm">
            <li>Assuré : {souscription.raisonSociale}</li>
            {souscription.insuranceProduct === "do" && souscription.doProjectName ? (
              <>
                <li>Chantier : {souscription.doProjectName}</li>
                {souscription.doProjectAddress ? <li>Adresse chantier : {souscription.doProjectAddress}</li> : null}
              </>
            ) : null}
            <li>
              {souscription.insuranceProduct === "do" ? (
                <>
                  Virement unique :{" "}
                  {souscription.tarif?.primeAnnuelle != null
                    ? `${souscription.tarif.primeAnnuelle.toLocaleString("fr-FR")} €`
                    : "—"}
                </>
              ) : (
                <>
                  Prime :{" "}
                  {souscription.tarif?.primeMensuelle != null
                    ? `${souscription.tarif.primeMensuelle.toLocaleString("fr-FR")} €/mois`
                    : souscription.tarif?.primeAnnuelle != null
                      ? `${Math.round((souscription.tarif.primeAnnuelle / 12) * 100) / 100} €/mois`
                      : "—"}{" "}
                  (équivalent
                  {souscription.tarif?.primeAnnuelle != null
                    ? ` · ${souscription.tarif.primeAnnuelle.toLocaleString("fr-FR")} €/an`
                    : ""}
                  )
                  {` — prélèvement ${souscription.tarif?.primeMensuelle ?? (souscription.tarif?.primeAnnuelle ? Math.round((souscription.tarif.primeAnnuelle / 12) * 100) / 100 : "—")} €/mois`}
                </>
              )}
            </li>
            {souscription.insuranceProduct !== "do" ? (
              <li>Activités : {souscription.activites?.join(", ") || "—"}</li>
            ) : (
              <li>Produit : dommage ouvrage (plateforme)</li>
            )}
          </ul>
        </div>

        {souscription.insuranceProduct === "do" ? (
          <div className="bg-[#ebe6e0] border border-[#d4d4d4] rounded-2xl p-6 mb-8">
            <p className="text-sm text-[#171717]">
              Signez d&apos;abord le devis. Le virement unique et l&apos;attestation, après réception des
              fonds, sont dans l&apos;espace client.
            </p>
          </div>
        ) : null}

        {souscription.insuranceProduct !== "do" ? (
          <>
            <div className="mb-6"><SignatureCommitmentNotice /></div>
            <DevoirConseil
              produit="decennale"
              checkboxId="devoir-conseil-signature"
              checked={devoirConseilAccepte}
              onCheckedChange={setDevoirConseilAccepte}
              labelCheckbox="Je confirme avoir pris connaissance du récapitulatif, des garanties et exclusions avant de signer."
            />
          </>
        ) : null}

        <div className="bg-[#ebe6e0] border border-[#d4d4d4] rounded-2xl p-6 mb-8 mt-6">
          <p className="text-sm text-[#171717] mb-4">
            {souscription.insuranceProduct === "do"
              ? "Ouvrez l'espace client pour signer le devis. Le virement unique s'y fait après cette signature, une fois le dossier accepté."
              : "Ce bouton ouvre la page de signature sans signer le contrat. Vous pourrez y consulter le PDF et confirmer votre signature avant de poursuivre vers le mandat SEPA et le paiement."}
          </p>
          <button
            type="button"
            onClick={handleSignContract}
            disabled={loading || (souscription.insuranceProduct !== "do" && !devoirConseilAccepte)}
            className="w-full bg-[#2563eb] text-white py-4 rounded-xl hover:bg-[#1d4ed8] transition font-medium disabled:bg-slate-300 disabled:cursor-not-allowed"
          >
            {loading
              ? "Préparation en cours..."
              : souscription.insuranceProduct === "do"
                ? "Accéder à mon espace client"
                : "Ouvrir la page de signature"}
          </button>
        </div>

        {error && (
          <div role="alert" className="p-4 bg-red-50 border border-red-200 rounded-xl text-red-700 text-sm mb-6">
            {error}
          </div>
        )}
        {incident && <div className="mb-6"><IncidentNotice incident={incident} /></div>}

        <p className="text-center text-sm text-[#171717]">
          <Link
            href={souscription.insuranceProduct === "do" ? "/souscription-dommage-ouvrage" : "/souscription"}
            className="text-[#2563eb] hover:underline"
          >
            Retour à la souscription
          </Link>
        </p>
      </div>
    </main>
  )
}
