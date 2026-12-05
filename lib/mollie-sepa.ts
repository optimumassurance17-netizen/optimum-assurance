/**
 * Prélèvements SEPA trimestriels via Mollie : Customer, mandat IBAN, paiements récurrents
 * et reconduction automatique annuelle (tous les 3 mois).
 * @see https://docs.mollie.com/docs/recurring-payments
 */

import "server-only"
import type { MollieClient } from "@mollie/api-client"
import { MandateMethod, MandateStatus, PaymentMethod, SequenceType } from "@mollie/api-client"
import type { Prisma } from "@/lib/prisma-client"
import { prisma } from "@/lib/prisma"
import { isValidIban, normalizeIban } from "@/lib/iban"
import { moisEntreEcheancesDecennale, periodiciteDecennale } from "@/lib/premium"
import { scheduleNextSepaDue } from "@/lib/sepa-schedule"
import { stringMapFromUnknown } from "@/lib/card-link-lifetime"
import { nextSepaInstallmentNumber } from "@/lib/client-echeances"
import { sendEcheancePaidReceipt } from "@/lib/echeance-receipt"

export { normalizeIban } from "@/lib/iban"

function addMonths(d: Date, months: number): Date {
  const out = new Date(d.getTime())
  out.setMonth(out.getMonth() + months)
  return out
}

/**
 * Après paiement CB de la première échéance : crée le client Mollie, le mandat SEPA et l’enregistrement SepaSubscription.
 */
export async function setupSepaSubscriptionAfterT1Card(
  mollie: MollieClient,
  params: {
    userId: string
    email: string
    raisonSociale: string
    iban: string
    titulaireCompte: string
    primeAnnuelle: number
    baseUrl: string
    periodicite?: string | null
  }
): Promise<{ ok: boolean; error?: string }> {
  const iban = normalizeIban(params.iban)
  if (!isValidIban(iban)) {
    return { ok: false, error: "IBAN invalide (clé ou format incorrect)" }
  }

  try {
    const customer = await mollie.customers.create({
      name: params.titulaireCompte || params.raisonSociale,
      email: params.email,
      metadata: { userId: params.userId },
    })

    const mandate = await mollie.customerMandates.create({
      customerId: customer.id,
      method: MandateMethod.directdebit,
      consumerAccount: iban,
      consumerName: params.titulaireCompte || params.raisonSociale,
      signatureDate: new Date().toISOString().slice(0, 10),
    })

    const mandateOk = mandate.status === MandateStatus.valid
    const now = new Date()
    const periodicite = periodiciteDecennale(params.periodicite)
    const nextSepaDue = addMonths(now, moisEntreEcheancesDecennale(periodicite))

    await prisma.sepaSubscription.upsert({
      where: { userId: params.userId },
      create: {
        userId: params.userId,
        mollieCustomerId: customer.id,
        mollieMandateId: mandate.id,
        primeAnnuelle: params.primeAnnuelle,
        periodicite,
        trimestresSepaPayes: 0,
        firstTrimesterPaidAt: now,
        nextSepaDue,
        status: mandateOk ? "active" : "pending_mandate",
        lastError: mandateOk ? null : `Mandat ${mandate.status}`,
        sepaPendingPaymentId: null,
      },
      update: {
        // Un nouveau contrat décennale doit remplacer l'ancien calendrier de prélèvements.
        mollieCustomerId: customer.id,
        mollieMandateId: mandate.id,
        primeAnnuelle: params.primeAnnuelle,
        periodicite,
        trimestresSepaPayes: 0,
        firstTrimesterPaidAt: now,
        nextSepaDue,
        status: mandateOk ? "active" : "pending_mandate",
        lastError: mandateOk ? null : `Mandat ${mandate.status}`,
        sepaPendingPaymentId: null,
      },
    })

    return { ok: true }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    console.error("[mollie-sepa] setupSepaSubscriptionAfterT1Card:", e)
    return { ok: false, error: msg }
  }
}

async function createMollieDirectDebitMandate(
  mollie: MollieClient,
  params: {
    existingCustomerId?: string | null
    email: string
    raisonSociale: string
    titulaireCompte: string
    iban: string
    userId: string
  }
): Promise<{ customerId: string; mandateId: string; mandateStatus: string }> {
  const customerId =
    params.existingCustomerId?.trim() ||
    (
      await mollie.customers.create({
        name: params.titulaireCompte || params.raisonSociale,
        email: params.email,
        metadata: { userId: params.userId },
      })
    ).id

  const mandate = await mollie.customerMandates.create({
    customerId,
    method: MandateMethod.directdebit,
    consumerAccount: params.iban,
    consumerName: params.titulaireCompte || params.raisonSociale,
    signatureDate: new Date().toISOString().slice(0, 10),
  })

  return { customerId, mandateId: mandate.id, mandateStatus: mandate.status }
}

/**
 * Ouvre le mandat Mollie d'un contrat déjà en cours et programme le prochain prélèvement.
 * Un prélèvement déjà daté dans le futur n'est pas avancé.
 */
export async function registerDecennaleSepaMandate(
  mollie: MollieClient,
  params: {
    userId: string
    email: string
    raisonSociale: string
    iban: string
    titulaireCompte: string
    primeAnnuelle: number
    periodicite?: string | null
    anchor: Date
    nextInstallmentNumber: number
    sepaPaidCount?: number
    firstInstallmentPaidAt: Date | null
    now?: Date
  }
): Promise<{ ok: true; nextSepaDue: string; mandateId: string } | { ok: false; error: string }> {
  const iban = normalizeIban(params.iban)
  if (!isValidIban(iban)) return { ok: false, error: "IBAN invalide (clé ou format incorrect)" }
  if (!(params.primeAnnuelle > 0)) return { ok: false, error: "Prime annuelle manquante" }
  const titulaire = params.titulaireCompte.trim() || params.raisonSociale.trim()
  if (!titulaire) return { ok: false, error: "Le titulaire du compte est requis" }

  const now = params.now ?? new Date()
  const periodicite = periodiciteDecennale(params.periodicite)
  const existing = await prisma.sepaSubscription.findUnique({ where: { userId: params.userId } })
  const scheduled = scheduleNextSepaDue({
    now,
    anchor: params.anchor,
    periodicite,
    nextInstallmentNumber: params.nextInstallmentNumber,
  })
  const nextSepaDue =
    existing?.mollieMandateId && existing.nextSepaDue && existing.nextSepaDue.getTime() > now.getTime()
      ? existing.nextSepaDue
      : scheduled
  const sepaPaidCount = Math.max(existing?.trimestresSepaPayes ?? 0, Math.max(0, Math.floor(params.sepaPaidCount ?? 0)))

  try {
    const mandate = await createMollieDirectDebitMandate(mollie, {
      existingCustomerId: existing?.mollieCustomerId,
      email: params.email,
      raisonSociale: params.raisonSociale,
      titulaireCompte: titulaire,
      iban,
      userId: params.userId,
    })
    const mandateReady = mandate.mandateStatus === MandateStatus.valid || mandate.mandateStatus === MandateStatus.pending
    await prisma.sepaSubscription.upsert({
      where: { userId: params.userId },
      create: {
        userId: params.userId,
        mollieCustomerId: mandate.customerId,
        mollieMandateId: mandate.mandateId,
        primeAnnuelle: params.primeAnnuelle,
        periodicite,
        trimestresSepaPayes: sepaPaidCount,
        firstTrimesterPaidAt: params.firstInstallmentPaidAt,
        nextSepaDue,
        status: mandateReady ? "active" : "pending_mandate",
        lastError: mandateReady ? null : `Mandat ${mandate.mandateStatus}`,
        sepaPendingPaymentId: null,
      },
      update: {
        mollieCustomerId: mandate.customerId,
        mollieMandateId: mandate.mandateId,
        primeAnnuelle: params.primeAnnuelle,
        periodicite,
        trimestresSepaPayes: sepaPaidCount,
        firstTrimesterPaidAt: existing?.firstTrimesterPaidAt ?? params.firstInstallmentPaidAt,
        nextSepaDue,
        status: mandateReady ? "active" : "pending_mandate",
        lastError: mandateReady ? null : `Mandat ${mandate.mandateStatus}`,
        sepaPendingPaymentId: existing?.sepaPendingPaymentId ?? null,
      },
    })
    return { ok: true, nextSepaDue: nextSepaDue.toISOString(), mandateId: mandate.mandateId }
  } catch (e) {
    const raw = e instanceof Error ? e.message : String(e)
    const msg = iban ? raw.split(iban).join("IBAN") : raw
    console.error("[mollie-sepa] registerDecennaleSepaMandate:", msg)
    return { ok: false, error: msg }
  }
}

/**
 * Crée un prélèvement SEPA récurrent (échéance trimestrielle).
 */
export async function createSepaTrimestrePayment(
  mollie: MollieClient,
  params: {
    customerId: string
    mandateId: string
    amount: number
    description: string
    webhookUrl: string
    redirectUrl: string
    metadata: Record<string, string>
    idempotencyKey?: string
  }
) {
  return mollie.customerPayments.create({
    customerId: params.customerId,
    amount: { currency: "EUR", value: params.amount.toFixed(2) },
    description: params.description,
    webhookUrl: params.webhookUrl,
    redirectUrl: params.redirectUrl,
    method: PaymentMethod.directdebit,
    sequenceType: SequenceType.recurring,
    mandateId: params.mandateId,
    metadata: params.metadata,
    ...(params.idempotencyKey ? { idempotencyKey: params.idempotencyKey } : {}),
  })
}

export async function refreshMandateStatus(
  mollie: MollieClient,
  customerId: string,
  mandateId: string
): Promise<"valid" | "pending" | "invalid"> {
  const mandate = await mollie.customerMandates.get(mandateId, { customerId })
  return mandate.status as "valid" | "pending" | "invalid"
}

type SepaSubscription = Prisma.SepaSubscriptionGetPayload<object>

function nextSepaCalendar(sub: SepaSubscription, paidAt = new Date()) {
  const nextDueBase = sub.nextSepaDue ?? sub.firstTrimesterPaidAt ?? new Date()
  const months = moisEntreEcheancesDecennale(periodiciteDecennale(sub.periodicite))
  return {
    ...(nextSepaInstallmentNumber(sub) === 1
      ? { firstTrimesterPaidAt: paidAt }
      : { trimestresSepaPayes: sub.trimestresSepaPayes + 1 }),
    nextSepaDue: addMonths(nextDueBase, months),
    status: "active" as const,
    lastError: null,
    sepaPendingPaymentId: null,
  }
}

export function currentSepaCalendar(sub: SepaSubscription): Prisma.SepaSubscriptionWhereInput {
  return {
    id: sub.id,
    status: { not: "cancelled" },
    sepaPendingPaymentId: sub.sepaPendingPaymentId,
    trimestresSepaPayes: sub.trimestresSepaPayes,
    firstTrimesterPaidAt: sub.firstTrimesterPaidAt,
    nextSepaDue: sub.nextSepaDue,
    mollieMandateId: sub.mollieMandateId,
  }
}

export async function onSepaTrimestrePaid(sub: SepaSubscription): Promise<void> {
  if (sub.status === "cancelled") return
  await prisma.sepaSubscription.updateMany({
    where: currentSepaCalendar(sub),
    data: nextSepaCalendar(sub),
  })
}

export type RemoteSepaPayment = {
  id: string
  method?: string | null
  status: string
  metadata?: unknown
  amount: { value: string; currency: string }
  paidAt?: string | null
}

/** Le webhook et la relecture partagent la même transaction d'encaissement. */
export async function recordCollectedSepaDebit(payment: RemoteSepaPayment, expectedUserId?: string): Promise<boolean> {
  if (payment.status !== "paid" || payment.method !== PaymentMethod.directdebit || !/^tr_[A-Za-z0-9]+$/.test(payment.id)) {
    return false
  }
  const amount = Number(payment.amount.value)
  if (payment.amount.currency !== "EUR" || !Number.isFinite(amount) || amount <= 0) return false
  const metadata = stringMapFromUnknown(payment.metadata)
  if (metadata.type && metadata.type !== "sepa_trimestre") return false
  if (expectedUserId && metadata.userId && metadata.userId !== expectedUserId) return false

  const recorded = await prisma.$transaction(async (tx) => {
    const sub = await tx.sepaSubscription.findFirst({
      where: {
        sepaPendingPaymentId: payment.id,
        status: { not: "cancelled" },
        id: metadata.sepaSubscriptionId || undefined,
        userId: expectedUserId || metadata.userId || undefined,
      },
      include: { user: { select: { email: true, raisonSociale: true } } },
    })
    if (!sub) return null

    const remotePaidAt = payment.paidAt ? new Date(payment.paidAt) : null
    const paidAt = remotePaidAt && Number.isFinite(remotePaidAt.getTime()) ? remotePaidAt : new Date()
    const claimed = await tx.sepaSubscription.updateMany({
      where: currentSepaCalendar(sub),
      data: nextSepaCalendar(sub, paidAt),
    })
    if (claimed.count !== 1) return null

    const details = {
      ...metadata,
      type: "sepa_trimestre",
      sepaSubscriptionId: sub.id,
      userId: sub.userId,
      installmentNumber: String(nextSepaInstallmentNumber(sub)),
      sepaInstallmentNumber: metadata.sepaInstallmentNumber || String(sub.trimestresSepaPayes + 1),
    }
    const data = { amount, status: "paid", paidAt, metadata: JSON.stringify(details) }
    await tx.payment.upsert({
      where: { molliePaymentId: payment.id, userId: sub.userId },
      create: { ...data, userId: sub.userId, molliePaymentId: payment.id },
      update: data,
    })
    return { user: sub.user, details }
  })
  if (!recorded) return false
  await sendEcheancePaidReceipt({
    email: recorded.user.email,
    raisonSociale: recorded.user.raisonSociale || recorded.user.email,
    metadata: recorded.details,
    amount,
  })
  return true
}

export async function onSepaTrimestreFailed(subscriptionId: string, paymentId: string, reason: string): Promise<void> {
  await prisma.sepaSubscription.updateMany({
    where: { id: subscriptionId, sepaPendingPaymentId: paymentId, status: { not: "cancelled" } },
    data: {
      lastError: reason.slice(0, 2000),
      sepaPendingPaymentId: null,
    },
  })
}
