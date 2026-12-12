import { randomUUID } from "node:crypto"
import { NextRequest, NextResponse } from "next/server"
import { createMollieClient, type MollieClient } from "@mollie/api-client"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { isAdmin } from "@/lib/admin"
import { EMAIL_TEMPLATES, emailNotSentBody, sendEmail } from "@/lib/email"
import { prisma } from "@/lib/prisma"
import type { Prisma } from "@/lib/prisma-client"
import { logAdminActivity } from "@/lib/admin-activity"
import { applyEcheancePaidEffects, loadClientEcheances } from "@/lib/client-echeance-service"
import { findClientEcheance, legacyCardPointageId, manualPointageTarget, matchesPointageScope, normalizeVirementReference, paymentPointageTarget, readOpenCardTarget, stringRecordFromMetadata, validatedMolliePointageTarget, type ClientEcheance } from "@/lib/client-echeances"
import { createStoredCardPayment, readRemoteCardLink, readRemotePaymentLock, retireRemoteCardLink } from "@/lib/gestion-card-link"
import { findMollieEcheanceReference, type MollieEcheanceReading } from "@/lib/gestion-echeance-mollie"
import { inspectEcheanceReconciliation } from "@/lib/gestion-echeance-reconciliation"
import type { PaymentReconciliation } from "@/lib/gestion-payment-reconciliation"
import { sendEcheancePaidReceipt, sendSepaFailureNotice } from "@/lib/echeance-receipt"
import { SITE_URL } from "@/lib/site-url"

const ECHEANCE_ID_RE = /^(decennale:\d+|avenant:[a-z0-9]+|attestation:[a-z0-9]+)$/i

const readOnlyResponse = (body: { error: string } | MollieEcheanceReading | PaymentReconciliation, status = 200) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } })

/** Consultation indépendante des actions de pointage et de relance. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user?.email || !isAdmin(session)) return readOnlyResponse({ error: "Non autorisé" }, 403)
    const { id: userId } = await params
    const echeanceId = request.nextUrl.searchParams.get("echeanceId")?.trim() || ""
    if (!ECHEANCE_ID_RE.test(echeanceId)) return readOnlyResponse({ error: "Échéance invalide." }, 400)
    const echeance = findClientEcheance(await loadClientEcheances(userId), echeanceId)
    if (!echeance) return readOnlyResponse({ error: "Échéance introuvable." }, 404)
    const revision = request.nextUrl.searchParams.get("rapprochement")
    if (revision === "corriger" || revision === "relancer") {
      const apiKey = process.env.MOLLIE_API_KEY
      return readOnlyResponse(await inspectEcheanceReconciliation(
        prisma, apiKey ? createMollieClient({ apiKey }) : null, userId, echeance, revision,
      ))
    }
    const [payments, subscription] = await Promise.all([
      prisma.payment.findMany({ where: { userId }, select: { molliePaymentId: true, metadata: true, amount: true } }),
      echeance.kind === "decennale" ? prisma.sepaSubscription.findUnique({
        where: { userId },
        select: { id: true, status: true, sepaPendingPaymentId: true, firstTrimesterPaidAt: true, trimestresSepaPayes: true },
      }) : null,
    ])
    const candidate = findMollieEcheanceReference(userId, echeance, payments, subscription)
    if ("status" in candidate) return readOnlyResponse(candidate)
    const reference = candidate.molliePaymentId
    const apiKey = process.env.MOLLIE_API_KEY
    if (!apiKey) return readOnlyResponse({ status: "unavailable", reference })
    const reading = await readRemoteCardLink(createMollieClient({ apiKey }), reference, undefined, {
      userId, echeanceId, amount: echeance.amount, metadata: candidate.metadata,
    })
    const status = reading.kind === "blocked" ? (reading.cardProcessing ? "card-processing" : "unavailable") : reading.kind
    return readOnlyResponse({ status, reference })
  } catch (error) {
    console.error("[gestion/clients/echeances] consultation Mollie", error)
    return readOnlyResponse({ status: "unavailable" })
  }
}

type PendingCardRow = {
  id: string
  molliePaymentId: string
  metadata: string | null
  amount: number
}

async function listPendingCardPayments(db: Prisma.TransactionClient, userId: string, echeanceId: string): Promise<PendingCardRow[]> {
  const rows = await db.payment.findMany({
    where: { userId, status: "pending" },
    orderBy: { createdAt: "desc" },
    select: { id: true, molliePaymentId: true, metadata: true, amount: true },
  })
  return rows.filter((row) => {
    if (!row.molliePaymentId || row.molliePaymentId.startsWith("manuel_")) return false
    return readOpenCardTarget(row.metadata)?.echeanceId === echeanceId
  })
}

type CardRefresh =
  | { kind: "none" }
  | { kind: "open"; checkoutUrl: string; paymentId: string }
  | { kind: "paid" }
  | { kind: "cleared" }
  | { kind: "blocked"; message: string }

type LegacyPointage = PendingCardRow & { status: string }

async function checkLegacyPointage(db: Prisma.TransactionClient, mollie: MollieClient, userId: string, echeance: ClientEcheance, includeValidated: boolean) {
  const rows = (await db.payment.findMany({
    where: { userId, status: { in: ["paid", "valide"] } },
    select: { id: true, molliePaymentId: true, metadata: true, amount: true, status: true },
  })).filter((row) => (includeValidated ? validatedMolliePointageTarget(row) : legacyCardPointageId(row)) === echeance.id)
  const closed: LegacyPointage[] = []
  let open: { row: LegacyPointage; checkoutUrl: string } | null = null
  for (const row of rows) {
    const metadata = stringRecordFromMetadata(row.metadata)
    if (
      row.amount.toFixed(2) !== echeance.amount.toFixed(2) ||
      (metadata.userId && metadata.userId !== userId) ||
      !matchesPointageScope(row.metadata, echeance)
    ) return { error: "Ce paiement ne correspond pas au montant ou au dossier de l’échéance. Aucune relance n'a été envoyée." }

    const remote = await readRemoteCardLink(mollie, row.molliePaymentId, undefined, {
      userId, echeanceId: echeance.id, amount: echeance.amount, metadata,
    })
    if (remote.kind === "paid") {
      if (!await updateLegacyPointage(db, row, "paid")) {
        return { error: "Le pointage a changé. Actualisez la fiche avant de relancer." }
      }
      return { alreadyPaid: true } as const
    }
    if (remote.kind === "blocked") return { error: remote.message }
    if (remote.kind === "debit-open" || (remote.kind === "card-open" && open)) {
      return { error: "Un autre paiement est encore en cours pour cette échéance. Aucune relance n'a été envoyée." }
    }
    if (remote.kind === "card-open") {
      if (metadata.paymentLinkId && metadata.paymentLinkId !== row.molliePaymentId) {
        return { error: "Le lien Mollie d'origine est encore ouvert. Aucune nouvelle demande de paiement n'a été envoyée." }
      }
      open = { row, checkoutUrl: remote.checkoutUrl }
    }
    if (remote.kind === "closed") closed.push(row)
  }
  if (!rows.length) return { error: "Le pointage a changé. Actualisez la fiche avant de relancer." }
  return { open, closed }
}

async function updateLegacyPointage(db: Prisma.TransactionClient, row: LegacyPointage, status: "paid" | "pending" | "failed", checkoutUrl?: string) {
  const metadata = stringRecordFromMetadata(row.metadata)
  const updated = await db.payment.updateMany({
    where: { id: row.id, status: row.status, metadata: row.metadata },
    data: {
      status,
      ...(status !== "paid" ? { paidAt: null } : {}),
      metadata: JSON.stringify({
        ...metadata,
        molliePointageVerifieAt: new Date().toISOString(),
        ...(checkoutUrl && {
          checkoutUrl,
          // Un ancien lien retrouvé ne prouve pas qu’un e-mail a été envoyé.
          cardLinkEmailSent: metadata.cardLinkEmailSent ?? (metadata.cardLinkSentAt ? "true" : "false"),
        }),
      }),
    },
  })
  return updated.count === 1
}

class PointageConflict extends Error {}

async function cancelValidatedPointage(
  db: Prisma.TransactionClient,
  row: LegacyPointage,
  echeance: ClientEcheance,
  userId: string,
  adminEmail: string,
  reason: string,
) {
  const updated = await db.payment.updateMany({
    where: { userId, id: row.id, status: "paid", metadata: row.metadata },
    data: {
      status: "pointage_annule",
      metadata: JSON.stringify({
        ...stringRecordFromMetadata(row.metadata),
        pointageAnnuleAt: new Date().toISOString(),
        pointageAnnulePar: adminEmail,
        motifAnnulationPointage: reason,
      }),
    },
  })
  if (updated.count !== 1) throw new PointageConflict("Le pointage a changé. Actualisez la fiche avant de relancer.")
  if (echeance.avenantFeeId) {
    await db.avenantFee.updateMany({
      where: { id: echeance.avenantFeeId, userId, status: "paid" },
      data: { status: "pending", paidAt: null },
    })
  }
  await db.adminActivityLog.create({ data: {
    adminEmail, action: "echeance_pointage_annule", targetType: "user", targetId: userId,
    details: JSON.stringify({
      echeanceId: echeance.id, paymentId: row.molliePaymentId, amount: row.amount, reason,
      before: row.status, after: "pointage_annule",
    }),
  } })
}

async function refreshPendingCardPayment(
  db: Prisma.TransactionClient,
  mollie: MollieClient | null,
  userId: string,
  echeanceId: string,
  raisonSociale: string
): Promise<CardRefresh> {
  const pendingRows = await listPendingCardPayments(db, userId, echeanceId)
  if (pendingRows.length === 0) return { kind: "none" }
  if (!mollie) {
    return {
      kind: "blocked",
      message: "Un lien carte est déjà enregistré et Mollie n'est pas joignable. Aucun second lien n'a été créé.",
    }
  }

  for (const pending of pendingRows) {
    const metadata = stringRecordFromMetadata(pending.metadata)
    const remote = await readRemoteCardLink(mollie, pending.molliePaymentId, metadata.checkoutUrl)
    if (remote.kind === "blocked") return remote
    if (remote.kind === "debit-open") {
      return {
        kind: "blocked",
        message: "Un prélèvement SEPA est déjà en cours. Aucun second lien n'a été créé.",
      }
    }

    if (remote.kind === "paid") {
      const claimed = await db.payment.updateMany({
        where: { id: pending.id, status: "pending" },
        data: {
          status: "paid",
          paidAt: new Date(),
          metadata: JSON.stringify({ ...metadata, effectsApplied: "true" }),
        },
      })
      if (claimed.count === 1) {
        await applyEcheancePaidEffects(metadata, db)
        await sendEcheancePaidReceipt({
          email: metadata.email || "",
          raisonSociale: metadata.raisonSociale || raisonSociale,
          metadata,
          amount: pending.amount,
        })
      }
      return { kind: "paid" }
    }

    if (remote.kind === "card-open") {
      for (const other of pendingRows) {
        if (other.id === pending.id) continue
        const otherMetadata = stringRecordFromMetadata(other.metadata)
        const otherRemote = await readRemoteCardLink(mollie, other.molliePaymentId, otherMetadata.checkoutUrl)
        if (otherRemote.kind === "paid") {
          const claimed = await db.payment.updateMany({
            where: { id: other.id, status: "pending" },
            data: {
              status: "paid",
              paidAt: new Date(),
              metadata: JSON.stringify({ ...otherMetadata, effectsApplied: "true" }),
            },
          })
          if (claimed.count === 1) {
            await applyEcheancePaidEffects(otherMetadata, db)
            await sendEcheancePaidReceipt({
              email: otherMetadata.email || "",
              raisonSociale: otherMetadata.raisonSociale || raisonSociale,
              metadata: otherMetadata,
              amount: other.amount,
            })
          }
          return { kind: "paid" }
        }
        if (otherRemote.kind === "card-open") {
          try {
            await retireRemoteCardLink(mollie, other.molliePaymentId)
          } catch (error) {
            console.warn("[gestion/clients/echeances] fermeture d'un ancien lien carte", other.molliePaymentId, error)
            return {
              kind: "blocked",
              message: "Un ancien lien carte est encore ouvert et n'a pas pu être fermé. Aucun second lien n'a été créé.",
            }
          }
        } else if (otherRemote.kind === "blocked" || otherRemote.kind === "debit-open") {
          return otherRemote.kind === "debit-open"
            ? {
                kind: "blocked",
                message: "Un prélèvement SEPA est déjà en cours. Aucun second lien n'a été créé.",
              }
            : otherRemote
        }
        await db.payment.updateMany({
          where: { id: other.id, status: "pending" },
          data: { status: "failed" },
        })
      }
      if (remote.checkoutUrl !== metadata.checkoutUrl) {
        await db.payment.update({
          where: { id: pending.id },
          data: { metadata: JSON.stringify({ ...metadata, checkoutUrl: remote.checkoutUrl }) },
        })
      }
      return { kind: "open", checkoutUrl: remote.checkoutUrl, paymentId: pending.molliePaymentId }
    }

    await db.payment.updateMany({
      where: { id: pending.id, status: "pending" },
      data: { status: "failed" },
    })
  }

  return { kind: "cleared" }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user?.email || !isAdmin(session)) {
      return NextResponse.json({ error: "Non autorisé" }, { status: 403 })
    }

    const { id: userId } = await params
    let body: unknown
    try {
      body = await request.json()
    } catch {
      return NextResponse.json({ error: "Corps JSON invalide" }, { status: 400 })
    }
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "Objet JSON attendu" }, { status: 400 })
    }
    const raw = body as Record<string, unknown>
    const recheckPointage = raw.action === "relancer"
    const correctManualPointage = raw.action === "corriger"
    const shouldSendCardEmail = raw.action !== "lien" &&
      !((recheckPointage || correctManualPointage) && raw.sendEmail === false)
    const action =
      raw.action === "lien" || recheckPointage || correctManualPointage ? "carte" :
      raw.action === "carte" || raw.action === "regler" || raw.action === "virement" || raw.action === "prevenir"
        ? raw.action
        : null
    const echeanceId = typeof raw.echeanceId === "string" ? raw.echeanceId.trim() : ""
    if (!action || !ECHEANCE_ID_RE.test(echeanceId)) {
      return NextResponse.json({ error: "Échéance ou action invalide." }, { status: 400 })
    }

    const adminEmail = session.user.email
    // Deux clics ou deux gestionnaires ne doivent pas créer deux liens sur la même fiche.
    const result = await prisma.$transaction(async (tx) => {
      const [lock] = await tx.$queryRaw<{ locked: boolean }[]>`
        SELECT pg_try_advisory_xact_lock(hashtext('gestion_echeance'), hashtext(${userId})) AS locked
      `
      if (!lock?.locked) {
        return NextResponse.json({ error: "Un pointage est déjà en cours sur cette fiche. Réessayez dans un instant." }, { status: 409 })
      }
      return pointEcheance(tx, { userId, echeanceId, action, raw, shouldSendCardEmail, recheckPointage, correctManualPointage, adminEmail })
    }, { timeout: 45_000 })
    return typeof result === "function" ? await result() : result
  } catch (error) {
    if (error instanceof PointageConflict) return NextResponse.json({ error: error.message }, { status: 409 })
    console.error("[gestion/clients/echeances]", error)
    return NextResponse.json({ error: "Erreur serveur" }, { status: 500 })
  }
}

async function pointEcheance(db: Prisma.TransactionClient, {
  userId, echeanceId, action, raw, shouldSendCardEmail, recheckPointage, correctManualPointage, adminEmail,
}: {
  userId: string
  echeanceId: string
  action: "carte" | "regler" | "virement" | "prevenir"
  raw: Record<string, unknown>
  shouldSendCardEmail: boolean
  recheckPointage: boolean
  correctManualPointage: boolean
  adminEmail: string
}) {
    const user = await db.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true, raisonSociale: true },
    })
    if (!user) {
      return NextResponse.json({ error: "Client introuvable" }, { status: 404 })
    }

    const echeance = findClientEcheance(await loadClientEcheances(userId, db), echeanceId)
    if (!echeance) {
      return NextResponse.json({ error: "Échéance introuvable." }, { status: 404 })
    }
    if (echeance.unverifiedCardPointage && !recheckPointage) {
      return NextResponse.json({ error: "Utilisez « Vérifier chez Mollie » pour consulter le statut ou « Préparer une relance » pour agir sur le pointage." }, { status: 409 })
    }
    const recheckValidated = recheckPointage && echeance.canRecheckValidatedPointage === true && !echeance.unverifiedCardPointage
    let manualPointage: LegacyPointage | null = null
    const correctionReason = typeof raw.motif === "string" ? raw.motif.trim() : ""
    const apiKey = process.env.MOLLIE_API_KEY
    const mollie = apiKey ? createMollieClient({ apiKey }) : null
    let reuseOnly = false
    if (correctManualPointage || recheckPointage) {
      if (!correctionReason || correctionReason.length > 300 || typeof raw.rapprochement !== "string") {
        return NextResponse.json({ error: "Vérifiez le rapprochement et indiquez le motif de correction (300 caractères maximum)." }, { status: 400 })
      }
      if (!correctManualPointage && !recheckValidated && !echeance.unverifiedCardPointage) {
        return NextResponse.json({ error: "Ce pointage a changé. Rechargez la fiche et vérifiez le paiement." }, { status: 409 })
      }
      const reconciliation = await inspectEcheanceReconciliation(
        db, mollie, userId, echeance, correctManualPointage ? "corriger" : "relancer",
      )
      reuseOnly = reconciliation.status === "reuse"
      if (reconciliation.snapshot !== raw.rapprochement || (!reuseOnly && reconciliation.status !== "ready")) {
        return NextResponse.json({
          error: "Le rapprochement n’autorise pas cette relance ou a changé. Aucune nouvelle demande n’a été créée.",
          reconciliation,
        }, { status: 409 })
      }
    }
    if (correctManualPointage) {
      if (!echeance.manualPointageId || raw.paymentId !== echeance.manualPointageId) {
        return NextResponse.json({ error: "Le pointage manuel a changé ou un autre paiement est enregistré. Actualisez la fiche." }, { status: 409 })
      }
      const current = await db.payment.findFirst({
        where: { id: echeance.manualPointageId, userId, status: "paid" },
        select: { id: true, molliePaymentId: true, metadata: true, amount: true, status: true },
      })
      const competing = await db.payment.findMany({
        where: { userId, id: { not: echeance.manualPointageId }, status: { in: ["pending", "open", "authorized", "paid", "valide"] } },
        select: { metadata: true, status: true },
      })
      if (!current || manualPointageTarget(current) !== echeance.id || !matchesPointageScope(current.metadata, echeance) ||
        current.amount.toFixed(2) !== echeance.amount.toFixed(2) ||
        competing.some((row) => paymentPointageTarget(row.metadata) === echeance.id &&
          (row.status !== "pending" || !readOpenCardTarget(row.metadata)))) {
        return NextResponse.json({ error: "Un autre paiement est enregistré ou le montant du pointage ne correspond plus. Aucune relance n’a été envoyée." }, { status: 409 })
      }
      manualPointage = current
    }
    if (echeance.paid && !echeance.unverifiedCardPointage && !recheckValidated && !manualPointage) {
      return NextResponse.json({ ok: true, alreadyPaid: true, echeances: await loadClientEcheances(userId, db) })
    }
    if (!(echeance.amount > 0)) {
      return NextResponse.json({ error: "Montant d'échéance invalide." }, { status: 400 })
    }

    const email = user.email.trim().toLowerCase()
    const raisonSociale = user.raisonSociale || email

    if (action === "prevenir") {
      if (!echeance.sepaFailure) {
        return NextResponse.json({ error: "Cette échéance n'a pas de prélèvement refusé." }, { status: 400 })
      }
      const sent = await sendSepaFailureNotice({
        email,
        raisonSociale,
        label: echeance.label,
        reason: echeance.sepaFailure,
        espaceUrl: `${SITE_URL}/espace-client/regularisation`,
      })
      await logAdminActivity({
        adminEmail,
        action: "echeance_refus_sepa_prevenu",
        targetType: "user",
        targetId: user.id,
        details: { echeanceId: echeance.id, emailSent: sent },
      }, db)
      const echeances = await loadClientEcheances(userId, db)
      if (!sent) {
        return NextResponse.json({ ...emailNotSentBody(), echeances })
      }
      return NextResponse.json({ ok: true, sentTo: email, echeances })
    }

    const metadata: Record<string, string> = {
      type: action === "carte" ? "echeance_carte" : action === "virement" ? "virement_externe" : "echeance_manuelle",
      echeanceId: echeance.id,
      label: echeance.label,
      userId: user.id,
      email,
      raisonSociale,
    }
    if (echeance.installmentNumber) metadata.installmentNumber = String(echeance.installmentNumber)
    if (echeance.sepaSubscriptionId) metadata.sepaSubscriptionId = echeance.sepaSubscriptionId
    if (echeance.avenantFeeId) metadata.avenantFeeId = echeance.avenantFeeId
    if (echeance.attestationId) metadata.attestationId = echeance.attestationId

    if (action === "virement") {
      const virementReference = normalizeVirementReference(raw.virementReference)
      if (!virementReference) {
        return NextResponse.json(
          { error: "Indiquez le libellé ou la date du virement." },
          { status: 400 }
        )
      }
      metadata.virementReference = virementReference
    }
    if (action === "regler") {
      const justificatif = normalizeVirementReference(raw.justificatif)
      if (!justificatif) {
        return NextResponse.json({ error: "Indiquez le motif et la référence du justificatif du règlement." }, { status: 400 })
      }
      metadata.justificatif = justificatif
    }

    const needsMollieCheck = echeance.unverifiedCardPointage || recheckValidated
    const pointage = needsMollieCheck && mollie
      ? await checkLegacyPointage(db, mollie, userId, echeance, recheckValidated)
      : null
    if (needsMollieCheck && !pointage) {
      return NextResponse.json({ error: "Mollie n'est pas joignable. Le pointage reste à vérifier." }, { status: 409 })
    }
    if (pointage?.error) return NextResponse.json({ error: pointage.error }, { status: 409 })
    if (reuseOnly && !pointage?.open) {
      return NextResponse.json({ error: "Le lien à réutiliser a changé. Vérifiez à nouveau le paiement." }, { status: 409 })
    }
    if (pointage?.alreadyPaid) {
      return NextResponse.json({ ok: true, alreadyPaid: true, echeances: await loadClientEcheances(userId, db) })
    }
    if (recheckValidated && pointage?.open) {
      return NextResponse.json({ error: "Le paiement Mollie est encore ouvert. Aucune nouvelle demande de paiement n’a été envoyée." }, { status: 409 })
    }
    const refreshed = await refreshPendingCardPayment(db, mollie, userId, echeance.id, raisonSociale)
    if (refreshed.kind === "paid") {
      return NextResponse.json({ ok: true, alreadyPaid: true, echeances: await loadClientEcheances(userId, db) })
    }
    if (refreshed.kind === "blocked") {
      return NextResponse.json({ error: refreshed.message }, { status: 409 })
    }
    if (pointage?.open && refreshed.kind === "open" && refreshed.paymentId !== pointage.open.row.molliePaymentId) {
      return NextResponse.json({ error: "Plusieurs liens sont encore ouverts sur cette échéance. Aucune relance n'a été envoyée." }, { status: 409 })
    }
    if (action === "regler" && refreshed.kind === "open") {
      return NextResponse.json(
        { error: "Un lien carte est encore ouvert. Il n'est pas marqué réglé tant que ce lien peut encore être payé." },
        { status: 409 }
      )
    }

    let closedCardPaymentId = ""
    if (action === "virement" && refreshed.kind === "open") {
      closedCardPaymentId = refreshed.paymentId
      if (!mollie) {
        return NextResponse.json(
          { error: "Un lien carte est encore ouvert et Mollie n'est pas joignable. Le virement n'a pas été validé." },
          { status: 409 }
        )
      }
      try {
        await retireRemoteCardLink(mollie, closedCardPaymentId)
      } catch (error) {
        console.warn("[gestion/clients/echeances] fermeture du lien avant virement", closedCardPaymentId, error)
        return NextResponse.json(
          { error: "Le lien carte encore ouvert n'a pas pu être fermé. Le virement n'a pas été validé." },
          { status: 409 }
        )
      }
      await db.payment.updateMany({
        where: { molliePaymentId: closedCardPaymentId, status: "pending" },
        data: { status: "failed" },
      })
    }

    let replacedSepaPaymentId: string | null = null
    // Carte, « Régler » et « Virement reçu » ne doivent pas doubler un débit en cours.
    if (echeance.kind === "decennale" && echeance.sepaSubscriptionId) {
      const subscription = await db.sepaSubscription.findUnique({
        where: { id: echeance.sepaSubscriptionId },
        select: { sepaPendingPaymentId: true, trimestresSepaPayes: true, firstTrimesterPaidAt: true },
      })
      const nextInstallment =
        (subscription?.firstTrimesterPaidAt ? 1 : 0) + Math.max(0, subscription?.trimestresSepaPayes ?? 0) + 1
      const pendingId = subscription?.sepaPendingPaymentId?.trim() || ""
      if (
        pendingId &&
        (echeance.installmentNumber === nextInstallment || manualPointage || recheckValidated) &&
        pendingId !== closedCardPaymentId &&
        !(action === "carte" && (
          (refreshed.kind === "open" && refreshed.paymentId === pendingId) ||
          pointage?.open?.row.molliePaymentId === pendingId
        ))
      ) {
        const blockedAction = action === "carte" ? "Aucun lien carte n'a été envoyé." : "Le virement n'a pas été validé."
        if (!mollie) {
          return NextResponse.json(
            { error: `Un paiement est déjà enregistré et Mollie n'est pas joignable. ${blockedAction}` },
            { status: 409 }
          )
        }
        const lock = await readRemotePaymentLock(mollie, pendingId)
        if (lock.kind === "debit-open" || lock.kind === "card-open") {
          return NextResponse.json(
            {
              error:
                lock.kind === "debit-open"
                  ? `Un prélèvement SEPA est déjà parti à la banque. ${blockedAction}`
                  : `Un lien carte est encore ouvert. ${blockedAction}`,
            },
            { status: 409 }
          )
        }
        if (lock.kind === "paid") {
          return NextResponse.json(
            { error: `Le paiement Mollie est déjà encaissé. ${blockedAction}` },
            { status: 409 }
          )
        }
        if (lock.kind === "blocked") {
          return NextResponse.json({ error: lock.message }, { status: 409 })
        }
        if (lock.kind === "closed" && action === "carte" && echeance.installmentNumber === nextInstallment) {
          replacedSepaPaymentId = pendingId
        }
      }
    }

    if (action === "regler" || action === "virement") {
      const paymentId = action === "virement" ? `virement_${randomUUID()}` : `manuel_${randomUUID()}`
      await db.payment.create({
        data: {
          userId: user.id,
          molliePaymentId: paymentId,
          amount: echeance.amount,
          status: "paid",
          paidAt: new Date(),
          metadata: JSON.stringify(metadata),
        },
      })
      await applyEcheancePaidEffects(metadata, db)
      await db.adminActivityLog.create({ data: {
        adminEmail,
        action: action === "virement" ? "echeance_virement_externe" : "echeance_marquee_reglee",
        targetType: "user",
        targetId: user.id,
        details: JSON.stringify({
          echeanceId: echeance.id,
          amount: echeance.amount,
          paymentId,
          mode: action,
          before: "due",
          after: "paid",
          ...(metadata.virementReference ? { virementReference: metadata.virementReference } : {}),
          ...(metadata.justificatif ? { justificatif: metadata.justificatif } : {}),
        }),
      } })
      const echeances = await loadClientEcheances(userId, db)
      return async () => {
        const emailSent = await sendEcheancePaidReceipt({
          email, raisonSociale, metadata, amount: echeance.amount,
        }).catch(() => false)
        await logAdminActivity({
          adminEmail,
          action: "echeance_recu_reglement",
          targetType: "user",
          targetId: user.id,
          details: { echeanceId: echeance.id, paymentId, emailSent },
        })
        if (!emailSent) {
          return NextResponse.json({
            ok: true, emailSent, echeances,
            warning: `${action === "virement" ? "Virement direct enregistré" : "Règlement manuel enregistré"}, mais le reçu n'a pas pu être envoyé.`,
          })
        }
        return NextResponse.json({ ok: true, emailSent, sentTo: email, echeances })
      }
    }

    let checkoutUrl: string
    let paymentId: string
    if (refreshed.kind === "open") {
      checkoutUrl = refreshed.checkoutUrl
      paymentId = refreshed.paymentId
    } else if (pointage?.open) {
      const { row, checkoutUrl: existingUrl } = pointage.open
      if (!await updateLegacyPointage(db, row, "pending", existingUrl)) {
        return NextResponse.json({ error: "Le pointage a changé. Actualisez la fiche avant de relancer." }, { status: 409 })
      }
      checkoutUrl = existingUrl
      paymentId = row.molliePaymentId
    } else {
      if (!mollie) {
        return NextResponse.json({ error: "Mollie non configuré" }, { status: 500 })
      }
      const created = await createStoredCardPayment({
        mollie,
        userId: user.id,
        amount: echeance.amount,
        description: `${echeance.label} — carte — ${raisonSociale}`,
        redirectTo: "/espace-client",
        metadata: { ...metadata, cardLinkEmailSent: "false" },
      }, db)
      if (created.kind === "blocked") {
        return NextResponse.json({ error: created.message }, { status: 502 })
      }
      checkoutUrl = created.checkoutUrl
      paymentId = created.paymentId
    }

    if (replacedSepaPaymentId && echeance.sepaSubscriptionId) {
      await db.sepaSubscription.updateMany({
        where: { id: echeance.sepaSubscriptionId, sepaPendingPaymentId: replacedSepaPaymentId },
        data: { sepaPendingPaymentId: paymentId },
      })
    }

    // Garder le pointage provisoire jusqu'à l'enregistrement du lien : le cron ne doit
    // pas reprendre la main entre la correction du statut et la création du lien.
    for (const row of pointage?.closed ?? []) {
      if (row.status === "paid" && recheckPointage) {
        await cancelValidatedPointage(db, row, echeance, userId, adminEmail, correctionReason)
        continue
      }
      if (!await updateLegacyPointage(db, row, "failed")) {
        throw new PointageConflict("Le pointage a changé. Aucun lien n'a été envoyé.")
      }
      await db.adminActivityLog.create({ data: {
        adminEmail, action: "echeance_pointage_annule", targetType: "user", targetId: userId,
        details: JSON.stringify({
          echeanceId: echeance.id, paymentId: row.molliePaymentId, amount: row.amount, reason: correctionReason,
          before: row.status, after: "failed",
        }),
      } })
    }
    if (manualPointage) await cancelValidatedPointage(db, manualPointage, echeance, userId, adminEmail, correctionReason)
    // L'URL n'est envoyée qu'après la validation du pointage et du lien en base.
    return async () => finalizeCardLink({ userId, adminEmail, echeance, email, raisonSociale, checkoutUrl, paymentId,
      shouldSendCardEmail, reused: refreshed.kind === "open" || Boolean(pointage?.open), pointageReverifie: Boolean(pointage),
      correction: correctManualPointage || recheckPointage })
}

async function finalizeCardLink({
  userId, adminEmail, echeance, email, raisonSociale, checkoutUrl, paymentId, shouldSendCardEmail, reused, pointageReverifie, correction,
}: {
  userId: string
  adminEmail: string
  echeance: ClientEcheance
  email: string
  raisonSociale: string
  checkoutUrl: string
  paymentId: string
  shouldSendCardEmail: boolean
  reused: boolean
  pointageReverifie: boolean
  correction: boolean
}) {
    let sent = false
    if (shouldSendCardEmail) {
      const template = EMAIL_TEMPLATES.paiementEcheanceCarte(raisonSociale, echeance.label, echeance.amount, checkoutUrl, email)
      sent = await sendEmail({
        to: email, subject: template.subject, text: template.text, html: template.html,
        ...(correction ? { idempotencyKey: `gestion-correction/${paymentId}` } : {}),
      })
      if (sent) {
        const row = await prisma.payment.findUnique({
          where: { molliePaymentId: paymentId },
          select: { metadata: true },
        })
        if (row) {
          await prisma.payment.updateMany({
            where: { userId, molliePaymentId: paymentId, status: "pending", metadata: row.metadata },
            data: {
              metadata: JSON.stringify({
                ...stringRecordFromMetadata(row.metadata),
                cardLinkEmailSent: "true",
                cardLinkSentAt: new Date().toISOString(),
              }),
            },
          })
        }
      }
    }

    await logAdminActivity({
      adminEmail,
      action: "echeance_lien_carte",
      targetType: "user",
      targetId: userId,
      details: { echeanceId: echeance.id, amount: echeance.amount, paymentId, emailSent: sent, reused, pointageReverifie },
    })

    const echeances = await loadClientEcheances(userId)
    const result = {
      reused,
      amount: echeance.amount,
      paymentId,
      checkoutUrl,
      echeances,
    }
    return NextResponse.json(
      shouldSendCardEmail && !sent
        ? { ...emailNotSentBody(), ...result }
        : { ok: true, emailSent: sent, ...(sent && { sentTo: email }), ...result }
    )
}
