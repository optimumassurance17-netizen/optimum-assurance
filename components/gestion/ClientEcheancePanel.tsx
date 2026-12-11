"use client"

import { useState } from "react"
import { echeanceDomId, type ClientEcheance } from "@/lib/client-echeances"
import type { MollieEcheanceReading } from "@/lib/gestion-echeance-mollie"

export type GestionEcheance = Pick<ClientEcheance, "id" | "label" | "amount" | "dueDate" | "paid" | "paidAt"> &
  Partial<Pick<ClientEcheance, "cardLinkStatus" | "checkoutUrl" | "cardLinkSentAt" | "sepaInProgress" | "sepaFailure" | "clientNotifiedAt" | "paidMethod" | "unverifiedCardPointage" | "manualPointageId" | "canRecheckValidatedPointage" | "pointageAnnule">>

export type EcheanceAction = "carte" | "lien" | "regler" | "virement" | "prevenir" | "relancer" | "corriger"

const euro = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" })
const date = new Intl.DateTimeFormat("fr-FR", { dateStyle: "short", timeZone: "Europe/Paris" })
const dateTime = new Intl.DateTimeFormat("fr-FR", { dateStyle: "short", timeStyle: "short", timeZone: "Europe/Paris" })
const parisDay = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit" })
const primary = "rounded-lg bg-[#2563eb] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1d4ed8] disabled:opacity-50"
const secondary = "rounded-lg border border-gray-500 px-3 py-1.5 text-xs font-semibold text-white hover:border-sky-400 disabled:opacity-50"

function showDate(value: string | null | undefined, format = date) {
  const timestamp = value ? Date.parse(value) : NaN
  return Number.isFinite(timestamp) ? format.format(timestamp) : "—"
}

function pointage(row: GestionEcheance, today: string) {
  if (row.unverifiedCardPointage) return { label: "Paiement à vérifier", color: "bg-amber-900/50 text-amber-200" }
  if (row.paid) return { label: "Réglée", color: "bg-green-900/50 text-green-200" }
  if (row.sepaInProgress) return { label: "Prélèvement SEPA en cours", color: "bg-sky-900/50 text-sky-200" }
  if (row.sepaFailure) return { label: "Prélèvement refusé", color: "bg-red-900/50 text-red-200" }
  const due = row.dueDate ? Date.parse(row.dueDate) : NaN
  const day = Number.isFinite(due) ? parisDay.format(due) : null
  if (day && day < today) return { label: "En retard", color: "bg-red-900/50 text-red-200" }
  if (day && day > today) return { label: "À venir", color: "bg-gray-700 text-gray-100" }
  return { label: "À régler", color: "bg-amber-900/50 text-amber-200" }
}

const mollieStatuses: Record<MollieEcheanceReading["status"], string> = {
  paid: "Encaissement confirmé par Mollie.",
  "card-open": "Lien carte encore ouvert. Encaissement non confirmé.",
  "card-processing": "Paiement carte en cours de traitement.",
  "debit-open": "Prélèvement SEPA en cours chez Mollie.",
  closed: "Paiement ou lien clos chez Mollie, sans encaissement confirmé.",
  unavailable: "Impossible de confirmer le statut chez Mollie. Cela ne prouve pas un impayé.",
  unlinked: "Aucune référence Mollie ne peut être rattachée avec certitude à cette échéance.",
  ambiguous: "Plusieurs références Mollie correspondent à cette échéance. Aucun statut unique ne peut être confirmé.",
  manual: "Virement direct pointé par Gestion : il ne peut pas être vérifié chez Mollie.",
}

function MollieStatusButton({ clientId, echeanceId, disabled }: { clientId: string; echeanceId: string; disabled: boolean }) {
  const [checking, setChecking] = useState(false)
  const [result, setResult] = useState<MollieEcheanceReading | null>(null)

  async function check() {
    setChecking(true)
    setResult(null)
    try {
      const query = new URLSearchParams({ echeanceId })
      const response = await fetch(`/api/gestion/clients/${encodeURIComponent(clientId)}/echeances?${query}`, { cache: "no-store" })
      const data = await response.json() as MollieEcheanceReading
      setResult(response.ok && Object.hasOwn(mollieStatuses, data.status) ? data : { status: "unavailable" })
    } catch {
      setResult({ status: "unavailable" })
    } finally {
      setChecking(false)
    }
  }

  return (
    <div className="mt-2">
      <button type="button" disabled={disabled || checking} className={secondary} onClick={() => void check()}>
        {checking ? "Lecture Mollie…" : "Vérifier chez Mollie"}
      </button>
      <div aria-live="polite" className="mt-1 max-w-xs text-xs text-gray-200">
        {result ? (
          <>
            <p>{mollieStatuses[result.status]}</p>
            {result.reference ? <p className="break-all">Réf. Mollie : {result.reference}</p> : null}
            <p className="text-gray-300">Pointage inchangé. Aucune relance envoyée.</p>
          </>
        ) : null}
      </div>
    </div>
  )
}

export function ClientEcheancePanel({
  clientId, rows, busy, onAction, onVirement, onReview, onCopy,
}: {
  clientId: string
  rows: GestionEcheance[]
  busy: string | null
  onAction: (id: string, action: Exclude<EcheanceAction, "virement" | "corriger" | "relancer">) => void
  onVirement: (row: GestionEcheance) => void
  onReview: (row: GestionEcheance, action: "corriger" | "relancer") => void
  onCopy: (url: string) => void
}) {
  const today = parisDay.format(new Date())
  const checked = rows.filter(({ paid, unverifiedCardPointage }) => paid && !unverifiedCardPointage).length
  const unverified = rows.filter(({ unverifiedCardPointage }) => unverifiedCardPointage).length
  const unpaid = rows.length - checked - unverified

  return (
    <section id="echeances-client" aria-labelledby="titre-pointage-echeancier" className="mb-4 scroll-mt-24 rounded-xl border border-sky-800/70 bg-[#202020] p-4">
      <h2 id="titre-pointage-echeancier" className="text-lg font-semibold text-white">Pointage de l’échéancier de paiement</h2>
      {rows.length === 0 ? <p className="mt-2 text-sm text-gray-300">Aucune échéance sur cette fiche.</p> : (
        <>
          <p className="mt-2 text-sm text-gray-200" role="status">
            {checked} {checked === 1 ? "échéance réglée" : "échéances réglées"} · {unpaid} {unpaid === 1 ? "échéance non réglée" : "échéances non réglées"}
            {unverified > 0 ? ` · ${unverified} à vérifier` : null}
          </p>
          <p className="mb-3 mt-1 text-xs text-gray-300">
            Chaque lien carte correspond à une seule échéance. Pour un virement comptabilisé sur le relevé bancaire,
            utilisez « Virement reçu » : aucun paiement n’est créé chez Mollie.
          </p>
          <div className="overflow-x-auto rounded-lg border border-gray-700">
            <table className="w-full min-w-[43rem] text-left text-sm">
              <thead>
                <tr className="border-b border-gray-700 text-gray-200">
                  {["Échéance", "Date prévue", "Montant prévu", "Pointage", "Lien de paiement et actions"].map((label) => (
                    <th key={label} scope="col" className="p-3 font-medium">{label}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const status = pointage(row, today)
                  const link = !row.paid && !row.sepaInProgress && row.cardLinkStatus === "open" ? row.checkoutUrl : null
                  const expired = !row.paid && row.cardLinkStatus === "expired"
                  const canAct = !row.paid && !row.unverifiedCardPointage && !row.sepaInProgress && row.amount > 0
                  const canRecheck = row.amount > 0 && (row.unverifiedCardPointage || row.canRecheckValidatedPointage || (!row.paid && row.sepaInProgress))
                  const canReadMollie = row.amount > 0 && !row.manualPointageId && row.paidMethod !== "Virement direct" &&
                    (canRecheck || (row.cardLinkStatus && row.cardLinkStatus !== "none") || row.sepaFailure ||
                      row.paidMethod === "Carte" || row.paidMethod === "Prélèvement SEPA")
                  return (
                    <tr id={echeanceDomId(row.id)} key={row.id} className="scroll-mt-24 border-b border-gray-700/60 last:border-0 target:bg-sky-950/60">
                      <th scope="row" className="p-3 font-medium text-white">{row.label}</th>
                      <td className="whitespace-nowrap p-3">{showDate(row.dueDate)}</td>
                      <td className="whitespace-nowrap p-3">{euro.format(row.amount)}</td>
                      <td className="p-3">
                        <span className={`inline-flex rounded px-2 py-1 text-xs font-semibold ${status.color}`}>{status.label}</span>
                        {row.pointageAnnule ? <p className="mt-1 text-xs text-amber-200">Validation précédente annulée</p> : null}
                        {row.paid && !row.unverifiedCardPointage && (row.paidAt || row.paidMethod) ? (
                          <p className="mt-1 whitespace-nowrap text-xs text-gray-200">
                            {[row.paidAt ? `Le ${showDate(row.paidAt)}` : null, row.paidMethod].filter(Boolean).join(" · ")}
                          </p>
                        ) : null}
                        {!row.paid && row.sepaFailure ? (
                          <p className="mt-1 max-w-xs text-xs text-red-200">{row.sepaFailure}</p>
                        ) : null}
                        {!row.paid && row.clientNotifiedAt ? (
                          <p className="mt-1 text-xs text-amber-100">Prévenu le {showDate(row.clientNotifiedAt, dateTime)}</p>
                        ) : null}
                      </td>
                      <td className="p-3">
                        {canAct ? (
                          <div className="flex flex-col items-start gap-2">
                            <div className="flex flex-wrap items-center gap-2">
                              {link ? (
                                <>
                                  <a href={link} target="_blank" rel="noreferrer" className="text-xs font-medium text-sky-300 underline">Ouvrir le lien</a>
                                  <button type="button" className={secondary} onClick={() => onCopy(link)}>Copier le lien</button>
                                </>
                              ) : (
                                <button type="button" disabled={busy !== null} className={primary} onClick={() => onAction(row.id, "lien")}>
                                  {busy === `${row.id}:lien` ? "Création…" : expired ? "Renouveler le lien" : row.cardLinkStatus === "open" ? "Récupérer le lien" : "Créer le lien"}
                                </button>
                              )}
                              <button type="button" disabled={busy !== null} className={secondary} onClick={() => onAction(row.id, "carte")}>
                                {busy === `${row.id}:carte` ? "Envoi…" : link ? (row.cardLinkSentAt ? "Renvoyer le lien par e-mail" : "Envoyer le lien par e-mail") : "Relancer le paiement"}
                              </button>
                            </div>
                            {expired ? <p className="text-xs text-amber-200">Lien de paiement expiré</p> : null}
                            {link && row.cardLinkSentAt ? <p className="text-xs text-sky-200">Envoyé le {showDate(row.cardLinkSentAt, dateTime)}</p> : null}
                            <div className="flex flex-wrap gap-2">
                              <button type="button" disabled={busy !== null} className={secondary} onClick={() => onVirement(row)}>Virement reçu</button>
                              <button type="button" disabled={busy !== null || row.cardLinkStatus === "open"} className={secondary}
                                title={row.cardLinkStatus === "open" ? "Utilisez « Virement reçu » si le paiement est arrivé hors Mollie." : "Enregistrer un règlement manuel déjà reçu"}
                                onClick={() => {
                                  if (window.confirm(`${row.label} · ${euro.format(row.amount)}. Confirmez que vous avez réellement reçu ce règlement. Un reçu sera envoyé au client.`)) {
                                    onAction(row.id, "regler")
                                  }
                                }}>
                                {busy === `${row.id}:regler` ? "Enregistrement…" : "Marquer réglée"}
                              </button>
                              {row.sepaFailure ? (
                                <button type="button" disabled={busy !== null} className={secondary} onClick={() => onAction(row.id, "prevenir")}>
                                  {busy === `${row.id}:prevenir` ? "Envoi…" : "Prévenir le client"}
                                </button>
                              ) : null}
                            </div>
                          </div>
                        ) : row.paid && row.manualPointageId && row.amount > 0 ? (
                          <button type="button" disabled={busy !== null} className={secondary} onClick={() => onReview(row, "corriger")}>
                            Corriger le pointage
                          </button>
                        ) : canRecheck ? (
                          <button type="button" disabled={busy !== null} className={secondary} onClick={() => onReview(row, "relancer")}>
                            {busy === `${row.id}:relancer` ? "Vérification…" : "Préparer une relance"}
                          </button>
                        ) : <span className="text-xs text-gray-300">{row.paid && !row.unverifiedCardPointage ? "Aucun lien nécessaire" : "Aucun lien disponible"}</span>}
                        {canReadMollie ? <MollieStatusButton
                          key={`${row.paid}:${row.cardLinkStatus}:${row.paidAt}:${row.sepaInProgress}:${row.unverifiedCardPointage}`}
                          clientId={clientId} echeanceId={row.id} disabled={busy !== null}
                        /> : null}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  )
}
