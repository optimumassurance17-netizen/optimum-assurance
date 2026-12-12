import { getNextNumero } from "@/lib/documents"
import { parseJsonObject } from "@/lib/decennale-contract-data"
import { filterGestionDocumentPatch } from "@/lib/devis-edition"
import { generateOptimizedExclusions } from "@/lib/optimized-exclusions"
import { prisma } from "@/lib/prisma"
import type { Prisma } from "@/lib/prisma-client"
import { isQuoteExpired, QUOTE_EXPIRED_ERROR } from "@/lib/quote-validity"
import {
  decennaleQuoteReplacementDecision,
  isReplacedDecennaleQuote,
  isStoredDecennaleQuote,
  readDecennaleQuoteReplacedAt,
  REPLACED_DECENNALE_QUOTE_ERROR,
  REPLACED_DECENNALE_QUOTE_STATUS,
} from "@/lib/decennale-quote-replacement-rules"

export class DecennaleQuoteError extends Error {
  constructor(message: string, readonly status: number) {
    super(message)
  }
}

export async function lockDecennaleQuoteDossier(tx: Prisma.TransactionClient, userId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('replace-decennale-quote'), hashtext(${userId}))`
}

export function withDecennaleQuoteLock<T>(userId: string, work: (tx: Prisma.TransactionClient) => Promise<T>) {
  return prisma.$transaction(async (tx) => {
    await lockDecennaleQuoteDossier(tx, userId)
    return work(tx)
  }, { maxWait: 5_000, timeout: 30_000 })
}

/** Les anciens contrats plateforme ne portent pas de devis source : refuser un paiement ambigu. */
export async function platformDecennalePaymentHasReplacedQuote(
  tx: Prisma.TransactionClient,
  userId: string,
  contract: { contractNumber: string; createdAt: Date },
) {
  const archived = await tx.document.findMany({
    where: { userId, type: "devis", status: REPLACED_DECENNALE_QUOTE_STATUS, createdAt: { lte: contract.createdAt } },
    select: { numero: true, data: true },
  })
  return archived.some((quote) => {
    if (quote.numero === contract.contractNumber) return true
    const replacedAt = readDecennaleQuoteReplacedAt(parseJsonObject(quote.data))
    return !replacedAt || contract.createdAt <= replacedAt
  })
}

export async function assertSignableDecennaleQuote(
  tx: Prisma.TransactionClient,
  userId: string,
  documentId: string,
) {
  const quote = await tx.document.findFirst({
    where: { userId, id: documentId },
    select: { id: true, type: true, data: true, numero: true, status: true, createdAt: true },
  })
  if (!quote || !isStoredDecennaleQuote(quote)) throw new DecennaleQuoteError("Devis décennale introuvable.", 404)
  if (isReplacedDecennaleQuote(quote)) throw new DecennaleQuoteError(REPLACED_DECENNALE_QUOTE_ERROR, 410)
  if (isQuoteExpired(quote.createdAt)) throw new DecennaleQuoteError(QUOTE_EXPIRED_ERROR, 410)
  return quote
}

export async function assertActiveDecennaleSignature(
  tx: Prisma.TransactionClient,
  userId: string,
  signatureRequestId: string,
  sourceDevisId: unknown,
) {
  const active = await tx.pendingSignature.findFirst({
    where: { userId, signatureRequestId },
    select: { id: true },
  })
  if (!active) throw new DecennaleQuoteError("Cette demande de signature n’est plus disponible.", 410)
  if (typeof sourceDevisId === "string" && sourceDevisId) {
    await assertSignableDecennaleQuote(tx, userId, sourceDevisId)
  }
}

export async function replaceDecennaleQuote(input: {
  oldId: string
  userId: string
  adminEmail: string
  data: unknown
}) {
  // The number generator is shared with ordinary creation. A collision rolls back the whole operation.
  const numero = await getNextNumero("devis")
  return withDecennaleQuoteLock(input.userId, async (tx) => {
    const old = await tx.document.findFirst({
      where: { id: input.oldId, userId: input.userId },
      select: { id: true, type: true, data: true, numero: true, status: true, createdAt: true },
    })
    if (!old || !isStoredDecennaleQuote(old)) throw new DecennaleQuoteError("Devis décennale introuvable.", 404)
    if (isReplacedDecennaleQuote(old)) throw new DecennaleQuoteError(REPLACED_DECENNALE_QUOTE_ERROR, 409)

    const oldData = parseJsonObject(old.data)
    if (!Object.keys(oldData).length) {
      throw new DecennaleQuoteError("Les données du devis d’origine sont illisibles. Il ne peut pas être archivé.", 409)
    }
    const patch = filterGestionDocumentPatch(input.data)
    const data: Record<string, unknown> = { ...oldData, ...patch }
    if (!Array.isArray(data.activites) && typeof data.activites === "string") {
      data.activites = data.activites.split(/[\n;,]/).map((activity) => activity.trim()).filter(Boolean)
    }
    const activities = Array.isArray(data.activites)
      ? data.activites.filter((item): item is string => typeof item === "string" && Boolean(item.trim()))
      : []
    const prime = Number(data.primeAnnuelle)
    if (!activities.length || !Number.isFinite(prime) || prime <= 0 ||
      typeof data.representantLegal !== "string" || !data.representantLegal.trim()) {
      throw new DecennaleQuoteError("Le nouveau devis requiert une activité, une prime annuelle positive et un représentant légal.", 400)
    }
    const exclusions = generateOptimizedExclusions(activities)
    const now = new Date()
    // Keep quotation terms, not state or cached values belonging to the former issuance.
    for (const key of ["quoteReplacement", "sourceDevisId", "sourceDevisNumero", "numero", "signatureRequestId",
      "signedAt", "paidAt", "molliePaymentId", "checkoutUrl", "localSignatureAudit", "localSignedPdfBase64",
      "fallbackPdfBase64", "signatureProvider", "activitesStructurees", "activitesNormalisees",
      "activitesHorsNomenclature", "alertsNomenclature", "confidenceNomenclature"]) {
      delete data[key]
    }
    if ("primeAnnuelle" in patch && Number(oldData.primeAnnuelle) !== prime) {
      delete data.primeMensuelle
      delete data.primeTrimestrielle
    }
    Object.assign(data, {
      activites: activities,
      primeAnnuelle: prime,
      exclusionsOptimisees: exclusions.lines,
      exclusionScore: exclusions.score,
      activityExclusions: exclusions.lines,
      exclusions: exclusions.lines,
      dateCreation: now.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" }),
    })

    const binary = '("(localSignedPdfBase64|fallbackPdfBase64)"[[:space:]]*:[[:space:]]*)"[^"]*"'
    const [quotes, pending, contracts, payments, fees, platform] = await Promise.all([
      tx.document.findMany({
        where: { userId: input.userId, type: "devis" },
        select: { id: true, type: true, numero: true, status: true, data: true, createdAt: true },
      }),
      tx.$queryRaw<Array<{ signatureRequestId: string; contractNumero: string; contractData: string; createdAt: Date }>>`
        SELECT "signatureRequestId", "contractNumero", "createdAt",
          regexp_replace("contractData", ${binary}, ${String.raw`\1""`}, 'g') AS "contractData"
        FROM "PendingSignature" WHERE "userId" = ${input.userId}
      `,
      tx.$queryRaw<Array<{ numero: string; data: string; createdAt: Date }>>`
        SELECT numero, "createdAt", regexp_replace(data, ${binary}, ${String.raw`\1""`}, 'g') AS data
        FROM "Document" WHERE "userId" = ${input.userId} AND type = 'contrat'
      `,
      tx.payment.findMany({ where: { userId: input.userId }, select: { status: true, paidAt: true, metadata: true } }),
      tx.avenantFee.findMany({ where: { userId: input.userId, documentId: old.id }, select: { status: true } }),
      tx.insuranceContract.findMany({
        where: { userId: input.userId, productType: "decennale", OR: [{ createdAt: { gte: old.createdAt } }, { contractNumber: old.numero }] },
        select: { paidAt: true, signedQuoteStorageKey: true, status: true, lifecyclePayments: { select: { status: true, paidAt: true } } },
      }),
    ])
    if (oldData.localSignatureAudit || oldData.localSignedPdfBase64 || oldData.signedAt ||
      ["signe", "signed"].includes(old.status) || platform.some((contract) => contract.signedQuoteStorageKey)) {
      throw new DecennaleQuoteError("Ce devis est déjà signé. Il ne peut pas être remplacé.", 409)
    }
    if (oldData.paidAt || oldData.molliePaymentId || oldData.checkoutUrl ||
      ["paye", "paid", "pending", "open", "authorized", "processing"].includes(old.status) ||
      fees.some((fee) => ["paid", "open", "authorized", "processing"].includes(fee.status)) ||
      platform.some((contract) => contract.paidAt ||
        ["active", "paid"].includes(contract.status) ||
        contract.lifecyclePayments.some((payment) => payment.paidAt ||
          !["failed", "canceled", "cancelled", "expired"].includes(payment.status)))) {
      throw new DecennaleQuoteError("Ce devis a un paiement en cours ou déjà encaissé. Il ne peut pas être remplacé.", 409)
    }
    const decision = decennaleQuoteReplacementDecision({
      quote: old,
      quotes: quotes.filter(isStoredDecennaleQuote).map((quote) => ({
        ...quote,
        replacedAt: isReplacedDecennaleQuote(quote) ? readDecennaleQuoteReplacedAt(parseJsonObject(quote.data)) : null,
      })),
      pending,
      contracts,
      payments,
    })
    if ("refused" in decision) throw new DecennaleQuoteError(decision.refused, 409)

    const created = await tx.document.create({
      data: { userId: input.userId, type: "devis", numero, data: JSON.stringify(data), createdAt: now },
      select: { id: true, numero: true },
    })
    const signatureRequestIds = decision.retire.map((row) => row.signatureRequestId)
    const replacement = { id: created.id, numero: created.numero, date: now.toISOString() }
    // Conditional update also protects against concurrent edition/deletion outside this workflow.
    const archived = await tx.document.updateMany({
      where: { id: old.id, status: old.status, data: old.data },
      data: { status: REPLACED_DECENNALE_QUOTE_STATUS, data: JSON.stringify({ ...oldData, quoteReplacement: replacement }) },
    })
    if (archived.count !== 1) throw new DecennaleQuoteError("Le devis a changé. Rechargez la fiche avant de réessayer.", 409)
    if (signatureRequestIds.length) {
      await tx.pendingSignature.deleteMany({ where: { userId: input.userId, signatureRequestId: { in: signatureRequestIds } } })
    }
    await tx.adminActivityLog.create({
      data: {
        adminEmail: input.adminEmail,
        action: "decennale_quote_replaced",
        targetType: "user",
        targetId: input.userId,
        details: JSON.stringify({ previousId: old.id, previousNumero: old.numero, replacement, signatureRequestIds }),
      },
    })
    return created
  })
}
