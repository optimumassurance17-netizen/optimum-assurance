"use client"

import Link from "next/link"
import { useRef, useState, type FormEvent } from "react"
import { TYPES_OUVRAGE } from "@/lib/dommage-ouvrage-types"

export function CrmNewDoProject({ clientId }: { clientId: string }) {
  const key = useRef<string | null>(null)
  const busy = useRef(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState("")
  const [created, setCreated] = useState("")
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy.current) return
    const form = event.currentTarget
    const fields = new FormData(form)
    if (!key.current) key.current = crypto.randomUUID()
    busy.current = true
    setPending(true)
    setError("")
    setCreated("")
    try {
      const response = await fetch(`/api/gestion/clients/${encodeURIComponent(clientId)}/do-projects`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          submissionKey: key.current, address: fields.get("address"), postcode: fields.get("postcode"),
          city: fields.get("city"), type: fields.get("type"), cost: Number(fields.get("cost")),
        }),
      })
      const result = await response.json() as { projectId?: string; error?: string }
      if (!response.ok || !result.projectId) {
        setError(result.error || "La création n’a pas été confirmée.")
      } else {
        setCreated(result.projectId)
        key.current = null
        form.reset()
      }
    } catch {
      // Garder le même identifiant : le serveur a pu écrire avant une coupure réseau.
      setError("Création non confirmée. Réessayez sans modifier le formulaire pour vérifier le résultat.")
    } finally {
      busy.current = false
      setPending(false)
    }
  }
  const field = "w-full rounded border border-gray-600 bg-[#161616] p-2 text-white"
  return (
    <details className="rounded-lg border border-gray-600 p-3">
      <summary className="cursor-pointer font-semibold text-sky-300">Nouvelle demande dommages-ouvrage</summary>
      <p className="my-2 text-sm text-gray-300">Les coordonnées de cette fiche seront reprises. Aucun devis, paiement ou e-mail ne sera créé.</p>
      <form onSubmit={submit}>
        <fieldset disabled={pending} className="grid gap-3 md:grid-cols-2">
          <label className="grid gap-1 text-sm">Adresse du nouveau chantier
            <input className={field} name="address" required maxLength={200} />
          </label>
          <label className="grid gap-1 text-sm">Code postal du chantier
            <input className={field} name="postcode" inputMode="numeric" pattern="[0-9]{5}" required />
          </label>
          <label className="grid gap-1 text-sm">Ville du chantier
            <input className={field} name="city" required maxLength={100} />
          </label>
          <label className="grid gap-1 text-sm">Nature des travaux
            <select className={field} name="type" required defaultValue="">
              <option value="" disabled>Choisir</option>
              {TYPES_OUVRAGE.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          <label className="grid gap-1 text-sm">Montant des travaux (€)
            <input className={field} name="cost" required type="number" step="0.01" min="0.01" max="999999999" />
          </label>
          <button type="submit" className="self-end rounded bg-sky-300 px-2 py-2 font-semibold text-slate-950">
            {pending ? "Enregistrement…" : "Créer la demande"}
          </button>
        </fieldset>
      </form>
      {error && <p role="alert" className="mt-2 text-sm text-red-300">{error}</p>}
      {created && <p role="status" className="mt-2 text-sm text-sky-200">Demande enregistrée.{" "}
        <Link className="underline" href={`/gestion/crm/do?q=${encodeURIComponent(created)}`}>Voir le chantier dans le CRM</Link>
      </p>}
    </details>
  )
}
