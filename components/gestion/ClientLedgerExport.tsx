"use client"

import { useState } from "react"
import { readResponseJson } from "@/lib/read-response-json"

export function ClientLedgerExport({ clientId }: { clientId: string }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function download() {
    setBusy(true)
    setError(null)
    try {
      const response = await fetch(`/api/gestion/clients/${encodeURIComponent(clientId)}/ecritures`, { cache: "no-store" })
      if (!response.ok || !response.headers.get("content-type")?.startsWith("text/csv")) {
        const result = await readResponseJson<{ error?: string }>(response)
        throw new Error(result.error || "Export des écritures non disponible.")
      }
      const url = URL.createObjectURL(await response.blob())
      const link = document.createElement("a")
      link.href = url
      link.download = "ecritures-client.csv"
      document.body.append(link)
      link.click()
      link.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (error) {
      setError(error instanceof Error ? error.message : "Export des écritures non disponible.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="space-y-2 rounded-xl border border-gray-700 bg-[#252525] p-4">
      <h2 className="font-semibold text-white">Écritures enregistrées</h2>
      <p className="text-sm text-gray-300">
        L’export reprend les lignes internes de paiement, y compris les annulations de pointage.
        Vérifiez les références communes avant de totaliser. Le fichier n’atteste pas d’un encaissement Mollie.
      </p>
      <button
        type="button"
        disabled={busy}
        onClick={() => void download()}
        className="rounded border border-gray-600 px-3 py-2 text-sm text-white hover:border-sky-400 disabled:opacity-50"
      >
        {busy ? "Export en cours…" : "Exporter les écritures (CSV)"}
      </button>
      {error && <p role="alert" className="text-sm text-red-200">{error}</p>}
    </section>
  )
}
