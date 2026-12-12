"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { readResponseJson } from "@/lib/read-response-json"

type DuplicateMember = {
  id: string
  email: string
  raisonSociale: string | null
  siret: string | null
  createdAt: string
}

type DuplicateGroup = {
  id: string
  kind: "email" | "siret"
  key: string
  keepId: string
  members: DuplicateMember[]
}

type Toast = { message: string; type?: "success" | "warning" | "error" }

export function DuplicateAccountsPanel({
  setToast,
  onMerged,
}: {
  setToast: (toast: Toast) => void
  onMerged?: () => Promise<void> | void
}) {
  const [groups, setGroups] = useState<DuplicateGroup[] | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [selectedKeepers, setSelectedKeepers] = useState<Record<string, string>>({})

  const load = useCallback(async () => {
    const res = await fetch("/api/gestion/clients/duplicates")
    if (!res.ok) return
    const body = await readResponseJson<{ groups?: DuplicateGroup[] }>(res)
    setGroups(body.groups ?? [])
  }, [])

  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const res = await fetch("/api/gestion/clients/duplicates")
        if (!res.ok || cancelled) return
        const body = await readResponseJson<{ groups?: DuplicateGroup[] }>(res)
        if (!cancelled) setGroups(body.groups ?? [])
      } catch {
        if (!cancelled) setGroups([])
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  if (!groups || groups.length === 0) return null

  const merge = async (group: DuplicateGroup, keeper: DuplicateMember) => {
    const others = group.members.filter((member) => member.id !== keeper?.id)
    if (!keeper || others.length === 0) return
    const confirmed = window.confirm(
      `Fusionner ${others.map((member) => member.email).join(", ")} dans ${keeper.email} ? Les fiches fusionnées seront supprimées uniquement si aucun dossier protégé ni conflit GED ne bloque le transfert.`
    )
    if (!confirmed) return
    setBusyId(group.id)
    try {
      const res = await fetch("/api/gestion/clients/duplicates", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          keepId: keeper.id,
          mergeIds: others.map((member) => member.id),
        }),
      })
      const body = await readResponseJson<{ error?: string; ok?: boolean; keepId?: string }>(res)
      if (!res.ok || !body.ok || body.keepId !== keeper.id) throw new Error(body.error || "Fusion non confirmée. Rechargez la liste pour vérifier.")
      setToast({ message: `Comptes réunis dans ${keeper.email}.`, type: "success" })
      try {
        await load()
        await onMerged?.()
      } catch {
        setToast({ message: "Fusion enregistrée. Rechargez le tableau de bord pour actualiser les fiches.", type: "warning" })
      }
    } catch (error) {
      setToast({
        message: error instanceof Error ? error.message : "Fusion impossible",
        type: "error",
      })
    } finally {
      setBusyId(null)
    }
  }

  return (
    <section id="doublons" className="scroll-mt-24">
      <h2 className="text-lg font-semibold text-white mb-2">Comptes en double</h2>
      <p className="text-sm text-gray-300 mb-4">
        Même email, sans tenir compte de la casse, ou même SIRET. Choisissez la fiche portant le contrat, le paiement ou le mandat à conserver.
      </p>
      <div className="space-y-3">
        {groups.map((group) => {
          const keeper = group.members.find((member) => member.id === (selectedKeepers[group.id] ?? group.keepId)) ?? group.members[0]
          return (
            <div key={group.id} className="rounded-xl border border-amber-800/60 bg-[#252525] p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-sm font-medium text-amber-100">
                    {group.kind === "email" ? "Même email" : "Même SIRET"} · {group.key}
                  </p>
                  <ul className="mt-2 space-y-1 text-sm text-gray-200">
                    {group.members.map((member) => (
                      <li key={member.id}>
                        <span className="text-gray-400">
                          {member.id === keeper?.id ? "À conserver" : "À fusionner"}
                        </span>
                        {" — "}
                        {member.raisonSociale || "—"} — {member.email}
                        {member.siret ? ` — ${member.siret}` : ""}
                        {" — "}
                        {new Date(member.createdAt).toLocaleDateString("fr-FR")}
                        {" "}
                        <Link href={`/gestion/clients/${member.id}`} className="text-[#60a5fa] hover:underline">
                          Fiche
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
                <div className="min-w-0 space-y-2">
                  <label className="block text-sm">
                    Fiche à conserver
                    <select
                      value={keeper?.id ?? ""}
                      disabled={busyId !== null}
                      onChange={(event) => {
                        const id = event.target.value
                        setSelectedKeepers((selections) => ({ ...selections, [group.id]: id }))
                      }}
                      className="mt-1 block w-full max-w-64 rounded border border-gray-600 bg-[#1a1a1a] px-2 py-1 text-white"
                    >
                      {group.members.map((member) => (
                        <option key={member.id} value={member.id}>{member.raisonSociale || "Sans raison sociale"} — {member.email}</option>
                      ))}
                    </select>
                  </label>
                  <button
                    type="button"
                    disabled={busyId !== null || !keeper}
                    onClick={() => { if (keeper) void merge(group, keeper) }}
                    className="rounded-lg bg-amber-700 px-3 py-2 text-xs font-semibold text-white hover:bg-amber-600 disabled:opacity-50"
                  >
                    {busyId === group.id ? "Fusion…" : "Fusionner vers la fiche choisie"}
                  </button>
                </div>
              </div>
            </div>
          )
        })}
      </div>
    </section>
  )
}
