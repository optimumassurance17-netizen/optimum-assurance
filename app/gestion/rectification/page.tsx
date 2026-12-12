"use client"

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useSession } from "next-auth/react"
import { readResponseJson } from "@/lib/read-response-json"
import { canRectifyContractStatus, CONTRACT_STATUS } from "@/lib/insurance-contract-status"
import { getInsuranceProductLabel, isInsurancePlatformProductType } from "@/lib/insurance-product"
import { frenchStatusLabel } from "@/lib/status-labels"
import { isDisplayedQuoteExpired } from "@/lib/quote-validity"
import { Toast } from "@/components/Toast"

type DashboardContract = {
  id: string
  contractNumber: string
  productType: string
  clientName: string
  userId: string | null
  premium: number
  status: string
  paidAt: string | null
  createdAt: string
  rejectedReason?: string | null
  user: { id: string; email: string; raisonSociale: string | null } | null
}

type DashboardPayment = {
  id: string
  userId: string
  molliePaymentId: string
  amount: number
  status: string
  paidAt: string | null
  createdAt: string
  user: { email: string; raisonSociale: string | null }
}

type DashboardPendingSignature = {
  id: string
  signatureRequestId: string
  contractNumero: string
  createdAt: string
  userId: string
  user: { id: string; email: string; raisonSociale: string | null } | null
  signatureFlow: "custom_pdf" | "decennale" | "do_quote"
  signatureFlowLabel?: string
  ageHours: number
  repairEligible?: boolean
}

type DashboardUser = {
  id: string
  email: string
  raisonSociale: string | null
  siret: string | null
}

type DashboardData = {
  users: DashboardUser[]
  insuranceContracts: DashboardContract[]
  payments: DashboardPayment[]
  pendingSignatures: DashboardPendingSignature[]
}

function formatMoney(value: number): string {
  return `${value.toLocaleString("fr-FR")} €`
}

export default function GestionRectificationPage() {
  const router = useRouter()
  const { status } = useSession()
  const [loading, setLoading] = useState(true)
  const [data, setData] = useState<DashboardData | null>(null)
  const [query, setQuery] = useState("")
  const [toast, setToast] = useState<{ message: string; type?: "success" | "warning" | "error" } | null>(null)
  const [savingContractId, setSavingContractId] = useState<string | null>(null)
  const [savingPaymentId, setSavingPaymentId] = useState<string | null>(null)
  const [cancellingSignatureId, setCancellingSignatureId] = useState<string | null>(null)
  const [repairingSignatureId, setRepairingSignatureId] = useState<string | null>(null)
  const [contractForms, setContractForms] = useState<
    Record<
      string,
      {
        premium: string
        status: string
        rejectedReason: string
      }
    >
  >({})
  const [paymentProofs, setPaymentProofs] = useState<Record<string, { status: string; amount?: number }>>({})

  const loadDashboard = async () => {
    const res = await fetch("/api/gestion/dashboard", { credentials: "include" })
    const json = await readResponseJson<DashboardData & { error?: string }>(res)
    if (!res.ok) throw new Error(json.error || "Impossible de charger la gestion.")
    setData({
      users: Array.isArray(json.users) ? json.users : [],
      insuranceContracts: Array.isArray(json.insuranceContracts) ? json.insuranceContracts : [],
      payments: Array.isArray(json.payments) ? json.payments : [],
      pendingSignatures: Array.isArray(json.pendingSignatures) ? json.pendingSignatures : [],
    })
  }

  useEffect(() => {
    if (status === "unauthenticated") {
      router.replace("/connexion?callbackUrl=/gestion/rectification")
      return
    }
    if (status !== "authenticated") return
    let cancelled = false
    void (async () => {
      try {
        await loadDashboard()
      } catch (error) {
        if (!cancelled) {
          setToast({
            type: "error",
            message: error instanceof Error ? error.message : "Erreur chargement",
          })
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [status, router])

  useEffect(() => {
    if (!data) return
    setContractForms((prev) => {
      const next = { ...prev }
      for (const c of data.insuranceContracts) {
        if (!next[c.id]) {
          next[c.id] = {
            premium: String(c.premium),
            status: c.status,
            rejectedReason: c.rejectedReason ?? "",
          }
        }
      }
      return next
    })
  }, [data])

  const filteredContracts = useMemo(() => {
    if (!data) return []
    const q = query.trim().toLowerCase()
    if (!q) return data.insuranceContracts.slice(0, 120)
    return data.insuranceContracts
      .filter((c) => {
        return (
          c.contractNumber.toLowerCase().includes(q) ||
          c.clientName.toLowerCase().includes(q) ||
          c.productType.toLowerCase().includes(q) ||
          (c.user?.email || "").toLowerCase().includes(q)
        )
      })
      .slice(0, 120)
  }, [data, query])

  const filteredPayments = useMemo(() => {
    if (!data) return []
    const q = query.trim().toLowerCase()
    if (!q) return data.payments.slice(0, 120)
    return data.payments
      .filter((p) => {
        return (
          p.molliePaymentId.toLowerCase().includes(q) ||
          (p.user.raisonSociale || "").toLowerCase().includes(q) ||
          p.user.email.toLowerCase().includes(q)
        )
      })
      .slice(0, 120)
  }, [data, query])

  const filteredSignatures = useMemo(() => {
    if (!data) return []
    const q = query.trim().toLowerCase()
    if (!q) return data.pendingSignatures.slice(0, 120)
    return data.pendingSignatures
      .filter((s) => {
        return (
          s.signatureRequestId.toLowerCase().includes(q) ||
          s.contractNumero.toLowerCase().includes(q) ||
          (s.user?.email || "").toLowerCase().includes(q)
        )
      })
      .slice(0, 120)
  }, [data, query])

  if (status !== "authenticated") {
    return (
      <main className="gestion-app min-h-screen bg-[#1a1a1a] flex items-center justify-center">
        <p className="text-gray-200">Chargement...</p>
      </main>
    )
  }

  return (
    <main className="gestion-app min-h-screen bg-[#1a1a1a] text-gray-200">
      <header className="border-b border-gray-700 bg-[#202020]">
        <div className="max-w-7xl mx-auto px-6 py-4 flex flex-wrap gap-3 items-center justify-between">
          <div>
            <h1 className="text-xl font-semibold text-white">Gestion — Rectification 100%</h1>
            <p className="text-sm text-gray-400">
              Contrats, paiements et signatures en attente : rectification complète sans sortir de la gestion.
            </p>
          </div>
          <div className="flex items-center gap-3">
            <Link href="/gestion" className="text-sm text-gray-200 hover:text-white">
              ← Retour dashboard
            </Link>
            <button
              type="button"
              disabled={loading}
              onClick={() => {
                setLoading(true)
                void (async () => {
                  try {
                    await loadDashboard()
                    setToast({ type: "success", message: "Données actualisées." })
                  } catch (error) {
                    setToast({
                      type: "error",
                      message: error instanceof Error ? error.message : "Erreur rafraîchissement",
                    })
                  } finally {
                    setLoading(false)
                  }
                })()
              }}
              className="text-xs sm:text-sm px-3 py-2 rounded-lg border border-[#2563eb]/70 text-[#93c5fd] hover:bg-[#2563eb]/20 disabled:opacity-50"
            >
              Rafraîchir
            </button>
          </div>
        </div>
      </header>

      <div className="max-w-7xl mx-auto px-6 py-8 space-y-8">
        <div className="rounded-xl border border-gray-700 bg-[#222] p-4">
          <label htmlFor="recherche-rectification" className="block text-sm text-gray-300 mb-2">
            Recherche transverse (client, contrat, paiement, signature)
          </label>
          <input
            id="recherche-rectification"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="ex: DUPONT, tr_..., PDF-PENDING, RC Fabriquant"
            className="w-full bg-[#1a1a1a] border border-gray-600 rounded-lg px-3 py-2 text-white text-sm"
          />
        </div>

        {loading && !data ? (
          <p className="text-gray-300" role="status">
            Chargement des contrats, paiements et signatures…
          </p>
        ) : (
        <>
        <section className="rounded-xl border border-gray-700 bg-[#252525] p-5">
          <h2 className="text-lg font-semibold text-white mb-4">Rectification contrats plateforme</h2>
          <div className="space-y-3">
            {filteredContracts.length === 0 ? (
              <p className="text-sm text-gray-400">Aucun contrat trouvé avec ce filtre.</p>
            ) : (
              filteredContracts.map((c) => {
                const form = contractForms[c.id] ?? {
                  premium: String(c.premium),
                  status: c.status,
                  rejectedReason: c.rejectedReason ?? "",
                }
                return (
                  <div key={c.id} className="rounded-lg border border-gray-700 bg-[#1f1f1f] p-4">
                    <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
                      <div>
                        <p className="font-mono text-sm text-white">{c.contractNumber}</p>
                        <p className="text-xs text-gray-400">
                          {(isInsurancePlatformProductType(c.productType)
                            ? getInsuranceProductLabel(c.productType)
                            : c.productType)}{" "}
                          · {c.clientName} · {c.user?.email || "sans utilisateur lié"}
                        </p>
                      </div>
                      {c.userId ? (
                        <Link href={`/gestion/clients/${c.userId}`} className="text-xs text-sky-400 hover:text-sky-300">
                          Ouvrir fiche client
                        </Link>
                      ) : null}
                    </div>

                    <div className="grid md:grid-cols-3 gap-3">
                      <div>
                        <label className="block text-xs text-gray-400 mb-1">Prime (€)</label>
                        <input
                          type="number"
                          step="0.01"
                          value={form.premium}
                          onChange={(e) =>
                            setContractForms((prev) => ({
                              ...prev,
                              [c.id]: { ...form, premium: e.target.value },
                            }))
                          }
                          className="w-full bg-[#141414] border border-gray-600 rounded px-2 py-1.5 text-sm text-white"
                        />
                      </div>
                      <div>
                        <label className="block text-xs text-gray-400 mb-1">Statut</label>
                        <select
                          value={form.status}
                          onChange={(e) =>
                            setContractForms((prev) => ({
                              ...prev,
                              [c.id]: { ...form, status: e.target.value },
                            }))
                          }
                          className="w-full bg-[#141414] border border-gray-600 rounded px-2 py-1.5 text-sm text-white"
                        >
                          {Object.values(CONTRACT_STATUS).filter((value) => canRectifyContractStatus(c.status, value, Boolean(c.paidAt))).map((statusValue) => (
                            <option key={statusValue} value={statusValue}>
                              {frenchStatusLabel(statusValue)}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs text-gray-400 mb-1">Motif refus</label>
                        <input
                          type="text"
                          value={form.rejectedReason}
                          onChange={(e) =>
                            setContractForms((prev) => ({
                              ...prev,
                              [c.id]: { ...form, rejectedReason: e.target.value },
                            }))
                          }
                          className="w-full bg-[#141414] border border-gray-600 rounded px-2 py-1.5 text-sm text-white"
                        />
                      </div>
                    </div>

                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={savingContractId === c.id}
                        onClick={async () => {
                          setSavingContractId(c.id)
                          try {
                            const payload = {
                              premium: Number(form.premium),
                              status: form.status,
                              rejectedReason: form.rejectedReason,
                            }
                            const res = await fetch(`/api/gestion/insurance-contracts/${c.id}`, {
                              method: "PATCH",
                              headers: { "Content-Type": "application/json" },
                              body: JSON.stringify(payload),
                            })
                            const json = await readResponseJson<{ error?: string }>(res)
                            if (!res.ok) throw new Error(json.error || "Rectification contrat impossible")
                            await loadDashboard()
                            setToast({ type: "success", message: `Contrat ${c.contractNumber} rectifié.` })
                          } catch (error) {
                            setToast({
                              type: "error",
                              message:
                                error instanceof Error ? error.message : "Erreur rectification contrat.",
                            })
                          } finally {
                            setSavingContractId(null)
                          }
                        }}
                        className="px-3 py-1.5 rounded bg-[#2563eb] hover:bg-[#1d4ed8] text-white text-xs disabled:opacity-50"
                      >
                        {savingContractId === c.id ? "Enregistrement..." : "Enregistrer rectification"}
                      </button>
                      <span className="text-xs text-gray-400">
                        Prime actuelle : {formatMoney(c.premium)} · statut : {frenchStatusLabel(c.status)}
                        {c.paidAt ? ` · paiement pointé le ${new Date(c.paidAt).toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" })}` : " · aucune date de paiement enregistrée"}
                      </span>
                    </div>
                  </div>
                )
              })
            )}
          </div>
        </section>

        <section className="rounded-xl border border-gray-700 bg-[#252525] p-5">
          <h2 className="text-lg font-semibold text-white mb-4">Rectification paiements</h2>
          <div className="space-y-3">
            {filteredPayments.length === 0 ? (
              <p className="text-sm text-gray-400">Aucun paiement trouvé avec ce filtre.</p>
            ) : (
              filteredPayments.map((p) => {
                const proof = paymentProofs[p.id]
                return (
                  <div key={p.id} className="rounded-lg border border-gray-700 bg-[#1f1f1f] p-4">
                    <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
                      <div>
                        <p className="font-mono text-sm text-white">{p.molliePaymentId}</p>
                        <p className="text-xs text-gray-400">
                          {(p.user.raisonSociale || p.user.email).trim()} · {formatMoney(p.amount)}
                        </p>
                      </div>
                      <Link href={`/gestion/clients/${p.userId}#paiements-client`} className="text-xs text-sky-400 hover:text-sky-300">
                        Rapprocher sur la fiche client
                      </Link>
                    </div>
                    <p className="text-sm text-gray-300">
                      Statut local : {frenchStatusLabel(p.status)}{p.paidAt ? ` · ${new Date(p.paidAt).toLocaleDateString("fr-FR")}` : ""}
                    </p>

                    <div className="mt-3">
                      <button
                        type="button"
                        disabled={savingPaymentId === p.id}
                        onClick={async () => {
                          setSavingPaymentId(p.id)
                          try {
                            const res = await fetch(`/api/gestion/payments/${p.id}`, { cache: "no-store" })
                            const json = await readResponseJson<{ status: string; amount?: number; error?: string }>(res)
                            if (!res.ok) throw new Error(json.error || "Vérification indisponible")
                            setPaymentProofs((previous) => ({ ...previous, [p.id]: json }))
                          } catch (error) {
                            setToast({
                              type: "error",
                              message:
                                error instanceof Error ? error.message : "Erreur rectification paiement.",
                            })
                          } finally {
                            setSavingPaymentId(null)
                          }
                        }}
                        className="px-3 py-1.5 rounded bg-[#16a34a] hover:bg-[#15803d] text-white text-xs disabled:opacity-50"
                      >
                        {savingPaymentId === p.id ? "Consultation…" : "Vérifier chez Mollie"}
                      </button>
                      {proof && <p className="mt-2 text-sm text-gray-200" role="status">
                        {proof.status === "unlinked" ? "Aucune référence Mollie : vérifiez la preuve du règlement externe."
                          : proof.status === "unavailable" ? "Mollie ne permet pas de confirmer ce paiement."
                            : `Statut Mollie : ${frenchStatusLabel(proof.status)}${proof.amount == null ? "" : ` · ${formatMoney(proof.amount)}`}`}
                      </p>}
                    </div>
                  </div>
                )
              })
            )}
          </div>
        </section>

        <section className="rounded-xl border border-gray-700 bg-[#252525] p-5">
          <h2 className="text-lg font-semibold text-white mb-4">Rectification signatures en attente</h2>
          <div className="space-y-3">
            {filteredSignatures.length === 0 ? (
              <p className="text-sm text-gray-400">Aucune signature en attente.</p>
            ) : (
              filteredSignatures.map((s) => {
                const expired = isDisplayedQuoteExpired(s.createdAt)
                return (
                <div key={s.signatureRequestId} className="rounded-lg border border-gray-700 bg-[#1f1f1f] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="font-mono text-sm text-white">{s.signatureRequestId}</p>
                      <p className="text-xs text-gray-400">
                        {s.contractNumero} · {s.signatureFlow === "do_quote" ? "dommage ouvrage" : s.signatureFlow === "custom_pdf" ? (s.signatureFlowLabel || "custom_pdf") : "décennale"} ·
                        {" "}{s.user?.email || "utilisateur introuvable"} · âge {s.ageHours}h
                        {expired ? <span className="text-amber-200"> · Expirée</span> : null}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {s.userId ? (
                        <Link href={`/gestion/clients/${s.userId}`} className="text-xs text-sky-400 hover:text-sky-300">
                          Fiche client
                        </Link>
                      ) : null}
                      <button
                        type="button"
                        disabled={cancellingSignatureId === s.signatureRequestId}
                        onClick={async () => {
                          if (!window.confirm("Annuler cette demande de signature ?")) return
                          setCancellingSignatureId(s.signatureRequestId)
                          try {
                            const res = await fetch(
                              `/api/gestion/pending-signatures/${encodeURIComponent(s.signatureRequestId)}`,
                              { method: "DELETE" }
                            )
                            const json = await readResponseJson<{ error?: string }>(res)
                            if (!res.ok) throw new Error(json.error || "Annulation impossible")
                            await loadDashboard()
                            setToast({ type: "success", message: "Signature en attente annulée." })
                          } catch (error) {
                            setToast({
                              type: "error",
                              message:
                                error instanceof Error ? error.message : "Erreur annulation signature.",
                            })
                          } finally {
                            setCancellingSignatureId(null)
                          }
                        }}
                        className="px-3 py-1.5 rounded bg-[#b91c1c] hover:bg-[#991b1b] text-white text-xs disabled:opacity-50"
                      >
                        {cancellingSignatureId === s.signatureRequestId ? "Annulation..." : "Annuler"}
                      </button>
                      {expired ? null : (
                      <button
                        type="button"
                        disabled={repairingSignatureId === s.signatureRequestId}
                          onClick={async () => {
                            if (
                              !window.confirm(
                                "Envoyer un rappel de signature par email au client ? Le lien déjà ouvert est renvoyé."
                              )
                            ) {
                              return
                            }
                            setRepairingSignatureId(s.signatureRequestId)
                            try {
                              const res = await fetch("/api/gestion/signatures/repair", {
                                method: "POST",
                                headers: { "Content-Type": "application/json" },
                                body: JSON.stringify({ signatureRequestId: s.signatureRequestId }),
                              })
                              const json = await readResponseJson<{
                                error?: string
                                message?: string
                                warning?: string
                                emailSent?: boolean
                              }>(res)
                              if (!res.ok) throw new Error(json.error || "Réparation impossible")
                              await loadDashboard()
                              setToast({
                                type: json.emailSent === false ? "warning" : "success",
                                message: json.message || json.warning || "Rappel de signature envoyé.",
                              })
                            } catch (error) {
                              setToast({
                                type: "error",
                                message:
                                  error instanceof Error ? error.message : "Erreur réparation signature.",
                              })
                            } finally {
                              setRepairingSignatureId(null)
                            }
                          }}
                          className="px-3 py-1.5 rounded bg-[#7c3aed] hover:bg-[#6d28d9] text-white text-xs disabled:opacity-50"
                        >
                          {repairingSignatureId === s.signatureRequestId ? "Réparation..." : "Réparer"}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
                )
              })
            )}
          </div>
        </section>
        </>
        )}
      </div>

      {toast && <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />}
    </main>
  )
}
