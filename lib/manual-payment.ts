import { randomBytes, randomUUID } from "node:crypto"
import { createMollieClient, MollieApiError, PaymentMethod, type MollieClient, type Payment } from "@mollie/api-client"
import { sendEmail } from "@/lib/email"
import { MANUAL_PAYMENT_TYPE, manualMethods, manualPaymentExpiryDay, type ManualPaymentAction, type ManualPaymentPreparation } from "@/lib/manual-payment-input"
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
  constructor(readonly status: number, message: string, readonly requestId?: string) {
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

export function manualPaymentHistoryRow(
  row: ManualPaymentRequest & { emails: ManualPaymentEmail[]; replacement: { id: string } | null },
) {
  const status = paymentState(row)
  const share = canShare(row) && !row.replacement
  const emailRecorded = row.emails.length > 0
  const preparation: ManualPaymentPreparation = !row.mollieLinkId ? row.mollieLinkCreationAllowed ? "reserved" : "unconfirmed"
    : share && !emailRecorded ? "email" : "ready"
  return {
    id: row.id, amountCents: row.amountCents, reason: row.reason, email: row.email,
    methods: row.methods, expiresOn: manualPaymentExpiryDay(row.expiresAt), createdAt: row.createdAt, status,
    molliePaymentId: row.molliePaymentId, paidAt: row.paidAt, processing: row.processing, canShare: share,
    preparation, replacesId: row.replacesId, canVerify: Boolean(row.mollieLinkId), canResend: share && emailRecorded,
    canResume: preparation === "unconfirmed" || preparation === "email" ||
      (preparation === "reserved" && !row.archivedAt && status !== "expired"),
    canCancel: Boolean(row.mollieLinkId) && status !== "paid" && status !== "expired" && !row.archivedAt,
    canReplace: Boolean(row.mollieLinkId) && status !== "paid" && !row.processing && !row.replacement,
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

function findReplacement(tx: Prisma.TransactionClient, id: string) {
  return tx.manualPaymentRequest.findUnique({ where: { replacesId: id }, select: { id: true } })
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
  if (!row.mollieLinkId) return row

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

async function deliverEmail(row: ManualPaymentRequest, submissionKey: string, email: string) {
  if (!row.checkoutUrl) throw new ManualPaymentError(409, "Le lien doit d’abord être généré.")
  const label = `${(row.amountCents / 100).toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`
  const greeting = `Bonjour ${row.recipientName},`
  const intro = "Nous vous invitons à procéder au règlement suivant :"
  const paymentText = "Vous pouvez effectuer votre règlement directement via notre plateforme de paiement sécurisée en cliquant sur le bouton ci-dessous."
  const button = "PROCÉDER AU PAIEMENT"
  const subject = "Optimum Assurance – Demande de règlement"
  return sendEmail({
    to: email, subject, idempotencyKey: `oa-manual-${row.id}-${submissionKey}`,
    text: `${greeting}\n\n${intro}\n\nMontant : ${label}\nMotif : ${row.reason}\n\n${paymentText}\n\n${button} : ${row.checkoutUrl}\n\nCordialement,\nLe service gestion\nOptimum Assurance`,
    html: `<p>${escapeHtml(greeting)}</p><p>${intro}</p><p>Montant : ${escapeHtml(label)}<br>Motif : ${escapeHtml(row.reason)}</p><p>${paymentText}</p><p><a style="background:#1d4ed8;color:#fff;padding:12px 16px;display:inline-block;border-radius:6px" href="${escapeHtml(row.checkoutUrl)}">${button}</a></p><p>Cordialement,<br>Le service gestion<br>Optimum Assurance</p>`,
  }).catch(() => false)
}

async function remind(tx: Prisma.TransactionClient, row: ManualPaymentRequest, actor: string, submissionKey: string, email: string) {
  const key = { requestId: row.id, submissionKey }
  const sent = await deliverEmail(row, submissionKey, email)
  await tx.manualPaymentEmail.create({
    data: { ...key, id: randomUUID(), kind: "reminder", email, status: sent ? "sent" : "failed", sentAt: sent ? new Date() : null },
  })
  if (row.email !== email) await tx.manualPaymentRequest.update({ where: { id: row.id }, data: { email } })
  await audit(tx, actor, "reminder", row, { email, sent })
  return sent
}

const initialEmailKey = (id: string) => ({ requestId_submissionKey: { requestId: id, submissionKey: "initial" } })
const replacementBlocked = () => new ManualPaymentError(409,
  "L’ancienne demande est payée, encore ouverte ou une transaction est en cours chez Mollie. Aucun remplacement n’a été envoyé.")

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
      if (!old.mollieLinkId) throw new ManualPaymentError(409, "Reprenez d’abord la préparation de l’ancienne demande.")
      const replacement = await findReplacement(tx, old.id)
      if (replacement) throw new ManualPaymentError(409, "Cette demande a déjà un remplacement. Retrouvez-le dans l’historique pour le reprendre.", replacement.id)
      // Aucun effet distant ici : il faut d'abord une réservation durable pour reprendre si
      // l'archivage ferme l'ancien lien mais que sa confirmation se perd.
      const current = await sync(tx, mollie, old)
      if (current.status === "paid" || current.processing) {
        await audit(tx, actor, "replacement_check", old, { status: paymentState(current), processing: current.processing })
        return { blocked: true }
      }
    }
    const row = await tx.manualPaymentRequest.create({
      data: {
        id: randomUUID(), userId, submissionKey: input.submissionKey, replacesId: input.replacesId,
        amountCents: input.amount, reason: input.reason, recipientName: client.raisonSociale?.trim() || client.email,
        originalEmail: input.email, email: input.email, methods: input.methods, expiresAt: input.expiresOn,
        webhookKey: randomBytes(32).toString("base64url"), mollieLinkCreationAllowed: true,
      },
    })
    await audit(tx, actor, input.replacesId ? "replaced" : "created", row, { replacesId: input.replacesId, amountCents: row.amountCents })
    return { id: row.id }
  }, options)
  if (!reserved.id) throw replacementBlocked()
  try {
    return await resumeManualPayment(mollie, userId, actor, reserved.id)
  } catch (error) {
    const failure = error instanceof ManualPaymentError ? error :
      new ManualPaymentError(503, "La préparation n’a pas pu être confirmée. Retrouvez la demande dans l’historique pour la reprendre.")
    throw new ManualPaymentError(failure.status, failure.message, reserved.id)
  }
}

type PaymentLink = ReturnType<MollieClient["paymentLinks"]["iterate"]> extends AsyncIterable<infer Link> ? Link : never
function recoveryMatches(link: PaymentLink, row: ManualPaymentRequest) {
  const webhook = link.webhookUrl && URL.canParse(link.webhookUrl) ? new URL(link.webhookUrl) : null
  return linkMatches(link, row) && webhook?.protocol === "https:" &&
    webhook.pathname === `/api/mollie/demandes-paiement/${row.webhookKey}` &&
    link.allowedMethods?.slice().sort().join(",") === row.methods.slice().sort().join(",")
}

async function recoverLink(mollie: MollieClient, row: ManualPaymentRequest) {
  // Mollie ne garde la clé qu'une heure, et seulement pour le même identifiant API.
  // https://docs.mollie.com/reference/api-idempotency
  // Une liste vide n'est PAS la preuve que le POST n'a rien créé (latence, ancien
  // profil, rotation…). Après un résultat ambigu, aucun autre POST, même à court
  // terme : la reprise recherche uniquement une preuve positive et unique du lien.
  let match: PaymentLink | undefined
  for await (const link of mollie.paymentLinks.iterate()) {
    if (link.description !== description(row.id)) continue
    if (!recoveryMatches(link, row) || (match && match.id !== link.id)) throw wrongProof()
    match = link
  }
  if (!match) throw new ManualPaymentError(409,
    "Aucun lien confirmé chez Mollie pour cette réservation. La reprise n’a créé aucun lien. Vérifiez le profil et l’historique Mollie avant de réessayer.")
  const link = await mollie.paymentLinks.get(match.id)
  if (link.id !== match.id || !recoveryMatches(link, row)) throw wrongProof()
  return link
}

async function storeLink(tx: Prisma.TransactionClient, actor: string, row: ManualPaymentRequest, link: PaymentLink, recovered = false) {
  if (!linkMatches(link, row)) throw wrongProof()
  const current = await tx.manualPaymentRequest.update({
    where: { id: row.id }, data: { mollieLinkId: link.id, checkoutUrl: checkout(link) },
  })
  await audit(tx, actor, recovered ? "link_recovered" : "link_created", current)
  return current
}

async function resumeManualPayment(mollie: MollieClient, userId: string, actor: string, id: string) {
  const prepared = await prisma.$transaction(async (tx) => {
    const row = await scoped(tx, userId, id)
    if (row.mollieLinkId) return { state: "linked" } as const
    if (!row.mollieLinkCreationAllowed) {
      const link = await recoverLink(mollie, row)
      const current = await storeLink(tx, actor, row, link, true)
      // Une ancienne version a pu annuler localement une réservation ambiguë.
      // Ne pas remettre en circulation le lien retrouvé dans ce cas.
      await sync(tx, mollie, current, Boolean(row.archivedAt))
      return { state: "linked" } as const
    }

    if (row.archivedAt || row.expiresAt <= new Date()) throw new ManualPaymentError(409, "Cette demande réservée est fermée.")
    const base = new URL(getMolliePublicBaseUrl())
    if (base.protocol !== "https:") throw new ManualPaymentError(503, "Une URL publique HTTPS est nécessaire au webhook Mollie.")
    if (row.replacesId) {
      const old = await scoped(tx, userId, row.replacesId)
      if (!old.mollieLinkId) return { state: "blocked" } as const
      const closed = await sync(tx, mollie, old, true)
      await audit(tx, actor, "replacement_check", old, { status: paymentState(closed), processing: closed.processing })
      if (closed.status === "paid" || closed.processing || (!closed.archivedAt && closed.expiresAt > new Date())) {
        return { state: "blocked" } as const
      }
    }
    // Consommer et committer l'autorisation AVANT le POST. Une coupure entre les
    // deux reste indécidable ; ne jamais déduire d'un rollback que Mollie n'a rien fait.
    await tx.manualPaymentRequest.update({ where: { id }, data: { mollieLinkCreationAllowed: false } })
    await audit(tx, actor, "link_attempt", row)
    return { state: "create", webhookUrl: new URL(`/api/mollie/demandes-paiement/${row.webhookKey}`, base).href } as const
  }, options)
  if (prepared.state === "blocked") throw replacementBlocked()
  if (prepared.state === "create") {
    const outcome = await prisma.$transaction(async (tx) => {
      const row = await scoped(tx, userId, id)
      if (row.mollieLinkId) return "linked"
      if (row.expiresAt <= new Date()) {
        await tx.manualPaymentRequest.update({ where: { id }, data: { mollieLinkCreationAllowed: true } })
        return "expired"
      }
      let link: PaymentLink
      try {
        link = await mollie.paymentLinks.create({
          description: description(row.id), amount: amountFor(row.amountCents),
          allowedMethods: row.methods.map((method) => method === "creditcard" ? PaymentMethod.creditcard : PaymentMethod.paybybank),
          expiresAt: row.expiresAt.toISOString(), reusable: false, webhookUrl: prepared.webhookUrl,
          idempotencyKey: `oa-manual-link-${row.id}`,
        })
      } catch (error) {
        // Seuls un refus d'authentification/d'autorisation ou une validation 422
        // de ce POST prouvent l'absence de création. Ni timeout, ni 5xx, ni conflit.
        if (!(error instanceof MollieApiError) || ![401, 403, 422].includes(error.statusCode ?? 0)) {
          throw new ManualPaymentError(503, "Création Mollie non confirmée. Retrouvez la réservation dans l’historique pour vérifier le lien.")
        }
        await tx.manualPaymentRequest.update({ where: { id }, data: { mollieLinkCreationAllowed: true } })
        await audit(tx, actor, "link_rejected", row, { mollieStatus: error.statusCode })
        return "rejected"
      }
      await storeLink(tx, actor, row, link)
      return "linked"
    }, options)
    if (outcome === "expired") throw new ManualPaymentError(409, "La réservation a expiré avant la génération du lien.")
    if (outcome === "rejected") throw new ManualPaymentError(409, "Mollie a refusé la création du lien. Vérifiez la configuration ou les moyens autorisés avant de reprendre cette réservation.")
  }
  return finishManualPayment(mollie, userId, actor, id)
}

function preparationResult(row: ManualPaymentRequest, emailSent: boolean, share: boolean) {
  return { id: row.id, ...(share ? { checkoutUrl: row.checkoutUrl } : {}), emailSent, status: paymentState(row) }
}

async function finishManualPayment(mollie: MollieClient, userId: string, actor: string, id: string) {
  const claim = await prisma.$transaction(async (tx) => {
    const current = await sync(tx, mollie, await scoped(tx, userId, id))
    const share = canShare(current) && !await findReplacement(tx, id)
    const prior = await tx.manualPaymentEmail.findUnique({ where: initialEmailKey(id) })
    if (prior || !share) return { result: preparationResult(current, prior?.status === "sent", share) }
    // Une ligne historique a pu être relancée avant la reprise de son envoi initial.
    const reminder = await tx.manualPaymentEmail.findFirst({ where: { requestId: id, kind: "reminder" }, select: { id: true } })
    if (reminder) return { result: preparationResult(current, false, share) }
    // Une coupure après le POST Resend ne doit pas provoquer un nouvel envoi initial
    // hors de la fenêtre d'idempotence. Seul l'appel qui enregistre la tentative
    // l'exécute ; tant que l'envoi n'est pas confirmé, Gestion propose une relance.
    await tx.manualPaymentEmail.create({
      data: { requestId: id, submissionKey: "initial", id: randomUUID(), kind: "initial", email: current.originalEmail, status: "failed" },
    })
    return { result: null }
  }, options)
  if (claim.result) return claim.result

  return prisma.$transaction(async (tx) => {
    const current = await sync(tx, mollie, await scoped(tx, userId, id))
    const share = canShare(current) && !await findReplacement(tx, id)
    const reminder = await tx.manualPaymentEmail.findFirst({ where: { requestId: id, kind: "reminder" }, select: { id: true } })
    if (!share || reminder) return preparationResult(current, false, share)
    const email = current.originalEmail
    const sent = await deliverEmail(current, "initial", email)
    if (sent) await tx.manualPaymentEmail.update({ where: initialEmailKey(id), data: { status: "sent", sentAt: new Date() } })
    await audit(tx, actor, "email", current, { email, sent })
    return preparationResult(current, sent, share)
  }, options)
}

export async function runManualPaymentAction(
  mollie: MollieClient, userId: string, actor: string, input: Exclude<ManualPaymentAction, { action: "create" }>,
) {
  if (input.action === "resume") return resumeManualPayment(mollie, userId, actor, input.requestId)
  const result = await prisma.$transaction(async (tx) => {
    const row = await scoped(tx, userId, input.requestId)
    if (!row.mollieLinkId) {
      throw new ManualPaymentError(409, "Aucun lien Mollie n’est confirmé. Reprenez d’abord la préparation de la demande.")
    }
    if (input.action === "resend") {
      const prior = await tx.manualPaymentEmail.findUnique({
        where: { requestId_submissionKey: { requestId: row.id, submissionKey: input.submissionKey } },
      })
      if (prior) {
        if (input.email && prior.email !== input.email) throw new ManualPaymentError(409, "Opération déjà utilisée pour une autre adresse.")
        return { emailSent: prior.status === "sent", status: paymentState(row) }
      }
    }
    const current = await sync(tx, mollie, row, input.action === "cancel")
    const status = paymentState(current)
    if (input.action === "cancel" || input.action === "verify") {
      await audit(tx, actor, input.action, current, { status, processing: current.processing })
      return { status, processing: current.processing }
    }
    if (!canShare(current) || await findReplacement(tx, row.id)) return { blocked: true }
    if (input.action === "copy") {
      await audit(tx, actor, "copied", current)
      return { checkoutUrl: current.checkoutUrl, status }
    }
    if (!await tx.manualPaymentEmail.findFirst({ where: { requestId: row.id }, select: { id: true } })) {
      throw new ManualPaymentError(409, "Reprenez d’abord l’envoi initial depuis l’historique.")
    }
    const emailSent = await remind(tx, current, actor, input.submissionKey, input.email ?? current.email)
    return { emailSent, status }
  }, options)
  if ("blocked" in result) throw new ManualPaymentError(409, "Ce lien n’est plus disponible ou une transaction est en cours chez Mollie.")
  if (input.action === "cancel" && (result.status === "paid" || ("processing" in result && result.processing))) {
    throw new ManualPaymentError(409, result.status === "paid" ? "Ce règlement est déjà encaissé." :
      "Le lien est fermé aux nouveaux paiements, mais une transaction est encore en cours chez Mollie.")
  }
  return result
}

/** Pointage sans création ni e-mail, sous le même verrou que Gestion et le webhook. */
export async function reconcileManualPaymentRequest(mollie: MollieClient, id: string) {
  return prisma.$transaction(async (tx) => {
    await lock(tx, id)
    const row = await tx.manualPaymentRequest.findUnique({ where: { id } })
    return row ? sync(tx, mollie, row) : null
  }, options)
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
