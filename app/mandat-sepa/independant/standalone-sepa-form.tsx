"use client"

import { useState } from "react"
import { getIbanValidationMessage, normalizeIban } from "@/lib/iban"
import { readResponseJson } from "@/lib/read-response-json"
import { STANDALONE_SEPA_CONSENT, STANDALONE_SEPA_CONSENT_VERSION } from "@/lib/standalone-sepa-consent"

type Dossier = { id: string; reference: string; recorded: boolean }
const input = "mt-1 block w-full rounded-lg border border-slate-400 px-3 py-2"

export function StandaloneSepaForm({ dossiers }: { dossiers: Dossier[] }) {
  const [selected, setSelected] = useState(dossiers[0]?.id ?? "")
  const [confirmed, setConfirmed] = useState(() => dossiers.filter((dossier) => dossier.recorded).map((dossier) => dossier.id))
  const [holder, setHolder] = useState("")
  const [iban, setIban] = useState("")
  const [accepted, setAccepted] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (busy || !selected || confirmed.includes(selected)) return
    const account = normalizeIban(iban)
    const ibanError = getIbanValidationMessage(account)
    if (ibanError) return setError(ibanError)
    setError("")
    setBusy(true)
    try {
      const response = await fetch("/api/client/sepa-mandat/independant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          activationId: selected, iban: account, titulaireCompte: holder.trim(),
          accepteMandat: accepted, version: STANDALONE_SEPA_CONSENT_VERSION,
        }),
      })
      const result = await readResponseJson<{ ok?: boolean; error?: string }>(response)
      if (!response.ok || !result.ok) throw new Error(result.error || "Enregistrement impossible. Réessayez.")
      setConfirmed((previous) => [...previous, selected])
      setHolder("")
      setIban("")
      setAccepted(false)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Enregistrement impossible. Réessayez.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4 rounded-xl border border-slate-300 bg-white p-5">
      <label className="block">
        Contrat décennale
        <select value={selected} disabled={busy} className={input} onChange={(event) => {
          setSelected(event.target.value)
          setAccepted(false)
          setError("")
        }}>
          {dossiers.map(({ id, reference }) => <option key={id} value={id}>{reference}</option>)}
        </select>
      </label>
      {confirmed.includes(selected) ? (
        <p role="status">Mandat enregistré. Aucun prélèvement n’est programmé par cette signature.</p>
      ) : (
        <>
          <label className="block">
            Titulaire du compte
            <input required autoComplete="name" disabled={busy} maxLength={128} value={holder} onChange={(event) => setHolder(event.target.value)} className={input} />
          </label>
          <label className="block">
            IBAN
            <input required autoComplete="off" disabled={busy} autoCapitalize="characters" spellCheck={false} value={iban} onChange={(event) => setIban(event.target.value)} className={input} />
          </label>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" required checked={accepted} disabled={busy} onChange={(event) => setAccepted(event.target.checked)} />
            {STANDALONE_SEPA_CONSENT}
          </label>
          {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
          <button type="submit" disabled={busy} className="rounded-lg bg-blue-700 px-4 py-2 text-white disabled:opacity-50">
            {busy ? "Enregistrement…" : "Signer sans programmer de prélèvement"}
          </button>
        </>
      )}
    </form>
  )
}
