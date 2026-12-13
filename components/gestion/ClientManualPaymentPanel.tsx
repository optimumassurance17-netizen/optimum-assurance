"use client"

import { useEffect, useRef, useState, type FormEvent } from "react"
import { calendarDateInParis, isoToFrenchDate } from "@/lib/decennale-reprise-passe"
import type { ManualPaymentPreparation } from "@/lib/manual-payment-input"
import { readResponseJson } from "@/lib/read-response-json"

const paymentMethods = ["creditcard", "paybybank"] as const
type Method = (typeof paymentMethods)[number]
const methodLabels: Record<string, string> = {
  creditcard: "Carte bancaire",
  paybybank: "Virement bancaire (Pay by Bank)",
}

const statuses = {
  pending: { label: "En attente", color: "bg-sky-950 text-sky-200" },
  paid: { label: "Payée", color: "bg-emerald-950 text-emerald-200" },
  failed: { label: "Échouée", color: "bg-red-950 text-red-200" },
  expired: { label: "Expirée", color: "bg-amber-950 text-amber-200" },
  canceled: { label: "Annulée", color: "bg-gray-700 text-gray-200" },
}
type PaymentStatus = keyof typeof statuses

type Row = {
  id: string
  amountCents: number
  reason: string
  email: string
  methods: string[]
  expiresOn: string
  createdAt: string
  status: PaymentStatus
  molliePaymentId: string | null
  paidAt: string | null
  processing?: boolean
  canShare: boolean
  canResend: boolean
  canResume: boolean
  canCancel: boolean
  canReplace: boolean
  canVerify: boolean
  preparation: ManualPaymentPreparation
  replacesId: string | null
  emails: {
    id: string
    kind: "initial" | "reminder"
    email: string
    status: "sent" | "failed"
    createdAt: string
    sentAt: string | null
  }[]
}

type HistoryQuery = { page: number }
type HistoryPage = { rows: Row[]; page: number; totalPages: number }
type HistoryState = { query: HistoryQuery; data?: HistoryPage; error?: string }
type MethodsState = { methods: Method[] } | { error: string }
type FormFields = { amount: string; reason: string; email: string; methods: Method[]; expiresOn: string }
type Draft = { fields: FormFields; replaces?: Pick<Row, "id" | "reason" | "expiresOn"> }
type RowAction = "resume" | "copy" | "resend" | "cancel" | "verify"
type RowActionResult = { checkoutUrl?: string; status?: PaymentStatus; emailSent?: boolean; processing?: boolean }
type Busy = { action: "create" | RowAction | "refresh"; requestId?: string }
type Notice = { tone: "success" | "warning" | "error"; message: string }
type RowFeedback = Notice & { requestId: string; offerPaymentRefresh?: boolean; checkoutUrl?: string }
type RowPrompt = { action: "resend"; requestId: string; email: string } | { action: "cancel"; requestId: string }

const euro = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" })
const parisDateTime = new Intl.DateTimeFormat("fr-FR", {
  timeZone: "Europe/Paris",
  dateStyle: "short",
  timeStyle: "short",
})
const dateOnly = /^\d{4}-\d{2}-\d{2}$/
const button = "rounded-md border border-gray-600 px-3 py-1.5 text-sm font-medium text-gray-100 hover:bg-gray-700 disabled:opacity-50"
const primary = "rounded-md bg-blue-700 px-3 py-2 text-sm font-semibold text-white hover:bg-blue-600 disabled:opacity-50"
const input = "mt-1 w-full rounded-md border border-gray-600 bg-[#1a1a1a] px-3 py-2 text-sm text-white disabled:opacity-50"
const busyLabels: Record<RowAction | "refresh", string> = {
  resume: "Reprise de la préparation…",
  copy: "Copie…", resend: "Envoi de la relance…", cancel: "Annulation en cours…",
  verify: "Vérification chez Mollie…", refresh: "Actualisation des paiements…",
}

function emptyDraft(email: string): Draft {
  return { fields: { amount: "", reason: "", email, methods: [], expiresOn: "" } }
}

function formatParisDate(value: string) {
  if (dateOnly.test(value)) return isoToFrenchDate(value)
  const timestamp = Date.parse(value)
  return Number.isFinite(timestamp) ? parisDateTime.format(timestamp) : "—"
}

function errorMessage(error: unknown, fallback: string) {
  return error instanceof Error && !(error instanceof TypeError) ? error.message : fallback
}

class RequestError extends Error {
  constructor(message: string, readonly requestId?: string) { super(message) }
}

async function requestJson<T>(url: string, fallback: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: "no-store", ...init })
  const body = await readResponseJson<T & { error?: string; requestId?: string }>(response)
  if (!response.ok || body?.error) throw new RequestError(body?.error || fallback, body?.requestId)
  if (!body) throw new Error("Réponse invalide du serveur.")
  return body
}

function Feedback({ tone, message }: Notice) {
  return (
    <p role={tone === "error" ? "alert" : "status"} className={`text-sm ${
      tone === "error" ? "text-red-300" : tone === "warning" ? "text-amber-200" : "text-emerald-200"
    }`}>{message}</p>
  )
}

function CheckoutLink({ url }: { url: string }) {
  return (
    <label className="block min-w-0 text-sm text-gray-200">
      Lien de paiement
      <input type="text" readOnly value={url} onFocus={(event) => event.currentTarget.select()} className={input} />
    </label>
  )
}

export function ClientManualPaymentPanel({
  clientId, clientEmail, onRefreshPayments,
}: {
  clientId: string
  clientEmail: string
  onRefreshPayments: () => Promise<void>
}) {
  const endpoint = `/api/gestion/clients/${encodeURIComponent(clientId)}/demandes-paiement`
  const [formOpen, setFormOpen] = useState(false)
  const [draft, setDraft] = useState<Draft | null>(null)
  const { fields, replaces } = draft ?? emptyDraft(clientEmail)
  const [methodsState, setMethodsState] = useState<MethodsState | null>(null)
  const [methodsRetry, setMethodsRetry] = useState(0)
  const [historyQuery, setHistoryQuery] = useState<HistoryQuery>({ page: 1 })
  const [historyState, setHistoryState] = useState<HistoryState | null>(null)
  const [busy, setBusy] = useState<Busy | null>(null)
  const [formNotice, setFormNotice] = useState<Notice | null>(null)
  const [createdLink, setCreatedLink] = useState<{ id: string; checkoutUrl: string } | null>(null)
  const [rowFeedback, setRowFeedback] = useState<RowFeedback | null>(null)
  const [prompt, setPrompt] = useState<RowPrompt | null>(null)
  const amountInput = useRef<HTMLInputElement>(null)
  const lock = useRef(false)
  const submissions = useRef(new Map<string, object>())

  const availableMethods = methodsState && "methods" in methodsState ? methodsState.methods : []
  const today = calendarDateInParis()
  const currentHistory = historyState?.query === historyQuery ? historyState : null
  const historyLoading = currentHistory === null
  const history = currentHistory?.data ?? (historyState?.query.page === historyQuery.page ? historyState.data : undefined)
  const rowActionsDisabled = busy !== null || historyLoading || Boolean(currentHistory?.error)
  const isCreatedLinkShareable = createdLink && !history?.rows.some((row) => row.id === createdLink.id && !row.canShare)

  useEffect(() => {
    if (!formOpen) return
    const controller = new AbortController()
    const fallback = "Impossible de charger les moyens de paiement."
    void requestJson<{ methods: Method[] }>(`${endpoint}?methods=1`, fallback, { signal: controller.signal })
      .then(({ methods }) => {
        if (!Array.isArray(methods)) throw new Error(fallback)
        if (!controller.signal.aborted) setMethodsState({ methods: paymentMethods.filter((method) => methods.includes(method)) })
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setMethodsState({ error: errorMessage(error, fallback) })
      })
    return () => controller.abort()
  }, [endpoint, formOpen, methodsRetry])

  useEffect(() => {
    if (formOpen) amountInput.current?.focus()
  }, [formOpen])

  useEffect(() => {
    const controller = new AbortController()
    const fallback = "Impossible de charger l’historique des demandes."
    void requestJson<HistoryPage>(`${endpoint}?page=${historyQuery.page}`, fallback, { signal: controller.signal })
      .then((data) => {
        if (!Array.isArray(data.rows) || !Number.isInteger(data.page) || !Number.isInteger(data.totalPages)) throw new Error(fallback)
        if (controller.signal.aborted) return
        const lastPage = Math.max(1, data.totalPages)
        if (data.page > lastPage) {
          setHistoryQuery({ page: lastPage })
        } else {
          setHistoryState({ query: historyQuery, data })
          setCreatedLink((link) => link && data.rows.some((row) => row.id === link.id && !row.canShare) ? null : link)
        }
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setHistoryState((previous) => ({
            query: historyQuery,
            data: previous?.query.page === historyQuery.page ? previous.data : undefined,
            error: errorMessage(error, fallback),
          }))
        }
      })
    return () => controller.abort()
  }, [endpoint, historyQuery])

  function reloadHistory(page = history?.page ?? historyQuery.page) {
    setHistoryQuery({ page })
  }

  function changeField<K extends keyof FormFields>(key: K, value: FormFields[K]) {
    setDraft({ replaces, fields: { ...fields, [key]: value } })
    setFormNotice(null)
  }

  function acquire(action: Busy["action"], requestId?: string) {
    if (lock.current) return false
    lock.current = true
    setBusy({ action, requestId })
    return true
  }

  function release() {
    lock.current = false
    setBusy(null)
  }

  function post<T>(payload: object, fallback: string) {
    return requestJson<T>(endpoint, fallback, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    })
  }

  // Une réponse perdue ne doit pas créer un second lien ni envoyer deux relances.
  async function keyedPost<T>(payload: object, fallback: string, confirmed: (body: T) => boolean, intent = JSON.stringify(payload)) {
    let submission = submissions.current.get(intent)
    if (!submission) {
      submission = { ...payload, submissionKey: crypto.randomUUID() }
      submissions.current.set(intent, submission)
    }
    const data = await post<T>(submission, fallback)
    if (!confirmed(data)) throw new Error("Réponse incomplète du serveur. Réessayez sans modifier les champs.")
    submissions.current.delete(intent)
    return data
  }

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (lock.current) return
    const amount = fields.amount.trim().replace(",", ".")
    const reason = fields.reason.trim()
    const email = fields.email.trim()
    const methods = availableMethods.filter((method) => fields.methods.includes(method))
    function reject(message: string) { setFormNotice({ tone: "error", message }) }
    if (!/^\d+(?:\.\d{1,2})?$/.test(amount) || !Number.isFinite(Number(amount)) || Number(amount) <= 0) {
      return reject("Saisissez un montant supérieur à zéro, avec au plus deux décimales.")
    }
    if (!reason) return reject("Indiquez le motif de la demande.")
    if (!email) return reject("Indiquez l’adresse e-mail du destinataire.")
    if (!methods.length) return reject("Sélectionnez au moins un moyen de paiement disponible.")
    if (!dateOnly.test(fields.expiresOn) || fields.expiresOn < calendarDateInParis()) {
      return reject("Choisissez une date d’expiration à partir d’aujourd’hui (heure de Paris).")
    }
    if (!acquire("create")) return
    setFormNotice(null)
    const fallback = "Impossible de confirmer la création. Consultez d’abord l’historique avant de réessayer."
    try {
      const { id, checkoutUrl, emailSent } = await keyedPost<{
        id: string; checkoutUrl?: string | null; emailSent: boolean
      }>({
        action: "create", amount, reason, email, methods, expiresOn: fields.expiresOn, replacesId: replaces?.id,
      }, fallback, (data) => Boolean(data.id) && typeof data.emailSent === "boolean")
      setCreatedLink(checkoutUrl ? { id, checkoutUrl } : null)
      setDraft(null)
      setFormOpen(false)
      const emailMessage = emailSent ? `Lien envoyé à ${email}.` : "L’envoi de l’e-mail n’est pas confirmé."
      const linkMessage = !checkoutUrl ? " Aucun lien à partager n’a été retourné. Consultez le statut de la demande."
        : !emailSent ? " Vous pouvez copier le lien ou le renvoyer depuis l’historique." : ""
      setFormNotice({
        tone: emailSent && checkoutUrl ? "success" : "warning",
        message: `${replaces ? "Ancienne demande fermée ; nouvelle demande créée." : "Demande créée."} ${emailMessage}${linkMessage}`,
      })
      reloadHistory(1)
    } catch (error) {
      if (error instanceof RequestError && error.requestId) {
        setDraft(null)
        setFormOpen(false)
        setCreatedLink(null)
        setFormNotice({ tone: "warning", message: error.message })
      } else {
        reject(errorMessage(error, fallback))
      }
      reloadHistory(1)
    } finally {
      release()
    }
  }

  async function act(row: Row, action: RowAction, recipient = row.email) {
    if (rowActionsDisabled || !acquire(action, row.id)) return
    setRowFeedback(null)
    const fallback = {
      resume: "Impossible de confirmer la préparation de cette demande. Actualisez l’historique avant de réessayer.",
      copy: "Impossible de récupérer le lien.",
      resend: "Impossible de confirmer l’envoi de la relance. Réessayez sans modifier le destinataire.",
      cancel: "Impossible d’annuler cette demande.",
      verify: "Impossible de vérifier le paiement auprès de Mollie.",
    }[action]
    try {
      const payload = { action, requestId: row.id, email: action === "resend" ? recipient : undefined }
      const result = action === "resend"
        ? await keyedPost<RowActionResult>(
          payload, fallback, ({ emailSent }) => typeof emailSent === "boolean", JSON.stringify([action, row.id, recipient])
        )
        : await post<RowActionResult>(payload, fallback)
      const { checkoutUrl, emailSent, status } = result
      let feedback: Notice
      if (action === "copy") {
        if (!checkoutUrl) throw new Error("Le serveur n’a pas fourni de lien à copier.")
        try {
          await navigator.clipboard.writeText(checkoutUrl)
          feedback = { tone: "success", message: "Lien de paiement copié." }
        } catch {
          feedback = { tone: "warning", message: "La copie automatique est indisponible. Vous pouvez sélectionner le lien ci-dessous." }
        }
      } else if (action === "resume") {
        feedback = checkoutUrl
          ? emailSent
            ? { tone: "success", message: "Lien prêt. L’envoi initial est confirmé." }
            : { tone: "warning", message: "Lien prêt. L’envoi initial n’est pas confirmé ; vous pouvez copier le lien ou le renvoyer." }
          : { tone: "warning", message: "Le lien a été vérifié mais n’est pas disponible au partage. Consultez le statut de la demande." }
      } else if (action === "resend") {
        feedback = emailSent
          ? { tone: "success", message: `Relance envoyée à ${recipient}.` }
          : { tone: "warning", message: "L’envoi de la relance n’est pas confirmé. Vous pouvez vérifier le destinataire, réessayer ou copier le lien." }
        if (emailSent) setPrompt(null)
      } else if (action === "cancel") {
        if (result.processing) throw new Error("Une transaction est encore en cours chez Mollie. Vérifiez le statut du règlement.")
        if (status === "paid") throw new Error("Le paiement a déjà été encaissé. La demande ne peut pas être annulée.")
        if (status === "pending" || status === "failed") throw new Error("L’annulation n’a pas été confirmée par Mollie.")
        setCreatedLink((current) => current?.id === row.id ? null : current)
        setDraft((current) => current?.replaces?.id === row.id ? null : current)
        setPrompt(null)
        feedback = status === "expired" ? { tone: "warning", message: "La demande est expirée. Le lien n’est plus utilisable." }
          : { tone: "success", message: "Demande annulée." }
      } else {
        if (result.processing || status === "paid" || status === "expired" || status === "canceled") {
          setCreatedLink((current) => current?.id === row.id ? null : current)
        }
        feedback = result.processing
          ? { tone: "warning", message: "Vérification effectuée : une transaction est en cours chez Mollie." }
          : { tone: "success", message: status && statuses[status]
            ? `Statut vérifié auprès de Mollie : ${statuses[status].label.toLowerCase()}.`
            : "Vérification auprès de Mollie terminée." }
      }
      setRowFeedback({ requestId: row.id, ...feedback, checkoutUrl, offerPaymentRefresh: action === "verify" })
    } catch (error) {
      setRowFeedback({ requestId: row.id, tone: "error", message: errorMessage(error, fallback) })
    } finally {
      reloadHistory()
      release()
    }
  }

  async function refreshPayments(row: Row) {
    if (!acquire("refresh", row.id)) return
    try {
      await onRefreshPayments()
      setRowFeedback({ requestId: row.id, tone: "success", message: "Historique principal des paiements actualisé." })
    } catch (error) {
      setRowFeedback({
        requestId: row.id, tone: "error", offerPaymentRefresh: true,
        message: errorMessage(error, "Impossible d’actualiser l’historique principal des paiements."),
      })
    } finally {
      release()
    }
  }

  function replace(row: Row) {
    if (lock.current || rowActionsDisabled) return
    setDraft({
      fields: {
        amount: (row.amountCents / 100).toFixed(2).replace(".", ","),
        reason: row.reason, email: row.email,
        methods: paymentMethods.filter((method) => row.methods.includes(method)),
        expiresOn: "",
      },
      replaces: row,
    })
    setFormNotice(null)
    setPrompt(null)
    setFormOpen(true)
    amountInput.current?.focus()
  }

  return (
    <section aria-labelledby="titre-demandes-paiement" className="mb-4 space-y-4 rounded-xl border border-sky-800/70 bg-[#202020] p-4">
      <div>
        <h2 id="titre-demandes-paiement" className="text-lg font-semibold text-white">Demandes de paiement manuelles</h2>
        <p className="mt-1 text-sm text-gray-300">Créez un lien Mollie pour un montant libre, distinct des liens liés aux échéances.</p>
      </div>

      {!formOpen && <button className={primary} type="button" disabled={busy !== null}
        onClick={() => { setDraft(null); setFormNotice(null); setFormOpen(true) }}>Créer une demande de paiement</button>}
      {formOpen && <form onSubmit={create} className="space-y-3 rounded-lg border border-gray-700 p-3">
        <h3 className="font-semibold text-white">{replaces ? "Remplacer une demande de paiement" : "Nouvelle demande de paiement"}</h3>
        {replaces && <div className="space-y-2 rounded-md bg-amber-950/50 p-3 text-sm text-amber-100">
          <p>La création de cette demande fermera l’ancienne (« {replaces.reason} », expiration le {formatParisDate(replaces.expiresOn)}).
            L’ancien lien ne sera plus utilisable. Choisissez une nouvelle date d’expiration. Le nouveau lien sera envoyé au destinataire indiqué.</p>
          <button type="button" className={button} disabled={busy !== null} onClick={() => { setDraft(null); setFormNotice(null) }}>
            Abandonner le remplacement
          </button>
        </div>}
        <fieldset disabled={busy !== null} className="grid gap-3 sm:grid-cols-2">
          <label className="text-sm text-gray-200">
            Montant (€)
            <input ref={amountInput} className={input} required inputMode="decimal" placeholder="Ex. : 120,50"
              value={fields.amount} onChange={(event) => changeField("amount", event.target.value)} />
          </label>
          <label className="text-sm text-gray-200">
            Motif
            <input className={input} required value={fields.reason} onChange={(event) => changeField("reason", event.target.value)} />
          </label>
          <label className="text-sm text-gray-200">
            E-mail du destinataire
            <input className={input} type="email" required value={fields.email} onChange={(event) => changeField("email", event.target.value)} />
          </label>
          <label className="text-sm text-gray-200">
            Date d’expiration
            <input className={input} type="date" min={today} required aria-describedby="expiration-demande-paiement"
              value={fields.expiresOn} onChange={(event) => changeField("expiresOn", event.target.value)} />
            <span id="expiration-demande-paiement" className="mt-1 block text-xs text-gray-300">Le lien expire à la fin de la journée choisie, heure de Paris.</span>
          </label>
        </fieldset>
        <fieldset disabled={busy !== null} className="space-y-2 text-sm">
          <legend className="mb-1 font-medium text-white">Moyens de paiement (au moins un)</legend>
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            {paymentMethods.map((method) => {
              const available = availableMethods.includes(method)
              return <label key={method} className={available ? "text-gray-100" : "text-gray-400"}>
                <input type="checkbox" className="mr-2" disabled={!available}
                  checked={available && fields.methods.includes(method)}
                  onChange={(event) => changeField("methods", event.target.checked
                    ? [...fields.methods, method]
                    : fields.methods.filter((item) => item !== method))} />
                {methodLabels[method]}{methodsState && "methods" in methodsState && !available ? " (indisponible)" : ""}
              </label>
            })}
          </div>
          {!methodsState && <p role="status" className="text-gray-300">Chargement des moyens de paiement…</p>}
          {methodsState && "error" in methodsState && <div className="space-y-2">
            <Feedback tone="error" message={methodsState.error} />
            <button type="button" className={button} onClick={() => { setMethodsState(null); setMethodsRetry((value) => value + 1) }}>Réessayer</button>
          </div>}
          {methodsState && "methods" in methodsState && !availableMethods.length &&
            <p className="text-amber-200">Aucun de ces moyens de paiement n’est disponible actuellement.</p>}
        </fieldset>
        <button className={primary} type="submit"
          disabled={busy !== null || !fields.methods.some((method) => availableMethods.includes(method))}>
          {busy?.action === "create" ? "Création et envoi en cours…" : replaces ? "Remplacer et envoyer le nouveau lien" : "Créer et envoyer le lien"}
        </button>
        <button type="button" className={`${button} ml-2`} disabled={busy !== null}
          onClick={() => { setFormOpen(false); setDraft(null); setFormNotice(null) }}>Fermer le formulaire</button>
      </form>}
      {formNotice && <Feedback {...formNotice} />}
      {isCreatedLinkShareable && <CheckoutLink key={createdLink.id} url={createdLink.checkoutUrl} />}

      <div className="space-y-3" aria-labelledby="historique-demandes-paiement">
        <h3 id="historique-demandes-paiement" className="font-semibold text-white">Historique des demandes</h3>
        <p className="text-xs text-gray-300">Toutes les dates et heures sont affichées à l’heure de Paris.</p>
        {historyLoading && <p role="status" className="text-sm text-gray-300">Chargement de l’historique des demandes…</p>}
        {currentHistory?.error && <div className="space-y-2">
          <Feedback tone="error" message={currentHistory.error} />
          <button type="button" className={button} disabled={busy !== null} onClick={() => reloadHistory()}>Réessayer</button>
        </div>}
        {currentHistory?.data?.rows.length === 0 && !currentHistory.error &&
          <p className="text-sm text-gray-300">Aucune demande de paiement.</p>}
        {Boolean(history?.rows.length) && <ul className="space-y-2">
          {history?.rows.map((row) => {
            const status = statuses[row.status]
            const rowBusy = busy?.requestId === row.id && busy.action !== "create" ? busy.action : null
            const feedback = rowFeedback?.requestId === row.id ? rowFeedback : null
            const rowPrompt = prompt?.requestId === row.id ? prompt : null
            return <li key={row.id} className="space-y-2 rounded-lg border border-gray-700 p-3 text-sm">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="font-semibold text-white">{euro.format(row.amountCents / 100)}</span>
                <span className={`rounded px-2 py-1 text-xs ${row.canResume && row.status === "pending" ? "bg-amber-950 text-amber-200" : status.color}`}>
                  {row.processing ? "Transaction en cours chez Mollie"
                    : row.status !== "pending" ? status.label
                      : row.preparation === "reserved" ? "Lien à préparer"
                        : row.preparation === "unconfirmed" ? "Lien à confirmer"
                          : row.preparation === "email" ? "Envoi initial à reprendre" : status.label}
                </span>
                <span className="min-w-0 break-words text-gray-100">{row.reason}</span>
              </div>
              <p className="break-all text-gray-300">{row.email} · {row.methods.map((method) => methodLabels[method] ?? method).join(" / ")}</p>
              <p className="text-gray-300">
                Créée le <time dateTime={row.createdAt}>{formatParisDate(row.createdAt)}</time>
                {" · Expiration : "}<time dateTime={row.expiresOn}>{formatParisDate(row.expiresOn)}</time>
                {dateOnly.test(row.expiresOn) ? " (fin de journée)" : ""}
              </p>
              {row.replacesId && <p className="text-gray-300">Remplacement d’une demande précédente.</p>}
              {row.preparation === "unconfirmed" && <p className="text-amber-200">
                Mollie n’a pas confirmé le lien. La reprise recherche le lien existant sans en créer un autre.
              </p>}
              {row.preparation === "reserved" && row.status === "expired" && <p className="text-gray-300">
                La réservation a expiré avant la génération du lien.
              </p>}
              <details className="text-gray-200">
                <summary className="cursor-pointer text-sky-300">Détails et historique des e-mails ({row.emails.length})</summary>
                <div className="mt-2 space-y-1">
                  {row.molliePaymentId && <p className="break-all">Référence Mollie : {row.molliePaymentId}</p>}
                  {row.paidAt && <p>Payée le <time dateTime={row.paidAt}>{formatParisDate(row.paidAt)}</time></p>}
                  {row.emails.length ? <ul className="space-y-1">
                    {row.emails.map((entry) => {
                      const date = entry.sentAt ?? entry.createdAt
                      return <li key={entry.id} className="break-words">
                        {entry.kind === "initial" ? "Envoi initial" : "Relance"} — {entry.email} —{" "}
                        <span className={entry.status === "sent" ? "text-emerald-200" : "text-amber-200"}>
                          {entry.status === "sent" ? "Envoyé" : "Envoi non confirmé"}
                        </span>
                        {" le "}<time dateTime={date}>{formatParisDate(date)}</time>
                      </li>
                    })}
                  </ul> : <p>Aucun envoi enregistré.</p>}
                </div>
              </details>
              <div className="flex flex-wrap gap-2">
                {row.canResume && <button type="button" className={primary} disabled={rowActionsDisabled}
                  onClick={() => { setPrompt(null); void act(row, "resume") }}>
                  {row.preparation === "email" ? "Reprendre l’envoi initial" : "Reprendre la préparation"}
                </button>}
                {row.canShare && <button type="button" className={button} disabled={rowActionsDisabled}
                  onClick={() => { setPrompt(null); void act(row, "copy") }}>Copier le lien</button>}
                {row.canResend && <button type="button" className={button} disabled={rowActionsDisabled} aria-expanded={rowPrompt?.action === "resend"}
                  onClick={() => { setRowFeedback(null); setPrompt({ action: "resend", requestId: row.id, email: row.email }) }}>Renvoyer le lien</button>}
                {row.canCancel && <button type="button" className={button} disabled={rowActionsDisabled} aria-expanded={rowPrompt?.action === "cancel"}
                  onClick={() => { setRowFeedback(null); setPrompt({ action: "cancel", requestId: row.id }) }}>Annuler la demande</button>}
                {row.canVerify && <button type="button" className={button} disabled={rowActionsDisabled}
                  onClick={() => { setPrompt(null); void act(row, "verify") }}>Vérifier auprès de Mollie</button>}
                {row.canReplace && <button type="button" className={button} disabled={rowActionsDisabled} onClick={() => replace(row)}>Remplacer la demande</button>}
              </div>
              {rowBusy && <p role="status" className="text-sky-200">{busyLabels[rowBusy]}</p>}
              {rowPrompt?.action === "resend" && row.canResend && <form className="flex flex-wrap items-end gap-2 rounded-md border border-gray-700 p-2"
                onSubmit={(event) => {
                  event.preventDefault()
                  const recipient = rowPrompt.email.trim()
                  if (recipient) void act(row, "resend", recipient)
                }}>
                <label className="min-w-0 flex-1 text-gray-200">
                  Destinataire de la relance
                  <input className={input} type="email" required value={rowPrompt.email} disabled={rowActionsDisabled}
                    onChange={(event) => setPrompt({ ...rowPrompt, email: event.target.value })} />
                </label>
                <button type="submit" className={primary} disabled={rowActionsDisabled}>Envoyer la relance</button>
                <button type="button" className={button} disabled={busy !== null} onClick={() => setPrompt(null)}>Fermer</button>
              </form>}
              {rowPrompt?.action === "cancel" && row.canCancel && <div className="space-y-2 rounded-md border border-red-800/60 p-2">
                <p className="text-red-200">Confirmer l’annulation de cette demande ? Le lien sera fermé aux nouveaux paiements.
                  Une transaction déjà en cours chez Mollie peut encore aboutir.</p>
                <div className="flex flex-wrap gap-2">
                  <button type="button" className={`${button} border-red-800 bg-red-950`} disabled={rowActionsDisabled}
                    onClick={() => void act(row, "cancel")}>Confirmer l’annulation</button>
                  <button type="button" className={button} disabled={busy !== null} onClick={() => setPrompt(null)}>Conserver la demande</button>
                </div>
              </div>}
              {feedback && <>
                <Feedback {...feedback} />
                {feedback.checkoutUrl && row.canShare &&
                  <CheckoutLink key={feedback.checkoutUrl} url={feedback.checkoutUrl} />}
                {feedback.offerPaymentRefresh && <button type="button" className={button} disabled={busy !== null}
                  onClick={() => void refreshPayments(row)}>Actualiser l’historique principal des paiements</button>}
              </>}
            </li>
          })}
        </ul>}
        {history && history.totalPages > 1 && <nav aria-label="Pages de l’historique des demandes" className="flex flex-wrap items-center gap-2">
          <button type="button" className={button} disabled={rowActionsDisabled || history.page <= 1}
            onClick={() => { setPrompt(null); reloadHistory(history.page - 1) }}>Précédente</button>
          <span className="text-sm text-gray-200">Page {history.page} sur {history.totalPages}</span>
          <button type="button" className={button} disabled={rowActionsDisabled || history.page >= history.totalPages}
            onClick={() => { setPrompt(null); reloadHistory(history.page + 1) }}>Suivante</button>
        </nav>}
      </div>
    </section>
  )
}
