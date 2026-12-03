"use client"

import { useState } from "react"
import { getIbanValidationMessage, normalizeIban } from "@/lib/iban"
import { readResponseJson } from "@/lib/read-response-json"

export function MandatPrelevementForm({ onSaved }: { onSaved: (nextSepaDue: string) => void }) {
  const [iban, setIban] = useState("")
  const [titulaire, setTitulaire] = useState("")
  const [accepte, setAccepte] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    const ibanClean = normalizeIban(iban)
    const ibanError = getIbanValidationMessage(ibanClean)
    if (ibanError) {
      setError(ibanError)
      return
    }
    if (!titulaire.trim()) {
      setError("Le titulaire du compte est requis")
      return
    }
    if (!accepte) {
      setError("Vous devez accepter le mandat SEPA")
      return
    }
    setBusy(true)
    setError(null)
    try {
      const res = await fetch("/api/client/sepa-mandat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          iban: ibanClean,
          titulaireCompte: titulaire.trim(),
          accepteMandat: true,
        }),
      })
      const json = await readResponseJson<{ error?: string; nextSepaDue?: string }>(res)
      if (!res.ok || !json.nextSepaDue) {
        throw new Error(json.error || "Impossible d'enregistrer le mandat.")
      }
      onSaved(json.nextSepaDue)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Impossible d'enregistrer le mandat.")
      setBusy(false)
    }
  }

  return (
    <form id="mandat-prelevement" onSubmit={(event) => void submit(event)} className="mb-4 rounded-xl border border-[#bae6fd] bg-white p-4">
      <h3 className="text-sm font-semibold text-[#0a0a0a]">Prélèvements suivants</h3>
      <p className="mt-1 text-sm text-[#171717]">
        L&apos;IBAN ouvre le mandat Mollie. Chaque échéance arrivée à date est ensuite prélevée, une à la fois.
      </p>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <label className="block text-sm text-[#171717]">
          Titulaire du compte
          <input
            value={titulaire}
            onChange={(event) => setTitulaire(event.target.value)}
            autoComplete="name"
            className="mt-1 w-full rounded-xl border border-[#d4d4d4] px-3 py-2 text-black"
          />
        </label>
        <label className="block text-sm text-[#171717]">
          IBAN
          <input
            value={iban}
            onChange={(event) => setIban(event.target.value)}
            autoComplete="off"
            spellCheck={false}
            className="mt-1 w-full rounded-xl border border-[#d4d4d4] px-3 py-2 font-mono text-black"
          />
        </label>
      </div>
      <label className="mt-3 flex items-start gap-2 text-sm text-[#171717]">
        <input type="checkbox" checked={accepte} onChange={(event) => setAccepte(event.target.checked)} className="mt-1" />
        <span>J&apos;autorise Optimum Assurance à prélever les échéances suivantes sur ce compte.</span>
      </label>
      {error ? <p className="mt-2 text-sm text-red-700">{error}</p> : null}
      <button
        type="submit"
        disabled={busy}
        className="mt-3 rounded-xl bg-[#2563eb] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#1d4ed8] disabled:opacity-50"
      >
        {busy ? "Enregistrement..." : "Activer les prélèvements"}
      </button>
    </form>
  )
}
