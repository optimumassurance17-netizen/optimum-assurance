import { randomBytes } from "crypto"
import { PaymentMethod, type MollieClient } from "@mollie/api-client"
import { Prisma } from "@/lib/prisma-client"
import {
  cardLinkDescription,
  cardLinkExpiresAt,
  createCardLinkRef,
  decidePendingChargeLock,
  interpretPaymentLink,
  isPaymentLinkId,
  linkRefFromDescription,
  stringMapFromUnknown,
  type PendingChargeLock,
} from "@/lib/card-link-lifetime"
import { mollieCardLinkIsClosed, molliePaymentIsOpen, readOpenCardTarget, stringRecordFromMetadata } from "@/lib/client-echeances"
import { getMolliePublicBaseUrl } from "@/lib/mollie-public-base-url"
import type { RemoteSepaPayment } from "@/lib/mollie-sepa"
import { prisma } from "@/lib/prisma"

export type CreatedCardLink =
  | { kind: "ready"; checkoutUrl: string; paymentId: string }
  | { kind: "blocked"; message: string }

export type RemotePaymentLock =
  | { kind: "card-open"; checkoutUrl: string }
  | { kind: "debit-open" }
  | { kind: "paid" }
  | { kind: "closed" }
  | { kind: "blocked"; message: string; cardProcessing?: true }

const CARD_LINK_LOOKUP_MS = 10 * 24 * 60 * 60 * 1000

function remoteRecord(metadata: unknown): Record<string, unknown> {
  return stringMapFromUnknown(metadata)
}

function resolveRedirect(redirectTo: string): string {
  if (redirectTo.startsWith("https://") || redirectTo.startsWith("http://")) return redirectTo
  const path = redirectTo.startsWith("/") ? redirectTo : `/${redirectTo}`
  return `${getMolliePublicBaseUrl()}${path}`
}

function paymentLinkUrl(link: { getPaymentUrl?: () => string }): string {
  try {
    const url = link.getPaymentUrl?.() || ""
    return url.startsWith("https://") ? url : ""
  } catch {
    return ""
  }
}

type CardPointageTarget = {
  userId: string
  echeanceId: string
  amount: number
  metadata: Record<string, string>
}

function cardPointageMatchesAmount(amount: { currency: string; value: string } | undefined, target: CardPointageTarget) {
  return amount?.currency === "EUR" && amount.value === target.amount.toFixed(2)
}

/** Crée un lien carte valable 7 jours et l'enregistre en attente. À appeler seulement si aucun lien n'est ouvert. */
export async function createStoredCardPayment(params: {
  mollie: MollieClient
  userId: string
  amount: number
  description: string
  redirectTo: string
  metadata: Record<string, string>
}, db: Pick<Prisma.TransactionClient, "payment"> = prisma): Promise<CreatedCardLink> {
  const linkRef = createCardLinkRef(randomBytes(4))
  const description = cardLinkDescription(params.description, linkRef)
  const expiresAt = cardLinkExpiresAt()
  let link
  try {
    link = await params.mollie.paymentLinks.create({
      amount: { currency: "EUR", value: params.amount.toFixed(2) },
      description,
      redirectUrl: resolveRedirect(params.redirectTo),
      webhookUrl: `${getMolliePublicBaseUrl()}/api/mollie/webhook`,
      expiresAt,
      allowedMethods: [PaymentMethod.creditcard],
      reusable: false,
    })
  } catch (error) {
    console.error("[gestion-card-link] création du lien carte", error)
    return { kind: "blocked", message: "Mollie n'a pas pu créer le lien de paiement." }
  }

  const checkoutUrl = paymentLinkUrl(link)
  if (!checkoutUrl) {
    return { kind: "blocked", message: "Mollie n'a pas renvoyé de lien de paiement." }
  }

  const metadata = {
    ...params.metadata,
    checkoutUrl,
    linkRef,
    mollieDescription: description,
    cardLinkExpiresAt: expiresAt,
    paymentLinkId: link.id,
  }
  try {
    await db.payment.create({
      data: {
        userId: params.userId,
        molliePaymentId: link.id,
        amount: params.amount,
        status: "pending",
        metadata: JSON.stringify(metadata),
      },
    })
  } catch (error) {
    console.error("[gestion-card-link] enregistrement du lien", error)
    try {
      await params.mollie.paymentLinks.update(link.id, { archived: true })
    } catch (archiveError) {
      console.error("[gestion-card-link] archivage du lien non enregistré", archiveError)
    }
    return {
      kind: "blocked",
      message: "Le lien de paiement n'a pas pu être enregistré. Aucun lien n'a été envoyé.",
    }
  }
  return { kind: "ready", checkoutUrl, paymentId: link.id }
}

/** Lit un paiement `tr_` ou un lien `pl_` sans confondre un prélèvement et un lien carte. */
export async function readRemoteCardLink(
  mollie: MollieClient,
  mollieId: string,
  storedCheckoutUrl?: string | null,
  pointage?: CardPointageTarget
): Promise<RemotePaymentLock> {
  const mismatched: RemotePaymentLock = {
    kind: "blocked",
    message: "Mollie ne permet pas de confirmer le rattachement ou le montant de ce paiement. Aucune relance n'a été envoyée.",
  }
  if (isPaymentLinkId(mollieId)) {
    try {
      const link = await mollie.paymentLinks.get(mollieId)
      if (link.id !== mollieId || (pointage && (
        !cardPointageMatchesAmount(link.amount, pointage) ||
        !pointage.metadata.linkRef || linkRefFromDescription(link.description) !== pointage.metadata.linkRef
      ))) return mismatched
      if (link.paidAt) return { kind: "paid" }
      const current = await link.getPayments().find((payment) => !mollieCardLinkIsClosed(payment.status))
      if (current?.status === "paid") return { kind: "paid" }
      if (current) {
        return {
          kind: "blocked",
          ...(molliePaymentIsOpen(current.status) ? { cardProcessing: true } : {}),
          message: "Une tentative de paiement sur ce lien n'est pas terminée. Aucune relance n'a été envoyée.",
        }
      }
      const view = interpretPaymentLink({
        archived: link.archived,
        paidAt: link.paidAt,
        expiresAt: link.expiresAt,
        paymentUrl: paymentLinkUrl(link) || storedCheckoutUrl || null,
      })
      if (view.kind === "paid") return { kind: "paid" }
      if (view.kind === "closed") return { kind: "closed" }
      if (view.kind === "open") return { kind: "card-open", checkoutUrl: view.checkoutUrl }
      return {
        kind: "blocked",
        message: "Le lien carte est encore ouvert, mais Mollie n'a pas renvoyé son adresse.",
      }
    } catch (error) {
      console.error("[gestion-card-link] lecture du lien carte", error)
      return {
        kind: "blocked",
        message: "Impossible de vérifier le lien carte déjà envoyé. Aucun second lien n'a été créé.",
      }
    }
  }

  let remote
  try {
    remote = await mollie.payments.get(mollieId)
  } catch (error) {
    console.error("[gestion-card-link] lecture du paiement", error)
    return {
      kind: "blocked",
      message: "Impossible de vérifier le paiement déjà lancé. Aucun lien carte n'a été créé.",
    }
  }

  const metadata = remoteRecord(remote.metadata)
  if (pointage?.metadata.type === "sepa_trimestre") {
    if (remote.id !== mollieId || remote.method !== PaymentMethod.directdebit ||
        !cardPointageMatchesAmount(remote.amount, pointage) ||
        metadata.userId !== pointage.userId ||
        metadata.type !== "sepa_trimestre" ||
        metadata.sepaSubscriptionId !== pointage.metadata.sepaSubscriptionId ||
        metadata.sepaInstallmentNumber !== pointage.metadata.sepaInstallmentNumber) return mismatched
    if (remote.status === "paid") return { kind: "paid" }
    if (mollieCardLinkIsClosed(remote.status)) return { kind: "closed" }
    return { kind: "debit-open" }
  }
  if (pointage?.metadata.paymentLinkId) {
    // Un paiement enfant n'a pas toujours les métadonnées métier. Vérifier son
    // appartenance au lien d'origine avant de vérifier ce lien dans son ensemble.
    const linkId = pointage.metadata.paymentLinkId
    if (remote.id !== mollieId || !cardPointageMatchesAmount(remote.amount, pointage) ||
        !isPaymentLinkId(linkId) || !pointage.metadata.linkRef ||
        linkRefFromDescription(remote.description) !== pointage.metadata.linkRef) return mismatched
    try {
      const link = await mollie.paymentLinks.get(linkId)
      if (link.id !== linkId || !(await link.getPayments().find((item) => item.id === mollieId))) return mismatched
      return readRemoteCardLink(mollie, linkId, undefined, pointage)
    } catch {
      return mismatched
    }
  }
  if (remote.id !== mollieId || (pointage && (
    !cardPointageMatchesAmount(remote.amount, pointage) ||
    (remote.method != null && remote.method !== "creditcard") ||
    metadata.userId !== pointage.userId ||
    metadata.type !== "echeance_carte" ||
    readOpenCardTarget(JSON.stringify(metadata))?.echeanceId !== pointage.echeanceId ||
    ["sepaSubscriptionId", "avenantFeeId", "attestationId"].some(
      (key) => (metadata[key] || "") !== (pointage.metadata[key] || "")
    )
  ))) return mismatched
  if (remote.status === "paid") return { kind: "paid" }
  if (mollieCardLinkIsClosed(remote.status)) return { kind: "closed" }
  if (!molliePaymentIsOpen(remote.status)) {
    return {
      kind: "blocked",
      message: "Le paiement en cours est dans un état inattendu. Aucun lien carte n'a été créé.",
    }
  }

  const isCard =
    String(remote.method || "") === "creditcard" ||
    metadata.paiementCarteRelance === "true" ||
    metadata.type === "echeance_carte" ||
    metadata.type === "regularisation" ||
    metadata.type === "decennale_premier_trimestre"
  if (!isCard) return { kind: "debit-open" }
  if (pointage && remote.status !== "open") {
    return { kind: "blocked", cardProcessing: true, message: "Le paiement carte est encore en cours de traitement. Aucune relance n'a été envoyée." }
  }

  const checkoutUrl = remote._links?.checkout?.href || (storedCheckoutUrl?.startsWith("https://") ? storedCheckoutUrl : "")
  if (!checkoutUrl.startsWith("https://")) {
    return {
      kind: "blocked",
      message: "Le lien carte est encore ouvert, mais Mollie n'a pas renvoyé son adresse.",
    }
  }
  return { kind: "card-open", checkoutUrl }
}

export async function readRemotePaymentLock(mollie: MollieClient, paymentId: string): Promise<RemotePaymentLock> {
  return readRemoteCardLink(mollie, paymentId)
}

/** Ferme un lien ou un paiement encore ouvert. */
export async function retireRemoteCardLink(mollie: MollieClient, mollieId: string): Promise<void> {
  if (isPaymentLinkId(mollieId)) {
    await mollie.paymentLinks.update(mollieId, { archived: true })
    return
  }
  await mollie.payments.cancel(mollieId)
}

/**
 * Le webhook Mollie porte l'identifiant du paiement carte (`tr_`), pas celui du lien (`pl_`).
 * La référence en tête de description retrouve la fiche enregistrée, avec l'IBAN et l'échéance.
 */
export async function findStoredCardLinkForPayment(
  mollie: MollieClient,
  payment: { id: string; description?: string | null; amount?: { value: string; currency: string } }
): Promise<{ molliePaymentId: string; metadata: Record<string, string> } | null> {
  const linkRef = linkRefFromDescription(payment.description)
  if (!linkRef) return null
  const since = new Date(Date.now() - CARD_LINK_LOOKUP_MS)
  const [settled, pending] = await Promise.all([
    prisma.payment.findUnique({
      where: { molliePaymentId: payment.id },
      select: { molliePaymentId: true, metadata: true },
    }),
    prisma.payment.findFirst({
      where: {
        molliePaymentId: { startsWith: "pl_" },
        metadata: { contains: `"linkRef":"${linkRef}"` },
        createdAt: { gte: since },
      },
      orderBy: { createdAt: "desc" },
      select: { molliePaymentId: true, metadata: true },
    }),
  ])
  for (const row of [pending, settled]) {
    if (!row) continue
    const metadata = stringRecordFromMetadata(row.metadata)
    if (metadata.linkRef !== linkRef) continue
    const linkId = metadata.paymentLinkId || row.molliePaymentId
    if (!isPaymentLinkId(linkId)) continue
    const link = await mollie.paymentLinks.get(linkId)
    if (link.id !== linkId || payment.amount?.currency !== "EUR" ||
        link.amount?.currency !== "EUR" || link.amount.value !== payment.amount.value) continue
    const match = await link.getPayments().find((item) => item.id === payment.id)
    if (!match) {
      // Ne pas acquitter le webhook avant de pouvoir rattacher l'encaissement.
      throw new Error("Transaction Mollie pas encore rattachée au lien")
    }
    return { molliePaymentId: linkId, metadata }
  }

  return null
}

/**
 * Le paiement carte `tr_` remplace le lien `pl_`.
 * Si les deux lignes existent déjà, le lien est retiré : l'échéance ne reste qu'une fois.
 */
export async function settleStoredCardLink(params: {
  cardLinkId: string
  paymentId: string
  amount: number
  metadata: Record<string, string>
}): Promise<"moved" | "removed" | "missing"> {
  if (!isPaymentLinkId(params.cardLinkId) || params.cardLinkId === params.paymentId) return "missing"
  const metadata = JSON.stringify({
    ...params.metadata,
    paymentLinkId: params.cardLinkId,
    effectsApplied: "true",
  })
  const existingPayment = await prisma.payment.findUnique({
    where: { molliePaymentId: params.paymentId },
    select: { id: true },
  })
  if (existingPayment) {
    await prisma.payment.deleteMany({ where: { molliePaymentId: params.cardLinkId } })
    return "removed"
  }

  try {
    const moved = await prisma.payment.updateMany({
      where: { molliePaymentId: params.cardLinkId },
      data: {
        molliePaymentId: params.paymentId,
        amount: params.amount,
        status: "paid",
        paidAt: new Date(),
        metadata,
      },
    })
    if (moved.count === 1) return "moved"
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      await prisma.payment.deleteMany({ where: { molliePaymentId: params.cardLinkId } })
      return "removed"
    }
    throw error
  }
  return "missing"
}

/** Décide si le cron SEPA doit attendre, encaisser ou relâcher un paiement déjà lancé. */
export async function readPendingChargeLock(
  mollie: MollieClient,
  paymentId: string,
): Promise<{ kind: PendingChargeLock; payment?: RemoteSepaPayment }> {
  if (isPaymentLinkId(paymentId)) {
    const remote = await readRemoteCardLink(mollie, paymentId)
    const linkState =
      remote.kind === "paid"
        ? "paid"
        : remote.kind === "closed"
          ? "closed"
          : remote.kind === "card-open"
            ? "open"
            : "unreadable"
    return { kind: decidePendingChargeLock({ kind: "payment-link", linkState }) }
  }

  try {
    const payment = await mollie.payments.get(paymentId)
    if (payment.id !== paymentId) return { kind: "skip" }
    return { kind: decidePendingChargeLock({ kind: "payment", paymentStatus: payment.status }), payment }
  } catch {
    return { kind: "skip" }
  }
}

/** Enregistre localement un lien carte Mollie déjà ouvert, pour l'afficher sur la fiche. */
export async function rememberOpenCardPayment(params: {
  userId: string
  molliePaymentId: string
  amount: number
  metadata: Record<string, string>
  checkoutUrl: string
}): Promise<void> {
  const metadata = JSON.stringify({ ...params.metadata, checkoutUrl: params.checkoutUrl })
  const existing = await prisma.payment.findUnique({
    where: { molliePaymentId: params.molliePaymentId },
    select: { id: true, status: true },
  })
  if (!existing) {
    await prisma.payment.create({
      data: {
        userId: params.userId,
        molliePaymentId: params.molliePaymentId,
        amount: params.amount,
        status: "pending",
        metadata,
      },
    })
    return
  }
  if (existing.status !== "pending") return
  await prisma.payment.update({
    where: { id: existing.id },
    data: { metadata },
  })
}
