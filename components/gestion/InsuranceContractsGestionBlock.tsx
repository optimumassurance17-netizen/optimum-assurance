"use client"

import Link from "next/link"
import { useMemo, useState } from "react"
import { CONTRACT_STATUS } from "@/lib/insurance-contract-status"
import { primeMensuelle } from "@/lib/premium"
import { readResponseJson } from "@/lib/read-response-json"
import {
  getInsuranceProductLabel,
  insuranceProductHasBundledQuotePolicy,
  insuranceProductHasFic,
  insuranceContractScheduleDownloadable,
  insuranceProductUsesDirectMollieAfterApproval,
} from "@/lib/insurance-product"
import { DO_DOSSIER_VALIDE_MESSAGE } from "@/lib/do-dossier-valide"
import { frenchStatusLabel } from "@/lib/status-labels"
import { DocumentRequestButton } from "@/components/gestion/DocumentRequestButton"
import { DownloadPdfLink } from "@/components/gestion/DownloadPdfLink"
import { DeleteErroneousContractButton } from "@/components/gestion/DeleteErroneousContractButton"
import { EditDoDecennaleContractButton } from "@/components/gestion/EditDoDecennaleContractButton"
import {
  canValidateDoPaymentManually,
  ValidateDoPaymentButton,
} from "@/components/gestion/ValidateDoPaymentButton"
import { ValidateRcPaymentButton } from "@/components/gestion/ValidateRcPaymentButton"
import { rcManualPaymentAction } from "@/lib/rc-manual-payment"

export type InsuranceContractGestionRow = {
  id: string
  contractNumber: string
  productType: string
  exclusionsJson?: string | null
  clientName: string
  siret?: string | null
  address?: string | null
  activitiesJson?: string | null
  projectName?: string | null
  projectAddress?: string | null
  constructionNature?: string | null
  userId: string | null
  clientUserId?: string | null
  premium: number
  status: string
  paidAt: string | null
  validUntil: string | null
  createdAt: string
  user: { id: string; email: string; raisonSociale: string | null } | null
  lifecyclePayments: {
    id: string
    amount: number
    status: string
    paidAt: string | null
    createdAt: string
  }[]
  hasCertificate?: boolean
}

type Props = {
  contracts: InsuranceContractGestionRow[]
  searchQuery: string
  onRefresh: () => Promise<void>
  setToast: (t: { message: string; type?: "success" | "warning" | "error" }) => void
}

function rcFabInstallmentsFromExclusionsJson(raw: string | null | undefined): number {
  if (!raw?.trim()) return 4
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return 4
    const cfg = (parsed as { rcFabriquantDossierConfig?: unknown }).rcFabriquantDossierConfig
    if (!cfg || typeof cfg !== "object" || Array.isArray(cfg)) return 4
    const installments = (cfg as { installmentsPerYear?: unknown }).installmentsPerYear
    if (typeof installments === "number" && Number.isFinite(installments) && installments > 0) {
      return Math.max(1, Math.round(installments))
    }
    const periodicite = (cfg as { periodicite?: unknown }).periodicite
    if (periodicite === "mensuel") return 12
    if (periodicite === "semestriel") return 2
    if (periodicite === "annuel") return 1
    return 4
  } catch {
    return 4
  }
}

function matchesSearch(c: InsuranceContractGestionRow, q: string): boolean {
  if (!q.trim()) return true
  const s = q.toLowerCase()
  return (
    c.contractNumber.toLowerCase().includes(s) ||
    c.clientName.toLowerCase().includes(s) ||
    c.productType.toLowerCase().includes(s) ||
    (c.user?.email ? c.user.email.toLowerCase().includes(s) : false)
  )
}

export function InsuranceContractsGestionBlock({ contracts, searchQuery, onRefresh, setToast }: Props) {
  const [productFilter, setProductFilter] = useState<string>("all")
  const [busyId, setBusyId] = useState<string | null>(null)

  const filtered = useMemo(() => {
    return contracts.filter((c) => {
      if (!matchesSearch(c, searchQuery)) return false
      if (productFilter === "all") return true
      return c.productType === productFilter
    })
  }, [contracts, searchQuery, productFilter])
  const visible = filtered.slice(0, searchQuery.trim() || productFilter !== "all" ? 80 : 25)

  const run = async (id: string, fn: () => Promise<void>) => {
    setBusyId(id)
    try {
      await fn()
      await onRefresh()
    } catch (e) {
      setToast({ message: e instanceof Error ? e.message : "Erreur", type: "error" })
    } finally {
      setBusyId(null)
    }
  }

  return (
    <section id="contrats-plateforme" className="scroll-mt-24 mb-12">
      <h2 className="text-lg font-semibold text-white mb-2">Contrats plateforme (manuel)</h2>
      <div className="mb-4 p-4 rounded-xl border border-amber-800/60 bg-amber-950/25 text-sm text-amber-100/95">
        <p className="font-medium text-amber-200 mb-1">Paiements plateforme — points d’attention</p>
        <p className="text-amber-100/90">
          <strong>Décennale :</strong> le champ <strong>Prime TTC</strong> = prime <strong>annuelle</strong> (comme au souscription) — le virement Mollie
          côté client est automatiquement <strong>1/12 (mois)</strong>. <strong>DO :</strong> paiement unique. Après réception du
          virement, <strong>Valider le paiement</strong> active le contrat et délivre l’attestation sans attendre Mollie.
          La même action est dans <strong>Recherche fiche client</strong> et sur la fiche de la société.{" "}
          <strong>Assurance titre :</strong> paiement unique Mollie. <strong>RC Fabriquant :</strong> la prime = montant de la{" "}
          <strong>prochaine échéance</strong> (souvent annuelle ÷ 4). <strong>Virement reçu</strong> enregistre
          l&apos;encaissement sur le compte et génère l&apos;attestation, sans attendre Mollie. Entre deux échéances,
          ajustez via « Modifier prime ».
        </p>
      </div>

      <div className="flex flex-wrap gap-2 mb-4">
        {(
          [
            ["all", "Tous"],
            ["assurance_titre", "Assurance titre"],
            ["rc_fabriquant", "RC Fabriquant"],
            ["decennale", "Décennale"],
            ["do", "DO"],
          ] as const
        ).map(([v, label]) => (
          <button
            key={v}
            type="button"
            onClick={() => setProductFilter(v)}
            className={`px-3 py-1.5 rounded-lg text-sm font-medium border ${
              productFilter === v
                ? "bg-[#2563eb] border-[#2563eb] text-white"
                : "bg-[#1a1a1a] border-gray-600 text-gray-200 hover:border-gray-500"
            }`}
          >
            {label}
          </button>
        ))}
        <Link
          href="/admin"
          className="px-3 py-1.5 rounded-lg text-sm font-medium border border-gray-600 text-gray-200 hover:border-gray-500 inline-flex items-center"
        >
          Vue admin (100 contrats)
        </Link>
      </div>
      {visible.length < filtered.length ? (
        <p className="mb-3 text-sm text-gray-400">
          {visible.length.toLocaleString("fr-FR")} sur {filtered.length.toLocaleString("fr-FR")} contrats plateforme. La recherche du tableau retrouve les autres.
        </p>
      ) : null}

      <div className="bg-[#252525] rounded-xl overflow-x-auto border border-gray-700 -mx-4 sm:mx-0 px-4 sm:px-0">
        <table className="w-full text-sm min-w-[720px]">
          <thead>
            <tr className="border-b border-gray-700">
              <th className="text-left p-3 sm:p-4 font-medium">N° / Produit</th>
              <th className="text-left p-3 sm:p-4 font-medium">Client</th>
              <th className="text-left p-3 sm:p-4 font-medium">Prime</th>
              <th className="text-left p-3 sm:p-4 font-medium">Statut</th>
              <th className="text-left p-3 sm:p-4 font-medium">Paiements</th>
              <th className="text-left p-3 sm:p-4 font-medium">Actions</th>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={6} className="p-4 text-gray-200">
                  Aucun contrat (filtre ou recherche).
                </td>
              </tr>
            ) : (
              visible.map((c) => {
                const paidCount = c.lifecyclePayments.filter((p) => p.status === "paid").length
                const showRcFabHints = c.productType === "rc_fabriquant" && c.premium > 0
                const rcFabInstallments =
                  c.productType === "rc_fabriquant"
                    ? rcFabInstallmentsFromExclusionsJson(c.exclusionsJson ?? null)
                    : 4
                const rcFabAnnual = c.premium * rcFabInstallments
                const clientUserId = c.clientUserId ?? c.userId
                const contractHasLinkedClient = Boolean(c.userId && c.user?.email)
                const rcAction = contractHasLinkedClient ? rcManualPaymentAction(c) : null
                return (
                  <tr key={c.id} className="border-b border-gray-700/50">
                    <td className="p-3 sm:p-4">
                      <span className="font-mono text-xs text-white">{c.contractNumber}</span>
                      <p className="text-xs text-gray-400 mt-0.5">{getInsuranceProductLabel(c.productType)}</p>
                    </td>
                    <td className="p-3 sm:p-4">
                      <p className="text-gray-100">{c.clientName}</p>
                      {c.user?.email ? <p className="text-xs text-gray-400">{c.user.email}</p> : null}
                    </td>
                    <td className="p-3 sm:p-4">
                      <p className="text-white font-medium">{c.premium.toLocaleString("fr-FR")} €</p>
                      {c.productType === "decennale" ? (
                        <p className="text-xs text-sky-300/90 mt-1">
                          Prime <strong>annuelle</strong> — prochain virement client ≈{" "}
                          <strong>{primeMensuelle(c.premium).toLocaleString("fr-FR")} €</strong> / mois (Mollie)
                        </p>
                      ) : null}
                      {showRcFabHints ? (
                        <p className="text-xs text-teal-300/90 mt-1">
                          Échéancier paramétré : <strong>{rcFabInstallments}</strong> échéance(s)/an · montant échéance{" "}
                          <strong>{c.premium.toLocaleString("fr-FR")} €</strong> · annuel indicatif{" "}
                          <strong>{rcFabAnnual.toLocaleString("fr-FR")} €</strong>
                        </p>
                      ) : null}
                      {c.productType === "rc_fabriquant" ? (
                        <p className="text-xs text-gray-500 mt-1">
                          Montant du prochain virement. Virement reçu l&apos;enregistre et génère l&apos;attestation.
                        </p>
                      ) : null}
                      {c.productType === "assurance_titre" ? (
                        <p className="text-xs text-violet-300/90 mt-1">Paiement unique du dossier après signature électronique</p>
                      ) : null}
                    </td>
                    <td className="p-3 sm:p-4">
                      <span className="text-xs text-gray-200">{frenchStatusLabel(c.status)}</span>
                      {c.paidAt ? (
                        <p className="text-xs text-gray-500 mt-1">Payé {new Date(c.paidAt).toLocaleDateString("fr-FR")}</p>
                      ) : null}
                    </td>
                    <td className="p-3 sm:p-4 text-xs text-gray-300">
                      {paidCount}/{c.lifecyclePayments.length} ligne(s) — dernier :{" "}
                      {c.lifecyclePayments[0]
                        ? `${frenchStatusLabel(c.lifecyclePayments[0].status)} ${c.lifecyclePayments[0].amount.toLocaleString("fr-FR")} €`
                        : "—"}
                    </td>
                    <td className="p-3 sm:p-4">
                      <div className="flex flex-col gap-1.5 items-start">
                        <DocumentRequestButton
                          insuranceContractId={c.id}
                          disabled={!contractHasLinkedClient}
                          disabledTitle="Rattachez d'abord un compte client au contrat."
                          onResult={(result) => setToast({ message: result.message, type: result.type })}
                        />
                        <a
                          href={`/verify/${encodeURIComponent(c.contractNumber)}`}
                          target="_blank"
                          rel="noreferrer"
                          className="text-sky-400 hover:text-sky-300 text-xs"
                        >
                          Vérifier
                        </a>
                        {insuranceProductHasBundledQuotePolicy(c.productType) &&
                        !(c.productType === "do" && c.status === CONTRACT_STATUS.active) ? (
                          <a
                            href={`/api/contracts/${c.id}/pdf/quote`}
                            target="_blank"
                            rel="noreferrer"
                            className="text-sky-400 hover:text-sky-300 text-xs"
                          >
                            PDF devis + CP
                          </a>
                        ) : (
                          <>
                            <a
                              href={`/api/contracts/${c.id}/pdf/quote`}
                              target="_blank"
                              rel="noreferrer"
                              className="text-sky-400 hover:text-sky-300 text-xs"
                            >
                              PDF devis
                            </a>
                            <a
                              href={`/api/contracts/${c.id}/pdf/policy`}
                              target="_blank"
                              rel="noreferrer"
                              className="text-sky-400 hover:text-sky-300 text-xs"
                            >
                              PDF CP
                            </a>
                          </>
                        )}
                        {insuranceContractScheduleDownloadable(c.productType, c.status) ? (
                          <DownloadPdfLink
                            href={`/api/contracts/${c.id}/pdf/schedule`}
                            className="text-sky-400 hover:text-sky-300 text-xs"
                            onError={(message) => setToast({ message, type: "error" })}
                          >
                            Télécharger l&apos;échéancier
                          </DownloadPdfLink>
                        ) : null}
                        {insuranceProductHasFic(c.productType) ? (
                          <a
                            href={`/api/contracts/${c.id}/pdf/fic`}
                            target="_blank"
                            rel="noreferrer"
                            className="text-sky-400 hover:text-sky-300 text-xs"
                          >
                            FIC
                          </a>
                        ) : null}
                        {c.status === CONTRACT_STATUS.active ? (
                          <>
                            <a
                              href={`/api/contracts/${c.id}/pdf/certificate`}
                              target="_blank"
                              rel="noreferrer"
                              className="text-sky-400 hover:text-sky-300 text-xs"
                            >
                              Attestation
                            </a>
                            <a
                              href={`/api/contracts/${c.id}/pdf/invoice`}
                              target="_blank"
                              rel="noreferrer"
                              className="text-sky-400 hover:text-sky-300 text-xs"
                            >
                              Facture
                            </a>
                          </>
                        ) : null}
                        {clientUserId ? (
                          <Link href={`/gestion/clients/${clientUserId}`} className="text-[#2563eb] hover:underline text-xs">
                            Fiche client
                          </Link>
                        ) : null}
                        {c.productType === "do" && c.status !== CONTRACT_STATUS.rejected ? (
                          <>
                            <button
                              type="button"
                              disabled={busyId === c.id || !contractHasLinkedClient}
                              title={contractHasLinkedClient ? undefined : "Rattachez d'abord un compte client au contrat."}
                              onClick={() =>
                                run(c.id, async () => {
                                  const res = await fetch(`/api/gestion/insurance-contracts/${c.id}/send-quote`, {
                                    method: "POST",
                                  })
                                  const j = await readResponseJson<{
                                    error?: string
                                    sentTo?: string
                                    emailSent?: boolean
                                    warning?: string
                                  }>(res)
                                  if (!res.ok) throw new Error(j.error || "Erreur envoi devis DO")
                                  if (j.emailSent === false) {
                                    setToast({
                                      message: j.warning || "Email non envoyé.",
                                      type: "warning",
                                    })
                                    return
                                  }
                                  setToast({
                                    message: `Devis DO envoyé${j.sentTo ? ` à ${j.sentTo}` : ""}.`,
                                    type: "success",
                                  })
                                })
                              }
                              className="text-cyan-400 hover:text-cyan-300 text-xs disabled:opacity-50"
                            >
                              Envoyer devis DO
                            </button>
                            <button
                              type="button"
                              disabled={busyId === c.id || !contractHasLinkedClient}
                              title={contractHasLinkedClient ? undefined : "Rattachez d'abord un compte client au contrat."}
                              onClick={() =>
                                run(c.id, async () => {
                                  const res = await fetch(`/api/gestion/insurance-contracts/${c.id}/request-documents`, {
                                    method: "POST",
                                  })
                                  const j = await readResponseJson<{
                                    error?: string
                                    sentTo?: string
                                    emailSent?: boolean
                                    warning?: string
                                  }>(res)
                                  if (!res.ok) throw new Error(j.error || "Erreur demande documents DO")
                                  if (j.emailSent === false) {
                                    setToast({
                                      message: j.warning || "Email non envoyé.",
                                      type: "warning",
                                    })
                                    return
                                  }
                                  setToast({
                                    message: `Demande documents DO envoyée${j.sentTo ? ` à ${j.sentTo}` : ""}.`,
                                    type: "success",
                                  })
                                })
                              }
                              className="text-amber-300 hover:text-amber-200 text-xs disabled:opacity-50"
                            >
                              Demander documents DO
                            </button>
                          </>
                        ) : null}
                        {(((c.status === CONTRACT_STATUS.approved &&
                          insuranceProductUsesDirectMollieAfterApproval(c.productType)) ||
                          (c.status === CONTRACT_STATUS.active && c.productType === "rc_fabriquant")) &&
                          (!c.paidAt || c.productType === "rc_fabriquant")) ? (
                          <button
                            type="button"
                            disabled={busyId === c.id || !contractHasLinkedClient}
                            title={contractHasLinkedClient ? undefined : "Rattachez d'abord un compte client au contrat."}
                            onClick={() =>
                              run(c.id, async () => {
                                const res = await fetch(`/api/gestion/insurance-contracts/${c.id}/request-payment`, {
                                  method: "POST",
                                })
                                const j = await readResponseJson<{
                                  error?: string
                                  sentTo?: string
                                  amount?: number
                                  emailSent?: boolean
                                  warning?: string
                                }>(res)
                                if (!res.ok) throw new Error(j.error || "Erreur demande paiement")
                                if (j.emailSent === false) {
                                  setToast({
                                    message: j.warning || "Email non envoyé.",
                                    type: "warning",
                                  })
                                  return
                                }
                                setToast({
                                  message:
                                    c.productType === "do"
                                      ? `Demande de paiement envoyée${j.sentTo ? ` à ${j.sentTo}` : ""}. ${DO_DOSSIER_VALIDE_MESSAGE}`
                                      : `Demande paiement envoyée${j.sentTo ? ` à ${j.sentTo}` : ""}.`,
                                  type: "success",
                                })
                              })
                            }
                            className="text-emerald-400 hover:text-emerald-300 text-xs disabled:opacity-50"
                          >
                            Demander paiement Mollie
                          </button>
                        ) : null}
                        {canValidateDoPaymentManually(c) ? (
                          <ValidateDoPaymentButton
                            contractId={c.id}
                            contractNumber={c.contractNumber}
                            premium={c.premium}
                            awaitingPayment={c.status === CONTRACT_STATUS.approved && !c.paidAt}
                            onResult={(result) => {
                              setToast(result)
                              void onRefresh()
                            }}
                          />
                        ) : null}
                        {rcAction ? (
                          <ValidateRcPaymentButton
                            contractId={c.id}
                            contractNumber={c.contractNumber}
                            premium={c.premium}
                            action={rcAction}
                            onResult={(result) => {
                              setToast(result)
                              void onRefresh()
                            }}
                          />
                        ) : null}
                        {(c.status === CONTRACT_STATUS.approved || c.status === CONTRACT_STATUS.active) && (
                          <button
                            type="button"
                            disabled={busyId === c.id}
                            onClick={() =>
                              run(c.id, async () => {
                                const raw = window.prompt(
                                  "Nouvelle prime TTC (prochain montant Mollie / échéance), ex. 450.50 :",
                                  String(c.premium)
                                )
                                if (raw == null) return
                                const premium = parseFloat(raw.replace(",", "."))
                                if (!Number.isFinite(premium) || premium <= 0) {
                                  setToast({ message: "Montant invalide", type: "error" })
                                  return
                                }
                                const res = await fetch(`/api/gestion/insurance-contracts/${c.id}`, {
                                  method: "PATCH",
                                  headers: { "Content-Type": "application/json" },
                                  body: JSON.stringify({ premium }),
                                })
                                const j = await readResponseJson<{ error?: string }>(res)
                                if (!res.ok) throw new Error(j.error || "Erreur")
                                setToast({ message: "Prime mise à jour", type: "success" })
                              })
                            }
                            className="text-amber-400 hover:text-amber-300 text-xs disabled:opacity-50"
                          >
                            Modifier prime
                          </button>
                        )}
                        {c.status === CONTRACT_STATUS.pending_validation && (
                          <>
                            <button
                              type="button"
                              disabled={busyId === c.id}
                              onClick={() =>
                                run(c.id, async () => {
                                  const res = await fetch("/api/contracts/validate", {
                                    method: "POST",
                                    headers: { "Content-Type": "application/json" },
                                    body: JSON.stringify({ contractId: c.id, approve: true }),
                                  })
                                  const j = await readResponseJson<{ error?: string }>(res)
                                  if (!res.ok) throw new Error(j.error || "Erreur")
                                  setToast({ message: "Contrat approuvé", type: "success" })
                                })
                              }
                              className="text-green-400 hover:text-green-300 text-xs disabled:opacity-50"
                            >
                              Approuver
                            </button>
                            <button
                              type="button"
                              disabled={busyId === c.id}
                              onClick={() =>
                                run(c.id, async () => {
                                  const reason = window.prompt("Motif du refus :")?.trim()
                                  if (reason == null) return
                                  const res = await fetch("/api/contracts/validate", {
                                    method: "POST",
                                    headers: { "Content-Type": "application/json" },
                                    body: JSON.stringify({ contractId: c.id, approve: false, reason: reason || "Refus" }),
                                  })
                                  const j = await readResponseJson<{ error?: string }>(res)
                                  if (!res.ok) throw new Error(j.error || "Erreur")
                                  setToast({ message: "Contrat refusé", type: "success" })
                                })
                              }
                              className="text-red-400 hover:text-red-300 text-xs disabled:opacity-50"
                            >
                              Refuser
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          disabled={busyId === c.id}
                          onClick={() =>
                            run(c.id, async () => {
                              const res = await fetch(`/api/contracts/${c.id}/regenerate`, { method: "POST" })
                              const j = await readResponseJson<{ error?: string }>(res)
                              if (!res.ok) throw new Error(j.error || "Erreur")
                              setToast({ message: "Régénération PDF lancée", type: "success" })
                            })
                          }
                          className="text-violet-400 hover:text-violet-300 text-xs disabled:opacity-50"
                        >
                          Régénérer PDF
                        </button>
                        <EditDoDecennaleContractButton
                          contract={c}
                          onSaved={async () => {
                            setToast({ message: `Contrat ${c.contractNumber} modifié.`, type: "success" })
                            await onRefresh()
                          }}
                          onError={(message) => setToast({ message, type: "error" })}
                        />
                        <DeleteErroneousContractButton
                          contractNumber={c.contractNumber}
                          endpoint={`/api/gestion/insurance-contracts/${c.id}`}
                          paid={Boolean(c.paidAt) || c.lifecyclePayments.some((payment) => payment.status === "paid" || Boolean(payment.paidAt))}
                          onDeleted={async () => {
                            setToast({ message: `Contrat ${c.contractNumber} supprimé.`, type: "success" })
                            await onRefresh()
                          }}
                          onError={(message) => setToast({ message, type: "error" })}
                        />
                      </div>
                    </td>
                  </tr>
                )
              })
            )}
          </tbody>
        </table>
      </div>
    </section>
  )
}
