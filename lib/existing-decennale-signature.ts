import { getNextNumero } from "@/lib/documents"
import { createSignRequestWithFallback } from "@/lib/esign/create-sign-request-with-fallback"
import { applySignatureToPdf } from "@/lib/esign/apply-signature-to-pdf"
import { isExistingDecennaleSignature } from "@/lib/esign/existing-decennale-signature-data"
import { LocalSignatureError } from "@/lib/esign/local-signature-error"
import { buildLocalSignatureArchive } from "@/lib/esign/local-signature-archive"
import {
  FALLBACK_PDF_KEY, LOCAL_DOCUMENT_KEY_PREFIX, LOCAL_SIGNED_DOCUMENT_TYPE, MAX_LOCAL_SIGNED_PDF_BYTES,
  decodeStoredPdfBase64, readContractObject,
} from "@/lib/esign/local-signature-fallback"
import { normalizeSignatureEmail, requireMatchingSignerEmail } from "@/lib/esign/signature-recipient"
import { renderExistingDecennaleContractForSignature } from "@/lib/insurance-contract-pdf"
import { CONTRACT_STATUS } from "@/lib/insurance-contract-status"
import { prisma } from "@/lib/prisma"
import type { InsuranceContract, PendingSignature, Prisma } from "@/lib/prisma-client"
import { isQuoteExpired, quoteStillValidSince } from "@/lib/quote-validity"

const changed = () => new LocalSignatureError("Le contrat a changé. Demandez un nouveau lien de signature.", 409)

function assertSignable(contract: InsuranceContract | null, userId: string): asserts contract is InsuranceContract {
  if (!contract || contract.userId !== userId || contract.productType !== "decennale") {
    throw new LocalSignatureError("Contrat décennale introuvable sur cette fiche.", 404)
  }
  if (contract.signedQuoteStorageKey?.trim()) throw new LocalSignatureError("Ce contrat est déjà signé.", 409)
  if (!contract.insurerValidatedAt || (contract.status !== CONTRACT_STATUS.approved && contract.status !== CONTRACT_STATUS.paid) ||
      (contract.validUntil && contract.validUntil < new Date())) {
    throw new LocalSignatureError("Ce contrat n’est pas approuvé ou sa période est terminée.", 409)
  }
}

async function lockContract(tx: Prisma.TransactionClient, id: string, userId: string) {
  await tx.$queryRaw`SELECT id FROM "InsuranceContract" WHERE id = ${id} AND "userId" = ${userId} FOR NO KEY UPDATE`
  const contract = await tx.insuranceContract.findUnique({ where: { id }, include: { user: { select: { email: true } } } })
  assertSignable(contract, userId)
  return contract
}

export async function openExistingDecennaleSignature(userId: string, contractId: string, actor: string) {
  const original = await prisma.insuranceContract.findUnique({
    where: { id: contractId },
    include: { user: { select: { email: true } } },
  })
  assertSignable(original, userId)
  const email = normalizeSignatureEmail(original.user?.email)
  if (!email) throw new LocalSignatureError("L’adresse e-mail du compte client est invalide.", 400)
  let created: Awaited<ReturnType<typeof createSignRequestWithFallback>>
  try {
    created = await createSignRequestWithFallback(Buffer.from(await renderExistingDecennaleContractForSignature(original)))
  } catch {
    throw new LocalSignatureError("Le PDF du contrat ne peut pas être préparé. Vérifiez les informations de la fiche.", 422)
  }
  return prisma.$transaction(async (tx) => {
    const current = await lockContract(tx, contractId, userId)
    if (+current.updatedAt !== +original.updatedAt || normalizeSignatureEmail(current.user?.email) !== email) throw changed()
    // On ne charge pas les PDF pour retrouver une demande existante.
    const open = await tx.$queryRaw<{ signatureRequestId: string; excerpt: string }[]>`
      SELECT "signatureRequestId", CASE WHEN strpos("contractData", '"fallbackPdfBase64"') > 1
        THEN left("contractData", strpos("contractData", '"fallbackPdfBase64"') - 2) || '}'
        ELSE "contractData" END AS excerpt
      FROM "PendingSignature"
      WHERE "userId" = ${userId} AND "contractNumero" = ${current.contractNumber} AND "createdAt" > ${quoteStillValidSince()}`
    const stale: string[] = []
    let existingRequest: string | undefined
    for (const row of open) {
      const data = readContractObject(row.excerpt)
      if (!isExistingDecennaleSignature(data) || data.insuranceContractId !== contractId) {
        throw new LocalSignatureError("Une autre demande est déjà ouverte pour cette référence. Vérifiez le suivi des signatures.", 409)
      }
      if (data.contractUpdatedAt === current.updatedAt.toISOString() && data.signatureRecipientEmail === email) existingRequest = row.signatureRequestId
      else stale.push(row.signatureRequestId)
    }
    if (stale.length) await tx.pendingSignature.deleteMany({ where: { userId, signatureRequestId: { in: stale } } })
    if (existingRequest) return { signatureRequestId: existingRequest, created: false, email, contractNumber: current.contractNumber }
    await tx.pendingSignature.create({
      data: {
        signatureRequestId: created.id, userId, contractNumero: current.contractNumber,
        contractData: JSON.stringify({
          existingDecennaleSignature: true, insuranceContractId: contractId, contractUpdatedAt: current.updatedAt.toISOString(),
          insuranceProduct: "decennale", signatureRecipientEmail: email, afterSignNextPath: "/espace-client",
          signatureProvider: created.signatureProvider, fallbackPdfBase64: created.fallbackPdfBase64,
        }),
      },
    })
    await tx.adminActivityLog.create({ data: {
      adminEmail: actor, action: "signature_contrat_existant_ouverte", targetType: "user", targetId: userId,
      details: JSON.stringify({ contractId, signatureRequestId: created.id }),
    } })
    return { signatureRequestId: created.id, created: true, email, contractNumber: current.contractNumber }
  })
}

export async function completeExistingDecennaleSignature(input: {
  pending: PendingSignature
  signaturePngDataUrl: string
  email: string
  ip: string | null
  userAgent: string | null
}) {
  const { pending } = input
  const data = readContractObject(pending.contractData)
  if (!isExistingDecennaleSignature(data)) throw changed()
  const email = await requireMatchingSignerEmail(pending.userId, data, input.email)
  const original = decodeStoredPdfBase64(data[FALLBACK_PDF_KEY])
  if (!original) throw new LocalSignatureError("Le PDF du contrat est illisible.", 422)
  const signedAt = new Date().toISOString()
  let signed: Uint8Array
  try {
    signed = await applySignatureToPdf(original, input.signaturePngDataUrl, email, signedAt)
  } catch {
    throw new LocalSignatureError("La signature n’a pas pu être apposée sur le PDF.", 422)
  }
  if (signed.byteLength > MAX_LOCAL_SIGNED_PDF_BYTES) throw new LocalSignatureError("Le PDF signé est trop volumineux.", 422)
  const proof = buildLocalSignatureArchive({
    signatureRequestId: pending.signatureRequestId, original, signed, signerEmail: email, signedAt, ip: input.ip, userAgent: input.userAgent,
  })
  const numero = await getNextNumero(LOCAL_SIGNED_DOCUMENT_TYPE)
  await prisma.$transaction(async (tx) => {
    const current = await lockContract(tx, data.insuranceContractId, pending.userId)
    if (current.updatedAt.toISOString() !== data.contractUpdatedAt || current.contractNumber !== pending.contractNumero ||
      normalizeSignatureEmail(current.user?.email) !== email || isQuoteExpired(pending.createdAt)) throw changed()
    const consumed = await tx.pendingSignature.deleteMany({ where: { id: pending.id, userId: pending.userId } })
    if (!consumed.count) throw new LocalSignatureError("Cette demande de signature n’est plus disponible.", 409)
    const archive = await tx.document.create({ data: {
      userId: pending.userId, type: LOCAL_SIGNED_DOCUMENT_TYPE, numero, status: "valide",
      data: JSON.stringify({ ...proof, context: { contractNumber: current.contractNumber }, insuranceContractId: current.id }),
    } })
    await tx.insuranceContract.update({ where: { id: current.id }, data: { signedQuoteStorageKey: `${LOCAL_DOCUMENT_KEY_PREFIX}${archive.id}` } })
    await tx.contractActionLog.create({ data: {
      contractId: current.id, action: "signature_contrat_existant_terminee", actorEmail: email,
      details: JSON.stringify({ signatureRequestId: pending.signatureRequestId, documentHash: proof.documentHash, signedAt }),
    } })
  })
  return { documentHash: proof.documentHash, signedDocumentUrl: `/api/contracts/${encodeURIComponent(data.insuranceContractId)}/pdf/quote?download=1&connexion=1` }
}
