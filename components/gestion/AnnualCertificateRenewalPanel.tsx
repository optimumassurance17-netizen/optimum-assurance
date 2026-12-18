"use client"

import Link from "next/link"
import { useEffect, useState } from "react"

type Version = {
  id: string; reference: string; revision: number; publishedAt: string | null; sentAt: string | null; correctionReason: string | null
}
type Candidate = {
  id: string; clientId: string; client: string; number: string; confirmed: boolean; blocked: string | null; versions: Version[]
}
type Listing = { rows: Candidate[]; next?: string }
type Batch = {
  generated: number; sent: number; blocked: number; errors: number; existing: number
  rows: { documentId: string; versionId?: string; message?: string }[]
}

const endpoint = "/api/gestion/renouvellements-attestations"
const button = "rounded-lg border border-blue-700 px-3 py-2 text-sm font-semibold text-blue-800 hover:bg-blue-50 disabled:opacity-50"
const field = "rounded-lg border border-slate-400 px-2 py-1 text-slate-950"

export function AnnualCertificateRenewalPanel({ clientId, nextYear, initialYear }: { clientId?: string; nextYear: number; initialYear: number }) {
  const [year, setYear] = useState(initialYear)
  const [start, setStart] = useState(`${initialYear}-01-01`)
  const [end, setEnd] = useState(`${initialYear}-12-31`)
  const [after, setAfter] = useState("")
  const [reload, setReload] = useState(0)
  const [listing, setListing] = useState<Listing>()
  const [selected, setSelected] = useState<string[]>([])
  const [publishBatch, setPublishBatch] = useState(false)
  const [sendBatch, setSendBatch] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState("")
  const [error, setError] = useState("")
  const [summary, setSummary] = useState<Batch>()
  const [editionInput, setEditionInput] = useState<{ id: string; action: "confirm" | "correct"; versionId?: string }>()
  const [details, setDetails] = useState("")
  const [previewUrl, setPreviewUrl] = useState("")
  const years = Array.from({ length: nextYear - Math.min(nextYear - 1, 2027) + 1 }, (_, index) => nextYear - index)

  useEffect(() => () => { if (previewUrl) URL.revokeObjectURL(previewUrl) }, [previewUrl])

  useEffect(() => {
    const controller = new AbortController()
    const query = new URLSearchParams({ year: String(year) })
    if (clientId) query.set("client", clientId)
    if (after) query.set("after", after)
    fetch(`${endpoint}?${query}`, { cache: "no-store", signal: controller.signal }).then(async (res) => {
      if (!res.ok) throw new Error("Impossible de charger les contrats. Vérifiez vos droits ou réessayez.")
      setListing(await res.json())
    }).catch((failure) => {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : "Chargement impossible.")
    })
    return () => controller.abort()
  }, [year, after, clientId, reload])

  function changePage(cursor: string) {
    setAfter(cursor)
    setListing(undefined)
    setSelected([])
    setEditionInput(undefined)
  }

  async function submit(action: string, values: object = {}) {
    setBusy(true)
    setError("")
    setMessage("")
    setSummary(undefined)
    try {
      const response = await fetch(endpoint, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, period: { year, start, end }, ...values }),
      })
      if (action === "preview" && response.ok) {
        setPreviewUrl(URL.createObjectURL(await response.blob()))
        return
      }
      const result = await response.json().catch(() => null)
      if (!response.ok) throw new Error(result?.error || "Opération impossible. Actualisez le dossier.")
      if (action === "batch") {
        setSummary(result as Batch)
        setSelected([])
      } else {
        const labels: Record<string, string> = {
          confirm: "Confirmation assureur enregistrée.", issue: result.created ? "Attestation générée et archivée." : "L’attestation existe déjà.",
          correct: "Nouvelle version archivée ; la version précédente reste consultable par Gestion.",
          publish: "Attestation disponible dans l’espace client.",
          send: result.sent ? "E-mail accepté par le prestataire." : "Cette version a déjà été envoyée.",
        }
        setMessage(labels[action] ?? "Opération terminée.")
      }
      setEditionInput(undefined)
      setDetails("")
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Opération impossible.")
    } finally {
      setBusy(false)
      setReload((count) => count + 1)
    }
  }

  return (
    <div className="space-y-5">
      <p className="text-sm text-slate-700">
        Renouvellement des attestations décennales générales. La période suivante s’ouvre en décembre.
        Les contrats dommages-ouvrage liés à un chantier et les autres produits gardent leur propre parcours.
      </p>
      <div className="flex flex-wrap gap-3">
        <label className="grid gap-1">Année <select className={field} disabled={busy} value={year} onChange={(e) => {
          const value = Number(e.target.value)
          setYear(value); setStart(`${value}-01-01`); setEnd(`${value}-12-31`); changePage(""); setSummary(undefined)
        }}>{years.map((value) => <option key={value}>{value}</option>)}</select></label>
        <label className="grid gap-1">Début de validité <input className={field} type="date" disabled={busy} value={start} onChange={(e) => setStart(e.target.value)} /></label>
        <label className="grid gap-1">Fin de validité <input className={field} type="date" disabled={busy} value={end} onChange={(e) => setEnd(e.target.value)} /></label>
      </div>
      {message && <p role="status" className="rounded-lg bg-emerald-50 p-3">{message}</p>}
      {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-red-800">{error}</p>}
      {previewUrl && <section aria-label="Aperçu PDF" className="space-y-2 rounded-lg border p-3">
        <p>Aperçu non valable comme attestation.</p>
        <iframe title="Aperçu de l’attestation annuelle" src={previewUrl} className="h-[55vh] w-full" />
        <a className="mr-3 underline" href={previewUrl} download="apercu-attestation-annuelle.pdf">Télécharger l’aperçu</a>
        <button type="button" className={button} onClick={() => setPreviewUrl("")}>Fermer l’aperçu</button>
      </section>}
      {summary && <div role="status" className="rounded-lg border p-3">
        <p>Générées : {summary.generated} · Envoyées : {summary.sent} · Bloquées : {summary.blocked} · En erreur : {summary.errors} · Déjà générées : {summary.existing}</p>
        <ul className="mt-2 list-disc pl-5 text-sm">
          {summary.rows.filter((row) => row.message).map((row) => (
            <li key={row.documentId}>{listing?.rows.find(({ id }) => id === row.documentId)?.client ?? row.documentId} : {row.message}</li>
          ))}
        </ul>
      </div>}
      {!clientId && (
        <section className="flex flex-wrap items-center gap-3 rounded-lg border p-3">
          <label><input type="checkbox" checked={publishBatch || sendBatch} disabled={busy || sendBatch} onChange={(e) => setPublishBatch(e.target.checked)} /> Publier dans l’espace client</label>
          <label><input type="checkbox" checked={sendBatch} disabled={busy} onChange={(e) => setSendBatch(e.target.checked)} /> Envoyer par e-mail</label>
          <button type="button" className={button} disabled={busy || selected.length === 0} onClick={() => {
            if (sendBatch && !window.confirm(`Publier et envoyer les attestations des ${selected.length} dossiers sélectionnés ?`)) return
            void submit("batch", { ids: selected, publish: publishBatch, send: sendBatch })
          }}>Générer la sélection ({selected.length}/6)</button>
        </section>
      )}
      {!listing && !error && <p role="status">Recherche des contrats…</p>}
      {listing?.rows.length === 0 && <p>Génération impossible : aucune attestation décennale générale d’origine à renouveler pour cette sélection.</p>}
      <ul className="space-y-3">
        {listing?.rows.map((row) => {
          const latest = row.versions[0]
          const selectedRow = selected.includes(row.id)
          return (
            <li key={row.id} className="space-y-2 rounded-xl border p-4">
              <div className="flex flex-wrap items-center gap-3">
                {!clientId && <input type="checkbox" aria-label={`Sélectionner ${row.client} — ${row.number}`} checked={selectedRow}
                  disabled={busy || !!row.blocked || !row.confirmed || (!selectedRow && selected.length >= 6)}
                  onChange={(e) => setSelected(e.target.checked ? [...selected, row.id] : selected.filter((id) => id !== row.id))} />}
                <Link href={`/gestion/clients/${row.clientId}`} className="font-semibold text-blue-800 underline">{row.client}</Link>
                <span>Police / référence {row.number}</span>
              </div>
              {row.blocked ? <p className="text-sm text-red-800">{row.blocked}</p>
                : <p className="text-sm">{row.confirmed ? "Renouvellement confirmé par l’assureur" : "Confirmation de l’assureur à enregistrer"}</p>}
              {!row.blocked && <div className="flex flex-wrap gap-2">
                <button type="button" className={button} disabled={busy} onClick={() => void submit("preview", { documentId: row.id })}>Prévisualiser le PDF</button>
                {!row.confirmed && <button type="button" className={button} disabled={busy} onClick={() => {
                  setEditionInput({ id: row.id, action: "confirm" }); setDetails("")
                }}>Enregistrer la confirmation assureur</button>}
                {row.confirmed && !latest && <button type="button" className={button} disabled={busy} onClick={() => void submit("issue", { documentId: row.id })}>Générer l’attestation {year}</button>}
                {latest && <>
                  {!latest.publishedAt && <button type="button" className={button} disabled={busy} onClick={() => void submit("publish", { versionId: latest.id })}>Publier dans l’espace client</button>}
                  {!latest.sentAt && <button type="button" className={button} disabled={busy} onClick={() => {
                    if (window.confirm(`Publier et envoyer l’attestation à ${row.client} ?`)) void submit("send", { versionId: latest.id })
                  }}>Envoyer par e-mail</button>}
                  <button type="button" className={button} disabled={busy} onClick={() => {
                    setEditionInput({ id: row.id, action: "correct", versionId: latest.id }); setDetails("")
                  }}>Régénérer après correction</button>
                </>}
              </div>}
              {editionInput?.id === row.id && (
                <form className="space-y-2" onSubmit={(e) => {
                  e.preventDefault()
                  const act = editionInput.action
                  void submit(act, { documentId: row.id, evidence: details, reason: details, replaceId: editionInput.versionId })
                }}>
                  <label className="grid gap-1">
                    {editionInput.action === "confirm"
                      ? "Référence de l’accord de l’assureur confirmant le renouvellement et le maintien des garanties"
                      : "Motif de correction (les données à jour sont relues dans le contrat)"}
                    <input className={field} required minLength={5} maxLength={500} value={details} onChange={(e) => setDetails(e.target.value)} disabled={busy} />
                  </label>
                  <button className={button} disabled={busy}>Confirmer</button>{" "}
                  <button type="button" className={button} disabled={busy} onClick={() => setEditionInput(undefined)}>Annuler</button>
                </form>
              )}
              {row.versions.length > 0 && <ul aria-label="Historique des versions" className="space-y-1 text-sm">
                {row.versions.map((version, index) => (
                  <li key={version.id}>
                    <a className="text-blue-800 underline" href={`/api/documents/renouvellements/${version.id}`}>Télécharger {version.reference}</a>
                    {" — "}{index ? "Version remplacée" : version.sentAt ? "E-mail accepté" : version.publishedAt ? "Disponible au client" : "Archivée"}
                    {version.correctionReason && ` · Motif : ${version.correctionReason}`}
                  </li>
                ))}
              </ul>}
            </li>
          )
        })}
      </ul>
      <nav className="flex gap-2" aria-label="Pagination">
        {after && <button type="button" className={button} disabled={busy} onClick={() => changePage("")}>Première page</button>}
        {listing?.next && <button type="button" className={button} disabled={busy} onClick={() => changePage(listing.next!)}>Page suivante</button>}
      </nav>
    </div>
  )
}
