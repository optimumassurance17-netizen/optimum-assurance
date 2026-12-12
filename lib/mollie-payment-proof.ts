import type { MollieClient, Payment } from "@mollie/api-client"
import { interpretPaymentLink, isPaymentLinkId, linkRefFromDescription } from "@/lib/card-link-lifetime"
import { prisma } from "@/lib/prisma"

const TRANSACTION_ID = /^tr_[A-Za-z0-9]+$/
const PAYMENT_TYPES = new Set([
  "decennale_premier_trimestre",
  "devis_do",
  "echeance_carte",
  "demande_paiement_manuelle",
  "insurance_contract",
  "regularisation",
  "sepa_trimestre",
])
const MOLLIE_STATUSES = new Set(["open", "pending", "authorized", "paid", "canceled", "expired", "failed"])
const localSelect = { userId: true, molliePaymentId: true, metadata: true } as const

type Viewer = { id: string; email?: string | null }
type LocalPayment = { userId: string; molliePaymentId: string; metadata: string | null }

export type VerifiedMolliePayment = {
  id: string
  status: string
  amount: number
  metadata: { type?: string }
  /** Transaction `tr_` vérifiée pour un lien `pl_` payé. */
  paymentId?: string
}

type PaymentProof =
  | { kind: "not-found" | "unavailable" }
  | {
      kind: "verified"
      payment: VerifiedMolliePayment
      paidAt?: Date
      /** Les paiements métier sont enregistrés par le webhook, avec leurs effets. */
      canRecord: boolean
    }

export function isMolliePaymentReference(id: string): boolean {
  return id.length <= 128 && (TRANSACTION_ID.test(id) || isPaymentLinkId(id))
}

function metadata(value: unknown): Record<string, unknown> {
  if (typeof value === "string") {
    try {
      value = JSON.parse(value)
    } catch {
      return {}
    }
  }
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function publicMetadata(type: unknown): VerifiedMolliePayment["metadata"] {
  return typeof type === "string" && PAYMENT_TYPES.has(type) ? { type } : {}
}

function amountInCents(amount?: { currency: string; value: string } | null): number | undefined {
  if (amount?.currency !== "EUR" || typeof amount.value !== "string" || !/^\d+\.\d{2}$/.test(amount.value)) return
  const cents = Number(amount.value.replace(".", ""))
  if (Number.isSafeInteger(cents) && cents > 0) return cents
}

function paidDate(value?: string): Date | undefined {
  const time = value ? Date.parse(value) : NaN
  return Number.isFinite(time) ? new Date(time) : undefined
}

function emailMatches(value: unknown, email?: string | null): boolean {
  const expected = email?.trim().toLowerCase()
  return Boolean(expected && typeof value === "string" && value.trim().toLowerCase() === expected)
}

function matchesRemoteOwner(claim: unknown, userId: string): boolean {
  return claim == null || claim === "" || claim === userId
}

function upstreamError(error: unknown): PaymentProof {
  return typeof error === "object" && error !== null && "statusCode" in error && error.statusCode === 404
    ? { kind: "not-found" }
    : { kind: "unavailable" }
}

async function provePaymentLink(mollie: MollieClient, id: string, viewer: Viewer): Promise<PaymentProof> {
  const local = await prisma.payment.findUnique({ where: { molliePaymentId: id }, select: localSelect })
  if (local && local.userId !== viewer.id) return { kind: "not-found" }

  // Le webhook peut avoir remplacé `pl_` par `tr_`. La ligne et la liste Mollie doivent concorder.
  const settled = local ? [] : (await prisma.payment.findMany({
    where: { userId: viewer.id, molliePaymentId: { startsWith: "tr_" }, metadata: { contains: id } },
    select: localSelect,
  })).filter((row) => metadata(row.metadata).paymentLinkId === id)
  if (!local && settled.length === 0) return { kind: "not-found" }

  try {
    const link = await mollie.paymentLinks.get(id)
    const cents = amountInCents(link.amount)
    if (link.id !== id || cents === undefined) return { kind: "unavailable" }
    const settledById = new Map(settled.map((row) => [row.molliePaymentId, row]))
    const paid = await link.getPayments().find((child) =>
      child.status === "paid" && TRANSACTION_ID.test(child.id) && amountInCents(child.amount) === cents &&
      matchesRemoteOwner(metadata(child.metadata).userId, viewer.id) &&
      (Boolean(local) || settledById.has(child.id))
    )
    const owner = local || (paid && settledById.get(paid.id))
    if (!owner) return { kind: "not-found" }

    // Un paidAt sans transaction visible indique une synchronisation en cours, pas une preuve exploitable.
    const closed = interpretPaymentLink({ archived: link.archived, expiresAt: link.expiresAt }).kind === "closed"
    const status = paid ? "paid" : link.paidAt ? "pending" : closed ? "expired" : "open"

    return {
      kind: "verified",
      canRecord: false,
      payment: {
        id,
        status,
        amount: cents / 100,
        metadata: publicMetadata(metadata(owner.metadata).type),
        ...(paid && { paymentId: paid.id }),
      },
    }
  } catch (error) {
    return upstreamError(error)
  }
}

async function proveCardChild(
  mollie: MollieClient, remote: Payment, local: LocalPayment | null, viewer: Viewer
): Promise<{ linked: boolean; metadata: VerifiedMolliePayment["metadata"] }> {
  const movedFrom = metadata(local?.metadata).paymentLinkId
  const ref = linkRefFromDescription(remote.description)
  const candidates = ref ? (await prisma.payment.findMany({
    where: {
      userId: viewer.id,
      molliePaymentId: { startsWith: "pl_" },
      metadata: { contains: ref },
    },
    select: localSelect,
  })).filter((row) => metadata(row.metadata).linkRef === ref) : []

  if (local && typeof movedFrom === "string" && isPaymentLinkId(movedFrom)) {
    const original = await prisma.payment.findUnique({ where: { molliePaymentId: movedFrom }, select: localSelect })
    // L'ancienne API cliente pouvait modifier les métadonnées des lignes `tr_`.
    // Une ligne de lien appartenant à un autre compte prévaut toujours sur cette indication.
    if (!original) candidates.push({ ...local, molliePaymentId: movedFrom })
    else if (original.userId === viewer.id && !candidates.some((row) => row.molliePaymentId === movedFrom)) {
      candidates.push(original)
    }
  }

  const cents = amountInCents(remote.amount)
  if (cents === undefined) return { linked: false, metadata: {} }
  for (const candidate of candidates) {
    const link = await mollie.paymentLinks.get(candidate.molliePaymentId)
    if (link.id === candidate.molliePaymentId && amountInCents(link.amount) === cents &&
        await link.getPayments().find((child) => child.id === remote.id)) {
      return { linked: true, metadata: publicMetadata(metadata(candidate.metadata).type) }
    }
  }
  return { linked: false, metadata: {} }
}

/**
 * Vérifie à la fois l’identité du client et l'état Mollie. Aucun statut local, email
 * fourni seul ou paramètre de retour de caisse ne suffit à confirmer un paiement.
 */
export async function proveMolliePayment(
  mollie: MollieClient, id: string, viewer: Viewer
): Promise<PaymentProof> {
  if (!isMolliePaymentReference(id)) return { kind: "not-found" }
  if (isPaymentLinkId(id)) return provePaymentLink(mollie, id, viewer)

  const [local, lifecycle] = await Promise.all([
    prisma.payment.findUnique({ where: { molliePaymentId: id }, select: localSelect }),
    prisma.contractLifecyclePayment.findUnique({
      where: { molliePaymentId: id },
      select: { contract: { select: { userId: true } } },
    }),
  ])
  if ((local && local.userId !== viewer.id) || (lifecycle && lifecycle.contract.userId !== viewer.id)) {
    return { kind: "not-found" }
  }

  let remote: Payment
  try {
    remote = await mollie.payments.get(id)
  } catch (error) {
    return upstreamError(error)
  }
  if (remote.id !== id) return { kind: "unavailable" }
  const remoteMetadata = metadata(remote.metadata)
  if (!matchesRemoteOwner(remoteMetadata.userId, viewer.id)) return { kind: "not-found" }

  const providerOwner = remoteMetadata.userId === viewer.id
  const legacyOwner = Boolean(local) && emailMatches(remoteMetadata.email, viewer.email)
  let safeMetadata = publicMetadata(lifecycle ? "insurance_contract" : remoteMetadata.type)
  if (!lifecycle && !providerOwner && !legacyOwner) {
    try {
      const card = await proveCardChild(mollie, remote, local, viewer)
      if (!card.linked) return { kind: "not-found" }
      safeMetadata = card.metadata
    } catch (error) {
      return upstreamError(error)
    }
  }

  const cents = amountInCents(remote.amount)
  if (!MOLLIE_STATUSES.has(remote.status) || cents === undefined) return { kind: "unavailable" }
  return {
    kind: "verified",
    payment: { id, status: remote.status, amount: cents / 100, metadata: safeMetadata },
    paidAt: paidDate(remote.paidAt),
    canRecord: providerOwner && !lifecycle && !safeMetadata.type && !publicMetadata(metadata(local?.metadata).type).type &&
      remote.method !== "directdebit",
  }
}
