"use client"

import { useId, useRef, useState, type FormEvent } from "react"
import { calendarDateInParis } from "@/lib/decennale-reprise-passe"
import { addCalendarDays } from "@/lib/echeance-reminder"
import { CONTRACT_STATUS } from "@/lib/insurance-contract-status"
import { manualContractPaymentModes as paymentModes } from "@/lib/manual-contract-activation-policy"
import { readResponseJson } from "@/lib/read-response-json"

type PaymentMode = keyof typeof paymentModes

export type ClientContractManualActivation = {
  id: string
  effectiveDate: string
  coverageUntil?: string
  paymentMode: string
  reason: string
  createdAt: string
  insurerApprovalReference: string | null
  retroactiveApprovalDate?: string | null
  standaloneMandateRecordedAt?: string | null
}

export type ClientContractManualActivationAvailability = "eligible" | "approval_required" | "signature_required" | "date_not_eligible"

type Props = {
  clientId: string
  contractId: string
  contractNumber: string
  status?: string
  paidAt?: string | null
  validFrom?: string | null
  activation?: ClientContractManualActivation | null
  availability?: ClientContractManualActivationAvailability
  allowRetroactive?: boolean
  source?: "platform" | "document"
  sepa?: { present: boolean; mandatePresent: boolean }
  onActivated: (activation: ClientContractManualActivation) => void
}

const civilDate = new Intl.DateTimeFormat("fr-FR", { dateStyle: "long", timeZone: "Europe/Paris" })
const timestamp = new Intl.DateTimeFormat("fr-FR", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Paris" })
const fieldClass = "mt-1 block w-full rounded-md border border-gray-500 bg-[#1a1a1a] px-3 py-2 text-white"
const linkClass = "font-medium text-sky-300 underline underline-offset-2 hover:text-sky-200"
const activationLabel = "Activer le contrat sans mandat SEPA"
const retroactiveLabel = "Enregistrer une prise d’effet rétroactive"
const activationBlockers = {
  approval_required: "L’accord de l’assureur doit être enregistré avant l’activation manuelle.",
  signature_required: "La signature du contrat n’est pas archivée. Le mandat SEPA n’est pas le blocage.",
  date_not_eligible: "La date contractuelle est passée. Cette action ne permet pas une prise d’effet rétroactive.",
}

export function getManualCoverageState(activation: ClientContractManualActivation, status: string | undefined, now = Date.now()) {
  if (status !== CONTRACT_STATUS.active || (activation.coverageUntil && Date.parse(activation.coverageUntil) < now)) return "inactive"
  return Date.parse(activation.effectiveDate) > now ? "scheduled" : "in-force"
}

export function ClientContractActivation({
  clientId, contractId, contractNumber, status, paidAt, validFrom, activation, availability, allowRetroactive, sepa, onActivated, source = "platform",
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const helpId = useId()
  const [effectiveDate, setEffectiveDate] = useState("")
  const [retroactive, setRetroactive] = useState(false)
  const [approvalDate, setApprovalDate] = useState("")
  const [paymentMode, setPaymentMode] = useState<PaymentMode | "">("")
  const [reason, setReason] = useState("")
  const [reference, setReference] = useState("")
  const [confirmed, setConfirmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [mandateLinkNotice, setMandateLinkNotice] = useState("")
  const [reminderBusy, setReminderBusy] = useState(false)
  const [reminder, setReminder] = useState<{ message: string; ok: boolean }>()
  const canActivate = availability === "eligible"
  const blocker = availability && availability !== "eligible" ? activationBlockers[availability] : null
  const coverageState = activation && getManualCoverageState(activation, status)
  const contractDate = validFrom ? calendarDateInParis(new Date(validFrom)) : ""
  const today = calendarDateInParis()
  const canRegularize = allowRetroactive && source === "platform" &&
    (availability === "date_not_eligible" || (canActivate && !contractDate))
  const formReady = confirmed && effectiveDate && paymentMode && reason.trim().length >= 5 && reference.trim().length >= 3 &&
    (!retroactive || (approvalDate && approvalDate <= today && effectiveDate < today))

  function open(isRetroactive: boolean) {
    setRetroactive(isRetroactive)
    setEffectiveDate(contractDate || (isRetroactive ? "" : today))
    setApprovalDate("")
    setPaymentMode("")
    setReason("")
    setReference("")
    setConfirmed(false)
    setError("")
    dialog.current?.showModal()
  }

  async function copyMandateLink() {
    const url = new URL(`/mandat-sepa/independant?contrat=${encodeURIComponent(activation!.id)}`, window.location.origin).href
    try {
      await navigator.clipboard.writeText(url)
      setMandateLinkNotice("Lien copié. Transmettez-le au client ; il devra se connecter à son compte.")
    } catch {
      setMandateLinkNotice(`Lien à transmettre au client : ${url}`)
    }
  }

  async function remind() {
    if (reminderBusy) return
    setReminderBusy(true)
    setReminder(undefined)
    try {
      const response = await fetch(`/api/gestion/clients/${encodeURIComponent(clientId)}/contrats/${encodeURIComponent(contractId)}/relance-mandat-sepa`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: "{}",
      })
      const body = await readResponseJson<{ sent?: boolean; alreadySent?: boolean; error?: string }>(response)
      if (!response.ok || !body.sent) throw new Error(body.error || "La relance n’a pas pu être confirmée.")
      setReminder({ ok: true, message: body.alreadySent ? "Une relance a déjà été envoyée cette heure-ci." : "Relance du mandat SEPA envoyée." })
    } catch (cause) {
      setReminder({ ok: false, message: cause instanceof Error ? cause.message : "La relance n’a pas pu être confirmée." })
    } finally { setReminderBusy(false) }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || !(retroactive ? canRegularize : canActivate) || activation || !formReady) return
    setBusy(true)
    setError("")
    try {
      const response = await fetch(`/api/gestion/clients/${encodeURIComponent(clientId)}/contrats/${encodeURIComponent(contractId)}/activation-manuelle`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          effectiveDate,
          paymentMode,
          reason: reason.trim(),
          confirmed: true,
          insurerApprovalReference: reference.trim(),
          ...(retroactive ? { retroactiveApprovalDate: approvalDate } : {}),
          ...(source === "document" ? { source } : {}),
        }),
      })
      const body = await readResponseJson<{ activation?: ClientContractManualActivation; error?: string }>(response)
      if (!response.ok) throw new Error(body.error || "Impossible d’enregistrer l’activation manuelle.")
      if (!body.activation) throw new Error("Confirmation non reçue. Rechargez la fiche pour vérifier l’état avant de réessayer.")
      dialog.current?.close()
      onActivated(body.activation)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Impossible d’enregistrer l’activation manuelle.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <section aria-label={`Suivi du contrat ${contractNumber}`} className="mt-2 space-y-2 text-xs text-gray-300">
      <dl className="space-y-1">
        <div>
          <dt className="inline font-medium text-white">Garantie : </dt>
          <dd className="inline">
            {activation ? (
              <>
                {coverageState === "in-force" ? "En vigueur depuis le "
                  : coverageState === "scheduled" ? "À effet au " : "Non en vigueur · prise d’effet enregistrée au "}
                <time dateTime={calendarDateInParis(new Date(activation.effectiveDate))}>{civilDate.format(new Date(activation.effectiveDate))}</time>
              </>
            ) : status === CONTRACT_STATUS.active ? "Contrat actif dans Gestion"
              : status === CONTRACT_STATUS.rejected ? "Contrat refusé" : "Non activée dans Gestion"}
          </dd>
        </div>
        <div>
          <dt className="inline font-medium text-white">Encaissement : </dt>
          <dd className="inline">{paidAt ? (
            <>Enregistré le <time dateTime={paidAt}>{timestamp.format(new Date(paidAt))}</time></>
          ) : "Aucun encaissement confirmé sur ce contrat"}</dd>
        </div>
        {sepa && (
          <div>
            <dt className="inline font-medium text-white">Mandat SEPA (fiche client) : </dt>
            <dd className="inline">
              {sepa.mandatePresent ? "Référence enregistrée, validité à vérifier"
                : sepa.present ? "Aucune référence rattachée à l’échéancier" : "Aucun échéancier SEPA enregistré"}
              {" · "}<a href="#suivi-sepa-client" className={linkClass}>Suivre le mandat SEPA</a>
            </dd>
          </div>
        )}
        {activation && (
          <div>
            <dt className="inline font-medium text-white">Mandat indépendant de ce contrat : </dt>
            <dd className="inline">{activation.standaloneMandateRecordedAt ? (
              <>Signature enregistrée le <time dateTime={activation.standaloneMandateRecordedAt}>{timestamp.format(new Date(activation.standaloneMandateRecordedAt))}</time>, sans prélèvement programmé.</>
            ) : "Aucune signature enregistrée pour ce mandat."}</dd>
          </div>
        )}
      </dl>
      {activation && (
        <div className="space-y-1 break-words rounded-md border border-gray-600 p-2" role="status">
          <p>Activation manuelle enregistrée le <time dateTime={activation.createdAt}>{timestamp.format(new Date(activation.createdAt))}</time>.</p>
          <p>Mode de règlement déclaré : {Object.hasOwn(paymentModes, activation.paymentMode) ? paymentModes[activation.paymentMode as PaymentMode] : "Non reconnu"}.</p>
          <p className="whitespace-pre-wrap">Motif : {activation.reason}</p>
          {activation.insurerApprovalReference && <p>Référence de l’accord : {activation.insurerApprovalReference}</p>}
          {activation.retroactiveApprovalDate && (
            <p>Accord assureur pour la rétroactivité du {civilDate.format(new Date(activation.retroactiveApprovalDate))}.</p>
          )}
        </div>
      )}
      {activation && coverageState !== "inactive" && !activation.standaloneMandateRecordedAt && (
        <div>
          <button type="button" className={linkClass} onClick={() => void copyMandateLink()}>Copier le lien client de signature du mandat</button>
          <p><button type="button" className={linkClass} disabled={reminderBusy || reminder?.ok} onClick={() => void remind()}>
            {reminderBusy ? "Envoi…" : "Relancer la signature du mandat SEPA"}
          </button></p>
          {reminder && <p role={reminder.ok ? "status" : "alert"}>{reminder.message}</p>}
          {mandateLinkNotice && <p role="status" className="break-all">{mandateLinkNotice}</p>}
        </div>
      )}
      {sepa && !activation && !sepa.mandatePresent && (
        <p>Si un mandat est nécessaire, <a href="#demande-document" className={linkClass}>recontactez le client via Communications</a>. Aucune relance n’est envoyée par l’activation.</p>
      )}
      {!activation && blocker && (
        <div className="space-y-1">
          <button type="button" disabled aria-describedby={`${helpId}-blocker`} className="cursor-not-allowed font-medium text-gray-400">
            {activationLabel}
          </button>
          <p id={`${helpId}-blocker`}>{blocker}</p>
          {availability === "signature_required" && <a href="#signature-contrat" className={linkClass}>Voir le suivi des signatures</a>}
        </div>
      )}
      {(canActivate || canRegularize) && !activation && (
        <>
          {canActivate && <button type="button" className={`${linkClass} block`} onClick={() => open(false)}>{activationLabel}</button>}
          {canRegularize && <button type="button" className={`${linkClass} block`} onClick={() => open(true)}>{retroactiveLabel}</button>}
          <dialog
            ref={dialog}
            aria-labelledby={titleId}
            aria-describedby={helpId}
            onCancel={(event) => { if (busy) event.preventDefault() }}
            className="fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg overflow-y-auto rounded-xl border border-gray-600 bg-[#252525] p-5 text-sm text-gray-200 backdrop:bg-black/70"
          >
            <h3 id={titleId} className="text-lg font-semibold text-white">
              {retroactive ? "Prise d’effet rétroactive" : "Activation manuelle"} — {contractNumber}
            </h3>
            <p id={helpId} className="mt-2 text-gray-300">
              {retroactive ? "Utilisez cette action uniquement si l’accord écrit de l’assureur couvre explicitement cette date passée sans mandat SEPA." : "Cette action enregistre la prise d’effet de la garantie."}{" "}
              Elle ne confirme aucun encaissement,
              ne crée aucun lien de paiement et ne crée ni mandat ni prélèvement SEPA.
            </p>
            <form className="mt-4" onSubmit={(event) => void submit(event)}>
              <fieldset disabled={busy} className="space-y-4">
                <div>
                  <label htmlFor={`${titleId}-date`} className="block">Date de prise d’effet</label>
                  <input
                    id={`${titleId}-date`} type="date" className={fieldClass} value={effectiveDate}
                    min={retroactive ? undefined : today} max={retroactive ? addCalendarDays(today, -1) : undefined}
                    required readOnly={Boolean(contractDate)}
                    aria-describedby={contractDate ? `${helpId}-date` : undefined}
                    onChange={(event) => { setEffectiveDate(event.target.value); setConfirmed(false) }}
                  />
                  {contractDate && <p id={`${helpId}-date`} className="mt-1 text-xs text-gray-300">La date déjà fixée au contrat doit être conservée.</p>}
                </div>
                {retroactive && (
                  <label className="block">
                    Date de l’accord écrit de l’assureur
                    <input type="date" className={fieldClass} value={approvalDate} max={today} required
                      onChange={(event) => { setApprovalDate(event.target.value); setConfirmed(false) }} />
                  </label>
                )}
                <label className="block">
                  Mode de règlement
                  <select className={fieldClass} value={paymentMode} required onChange={(event) => setPaymentMode(event.target.value as PaymentMode | "")}>
                    <option value="">Sélectionnez un mode</option>
                    {Object.entries(paymentModes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </select>
                </label>
                <label className="block">
                  Motif de l’activation
                  <textarea className={fieldClass} value={reason} rows={3} minLength={5} maxLength={1000} required onChange={(event) => setReason(event.target.value)} />
                </label>
                <label className="block">
                  Référence de l’accord assureur ou de la prise d’effet
                  <input type="text" className={fieldClass} value={reference} minLength={3} maxLength={240} required
                    onChange={(event) => { setReference(event.target.value); if (retroactive) setConfirmed(false) }}
                    aria-describedby={`${helpId}-reference`} />
                  <span id={`${helpId}-reference`} className="mt-1 block text-xs text-gray-300">Indiquez la référence écrite de l’accord de l’assureur pour cette prise d’effet sans mandat.</span>
                </label>
                <label className="flex items-start gap-2">
                  <input type="checkbox" className="mt-1 size-4 shrink-0" checked={confirmed} required onChange={(event) => setConfirmed(event.target.checked)} />
                  <span>{retroactive
                    ? "Je confirme que l’accord écrit de l’assureur autorise expressément cette prise d’effet rétroactive sans mandat SEPA, avec le mode de règlement indiqué."
                    : "Je confirme avoir vérifié l’accord de l’assureur pour ce contrat et cette date de prise d’effet."}</span>
                </label>
                {error && <p role="alert" className="text-red-200">{error}</p>}
                <div className="flex flex-wrap justify-end gap-2">
                  <button type="button" className="rounded-md border border-gray-500 px-3 py-2" onClick={() => dialog.current?.close()}>Annuler</button>
                  <button type="submit" disabled={!formReady} className="rounded-md bg-blue-700 px-3 py-2 font-semibold text-white hover:bg-blue-600 disabled:opacity-50">
                    {busy ? "Enregistrement…" : retroactive ? "Confirmer la régularisation" : "Confirmer l’activation"}
                  </button>
                </div>
              </fieldset>
            </form>
          </dialog>
        </>
      )}
    </section>
  )
}
