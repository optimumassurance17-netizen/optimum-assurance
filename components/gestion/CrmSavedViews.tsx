"use client"

import Link from "next/link"
import { useState, useSyncExternalStore, type FormEvent } from "react"

type SavedView = { label: string; query: string }
const updateEvent = "gestion-crm-vues"
function subscribe(callback: () => void) {
  window.addEventListener(updateEvent, callback)
  window.addEventListener("storage", callback)
  return () => {
    window.removeEventListener(updateEvent, callback)
    window.removeEventListener("storage", callback)
  }
}

function readViews(raw: string): SavedView[] {
  try {
    const data: unknown = JSON.parse(raw)
    if (!Array.isArray(data)) return []
    return data.filter((item): item is SavedView =>
      item && typeof item.label === "string" && typeof item.query === "string"
      && item.query.startsWith("?") && item.query.length < 500).slice(0, 12)
  } catch {
    return []
  }
}

export function CrmSavedViews({ route, storageKey, query }: { route: string; storageKey: string; query: string }) {
  const [message, setMessage] = useState("")
  const raw = useSyncExternalStore(subscribe, () => {
    try { return window.localStorage.getItem(storageKey) ?? "[]" } catch { return "[]" }
  }, () => "[]")
  const saved = readViews(raw)

  function write(items: SavedView[], text: string) {
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(items))
      window.dispatchEvent(new Event(updateEvent))
      setMessage(text)
    } catch {
      setMessage("Ce navigateur n’a pas pu enregistrer la vue.")
    }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const label = String(new FormData(event.currentTarget).get("label") ?? "").trim()
    if (!label || label.length > 40) return
    const items = saved.filter((view) => view.label !== label)
    if (items.length >= 12) {
      setMessage("Limite de 12 vues : retirez une vue avant d’en ajouter une.")
      return
    }
    write([...items, { label, query }], "Vue enregistrée.")
  }

  return (
    <details className="rounded-lg border border-slate-700 bg-slate-900 p-3">
      <summary className="cursor-pointer font-medium">Mes vues enregistrées</summary>
      <p className="mt-2 text-sm text-slate-300">Dans ce navigateur uniquement. La recherche, le SIREN et le gestionnaire ne sont pas enregistrés.</p>
      <form className="mt-2 flex flex-wrap items-end gap-2" onSubmit={save}>
        <label className="grid gap-1 text-sm">
          Nom de la vue
          <input name="label" required maxLength={40} className="rounded border border-slate-600 bg-slate-950 px-2 py-1" />
        </label>
        <button className="rounded border border-sky-600 px-2 py-1" type="submit">Enregistrer la vue</button>
      </form>
      <div role="status" className="mt-1 text-sm text-sky-200">{message}</div>
      {saved.length > 0 && <ul className="mt-2 space-y-2">
        {saved.map(({ label, query: href }) => <li key={label} className="flex flex-wrap gap-3 text-sm">
          <Link className="text-sky-300 underline" href={`${route}${href}`}>{label}</Link>
          <button type="button" className="underline" aria-label={`Retirer la vue ${label}`}
            onClick={() => write(saved.filter((item) => item.label !== label), "Vue retirée.")}>Retirer</button>
        </li>)}
      </ul>}
    </details>
  )
}
