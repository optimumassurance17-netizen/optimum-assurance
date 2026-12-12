"use client"

import { useRouter } from "next/navigation"
import { useRef, useState, type FormEvent } from "react"
import { CRM_PRIORITIES } from "@/lib/gestion-crm-filters"

export function CrmFollowupForm({ formId, managers }: { formId: string; managers: string[] }) {
  const router = useRouter()
  const busy = useRef(false)
  const [pending, setPending] = useState(false)
  const [feedback, setFeedback] = useState("")

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy.current) return
    const form = event.currentTarget
    const fields = new FormData(form)
    const targets = fields.getAll("dossier").map((row) => JSON.parse(String(row)) as unknown)
    if (!targets.length) {
      setFeedback("Sélectionnez au moins un dossier dans la liste.")
      return
    }
    const priority = String(fields.get("priority") || "")
    const assignee = String(fields.get("assignee") || "")
    const dueOn = fields.get("clearDue") ? null : String(fields.get("dueOn") || "")
    if (!priority && !assignee && dueOn === "") {
      setFeedback("Choisissez une modification de suivi.")
      return
    }
    busy.current = true
    setPending(true)
    try {
      const response = await fetch("/api/gestion/crm/suivi", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          targets, ...(priority ? { priority } : {}),
          ...(assignee ? { assignee: assignee === "aucun" ? null : assignee } : {}),
          ...(dueOn !== "" ? { dueOn } : {}),
        }),
      })
      const result = await response.json() as { updated?: number; error?: string }
      if (!response.ok || typeof result.updated !== "number") {
        setFeedback(result.error || "La modification n’a pas été confirmée.")
      } else {
        setFeedback(result.updated === 0 ? "Aucun changement nécessaire." : `${result.updated} dossier(s) mis à jour.`)
        form.reset()
        router.refresh()
      }
    } catch {
      setFeedback("La modification n’a pas été confirmée. Actualisez le registre avant de réessayer.")
    } finally {
      busy.current = false
      setPending(false)
    }
  }

  const field = "w-full rounded border border-slate-600 bg-slate-950 px-2 py-1 text-slate-100"
  return (
    <details className="rounded-lg border border-slate-700 bg-slate-900 p-3">
      <summary className="cursor-pointer font-medium">Suivi des dossiers sélectionnés</summary>
      <form id={formId} onSubmit={submit} className="mt-3 space-y-3">
        <p className="text-sm text-slate-300">Seuls la priorité, le gestionnaire et le rappel interne changent. Aucun message n’est envoyé.</p>
        <fieldset disabled={pending} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="grid gap-1 text-sm">Priorité à appliquer
            <select className={field} name="priority">
              <option value="">Ne pas modifier</option>
              {Object.entries(CRM_PRIORITIES).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select>
          </label>
          <label className="grid gap-1 text-sm">Attribuer à
            <select className={field} name="assignee">
              <option value="">Ne pas modifier</option>
              <option value="aucun">Retirer le gestionnaire</option>
              {managers.map((email) => <option key={email}>{email}</option>)}
            </select>
          </label>
          <label className="grid gap-1 text-sm">Date du rappel interne
            <input className={field} name="dueOn" type="date" />
          </label>
          <label className="flex items-end gap-2 text-sm"><input name="clearDue" type="checkbox" /> Retirer le rappel</label>
          <button type="submit" className="rounded bg-sky-300 px-2 py-1 font-semibold text-slate-950">
            {pending ? "Enregistrement…" : "Appliquer au suivi"}
          </button>
        </fieldset>
      </form>
      <div role="status" className="mt-1 text-sm text-sky-100">{feedback}</div>
    </details>
  )
}
