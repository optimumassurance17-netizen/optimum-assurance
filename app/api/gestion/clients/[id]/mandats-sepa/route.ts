import { getServerSession } from "next-auth"
import { isAdmin } from "@/lib/admin"
import { authOptions } from "@/lib/auth"
import { loadContratExcerpts } from "@/lib/client-dossier-excerpt"
import { loadClientEcheances } from "@/lib/client-echeance-service"
import { isDecennaleContractData } from "@/lib/decennale-contract-data"
import { isSepaSubscriptionForCurrentDecennale } from "@/lib/decennale-payment-progress"
import {
  corroboratedSepaSchedule,
  getMollieMode,
  isMollieCustomerReference,
  isMollieMandateReference,
  lastRecordedSepaDebit,
  nextDebitPrerequisites,
  readClientMollieMandates,
  type GestionClientSepa,
  type SepaCalendar,
  type SepaMandateReading,
} from "@/lib/gestion-client-sepa"
import { prisma } from "@/lib/prisma"
import type { Prisma } from "@/lib/prisma-client"

const subscriptionSelect = {
  id: true,
  createdAt: true,
  updatedAt: true,
  status: true,
  mollieCustomerId: true,
  mollieMandateId: true,
  periodicite: true,
  primeAnnuelle: true,
  firstTrimesterPaidAt: true,
  trimestresSepaPayes: true,
  nextSepaDue: true,
  lastError: true,
  sepaPendingPaymentId: true,
} satisfies Prisma.SepaSubscriptionSelect

const readClient = (id: string) => prisma.user.findUnique({
  where: { id },
  select: { sepaSubscription: { select: subscriptionSelect } },
})

const reply = (body: GestionClientSepa | { error: string }, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } })

function calendarStatus(subscription: SepaCalendar | null): GestionClientSepa["calendar"] {
  if (!subscription) return "none"
  if (subscription.status === "active") return "active"
  if (subscription.status === "pending_mandate") return "pending"
  if (subscription.status === "cancelled" || subscription.status === "failed") return "stopped"
  return "unknown"
}

async function readNextDebit(
  userId: string,
  subscription: (SepaCalendar & { updatedAt: Date }) | null,
  mollie: SepaMandateReading,
): Promise<GestionClientSepa["nextDebit"]> {
  const state = nextDebitPrerequisites(subscription, mollie)
  if (state !== "check-schedule") return { state }
  if (!subscription) return { state: "no-calendar" }

  try {
    // Même instantané pour le contrat, le calendrier et les paiements locaux ; aucun appel externe dans la transaction.
    return await prisma.$transaction(async (db) => {
      const current = await db.sepaSubscription.findUnique({
        where: { userId },
        select: { id: true, updatedAt: true },
      })
      if (current?.id !== subscription.id || current.updatedAt.getTime() !== subscription.updatedAt.getTime()) {
        return { state: "uncertain" }
      }

      const contract = (await loadContratExcerpts(userId, 20, db)).find((row) => isDecennaleContractData(row.data))
      if (!contract || contract.status === "resilie" || !isSepaSubscriptionForCurrentDecennale(subscription, contract)) {
        return { state: "uncertain" }
      }

      const [rows, openPayments] = await Promise.all([
        loadClientEcheances(userId, db),
        db.payment.findMany({
          where: { userId, status: { in: ["pending", "open", "authorized"] } },
          select: { metadata: true },
        }),
      ])
      return corroboratedSepaSchedule(subscription, rows, openPayments)
    }, { isolationLevel: "RepeatableRead" })
  } catch {
    return { state: "uncertain" }
  }
}

/** Lecture admin. Mollie n'est interrogé qu'à la demande, sans synchroniser ni modifier le dossier. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user?.id || !isAdmin(session)) return reply({ error: "Non autorisé." }, 403)
    const { id } = await params
    const client = await readClient(id)
    if (!client) return reply({ error: "Client introuvable." }, 404)

    let subscription = client.sepaSubscription
    const apiKey = process.env.MOLLIE_API_KEY?.trim() ?? ""
    let mollie: SepaMandateReading
    if (!subscription || !isMollieCustomerReference(subscription.mollieCustomerId)) {
      mollie = { state: "not-linked" }
    } else if (!getMollieMode(apiKey)) {
      mollie = { state: "not-configured" }
    } else if (new URL(request.url).searchParams.get("verifier") !== "mollie") {
      mollie = { state: "not-requested" }
    } else {
      mollie = await readClientMollieMandates(id, subscription, apiKey)
      const latest = await readClient(id)
      if (!latest) return reply({ error: "Client introuvable." }, 404)
      if (
        latest.sepaSubscription?.id !== subscription.id ||
        latest.sepaSubscription.mollieCustomerId !== subscription.mollieCustomerId ||
        latest.sepaSubscription.mollieMandateId !== subscription.mollieMandateId
      ) mollie = { state: "unavailable" }
      subscription = latest.sepaSubscription
    }

    const [payments, nextDebit] = await Promise.all([
      prisma.payment.findMany({
        where: { userId: id, status: "paid", paidAt: { not: null }, metadata: { contains: "sepa_trimestre" } },
        select: { molliePaymentId: true, paidAt: true, amount: true, metadata: true },
        orderBy: [{ paidAt: "desc" }, { id: "desc" }],
        take: 50,
      }),
      readNextDebit(id, subscription, mollie),
    ])
    const reference = subscription?.mollieMandateId
    return reply({
      calendar: calendarStatus(subscription),
      currentReference: reference && isMollieMandateReference(reference) ? reference : null,
      hasIncident: Boolean(subscription?.lastError?.trim()),
      hasPaymentLock: Boolean(subscription?.sepaPendingPaymentId?.trim()),
      lastDebit: lastRecordedSepaDebit(id, payments),
      mollie,
      nextDebit,
    })
  } catch {
    return reply({ error: "Impossible de consulter le suivi SEPA." }, 500)
  }
}
