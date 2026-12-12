import "server-only"
import {
  nextSepaInstallmentNumber,
  paymentPointageTarget,
  type ClientEcheance,
} from "@/lib/client-echeances"
import { primeEcheanceDecennale } from "@/lib/premium"

export type SepaCalendar = {
  id: string
  createdAt: Date
  status: string
  mollieCustomerId: string
  mollieMandateId: string | null
  periodicite: string
  primeAnnuelle: number
  firstTrimesterPaidAt: Date | null
  trimestresSepaPayes: number
  nextSepaDue: Date | null
  lastError: string | null
  sepaPendingPaymentId: string | null
}

type MandateStatus = "valid" | "pending" | "invalid"
type MollieMode = "live" | "test"

type Mandate = {
  reference: string
  status: MandateStatus
  signatureDate: string | null
}

type UnverifiedMandates = { state: "not-requested" | "not-configured" | "not-linked" | "unavailable" }
type VerifiedMandates = {
  state: "verified"
  mode: MollieMode
  checkedAt: string
  mandates: Mandate[]
  current: MandateStatus | "missing" | "unverified" | null
  partial: boolean
}

export type SepaMandateReading = UnverifiedMandates | VerifiedMandates

type Debit = { reference: string; paidAt: string; amount: number }
type DebitReading = { state: "recorded"; debit: Debit } | { state: "none" | "unverified" }

type NextDebit = {
  state: "scheduled"
  dueAt: string
  amount: number
} | {
  state: "no-calendar" | "stopped" | "payment-locked" | "incident" | "no-date" |
    "verify-mandate" | "mandate-not-usable" | "test-mode" | "uncertain"
}

export type GestionClientSepa = {
  calendar: "none" | "active" | "pending" | "stopped" | "unknown"
  currentReference: string | null
  hasIncident: boolean
  hasPaymentLock: boolean
  lastDebit: DebitReading
  mollie: SepaMandateReading
  nextDebit: NextDebit
}

export const isMollieCustomerReference = (value: string) => /^cst_[a-zA-Z0-9]{1,64}$/.test(value)
export const isMollieMandateReference = (value: string) => /^mdt_[a-zA-Z0-9]{1,64}$/.test(value)
const isMolliePaymentReference = (value: string) => /^tr_[a-zA-Z0-9]{1,64}$/.test(value)
const MOLLIE_API = "https://api.mollie.com/v2"

export function getMollieMode(apiKey: string): MollieMode | null {
  return apiKey.startsWith("live_") ? "live" : apiKey.startsWith("test_") ? "test" : null
}

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function parseMetadata(raw: string | null): Record<string, unknown> {
  try {
    return raw ? object(JSON.parse(raw)) : {}
  } catch {
    return {}
  }
}

function dateOnly(value: unknown): string | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null
  const parsed = new Date(`${value}T00:00:00Z`)
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value ? value : null
}

function scopedMandate(raw: unknown, customerUrl: string, mode: MollieMode): Mandate | null {
  const mandate = object(raw)
  const customerLink = object(object(mandate._links).customer)
  if (
    mandate.resource !== "mandate" || mandate.mode !== mode || mandate.method !== "directdebit" ||
    customerLink.href !== customerUrl || typeof mandate.id !== "string" || !isMollieMandateReference(mandate.id) ||
    (mandate.status !== "valid" && mandate.status !== "pending" && mandate.status !== "invalid")
  ) return null
  // Ne jamais sérialiser détails bancaires, liens, métadonnées ni références libres.
  return { reference: mandate.id, status: mandate.status, signatureDate: dateOnly(mandate.signatureDate) }
}

/** Uniquement des GET, sur un hôte fixe et sans redirection. Aucun identifiant Mollie issu du navigateur. */
export async function readClientMollieMandates(
  userId: string,
  subscription: Pick<SepaCalendar, "mollieCustomerId" | "mollieMandateId"> | null,
  apiKey: string,
): Promise<SepaMandateReading> {
  if (!subscription || !isMollieCustomerReference(subscription.mollieCustomerId)) return { state: "not-linked" }
  const mode = getMollieMode(apiKey)
  if (!mode) return { state: "not-configured" }

  const customerId = subscription.mollieCustomerId
  const currentId = subscription.mollieMandateId
  const customerUrl = `${MOLLIE_API}/customers/${customerId}`
  const signal = AbortSignal.timeout(6000)
  const get = (url: string) => fetch(url, {
    method: "GET",
    headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
    cache: "no-store",
    redirect: "error",
    signal,
  })

  try {
    const customerResponse = await get(customerUrl)
    if (!customerResponse.ok) return { state: "unavailable" }
    const customer = object(await customerResponse.json())
    if (customer.resource !== "customer" || customer.id !== customerId || customer.mode !== mode ||
      object(customer.metadata).userId !== userId) return { state: "unavailable" }

    const listResponse = await get(`${customerUrl}/mandates?limit=20`)
    if (!listResponse.ok) return { state: "unavailable" }
    const list = object(await listResponse.json())
    const rows = object(list._embedded).mandates
    const links = object(list._links)
    if (!Array.isArray(rows) || !("next" in links)) return { state: "unavailable" }

    let partial = links.next !== null || rows.length > 20
    const mandates = new Map<string, Mandate>()
    for (const raw of rows.slice(0, 20)) {
      const method = object(raw).method
      if (method === "creditcard" || method === "paypal") continue
      const mandate = scopedMandate(raw, customerUrl, mode)
      // Une réponse dont le périmètre est incohérent ne prouve aucun statut.
      if (!mandate || mandates.has(mandate.reference)) return { state: "unavailable" }
      mandates.set(mandate.reference, mandate)
    }

    let current: VerifiedMandates["current"] = currentId ? mandates.get(currentId)?.status ?? "unverified" : null
    if (current === "unverified" && currentId && isMollieMandateReference(currentId)) {
      try {
        const response = await get(`${customerUrl}/mandates/${currentId}`)
        if (response.status === 404) current = "missing"
        else if (response.ok) {
          const mandate = scopedMandate(await response.json(), customerUrl, mode)
          if (mandate?.reference === currentId) {
            mandates.set(currentId, mandate)
            current = mandate.status
          }
        }
      } catch {
        // La liste déjà vérifiée reste consultable si la lecture du mandat courant échoue.
      }
    }
    if (current === "unverified") partial = true
    return { state: "verified", mode, checkedAt: new Date().toISOString(), mandates: [...mandates.values()], current, partial }
  } catch {
    // Une erreur Mollie ne signifie ni mandat invalide, ni impayé. Ne jamais exposer le corps d'erreur.
    return { state: "unavailable" }
  }
}

type RecordedPayment = { molliePaymentId: string; paidAt: Date | null; amount: number; metadata: string | null }

/** Entrées préfiltrées « paid » pour le client, triées par date d'encaissement décroissante. */
export function lastRecordedSepaDebit(userId: string, payments: RecordedPayment[], now = new Date()): DebitReading {
  for (const row of payments) {
    const metadata = parseMetadata(row.metadata)
    // Signature produite par recordCollectedSepaDebit après contrôle directdebit auprès de Mollie.
    const rawInstallment = metadata.installmentNumber
    const installment = typeof rawInstallment === "number" || (typeof rawInstallment === "string" && /^\d+$/.test(rawInstallment))
      ? Number(rawInstallment)
      : NaN
    if (
      isMolliePaymentReference(row.molliePaymentId) && row.paidAt &&
      Number.isFinite(row.paidAt.getTime()) && row.paidAt <= now &&
      Number.isFinite(row.amount) && row.amount > 0 &&
      metadata.type === "sepa_trimestre" && metadata.userId === userId &&
      typeof metadata.sepaSubscriptionId === "string" && metadata.sepaSubscriptionId.trim() &&
      Number.isSafeInteger(installment) && installment > 0
    ) return { state: "recorded", debit: { reference: row.molliePaymentId, paidAt: row.paidAt.toISOString(), amount: row.amount } }
  }
  return { state: payments.length ? "unverified" : "none" }
}

export function nextDebitPrerequisites(
  subscription: SepaCalendar | null,
  mollie: SepaMandateReading,
): Exclude<NextDebit["state"], "scheduled"> | "check-schedule" {
  if (!subscription) return "no-calendar"
  if (subscription.status === "cancelled" || subscription.status === "failed") return "stopped"
  if (subscription.sepaPendingPaymentId?.trim()) return "payment-locked"
  if (subscription.lastError?.trim()) return "incident"
  if (mollie.state !== "verified") return "verify-mandate"
  if (mollie.current !== "valid") return "mandate-not-usable"
  if (mollie.mode !== "live") return "test-mode"
  if (subscription.status !== "active") return "uncertain"
  if (!subscription.nextSepaDue || !Number.isFinite(subscription.nextSepaDue.getTime())) return "no-date"
  if (
    !Number.isFinite(subscription.primeAnnuelle) || subscription.primeAnnuelle <= 0 ||
    (subscription.periodicite !== "mensuel" && subscription.periodicite !== "trimestriel") ||
    !Number.isSafeInteger(subscription.trimestresSepaPayes) || subscription.trimestresSepaPayes < 0
  ) return "uncertain"
  return "check-schedule"
}

/** N'invente pas de date et ne promet jamais un passage en banque. */
export function corroboratedSepaSchedule(
  subscription: SepaCalendar,
  rows: ClientEcheance[],
  openPayments: { metadata: string | null }[],
  now = new Date(),
): NextDebit {
  const installment = nextSepaInstallmentNumber(subscription)
  const expectedId = `decennale:${installment}`
  const row = rows.find((item) => item.id === expectedId && item.kind === "decennale")
  const due = subscription.nextSepaDue
  const amount = primeEcheanceDecennale(subscription.primeAnnuelle, subscription.periodicite === "mensuel" ? "mensuel" : "trimestriel")
  if (
    !due || due <= now || !row || row.sepaSubscriptionId !== subscription.id || row.paid ||
    row.unverifiedCardPointage || row.pointageAnnule || row.sepaInProgress || row.sepaFailure ||
    row.cardLinkStatus !== "none" || openPayments.some((payment) => paymentPointageTarget(payment.metadata) === expectedId) ||
    !Number.isFinite(amount) || amount <= 0 || row.amount !== amount || row.dueDate !== due.toISOString() ||
    rows.some((item) => item.kind === "decennale" && item.installmentNumber === 1 && item.pointageAnnule)
  ) return { state: "uncertain" }
  return { state: "scheduled", dueAt: due.toISOString(), amount }
}
