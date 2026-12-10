"use client"

import { useState } from "react"
import { getIbanValidationMessage, normalizeIban } from "@/lib/iban"
import { readResponseJson } from "@/lib/read-response-json"

export function MandatPrelevementForm({
  onSaved,
}: {
  onSaved: (nextSepaDue: string, status: "active" | "pending_mandate") => void
}) {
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
    if (!titulaire.trim() || titulaire.trim().length > 128) {
      setError("Le titulaire du compte est requis (128 caractères maximum).")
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
      const json = await readResponseJson<{ error?: string; nextSepaDue?: string; status?: string }>(res)
      if (!res.ok || !json.nextSepaDue || (json.status !== "active" && json.status !== "pending_mandate")) {
        throw new Error(json.error || "Impossible d'enregistrer le mandat.")
      }
      onSaved(json.nextSepaDue, json.status)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Impossible d'enregistrer le mandat.")
      setBusy(false)
    }
  }

  return (
    <form id="mandat-prelevement" onSubmit={(event) => void submit(event)} className="mb-4 rounded-xl border border-[#bae6fd] bg-white p-4">
      <h3 className="text-sm font-semibold text-[#0a0a0a]">Prélèvements suivants</h3>
      <p className="mt-1 text-sm text-[#171717]">
        Les IBAN français et les autres IBAN de la zone SEPA sont recevables si la banque accepte le prélèvement SEPA.
        Les prélèvements commencent après validation du mandat par Mollie.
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
            autoCapitalize="characters"
            spellCheck={false}
            className="mt-1 w-full rounded-xl border border-[#d4d4d4] px-3 py-2 font-mono text-black"
          />
        </label>
      </div>
      <label className="mt-3 flex items-start gap-2 text-sm text-[#171717]">
        <input type="checkbox" checked={accepte} onChange={(event) => setAccepte(event.target.checked)} className="mt-1" />
        <span>En signant ce mandat, j&apos;autorise Optimum Assurance à envoyer des instructions de prélèvement à ma banque et ma banque à débiter mon compte. Je bénéficie du droit d&apos;être remboursé par ma banque selon les conditions de mon accord avec elle.</span>
      </label>
      {error ? <p role="alert" className="mt-2 text-sm text-red-700">{error}</p> : null}
      <button
        type="submit"
        disabled={busy}
        className="mt-3 rounded-xl bg-[#2563eb] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#1d4ed8] disabled:opacity-50"
      >
        {busy ? "Enregistrement..." : "Signer le mandat SEPA"}
      </button>
    </form>
  )
}
