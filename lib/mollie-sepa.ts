/**
 * Prélèvements SEPA trimestriels via Mollie : Customer, mandat IBAN, paiements récurrents
 * et reconduction automatique annuelle (tous les 3 mois).
 * @see https://docs.mollie.com/docs/recurring-payments
 */

import "server-only"
import { createHash } from "node:crypto"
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
import { calendarDateInParis } from "@/lib/decennale-reprise-passe"
import { accountNeedsExplicitSepaReview, hasManualDecennaleOpening, sepaCalendarNeedsReview } from "@/lib/manual-activation-sepa"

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
    paymentId: string
    paidAt: Date
    email: string
    raisonSociale: string
    iban: string
    titulaireCompte: string
    contractNumber: string
    primeAnnuelle: number
    periodicite?: string | null
    signatureDate?: string
  }
): Promise<{ ok: true } | { ok: false; retryable: boolean; error: string }> {
  const iban = normalizeIban(params.iban)
  if (!isValidIban(iban)) {
    return { ok: false, retryable: false, error: "IBAN invalide (clé ou format incorrect)" }
  }
  if (!/^tr_[A-Za-z0-9]+$/.test(params.paymentId) || !Number.isFinite(params.paidAt.getTime())) {
    return { ok: false, retryable: false, error: "Référence ou date d'encaissement Mollie invalide" }
  }

  try {
    return await prisma.$transaction(async (tx) => {
      // Sérialise les notifications d'ouverture du même compte, y compris sans ligne existante.
      const lock = createHash("sha256").update(`sepa-opening:${params.userId}`).digest()
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${lock.readInt32BE(0)}::integer, ${lock.readInt32BE(4)}::integer)`
      if (await hasManualDecennaleOpening(params.userId, params.contractNumber, tx) ||
          await accountNeedsExplicitSepaReview(params.userId, tx)) return { ok: true }
      const existing = await tx.sepaSubscription.findUnique({ where: { userId: params.userId } })
      if (existing) {
        // Les anciens calendriers sont datés du traitement initial, donc après l'encaissement.
        // Une notification de ce paiement ou d'un paiement plus ancien ne doit jamais les réinitialiser.
        const opening = existing.firstTrimesterPaidAt ?? existing.createdAt
        if (params.paidAt <= opening) return { ok: true }
        if (existing.sepaPendingPaymentId) {
          return { ok: false, retryable: true, error: "Un paiement est encore en cours sur le précédent échéancier SEPA" }
        }
      }

      const name = params.titulaireCompte || params.raisonSociale
      const customer = await mollie.customers.create({
        name,
        email: params.email,
        metadata: { userId: params.userId },
        idempotencyKey: `sepa-opening-customer-${params.paymentId}`,
      })

      const mandate = await mollie.customerMandates.create({
        customerId: customer.id,
        method: MandateMethod.directdebit,
        consumerAccount: iban,
        consumerName: name,
        signatureDate: params.signatureDate || calendarDateInParis(params.paidAt),
        idempotencyKey: `sepa-opening-mandate-${params.paymentId}`,
      })

      const mandateOk = mandate.status === MandateStatus.valid
      const periodicite = periodiciteDecennale(params.periodicite)
      const calendar = {
        mollieCustomerId: customer.id,
        mollieMandateId: mandate.id,
        primeAnnuelle: params.primeAnnuelle,
        periodicite,
        trimestresSepaPayes: 0,
        firstTrimesterPaidAt: params.paidAt,
        nextSepaDue: addMonths(params.paidAt, moisEntreEcheancesDecennale(periodicite)),
        status: mandateOk ? "active" : "pending_mandate",
        lastError: mandateOk ? null : `Mandat ${mandate.status}`,
        sepaPendingPaymentId: null,
      }
      if (existing) {
        // Le cron ou une régularisation a pu faire évoluer l'ancien calendrier pendant l'appel Mollie.
        const updated = await tx.sepaSubscription.updateMany({
          where: { id: existing.id, updatedAt: existing.updatedAt, sepaPendingPaymentId: null },
          data: calendar,
        })
        if (!updated.count) return { ok: false, retryable: true, error: "L'échéancier SEPA a changé pendant l'ouverture du mandat" }
      } else {
        await tx.sepaSubscription.create({ data: { userId: params.userId, ...calendar } })
      }
      return { ok: true }
    }, { timeout: 15_000 })
  } catch (e) {
    const message = (e instanceof Error ? e.message : String(e)).split(iban).join("IBAN")
    console.error("[mollie-sepa] ouverture du mandat", params.paymentId, message)
    return { ok: false, retryable: true, error: "Impossible d'ouvrir le mandat SEPA" }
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
    signatureDate: string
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
    signatureDate: params.signatureDate,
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
): Promise<
  { ok: true; nextSepaDue: string; mandateId: string; status: "active" | "pending_mandate" } |
  { ok: false; error: string; status?: 409 | 422 }
> {
  const iban = normalizeIban(params.iban)
  if (!isValidIban(iban)) return { ok: false, error: "IBAN invalide (clé ou format incorrect)" }
  if (!(params.primeAnnuelle > 0)) return { ok: false, error: "Prime annuelle manquante" }
  const titulaire = params.titulaireCompte.trim() || params.raisonSociale.trim()
  if (!titulaire) return { ok: false, error: "Le titulaire du compte est requis" }

  if (await accountNeedsExplicitSepaReview(params.userId)) {
    return { ok: false, status: 409, error: "Ce dossier peut signer un mandat indépendant, sans programmer de prélèvement." }
  }
  const now = params.now ?? new Date()
  const periodicite = periodiciteDecennale(params.periodicite)
  const existing = await prisma.sepaSubscription.findUnique({ where: { userId: params.userId } })
  if (existing?.sepaPendingPaymentId) {
    return { ok: false, status: 409, error: "Un paiement est en cours. Attendez son résultat avant de signer un nouveau mandat." }
  }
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
      signatureDate: calendarDateInParis(now),
    })
    if (mandate.mandateStatus !== MandateStatus.valid && mandate.mandateStatus !== MandateStatus.pending) {
      return { ok: false, status: 422, error: "Mollie a refusé le mandat. Vérifiez que le compte accepte les prélèvements SEPA, puis réessayez." }
    }
    const status = mandate.mandateStatus === MandateStatus.valid ? "active" : "pending_mandate"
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
        status,
        lastError: null,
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
        status,
        lastError: null,
      },
    })
    return { ok: true, nextSepaDue: nextSepaDue.toISOString(), mandateId: mandate.mandateId, status }
  } catch (e) {
    const statusCode = e && typeof e === "object" && "statusCode" in e ? e.statusCode : null
    console.error("[mollie-sepa] registerDecennaleSepaMandate:", statusCode)
    if (statusCode === 422) {
      return { ok: false, status: 422, error: "Mollie n’a pas accepté les coordonnées bancaires. Vérifiez l’IBAN et le nom du titulaire, puis réessayez." }
    }
    return { ok: false, error: "Le mandat n’a pas pu être enregistré auprès de Mollie. Réessayez." }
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

export async function onSepaTrimestrePaid(sub: SepaSubscription, db: Pick<Prisma.TransactionClient, "sepaSubscription"> = prisma): Promise<void> {
  if (sub.status === "cancelled") return
  await db.sepaSubscription.updateMany({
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
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`mollie-sepa-receipt:${payment.id}`}))`
    const sub = await tx.sepaSubscription.findFirst({
      where: {
        sepaPendingPaymentId: payment.id,
        id: metadata.sepaSubscriptionId || undefined,
        userId: expectedUserId || metadata.userId || undefined,
      },
      include: { user: { select: { email: true, raisonSociale: true } } },
    })
    if (!sub) return null

    const existing = await tx.payment.findUnique({
      where: { molliePaymentId: payment.id },
      select: { userId: true, status: true },
    })
    if (existing && (existing.userId !== sub.userId || existing.status === "paid")) return null
    const remotePaidAt = payment.paidAt ? new Date(payment.paidAt) : null
    const paidAt = remotePaidAt && Number.isFinite(remotePaidAt.getTime()) ? remotePaidAt : new Date()
    if (sub.status !== "cancelled") {
      const keepSchedule = await sepaCalendarNeedsReview(sub, tx)
      const claimed = await tx.sepaSubscription.updateMany({
        where: currentSepaCalendar(sub),
        data: keepSchedule ? { sepaPendingPaymentId: null } : nextSepaCalendar(sub, paidAt),
      })
      if (claimed.count !== 1) return null
    }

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
