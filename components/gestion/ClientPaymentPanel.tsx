"use client"

import { useState } from "react"
import type { GestionPaymentLink, GestionPaymentProvenance } from "@/lib/gestion-payment-history"

export type ClientPaymentHistoryRow = {
  id: string
  amount: number
  status: string
  statusLabel?: string | null
  methodLabel?: string | null
  echeanceLabel?: string | null
  virementReference?: string | null
  provenance?: GestionPaymentProvenance
  paidAt: string | null
  createdAt: string
}

const RECENT_COUNT = 5
const euro = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" })
const parisDate = new Intl.DateTimeFormat("fr-FR", { dateStyle: "short", timeZone: "Europe/Paris" })

function formatPaymentDate(value: string) {
  const timestamp = Date.parse(value)
  return Number.isFinite(timestamp) ? parisDate.format(timestamp) : "—"
}

const originLabels = {
  mollie_confirmed: "Confirmé par Mollie",
  direct_wire: "Virement direct pointé par Gestion",
  unverified: "Aucune confirmation enregistrée",
  corrected: "Pointage corrigé par Gestion",
} as const

function PaymentStatus({ row }: { row: ClientPaymentHistoryRow }) {
  const provenance = row.provenance
  const origin = provenance?.origin
  const needsReview = origin === "unverified" || row.status === "a_verifier" || row.status === "valide"
  const statusLabel = needsReview ? "À vérifier"
    : row.statusLabel || (row.status === "paid" ? "Payé" : row.status === "pending" ? "En attente" : row.status)
  const color = needsReview || origin === "corrected" || statusLabel === "Lien expiré" ? "bg-amber-900/40 text-amber-200"
    : statusLabel === "Échoué" ? "bg-red-900/50 text-red-200"
      : row.status === "paid" ? "bg-green-900/50 text-green-300" : "bg-blue-900/50 text-sky-200"
  return (
    <div className="space-y-1">
      <span className={`inline-block rounded px-2 py-1 text-xs ${color}`}>{statusLabel}</span>
      {origin ? <p className="text-xs text-gray-200">{originLabels[origin]}</p> : null}
      {provenance?.reference ? <p className="break-all text-xs text-gray-300">Réf. Mollie : {provenance.reference}</p> : null}
      {provenance?.verifiedAt ? (
        <p className="text-xs text-gray-300">
          Vérifié le <time dateTime={provenance.verifiedAt}>{formatPaymentDate(provenance.verifiedAt)}</time>
        </p>
      ) : null}
      {provenance?.correction?.at ? (
        <p className="text-xs text-gray-300">
          Corrigé le <time dateTime={provenance.correction.at}>{formatPaymentDate(provenance.correction.at)}</time>
        </p>
      ) : null}
      {provenance?.correction?.reason ? (
        <p className="break-words text-xs text-gray-300">Motif : {provenance.correction.reason}</p>
      ) : null}
    </div>
  )
}

export function ClientPaymentPanel({
  payments,
  links,
  nextEcheance,
  busy,
  creating,
  sepaInProgress,
  canPayFromClientSpace,
  onCreate,
  onCopy,
}: {
  payments: ClientPaymentHistoryRow[]
  links: GestionPaymentLink[]
  nextEcheance: { label: string; amount: number } | null
  busy: boolean
  creating: boolean
  sepaInProgress: boolean
  canPayFromClientSpace: boolean
  onCreate: () => void
  onCopy: (url: string) => void
}) {
  const [fullHistory, setFullHistory] = useState(false)
  const visible = fullHistory ? payments : payments.slice(0, RECENT_COUNT)

  return (
    <section id="paiements-client" aria-labelledby="titre-paiements-client" className="mb-4 scroll-mt-24 rounded-xl border border-sky-800/70 bg-[#202020] p-4">
      <h2 id="titre-paiements-client" className="text-lg font-semibold text-white">Paiements du client</h2>
      <div className="mt-3 rounded-lg bg-sky-950/30 p-3">
        <h3 className="text-sm font-semibold text-white">Liens de paiement</h3>
        {links.length > 0 ? (
          <ul className="mt-2 space-y-2">
            {links.map(({ id, label, amount, checkoutUrl }) => (
              <li key={id} className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-sky-100">
                <span>{label} · {euro.format(amount)}</span>
                <a href={checkoutUrl} target="_blank" rel="noreferrer" className="text-sky-300 underline">
                  Ouvrir le lien
                </a>
                <button type="button" onClick={() => onCopy(checkoutUrl)} className="font-medium text-emerald-300 hover:text-emerald-200">
                  Copier le lien
                </button>
              </li>
            ))}
          </ul>
        ) : <p className="mt-2 text-sm text-gray-300">Aucun lien de paiement ouvert.</p>}
        {nextEcheance ? (
          <div className="mt-3 flex flex-wrap items-center gap-2 text-sm text-gray-300">
            <span>{nextEcheance.label} · {euro.format(nextEcheance.amount)}</span>
            <button type="button" onClick={onCreate} disabled={busy}
              className="rounded-lg bg-[#2563eb] px-3 py-1.5 font-semibold text-white hover:bg-[#1d4ed8] disabled:opacity-50">
              {creating ? "Envoi…" : "Créer et envoyer le lien carte"}
            </button>
          </div>
        ) : null}
        {canPayFromClientSpace ? (
          <a href="/espace-client#contrats-plateforme" target="_blank" rel="noreferrer" className="mt-2 inline-block text-sm text-sky-300 underline">
            Accès aux contrats dans l’espace client
          </a>
        ) : null}
        {sepaInProgress ? (
          <p className="mt-1 text-sm text-gray-300">Un prélèvement SEPA est en cours.</p>
        ) : links.length === 0 && !nextEcheance && !canPayFromClientSpace ? (
          <p className="mt-1 text-sm text-gray-300">Aucune échéance disponible pour créer un lien carte.</p>
        ) : null}
      </div>

      <h3 className="mb-2 mt-4 text-sm font-semibold text-white">Historique des paiements</h3>
      {visible.length === 0 ? <p className="text-sm text-gray-300">Aucun paiement enregistré.</p> : (
        <div className="overflow-x-auto rounded-lg border border-gray-700">
          <table className="w-full min-w-[34rem] text-left text-sm">
            <thead>
              <tr className="border-b border-gray-700">
                {["Date", "Échéance ou contrat", "Mode", "Montant", "Statut"].map((label) => (
                  <th key={label} scope="col" className="p-3 font-medium text-gray-200">{label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visible.map((row) => (
                <tr key={row.id} className="border-b border-gray-700/50 last:border-0">
                  <td className="whitespace-nowrap p-3">{formatPaymentDate(row.paidAt || row.createdAt)}</td>
                  <td className="p-3">{row.echeanceLabel || "—"}</td>
                  <td className="p-3">
                    {row.methodLabel || "—"}
                    {row.virementReference ? <p className="text-xs text-gray-300">Réf. {row.virementReference}</p> : null}
                  </td>
                  <td className="whitespace-nowrap p-3">{euro.format(row.amount)}</td>
                  <td className="p-3"><PaymentStatus row={row} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {payments.length > RECENT_COUNT ? (
        <button type="button" aria-expanded={fullHistory} onClick={() => setFullHistory((open) => !open)}
          className="mt-2 text-sm font-medium text-sky-300 underline">
          {fullHistory ? "Afficher les 5 derniers paiements" : `Afficher les ${payments.length} paiements`}
        </button>
      ) : null}
    </section>
  )
}
