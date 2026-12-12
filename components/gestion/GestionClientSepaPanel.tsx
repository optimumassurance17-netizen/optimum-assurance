"use client"

import { useEffect, useState } from "react"
import type { GestionClientSepa } from "@/lib/gestion-client-sepa"

const date = new Intl.DateTimeFormat("fr-FR", { dateStyle: "medium", timeZone: "Europe/Paris" })
const dateTime = new Intl.DateTimeFormat("fr-FR", { dateStyle: "short", timeStyle: "short", timeZone: "Europe/Paris" })
const signatureDate = new Intl.DateTimeFormat("fr-FR", { dateStyle: "medium", timeZone: "UTC" })
const euros = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" })
const button = "rounded-lg border border-gray-500 px-3 py-1.5 text-sm font-medium text-white hover:border-sky-400 disabled:opacity-50"

const calendarLabels = {
  none: "Aucun échéancier SEPA enregistré sur cette fiche.",
  active: "Échéancier SEPA actif dans Gestion.",
  pending: "Échéancier en attente de mandat dans Gestion.",
  stopped: "Échéancier arrêté dans Gestion.",
  unknown: "État de l’échéancier à vérifier dans Gestion.",
} satisfies Record<GestionClientSepa["calendar"], string>

const nextLabels = {
  "no-calendar": "Aucun échéancier SEPA enregistré.",
  stopped: "Échéancier arrêté.",
  "payment-locked": "Un paiement est déjà référencé pour l’échéancier. Sa nature et son résultat ne sont pas confirmés ici.",
  incident: "Un incident est enregistré sur l’échéancier.",
  "no-date": "Aucune date d’échéance SEPA n’est enregistrée.",
  "verify-mandate": "Date non affichée tant que le mandat n’est pas vérifié chez Mollie.",
  "mandate-not-usable": "Le mandat rattaché à l’échéancier n’est pas confirmé valide.",
  "test-mode": "Le mode test ne permet pas de prévoir un prélèvement bancaire.",
  uncertain: "Aucune date future fiable n’a pu être déterminée à partir de l’échéancier.",
} satisfies Record<Exclude<GestionClientSepa["nextDebit"]["state"], "scheduled">, string>

const mollieLabels = {
  "not-requested": "Statut Mollie non vérifié.",
  "not-configured": "La consultation Mollie n’est pas configurée.",
  "not-linked": "Aucun compte Mollie vérifiable n’est rattaché à cet échéancier.",
  unavailable: "Impossible de vérifier les mandats chez Mollie. Leur statut reste inconnu.",
}

const mandateLabels = { valid: "Valide", pending: "En attente", invalid: "Invalide" }

function SepaDetails({ data }: { data: GestionClientSepa }) {
  const { mollie, lastDebit, nextDebit } = data
  return (
    <div className="mt-4 space-y-4">
      <div>
        <h3 className="font-medium text-white">Mandats SEPA</h3>
        <p>{calendarLabels[data.calendar]}</p>
        {data.currentReference && (
          <p>Mandat rattaché à l’échéancier : <span className="break-all font-mono">{data.currentReference}</span></p>
        )}
        {data.hasIncident && <p className="text-amber-200">Incident enregistré sur l’échéancier.</p>}
        {data.hasPaymentLock && <p>Un paiement est référencé en attente de traitement.</p>}
        {mollie.state === "verified" ? (
          <div className="mt-2">
            <p>
              Lecture Mollie le <time dateTime={mollie.checkedAt}>{dateTime.format(new Date(mollie.checkedAt))}</time>
              {mollie.mode === "test" && " · mode test"}
            </p>
            {mollie.mandates.length ? (
              <ul className="mt-1 list-disc space-y-1 pl-5">
                {mollie.mandates.map((mandate) => (
                  <li key={mandate.reference} className="break-words">
                    <span className="break-all font-mono">{mandate.reference}</span> · {mandateLabels[mandate.status]}
                    {mandate.signatureDate && (
                      <> · signé le <time dateTime={mandate.signatureDate}>{signatureDate.format(new Date(mandate.signatureDate))}</time></>
                    )}
                    {mandate.reference === data.currentReference && " · rattaché à l’échéancier"}
                  </li>
                ))}
              </ul>
            ) : (
              <p>{mollie.partial ? "Aucun mandat SEPA dans la partie consultée." : "Aucun mandat SEPA renvoyé pour ce compte Mollie."}</p>
            )}
            {mollie.current === "missing" && <p>Le mandat rattaché à l’échéancier n’a pas été retrouvé chez Mollie.</p>}
            {mollie.current === "unverified" && <p>Le mandat rattaché à l’échéancier n’a pas pu être vérifié.</p>}
            {mollie.partial && <p className="text-gray-300">Lecture partielle des mandats de ce compte.</p>}
          </div>
        ) : <p className="mt-2">{mollieLabels[mollie.state]}</p>}
      </div>
      <dl className="grid gap-3 sm:grid-cols-2">
        <div>
          <dt className="font-medium text-white">Dernier prélèvement SEPA enregistré</dt>
          <dd>
            {lastDebit.state === "recorded" ? (
              <>
                <time dateTime={lastDebit.debit.paidAt}>{date.format(new Date(lastDebit.debit.paidAt))}</time>
                {" · "}{euros.format(lastDebit.debit.amount)}
                <span className="block break-all font-mono text-xs">{lastDebit.debit.reference}</span>
                <span className="block text-xs text-gray-300">Enregistré comme encaissé dans Gestion.</span>
              </>
            ) : lastDebit.state === "unverified"
              ? "Aucun encaissement SEPA n’a pu être identifié avec certitude dans l’historique consulté."
              : "Aucun encaissement SEPA identifié dans Gestion."}
          </dd>
        </div>
        <div>
          <dt className="font-medium text-white">Prochain prélèvement SEPA</dt>
          <dd>
            {nextDebit.state === "scheduled" ? (
              <>
                Échéance du <time dateTime={nextDebit.dueAt}>{date.format(new Date(nextDebit.dueAt))}</time>
                {" · "}{euros.format(nextDebit.amount)}
                <span className="block text-xs text-gray-300">Prévision d’échéancier, pas une date de débit garantie.</span>
              </>
            ) : nextLabels[nextDebit.state]}
          </dd>
        </div>
      </dl>
    </div>
  )
}

function SepaContent({ clientId }: { clientId: string }) {
  const [data, setData] = useState<GestionClientSepa | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [request, setRequest] = useState({ verify: false })

  useEffect(() => {
    const controller = new AbortController()
    async function load() {
      try {
        const query = request.verify ? "?verifier=mollie" : ""
        const response = await fetch(`/api/gestion/clients/${encodeURIComponent(clientId)}/mandats-sepa${query}`, {
          cache: "no-store",
          signal: controller.signal,
        })
        if (!response.ok) throw new Error()
        const result = await response.json() as GestionClientSepa
        if (!controller.signal.aborted) setData(result)
      } catch {
        if (!controller.signal.aborted) {
          setData(null)
          setError("Impossible de consulter le suivi SEPA.")
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false)
      }
    }
    void load()
    return () => controller.abort()
  }, [clientId, request])

  function reload(verify: boolean) {
    setLoading(true)
    setError(null)
    setRequest({ verify })
  }

  const canVerify = data && data.mollie.state !== "not-linked" && data.mollie.state !== "not-configured"

  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="suivi-sepa-client-titre" className="text-lg font-semibold text-white">Mandats et prélèvements SEPA</h2>
          <p className="text-sm text-gray-300">Lecture seule. Un mandat valide ne confirme pas un encaissement.</p>
        </div>
        {canVerify && (
          <button type="button" className={button} disabled={loading} onClick={() => reload(true)}>
            {loading ? "Vérification en cours…" : "Vérifier chez Mollie"}
          </button>
        )}
      </div>
      <div aria-live="polite" aria-busy={loading}>
        {loading && !data && <p className="mt-3">Chargement du suivi SEPA…</p>}
        {error && <p className="mt-3 text-red-200">{error}</p>}
        {data && <SepaDetails data={data} />}
      </div>
      {error && (
        <button type="button" className={`${button} mt-2`} onClick={() => reload(request.verify)}>Réessayer</button>
      )}
    </>
  )
}

export function GestionClientSepaPanel({ clientId }: { clientId: string }) {
  return (
    <section
      id="suivi-sepa-client"
      aria-labelledby="suivi-sepa-client-titre"
      className="scroll-mt-24 rounded-xl border border-gray-700 bg-[#252525] p-4 text-sm text-gray-200"
    >
      <SepaContent key={clientId} clientId={clientId} />
    </section>
  )
}
