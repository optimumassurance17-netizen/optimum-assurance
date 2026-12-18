"use client"

import { useState } from "react"
import { readResponseJson } from "@/lib/read-response-json"

export function ExistingDecennaleSignatureButton({ clientId, contractId }: { clientId: string; contractId: string }) {
  const [busy, setBusy] = useState(false)
  const [link, setLink] = useState("")
  const [notice, setNotice] = useState("")
  const [error, setError] = useState("")

  async function send() {
    if (busy || !window.confirm("Envoyer ce contrat à signer au client ? Aucun mandat SEPA ni règlement ne sera demandé.")) return
    setBusy(true)
    setError("")
    setNotice("")
    try {
      const res = await fetch(`/api/gestion/clients/${encodeURIComponent(clientId)}/contrats/${encodeURIComponent(contractId)}/signature`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ confirmed: true }),
      })
      const result = await readResponseJson<{ signatureLink?: string; alreadyOpen?: boolean; emailSent?: boolean; error?: string }>(res)
      if (!res.ok || !result.signatureLink) throw new Error(result.error || "Envoi de la signature non confirmé.")
      setLink(result.signatureLink)
      setNotice(result.alreadyOpen ? "Une demande est déjà ouverte. Aucun nouvel e-mail n’a été envoyé."
        : result.emailSent ? "Invitation envoyée au client."
          : "Lien créé, mais l’envoi par e-mail n’a pas été confirmé.")
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Invitation indisponible.")
    } finally { setBusy(false) }
  }

  return (
    <div className="space-y-1">
      {!link && <button type="button" disabled={busy} onClick={() => void send()} className="text-sm font-medium text-sky-300 underline disabled:opacity-60">
        {busy ? "Préparation…" : "Envoyer le contrat à signer"}
      </button>}
      {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
      {notice && <p role="status" className="text-sm text-gray-200">{notice}</p>}
      {link && (
        <input aria-label="Lien sécurisé de signature" value={link} readOnly onFocus={(event) => event.currentTarget.select()}
          className="max-w-full rounded border border-gray-600 bg-[#1a1a1a] px-2 py-1 text-sm text-gray-200" />
      )}
    </div>
  )
}
