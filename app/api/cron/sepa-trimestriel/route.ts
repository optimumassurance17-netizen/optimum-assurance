import { NextRequest, NextResponse } from "next/server"
import { createMollieClient, PaymentMethod, type MollieClient } from "@mollie/api-client"
import { assertCronAuthorized } from "@/lib/cron-auth"
import {
  createSepaTrimestrePayment,
  currentSepaCalendar,
  onSepaTrimestrePaid,
  recordCollectedSepaDebit,
  refreshMandateStatus,
} from "@/lib/mollie-sepa"
import {
  moisEntreEcheancesDecennale,
  periodiciteDecennale,
  primeEcheanceDecennale,
} from "@/lib/premium"
import { prisma } from "@/lib/prisma"
import { loadClientEcheances } from "@/lib/client-echeance-service"
import { decennaleInstallmentReminder, nextSepaInstallmentNumber, stringRecordFromMetadata } from "@/lib/client-echeances"
import { readPendingChargeLock } from "@/lib/gestion-card-link"
import { isPaymentLinkId } from "@/lib/card-link-lifetime"
import { echeanceCardMatch, resolveOpenCardLink } from "@/lib/open-card-link"
import { getMolliePublicBaseUrl } from "@/lib/mollie-public-base-url"
import { sepaCalendarNeedsReview } from "@/lib/manual-activation-sepa"
import { persistMolliePaidDocuments } from "@/lib/mollie-paid-documents"
import { enrollDecennaleContractsWithStoredIban } from "@/lib/sepa-enroll"

/**
 * Déclenche les prélèvements SEPA trimestriels avec reconduction automatique annuelle
 * lorsque `nextSepaDue` est atteint. Sécurisé par CRON_SECRET (voir `lib/cron-auth.ts`).
 */
function addMonths(d: Date, months: number): Date {
  const out = new Date(d.getTime())
  out.setMonth(out.getMonth() + months)
  return out
}

/** Réconcilie la carte déjà lancée, sans faire avancer le calendrier ni rétablir d'attestation. */
async function reconcileHeldCard(mollie: MollieClient, userId: string, pendingId: string) {
  const local = await prisma.payment.findUnique({ where: { molliePaymentId: pendingId, userId } })
  if (!local) return false
  if (local.status === "paid" && !isPaymentLinkId(pendingId)) return true
  const cardLink = isPaymentLinkId(pendingId) ? await mollie.paymentLinks.get(pendingId) : null
  if (cardLink && cardLink.id !== pendingId) return false
  const payment = cardLink
    ? await cardLink.getPayments().find((item) => item.status === "paid")
    : await mollie.payments.get(pendingId)
  if (!payment || (!cardLink && payment.id !== pendingId) ||
      payment.status !== "paid" || payment.method !== PaymentMethod.creditcard ||
      payment.amount.currency !== "EUR" || !/^\d+\.\d{2}$/.test(payment.amount.value) ||
      Math.round(local.amount * 100) !== Math.round(Number(payment.amount.value) * 100)) return false
  const paidAt = new Date(payment.paidAt || payment.createdAt)
  if (!Number.isFinite(paidAt.getTime())) return false
  await persistMolliePaidDocuments({
    userId, paymentId: payment.id, cardLinkId: cardLink?.id ?? null,
    amount: Number(payment.amount.value), paidAt, metadata: stringRecordFromMetadata(local.metadata), documents: [],
  })
  return true
}

export async function GET(request: NextRequest) {
  try {
    const denied = assertCronAuthorized(request)
    if (denied) return denied

    const apiKey = process.env.MOLLIE_API_KEY
    if (!apiKey) {
      return NextResponse.json({ error: "MOLLIE_API_KEY manquant" }, { status: 500 })
    }

    const baseUrl = getMolliePublicBaseUrl()
    const webhookUrl = `${baseUrl}/api/mollie/webhook`
    const redirectUrl = `${baseUrl}/espace-client`

    const now = new Date()
    const mollie = createMollieClient({ apiKey })
    const enrollment = await enrollDecennaleContractsWithStoredIban(mollie, now)

    // Compatibilité historique: avant reconduction auto, certains abonnements étaient
    // marqués completed avec nextSepaDue=null après T4. On les réactive.
    const legacyCompleted = await prisma.sepaSubscription.findMany({
      where: {
        status: "completed",
        nextSepaDue: null,
      },
      select: {
        id: true,
        userId: true,
        firstTrimesterPaidAt: true,
        createdAt: true,
        trimestresSepaPayes: true,
        periodicite: true,
      },
    })
    for (const sub of legacyCompleted) {
      if (await sepaCalendarNeedsReview(sub)) continue
      const anchor = sub.firstTrimesterPaidAt ?? sub.createdAt
      const months = moisEntreEcheancesDecennale(periodiciteDecennale(sub.periodicite))
      const resumedDue = addMonths(anchor, (sub.trimestresSepaPayes + 1) * months)
      await prisma.sepaSubscription.update({
        where: { id: sub.id },
        data: {
          status: "active",
          nextSepaDue: resumedDue,
        },
      })
    }

    const due = await prisma.sepaSubscription.findMany({
      where: {
        status: { in: ["active", "pending_mandate", "completed"] },
        nextSepaDue: { lte: now },
      },
      include: { user: { select: { id: true, email: true, raisonSociale: true } } },
    })

    let charged = 0
    const errors: string[] = []

    for (let sub of due) {
      const holdDebits = await sepaCalendarNeedsReview(sub)
      const pendingId = sub.sepaPendingPaymentId
      if (pendingId) {
        try {
          const lock = await readPendingChargeLock(mollie, pendingId)
          if (lock.kind === "skip") continue
          if (lock.kind === "mark-paid") {
            if (lock.payment?.method === PaymentMethod.directdebit) {
              await recordCollectedSepaDebit(lock.payment, sub.userId)
            } else if (isPaymentLinkId(pendingId) || lock.payment?.method === PaymentMethod.creditcard) {
              // Une ancienne relance carte peut aussi occuper le verrou SEPA.
              if (!holdDebits) await onSepaTrimestrePaid(sub)
              else if (await reconcileHeldCard(mollie, sub.userId, pendingId)) {
                await prisma.sepaSubscription.updateMany({
                  where: currentSepaCalendar(sub),
                  data: { sepaPendingPaymentId: null },
                })
              }
            }
            continue
          }
          const debitFailed = lock.payment?.method === PaymentMethod.directdebit
          const released = await prisma.sepaSubscription.updateMany({
            where: currentSepaCalendar(sub),
            data: {
              sepaPendingPaymentId: null,
              ...(debitFailed ? { lastError: "Échec du prélèvement SEPA" } : {}),
            },
          })
          if (!released.count || debitFailed) continue
          sub = { ...sub, sepaPendingPaymentId: null }
        } catch (error) {
          console.error("[cron sepa-trimestriel] vérification du paiement en cours", pendingId, error)
          errors.push(`${sub.id}: vérification du paiement en cours impossible`)
          continue
        }
      }

      if (holdDebits || await sepaCalendarNeedsReview(sub)) continue
      const mandateId = sub.mollieMandateId
      if (!mandateId) {
        errors.push(`${sub.id}: pas de mandateId`)
        continue
      }

      try {
        const mandateStatus = await refreshMandateStatus(
          mollie,
          sub.mollieCustomerId,
          mandateId
        )
        if (mandateStatus === "invalid") {
          await prisma.sepaSubscription.updateMany({
            where: currentSepaCalendar(sub),
            data: {
              status: "pending_mandate",
              lastError: "Mandat invalid",
            },
          })
          continue
        }
        if (mandateStatus !== "valid") continue

        if (sub.status === "pending_mandate" || sub.status === "completed") {
          const promoted = await prisma.sepaSubscription.updateMany({
            where: currentSepaCalendar(sub),
            data: { status: "active", lastError: null },
          })
          if (!promoted.count) continue
          sub = { ...sub, status: "active", lastError: null }
        }

        const echeanceRows = await loadClientEcheances(sub.userId)
        const installment = nextSepaInstallmentNumber(sub)
        if (echeanceRows.some((row) => row.installmentNumber === 1 && row.pointageAnnule)) continue
        if (echeanceRows.some((row) => row.installmentNumber === installment && row.unverifiedCardPointage)) continue
        const reminder = decennaleInstallmentReminder(echeanceRows, installment)
        if (!reminder.send && reminder.reason === "paid") {
          await onSepaTrimestrePaid(sub)
          continue
        }
        // Les liens créés depuis la fiche client n'occupent pas toujours le verrou SEPA.
        const card = await resolveOpenCardLink({
          mollie,
          userId: sub.userId,
          match: echeanceCardMatch(`decennale:${installment}`),
          raisonSociale: sub.user.raisonSociale || sub.user.email,
        })
        if (card.kind === "paid") {
          await onSepaTrimestrePaid(sub)
          continue
        }
        if (card.kind === "open" || card.kind === "blocked") continue

        const periodicite = periodiciteDecennale(sub.periodicite)
        const amount = primeEcheanceDecennale(sub.primeAnnuelle, periodicite)
        const idx = sub.trimestresSepaPayes + 1
        const idempotencyKey = `sepa-${sub.id}-${idx}-${sub.nextSepaDue?.toISOString().slice(0, 10)}`
        const rythme = periodicite === "mensuel" ? "mensuelle" : "trimestrielle"

        const payment = await createSepaTrimestrePayment(mollie, {
          customerId: sub.mollieCustomerId,
          mandateId,
          amount,
          description: `Décennale — échéance SEPA ${rythme} #${idx} — ${sub.user.raisonSociale || sub.user.email}`,
          webhookUrl,
          redirectUrl,
          metadata: {
            type: "sepa_trimestre",
            sepaSubscriptionId: sub.id,
            userId: sub.userId,
            email: sub.user.email,
            raisonSociale: sub.user.raisonSociale || "",
            sepaInstallmentNumber: String(idx),
          },
          idempotencyKey,
        })

        const locked = await prisma.sepaSubscription.updateMany({
          where: currentSepaCalendar(sub),
          data: { sepaPendingPaymentId: payment.id },
        })
        if (locked.count && payment.status === "paid") await recordCollectedSepaDebit(payment, sub.userId)

        charged++
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e)
        errors.push(`${sub.id}: ${msg}`)
        await prisma.sepaSubscription.update({
          where: { id: sub.id },
          data: { lastError: msg.slice(0, 2000) },
        })
      }
    }

    return NextResponse.json({
      ok: true,
      due: due.length,
      charged,
      enrolled: enrollment.enrolled,
      errors: [...enrollment.errors, ...errors].length ? [...enrollment.errors, ...errors] : undefined,
    })
  } catch (error) {
    console.error("[cron sepa-trimestriel]", error)
    return NextResponse.json({ error: "Erreur serveur" }, { status: 500 })
  }
}
