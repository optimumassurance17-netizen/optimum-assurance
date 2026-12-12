import { randomBytes, randomUUID } from "node:crypto"
import { createMollieClient, PaymentMethod, type MollieClient, type Payment } from "@mollie/api-client"
import { sendEmail } from "@/lib/email"
import { MANUAL_PAYMENT_TYPE, manualMethods, manualPaymentExpiryDay, type ManualPaymentAction } from "@/lib/manual-payment-input"
import { getMolliePublicBaseUrl } from "@/lib/mollie-public-base-url"
import { prisma } from "@/lib/prisma"
import type { ManualPaymentRequest, ManualPaymentEmail, Prisma } from "@/lib/prisma-client"

const description = (id: string) => `OA-REGLEMENT/${id}`
const trId = /^tr_[A-Za-z0-9]+$/
const plId = /^pl_[A-Za-z0-9]+$/
const openStates = new Set(["open", "pending", "authorized"])
const closedStates = new Set(["failed", "expired", "canceled"])
const options = { timeout: 25_000, maxWait: 5_000 }

export class ManualPaymentError extends Error {
  constructor(readonly status: number, message: string) {
    super(message)
  }
}

export function manualMollie() {
  const apiKey = process.env.MOLLIE_API_KEY
  if (!apiKey) throw new ManualPaymentError(503, "Mollie n’est pas configuré.")
  return createMollieClient({ apiKey })
}

const amountFor = (cents: number) => ({ currency: "EUR", value: (cents / 100).toFixed(2) })
const wrongProof = () => new ManualPaymentError(503, "Mollie n’a pas confirmé le rattachement, le montant ou l’état de cette demande.")

export async function activeManualMethods(mollie: MollieClient, cents?: number) {
  const enabled = await mollie.methods.list(cents === undefined ? {} : { amount: amountFor(cents) })
  return manualMethods.filter((id) => enabled.some((method) => String(method.id) === id))
}

function linkMatches(link: {
  id: string; description: string; amount?: { currency: string; value: string } | null;
  reusable?: boolean; expiresAt?: string | null;
}, row: ManualPaymentRequest) {
  return plId.test(link.id) && (!row.mollieLinkId || link.id === row.mollieLinkId) &&
    link.description === description(row.id) && link.reusable !== true &&
    Date.parse(link.expiresAt ?? "") === +row.expiresAt && moneyMatches(link.amount, row.amountCents)
}

function moneyMatches(amount: { currency: string; value: string } | undefined | null, cents: number) {
  return amount?.currency === "EUR" && amount.value === amountFor(cents).value
}

function checkout(link: { getPaymentUrl(): string }) {
  const url = new URL(link.getPaymentUrl())
  if (url.protocol !== "https:" || url.username || url.password) throw wrongProof()
  return url.href
}

function paymentState(row: ManualPaymentRequest, now = new Date()) {
  if (row.status === "paid" || row.processing) return row.status
  if (row.archivedAt && row.archivedAt < row.expiresAt) return "canceled"
  if (row.expiresAt <= now) return "expired"
  return row.status
}

function canShare(row: ManualPaymentRequest) {
  return Boolean(row.checkoutUrl && !row.processing && !row.archivedAt && row.expiresAt > new Date() &&
    (row.status === "pending" || row.status === "failed"))
}

export function manualPaymentHistoryRow(row: ManualPaymentRequest & { emails: ManualPaymentEmail[]; replacement: { id: string } | null }) {
  const status = paymentState(row)
  return {
    id: row.id, amountCents: row.amountCents, reason: row.reason, email: row.email,
    methods: row.methods, expiresOn: manualPaymentExpiryDay(row.expiresAt), createdAt: row.createdAt, status,
    molliePaymentId: row.molliePaymentId, paidAt: row.paidAt, processing: row.processing, canShare: canShare(row),
    canCancel: status !== "paid" && status !== "expired" && !row.archivedAt,
    canReplace: status !== "paid" && !row.processing && !row.replacement,
    emails: row.emails.map(({ id, kind, email, status, createdAt, sentAt }) => ({ id, kind, email, status, createdAt, sentAt })),
  }
}

async function lock(tx: Prisma.TransactionClient, id: string) {
  await tx.$queryRaw`SELECT 1::integer FROM pg_advisory_xact_lock(915221, hashtext(${id}))`
}

async function scoped(tx: Prisma.TransactionClient, userId: string, id: string) {
  await lock(tx, id)
  const row = await tx.manualPaymentRequest.findFirst({ where: { userId, id } })
  if (!row) throw new ManualPaymentError(404, "Demande introuvable sur cette fiche.")
  return row
}

async function audit(tx: Prisma.TransactionClient, actor: string, action: string, row: ManualPaymentRequest, details = {}) {
  await tx.adminActivityLog.create({
    data: {
      adminEmail: actor, action: `manual_payment_${action}`, targetType: "user", targetId: row.userId,
      details: JSON.stringify({ requestId: row.id, ...details }),
    },
  })
}

/** Relecture authentifiée Mollie. La liste du lien prouve l'appartenance du paiement à la demande. */
async function sync(tx: Prisma.TransactionClient, mollie: MollieClient, row: ManualPaymentRequest, archive = false) {
  if (!row.mollieLinkId) {
    if (!archive || row.archivedAt) return row
    // Aucun lien n'a été communiqué et les opérations sur cette demande sont verrouillées.
    return tx.manualPaymentRequest.update({ where: { id: row.id }, data: { archivedAt: new Date(), status: "canceled" } })
  }

  let link = await mollie.paymentLinks.get(row.mollieLinkId)
  if (!linkMatches(link, row)) throw wrongProof()
  if (archive && !link.archived && !link.paidAt && row.expiresAt > new Date()) {
    await mollie.paymentLinks.update(row.mollieLinkId, { archived: true })
    link = await mollie.paymentLinks.get(row.mollieLinkId)
    if (!linkMatches(link, row) || (!link.archived && !link.paidAt)) throw wrongProof()
  }

  let paid: Payment | undefined
  let active: Payment | undefined
  let latest: Payment | undefined
  for await (const child of link.getPayments()) {
    if (!trId.test(child.id) || !moneyMatches(child.amount, row.amountCents)) throw wrongProof()
    if (!latest || Date.parse(child.createdAt) > Date.parse(latest.createdAt)) latest = child
    if (child.status === "paid") {
      if (paid && paid.id !== child.id) throw wrongProof()
      paid = child
    } else if (openStates.has(child.status)) {
      active = child
    } else if (!closedStates.has(child.status)) {
      throw wrongProof()
    }
  }
  if (paid) {
    if (!row.methods.includes(String(paid.method))) throw wrongProof()
    const paidAt = new Date(paid.paidAt ?? "")
    if (!Number.isFinite(+paidAt) || (row.status === "paid" && row.molliePaymentId !== paid.id)) throw wrongProof()
    if (row.status === "paid") return row
    // Une seule ligne du journal, index unique sur la transaction Mollie. Aucun effet de souscription.
    await tx.payment.create({
      data: {
        userId: row.userId, molliePaymentId: paid.id, amount: row.amountCents / 100, status: "paid", paidAt,
        metadata: JSON.stringify({
          type: MANUAL_PAYMENT_TYPE, requestId: row.id, label: row.reason, method: paid.method,
          paymentLinkId: link.id, effectsApplied: "true", molliePointageVerifieAt: new Date().toISOString(),
        }),
      },
    })
    return tx.manualPaymentRequest.update({
      where: { id: row.id }, data: { status: "paid", molliePaymentId: paid.id, paidAt, processing: false },
    })
  }
  // Ne jamais réouvrir un règlement déjà acquis, ni ignorer un lien payé dont l'enfant n'est pas encore visible.
  if (link.paidAt || row.status === "paid") throw wrongProof()
  const archivedAt = link.archived ? row.archivedAt ?? new Date() : null
  const status = active ? "pending" : archivedAt ? "canceled" : row.expiresAt <= new Date() ? "expired"
    : latest?.status === "failed" ? "failed" : "pending"
  return tx.manualPaymentRequest.update({
    where: { id: row.id },
    data: { status, archivedAt, processing: Boolean(active), molliePaymentId: active?.id ?? latest?.id ?? row.molliePaymentId },
  })
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!)
}

async function emailRequest(
  tx: Prisma.TransactionClient, row: ManualPaymentRequest, actor: string, kind: "initial" | "reminder",
  submissionKey: string, email: string,
) {
  const key = { requestId: row.id, submissionKey }
  const prior = await tx.manualPaymentEmail.findUnique({ where: { requestId_submissionKey: key } })
  if (prior) {
    if (prior.email !== email) throw new ManualPaymentError(409, "Cette opération d’envoi a déjà été utilisée avec une autre adresse.")
    return prior.status === "sent"
  }
  if (!row.checkoutUrl) throw new ManualPaymentError(409, "Le lien doit d’abord être généré.")
  const label = `${(row.amountCents / 100).toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`
  const greeting = `Bonjour ${row.recipientName},`
  const intro = "Nous vous invitons à procéder au règlement suivant :"
  const paymentText = "Vous pouvez effectuer votre règlement directement via notre plateforme de paiement sécurisée en cliquant sur le bouton ci-dessous."
  const button = "PROCÉDER AU PAIEMENT"
  const subject = "Optimum Assurance – Demande de règlement"
  const sent = await sendEmail({
    to: email, subject, idempotencyKey: `oa-manual-${row.id}-${submissionKey}`,
    text: `${greeting}\n\n${intro}\n\nMontant : ${label}\nMotif : ${row.reason}\n\n${paymentText}\n\n${button} : ${row.checkoutUrl}\n\nCordialement,\nLe service gestion\nOptimum Assurance`,
    html: `<p>${escapeHtml(greeting)}</p><p>${intro}</p><p>Montant : ${escapeHtml(label)}<br>Motif : ${escapeHtml(row.reason)}</p><p>${paymentText}</p><p><a style="background:#1d4ed8;color:#fff;padding:12px 16px;display:inline-block;border-radius:6px" href="${escapeHtml(row.checkoutUrl)}">${button}</a></p><p>Cordialement,<br>Le service gestion<br>Optimum Assurance</p>`,
  }).catch(() => false)
  await tx.manualPaymentEmail.create({
    data: { ...key, id: randomUUID(), kind, email, status: sent ? "sent" : "failed", sentAt: sent ? new Date() : null },
  })
  if (row.email !== email) await tx.manualPaymentRequest.update({ where: { id: row.id }, data: { email } })
  await audit(tx, actor, kind === "initial" ? "email" : "reminder", row, { email, sent })
  return sent
}

export async function createManualPayment(
  mollie: MollieClient, userId: string, actor: string, input: Extract<ManualPaymentAction, { action: "create" }>,
) {
  const reserved = await prisma.$transaction(async (tx) => {
    await lock(tx, `${userId}:${input.submissionKey}`)
    const prior = await tx.manualPaymentRequest.findUnique({
      where: { userId_submissionKey: { userId, submissionKey: input.submissionKey } },
    })
    if (prior) {
      if (prior.amountCents !== input.amount || prior.reason !== input.reason || prior.originalEmail !== input.email ||
          +prior.expiresAt !== +input.expiresOn || prior.replacesId !== (input.replacesId ?? null) ||
          prior.methods.join(",") !== input.methods.join(",")) {
        throw new ManualPaymentError(409, "Cette opération concerne déjà une autre demande.")
      }
      return { id: prior.id }
    }
    if (input.expiresOn <= new Date()) throw new ManualPaymentError(400, "La date d’expiration doit être aujourd’hui ou ultérieure.")
    const client = await tx.user.findUnique({ where: { id: userId }, select: { raisonSociale: true, email: true } })
    if (!client) throw new ManualPaymentError(404, "Client introuvable.")
    const enabled = await activeManualMethods(mollie, input.amount)
    if (input.methods.some((method) => !enabled.includes(method))) {
      throw new ManualPaymentError(422, "Un moyen sélectionné n’est pas disponible chez Mollie pour ce montant.")
    }

    if (input.replacesId) {
      const old = await scoped(tx, userId, input.replacesId)
      const replacement = await tx.manualPaymentRequest.findUnique({ where: { replacesId: old.id }, select: { id: true } })
      if (replacement) throw new ManualPaymentError(409, "Cette demande a déjà un remplacement.")
      const closed = await sync(tx, mollie, old, true)
      await audit(tx, actor, "replacement_check", old, { status: paymentState(closed), processing: closed.processing })
      if (closed.status === "paid" || closed.processing || (!closed.archivedAt && closed.expiresAt > new Date())) {
        return { blocked: true }
      }
    }
    const row = await tx.manualPaymentRequest.create({
      data: {
        id: randomUUID(), userId, submissionKey: input.submissionKey, replacesId: input.replacesId,
        amountCents: input.amount, reason: input.reason, recipientName: client.raisonSociale?.trim() || client.email,
        originalEmail: input.email, email: input.email, methods: input.methods, expiresAt: input.expiresOn,
        webhookKey: randomBytes(32).toString("base64url"),
      },
    })
    await audit(tx, actor, input.replacesId ? "replaced" : "created", row, { replacesId: input.replacesId, amountCents: row.amountCents })
    return { id: row.id }
  }, options)
  if (!reserved.id) throw new ManualPaymentError(409, "L’ancienne demande est payée ou une transaction est en cours chez Mollie. Aucun remplacement n’a été envoyé.")

  // La réservation survit à un échec réseau. Aucune URL n'est communiquée avant que le lien soit enregistré.
  const prepared = await prisma.$transaction(async (tx) => {
    const row = await scoped(tx, userId, reserved.id)
    if (row.archivedAt || row.expiresAt <= new Date()) throw new ManualPaymentError(409, "Cette demande est fermée.")
    if (row.checkoutUrl) return row
    const base = new URL(getMolliePublicBaseUrl())
    if (base.protocol !== "https:") throw new ManualPaymentError(503, "Une URL publique HTTPS est nécessaire au webhook Mollie.")
    const link = await mollie.paymentLinks.create({
      description: description(row.id), amount: amountFor(row.amountCents),
      allowedMethods: row.methods.map((method) => method === "creditcard" ? PaymentMethod.creditcard : PaymentMethod.paybybank),
      expiresAt: row.expiresAt.toISOString(), reusable: false,
      webhookUrl: new URL(`/api/mollie/demandes-paiement/${row.webhookKey}`, base).href,
      idempotencyKey: `oa-manual-link-${row.id}`,
    })
    if (!linkMatches(link, row)) throw wrongProof()
    const current = await tx.manualPaymentRequest.update({
      where: { id: row.id }, data: { mollieLinkId: link.id, checkoutUrl: checkout(link) },
    })
    await audit(tx, actor, "link_created", current)
    return current
  }, options)

  return prisma.$transaction(async (tx) => {
    const row = await scoped(tx, userId, prepared.id)
    const current = await sync(tx, mollie, row)
    const prior = await tx.manualPaymentEmail.findUnique({
      where: { requestId_submissionKey: { requestId: row.id, submissionKey: "initial" } },
    })
    if (!canShare(current)) return {
      id: row.id, emailSent: prior?.status === "sent", status: paymentState(current),
    }
    const emailSent = await emailRequest(tx, current, actor, "initial", "initial", current.originalEmail)
    return { id: row.id, checkoutUrl: current.checkoutUrl, emailSent, status: paymentState(current) }
  }, options)
}

export async function runManualPaymentAction(
  mollie: MollieClient, userId: string, actor: string, input: Exclude<ManualPaymentAction, { action: "create" }>,
) {
  const result = await prisma.$transaction(async (tx) => {
    const row = await scoped(tx, userId, input.requestId)
    if (input.action === "resend") {
      const prior = await tx.manualPaymentEmail.findUnique({
        where: { requestId_submissionKey: { requestId: row.id, submissionKey: input.submissionKey } },
      })
      if (prior) {
        if (input.email && prior.email !== input.email) throw new ManualPaymentError(409, "Opération déjà utilisée pour une autre adresse.")
        return { emailSent: prior.status === "sent", status: paymentState(row) }
      }
    }
    if (input.action === "verify" && !row.mollieLinkId) {
      throw new ManualPaymentError(409, "Cette demande n’a pas encore de lien Mollie à vérifier.")
    }
    const current = await sync(tx, mollie, row, input.action === "cancel")
    const status = paymentState(current)
    if (input.action === "cancel" || input.action === "verify") {
      await audit(tx, actor, input.action, current, { status, processing: current.processing })
      return { status, processing: current.processing }
    }
    if (!canShare(current)) return { blocked: true }
    if (input.action === "copy") {
      await audit(tx, actor, "copied", current)
      return { checkoutUrl: current.checkoutUrl, status }
    }
    const emailSent = await emailRequest(tx, current, actor, "reminder", input.submissionKey, input.email ?? current.email)
    return { emailSent, status }
  }, options)
  if ("blocked" in result) throw new ManualPaymentError(409, "Ce lien n’est plus disponible ou une transaction est en cours chez Mollie.")
  if (input.action === "cancel" && (result.status === "paid" || ("processing" in result && result.processing))) {
    throw new ManualPaymentError(409, result.status === "paid" ? "Ce règlement est déjà encaissé." :
      "Le lien est fermé aux nouveaux paiements, mais une transaction est encore en cours chez Mollie.")
  }
  return result
}

/** Le secret ne circule que dans l'URL de webhook fournie à Mollie ; le corps reçu n'est jamais une preuve. */
export async function syncManualPaymentWebhook(key: string) {
  const row = await prisma.manualPaymentRequest.findUnique({ where: { webhookKey: key }, select: { id: true, userId: true } })
  if (!row) return false
  const mollie = manualMollie()
  await prisma.$transaction(async (tx) => {
    const current = await scoped(tx, row.userId, row.id)
    if (!current.mollieLinkId) throw wrongProof()
    await sync(tx, mollie, current)
  }, options)
  return true
}
