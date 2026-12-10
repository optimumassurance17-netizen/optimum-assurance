"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { Header } from "@/components/Header"
import { IncidentNotice } from "@/components/IncidentNotice"
import { reportClientIncident, type ClientIncident } from "@/lib/client-incident"
import { STORAGE_KEYS } from "@/lib/types"
import { readResponseJson } from "@/lib/read-response-json"

function readPaymentSession(key: string) {
  try { return sessionStorage.getItem(key) } catch { return null }
}

function clearPaymentSession(...keys: string[]) {
  // Le statut vérifié chez Mollie ne dépend pas du stockage navigateur.
  try { for (const key of keys) sessionStorage.removeItem(key) } catch { /* non bloquant */ }
}

export default function ConfirmationPage() {
  const [status, setStatus] = useState<"loading" | "success" | "pending" | "failed" | "unknown">("loading")
  const [incident, setIncident] = useState<ClientIncident | null>(null)

  const [isRegularisation, setIsRegularisation] = useState(false)
  const [isDevisDo, setIsDevisDo] = useState(false)
  const [isDevisDoFlow, setIsDevisDoFlow] = useState(false)
  /** Retour Mollie pour contrat plateforme (Prisma / webhook) */
  const [isInsuranceContractFlow, setIsInsuranceContractFlow] = useState(false)
  const [isDecennaleCard, setIsDecennaleCard] = useState(false)

  useEffect(() => {
    if (typeof window === "undefined") return
    if (readPaymentSession("mollie_payment_type") === "devis_do") {
      queueMicrotask(() => setIsDevisDoFlow(true))
    }
  }, [])

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const paymentId =
      params.get("payment_id") ||
      params.get("paymentId") ||
      params.get("id") ||
      readPaymentSession("mollie_payment_id")
    const paymentType = readPaymentSession("mollie_payment_type")
    const controller = new AbortController()

    const checkStatus = async () => {
      if (paymentId) {
        let responseStatus: number | undefined
        try {
          const res = await fetch(`/api/mollie/payment-status?id=${encodeURIComponent(paymentId)}`, { signal: controller.signal })
          responseStatus = res.status
          const data = await readResponseJson<{
            status?: string
            metadata?: Record<string, string>
          }>(res)
          if (controller.signal.aborted) return
          if (!res.ok || !["paid", "pending", "open", "authorized", "failed", "expired", "canceled"].includes(data?.status ?? "")) {
            throw new Error("Statut de paiement non vérifiable")
          }

          const insuranceMeta =
            data.metadata?.type === "insurance_contract" || paymentType === "insurance_contract"
          if (insuranceMeta) {
            setIsInsuranceContractFlow(true)
            if (data.status === "paid") {
              setStatus("success")
              clearPaymentSession("mollie_payment_id", "mollie_payment_type", STORAGE_KEYS.insuranceContract)
              return
            }
            if (data.status === "pending" || data.status === "open" || data.status === "authorized") {
              setStatus("pending")
              return
            }
            if (data.status === "failed" || data.status === "expired" || data.status === "canceled") {
              setStatus("failed")
              return
            }
            setStatus("pending")
            return
          }

          if (data.status === "paid") {
            const isDoPayment = data.metadata?.type === "devis_do" || paymentType === "devis_do"
            if (isDoPayment) {
              setIsDevisDo(true)
              setStatus("success")
              clearPaymentSession("mollie_payment_id", "mollie_payment_type", "mollie_payment_document_id")
              return
            }
            const isRegularisation =
              data.metadata?.type === "regularisation" || data.metadata?.type === "echeance_carte" ||
              params.get("regularisation") === "1" ||
              !!readPaymentSession("mollie_regularisation_attestation")

            if (isRegularisation) {
              setIsRegularisation(true)
              clearPaymentSession("mollie_regularisation_attestation", "mollie_payment_id")
              setStatus("success")
              return
            }
            // Le retour de caisse est informatif. Le serveur finalise le contrat et l'attestation.
            setIsDecennaleCard(data.metadata?.type === "decennale_premier_trimestre")
            setStatus("success")
            clearPaymentSession(
              STORAGE_KEYS.devis, STORAGE_KEYS.souscription, STORAGE_KEYS.signature,
              STORAGE_KEYS.mandatSepa, STORAGE_KEYS.paiementOptions, "mollie_payment_id",
            )
          } else if (data.status === "pending" || data.status === "open" || data.status === "authorized") {
            setStatus("pending")
          } else {
            if (paymentType === "devis_do") setIsDevisDo(true)
            setStatus("failed")
          }
        } catch {
          if (!controller.signal.aborted) {
            setIncident(reportClientIncident("verification-paiement", responseStatus))
            setStatus("unknown")
          }
        }
      } else {
        setStatus("unknown")
      }
    }

    void checkStatus()
    return () => controller.abort()
  }, [])

  return (
    <main className="min-h-screen bg-slate-50">
      <Header />

      <div className="max-w-xl mx-auto px-6 py-16 text-center">
        {status === "loading" && (
          <p className="text-[#171717]">Vérification du paiement...</p>
        )}

        {status === "success" && (
          <>
            <div className="w-20 h-20 bg-[#E8F5E9] rounded-full flex items-center justify-center mx-auto mb-6">
              <svg
                className="w-10 h-10 text-[#2E7D32]"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M5 13l4 4L19 7"
                />
              </svg>
            </div>
            <h1 className="text-3xl font-semibold text-black mb-4">
              {isInsuranceContractFlow
                ? "Paiement enregistré"
                : isDevisDo
                  ? "Paiement confirmé"
                  : isRegularisation
                    ? "Régularisation confirmée"
                    : "Paiement confirmé"}
            </h1>
            <p className="text-[#171717] mb-8">
              {isInsuranceContractFlow ? (
                <>
                  Votre virement lié au contrat plateforme a été enregistré par Mollie. Le contrat sera activé après réception effective des
                  fonds ; vous recevrez alors vos documents (attestation, facture) et pourrez les télécharger depuis votre espace client.
                </>
              ) : isDevisDo ? (
                "Votre paiement pour le devis dommage ouvrage a été enregistré avec succès. Votre dossier sera traité en cours."
              ) : isRegularisation ? (
                "Mollie confirme le règlement. Retrouvez le statut actualisé de votre attestation dans votre espace client."
              ) : isDecennaleCard
                ? "Mollie confirme votre premier règlement par carte. Suivez la mise en place du SEPA et retrouvez votre attestation dans votre espace client dès qu’elle est disponible."
                : "Mollie confirme votre paiement. Retrouvez le suivi de votre dossier dans votre espace client."}
            </p>
            <div className="flex gap-4 justify-center flex-wrap">
              <Link
                href="/espace-client"
                className="inline-block bg-[#2563eb] text-white px-8 py-3 rounded-xl hover:bg-[#1d4ed8] transition font-medium"
              >
                Accéder à mon espace client
              </Link>
              <Link
                href="/"
                className="inline-block border-2 border-[#2563eb] text-[#2563eb] px-8 py-3 rounded-xl hover:bg-[#dbeafe] transition font-medium"
              >
                Retour à l&apos;accueil
              </Link>
            </div>
          </>
        )}

        {status === "pending" && (
          <>
            <div className="w-20 h-20 bg-[#dbeafe] rounded-full flex items-center justify-center mx-auto mb-6">
              <svg
                className="w-10 h-10 text-[#2563eb]"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"
                />
              </svg>
            </div>
            <h1 className="text-3xl font-semibold text-black mb-4">
              {isInsuranceContractFlow
                ? "Virement en attente"
                : isDevisDoFlow
                  ? "Virement en attente"
                  : "Paiement en cours"}
            </h1>
            <p className="text-[#171717] mb-8">
              {isInsuranceContractFlow ? (
                <>
                  Votre dossier concerne le <strong>contrat plateforme</strong> (virement Mollie). Les fonds sont en cours de
                  réception. Votre contrat sera activé automatiquement après encaissement ; vous serez informé par email.
                </>
              ) : isDevisDoFlow ? (
                <>
                  Vous avez choisi un <strong>paiement par virement bancaire</strong> (Mollie). Effectuez le
                  virement selon les coordonnées et la référence indiquées sur la page Mollie ou reçues par
                  email. Votre attestation dommage ouvrage sera disponible après <strong>réception des fonds</strong>
                  sur le compte Mollie. Vous recevrez un email de confirmation à ce moment-là.
                </>
              ) : (
                <>
                  Votre paiement est en cours de traitement. Vous recevrez une confirmation par email une fois
                  celui-ci finalisé.
                </>
              )}
            </p>
            <div className="flex gap-4 justify-center flex-wrap">
              {(isDevisDoFlow || isInsuranceContractFlow) && (
                <Link
                  href="/espace-client"
                  className="inline-block border-2 border-[#2563eb] text-[#2563eb] px-8 py-3 rounded-xl hover:bg-[#dbeafe] transition font-medium"
                >
                  Retour à l&apos;espace client
                </Link>
              )}
              <Link
                href="/"
                className="inline-block bg-[#2563eb] text-white px-8 py-3 rounded-xl hover:bg-[#1d4ed8] transition font-medium"
              >
                Retour à l&apos;accueil
              </Link>
            </div>
          </>
        )}

        {status === "unknown" && (
          <>
            <div className="mx-auto mb-6 flex h-20 w-20 items-center justify-center rounded-full bg-blue-100">
              <svg
                className="h-10 w-10 text-blue-600"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
                />
              </svg>
            </div>
            <h1 className="text-3xl font-semibold text-black mb-4">
              {incident ? "Paiement à vérifier" : "Page inaccessible"}
            </h1>
            {incident ? (
              <div className="mb-8 text-left"><IncidentNotice incident={incident} /></div>
            ) : (
              <p className="text-[#171717] mb-8">
                Cette page est réservée au retour après paiement. Si vous venez de finaliser un paiement, vérifiez son état dans votre espace client.
              </p>
            )}
            <Link
              href="/"
              className="inline-block bg-[#2563eb] text-white px-8 py-3 rounded-xl hover:bg-[#1d4ed8] transition font-medium"
            >
              Retour à l&apos;accueil
            </Link>
          </>
        )}

        {status === "failed" && (
          <>
            <div className="w-20 h-20 bg-red-100 rounded-full flex items-center justify-center mx-auto mb-6">
              <svg
                className="w-10 h-10 text-red-600"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M6 18L18 6M6 6l12 12"
                />
              </svg>
            </div>
            <h1 className="text-3xl font-semibold text-black mb-4">
              Paiement échoué
            </h1>
            <p className="text-[#171717] mb-8">
              Votre paiement n&apos;a pas pu être finalisé. Vous pouvez réessayer
              ou choisir un autre mode de paiement.
            </p>
            <Link
              href={isDevisDo || isInsuranceContractFlow ? "/espace-client" : "/paiement"}
              className="inline-block bg-[#2563eb] text-white px-8 py-3 rounded-xl hover:bg-[#1d4ed8] transition font-medium"
            >
              {isDevisDo || isInsuranceContractFlow ? "Retour à l'espace client" : "Réessayer le paiement"}
            </Link>
            {isDevisDo && (
              <p className="text-sm text-[#171717] mt-4">
                Vous pourrez réessayer le paiement depuis votre espace client en cliquant sur le devis dommage ouvrage.
              </p>
            )}
            {isInsuranceContractFlow && (
              <p className="text-sm text-[#171717] mt-4 max-w-md mx-auto">
                Depuis l&apos;espace client, section contrats plateforme, vous pouvez relancer le virement Mollie tant que le contrat est
                en statut « approuvé ».
              </p>
            )}
          </>
        )}
      </div>
    </main>
  )
}
