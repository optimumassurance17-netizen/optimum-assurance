import { parseContractExcerpt } from "@/lib/decennale-contract-data"
import { prisma } from "@/lib/prisma"
import type { InsuranceContract, Prisma } from "@/lib/prisma-client"
import { quoteStillValidSince } from "@/lib/quote-validity"
import { SITE_URL } from "@/lib/site-url"
import { prepareDoContractForPdf } from "@/lib/do-attestation-source"
import { renderContractPdf } from "@/lib/insurance-contract-pdf"
import { logContractAction } from "@/lib/insurance-contract-service"
import { createSignRequestWithFallback } from "@/lib/esign/create-sign-request-with-fallback"
import { validateSignatureQualityGate } from "@/lib/signature-quality-gates"
import {
  doQuoteAfterSignPath,
  doQuotePaymentAllowed,
  isDoQuoteSignatureData,
} from "@/lib/do-quote-signature-rules"

export type OpenDoQuoteSignatureResult =
  | {
      ok: true
      alreadySigned: boolean
      signatureLink: string | null
      signatureRequestId: string | null
      created: boolean
    }
  | { ok: false; status: number; error: string }

function signatureReady(signatureRequestId: string, created: boolean, afterSignPath: string): OpenDoQuoteSignatureResult {
  return {
    ok: true,
    alreadySigned: false,
    signatureLink: `${SITE_URL}/sign/${signatureRequestId}?next=${encodeURIComponent(afterSignPath)}`,
    signatureRequestId,
    created,
  }
}

const alreadySigned = {
  ok: true,
  alreadySigned: true,
  signatureLink: null,
  signatureRequestId: null,
  created: false,
} as const
const contractNotFound = { ok: false, status: 404, error: "Devis dommage ouvrage introuvable." } as const
const contractRejected = { ok: false, status: 400, error: "Impossible de signer un devis refusé." } as const

/** Une autre proposition du même client ne compte pas, et le PDF n'est pas chargé. */
async function loadPendingSignatureExcerptsForDoContract(
  db: Pick<Prisma.TransactionClient, "$queryRaw">,
  userId: string,
  contract: Pick<InsuranceContract, "id" | "contractNumber">
): Promise<string | null> {
  const rows = await db.$queryRaw<Array<{ signatureRequestId: string; excerpt: string }>>`
    SELECT "signatureRequestId",
      CASE
        WHEN strpos("contractData", '"fallbackPdfBase64"') > 1
          THEN left("contractData", strpos("contractData", '"fallbackPdfBase64"') - 1)
        ELSE left("contractData", 200000)
      END AS excerpt
    FROM "PendingSignature"
    WHERE "userId" = ${userId} AND "contractNumero" = ${contract.contractNumber}
      AND "createdAt" > ${quoteStillValidSince()}
    ORDER BY "createdAt" DESC, id DESC
  `
  const matching = rows.find((row) => {
    const data = parseContractExcerpt(row.excerpt)
    return isDoQuoteSignatureData(data) && data.insuranceContractId === contract.id
  })
  return matching?.signatureRequestId ?? null
}

/**
 * Ouvre (ou retrouve) la signature du devis DO déjà émis.
 * N'envoie pas l'email : l'appelant place le lien dans le message du devis.
 */
export async function openDoQuoteSignature(contractId: string): Promise<OpenDoQuoteSignatureResult> {
  const contract = await prisma.insuranceContract.findUnique({
    where: { id: contractId },
    include: { user: { select: { id: true, email: true, raisonSociale: true } } },
  })
  if (!contract || contract.productType !== "do") return contractNotFound
  if (contract.status === "rejected") return contractRejected
  if (doQuotePaymentAllowed(contract.productType, contract.signedQuoteStorageKey)) {
    return alreadySigned
  }
  const { userId } = contract
  if (!userId) {
    return { ok: false, status: 400, error: "Rattachez un compte client avant d'envoyer le devis à signer." }
  }

  const afterSignPath = doQuoteAfterSignPath(contract.doProjectId)
  const existing = await loadPendingSignatureExcerptsForDoContract(prisma, userId, contract)
  if (existing) return signatureReady(existing, false, afterSignPath)

  const email = contract.user?.email?.trim().toLowerCase() || ""
  const clientLabel = contract.user?.raisonSociale?.trim() || contract.clientName.trim()
  const ready = await prepareDoContractForPdf(contract)

  let pdfBytes: Uint8Array
  try {
    pdfBytes = await renderContractPdf(ready, "quote")
  } catch (error) {
    console.error("[do-quote-signature] génération du PDF", error)
    return { ok: false, status: 422, error: "Le PDF du devis n'a pas pu être préparé pour la signature." }
  }

  const qualityError = validateSignatureQualityGate({
    flow: "custom_pdf",
    annualTtc: contract.premium,
    periodicity: "annuel",
    clientLabel,
    reference: contract.contractNumber,
    email,
    hasPdfFile: pdfBytes.byteLength > 80,
  })
  if (qualityError) {
    return { ok: false, status: 400, error: qualityError }
  }

  let created: Awaited<ReturnType<typeof createSignRequestWithFallback>>
  try {
    created = await createSignRequestWithFallback(Buffer.from(pdfBytes))
  } catch (error) {
    const message = error instanceof Error ? error.message : "Le PDF du devis est illisible."
    return { ok: false, status: 422, error: message }
  }

  const result = await prisma.$transaction(async (tx): Promise<OpenDoQuoteSignatureResult> => {
    // Deux ouvertures simultanées du même devis doivent conserver le même lien.
    // Générer le PDF hors transaction limite la durée du verrou à la lecture et à l'écriture.
    const [current] = await tx.$queryRaw<Array<Pick<InsuranceContract, "userId" | "status" | "signedQuoteStorageKey">>>`
      SELECT "userId", status, "signedQuoteStorageKey"
      FROM "InsuranceContract"
      WHERE id = ${contract.id} AND "productType" = 'do'
      FOR UPDATE
    `
    if (!current || current.userId !== userId) return contractNotFound
    if (current.status === "rejected") return contractRejected
    if (doQuotePaymentAllowed("do", current.signedQuoteStorageKey)) return alreadySigned
    const concurrent = await loadPendingSignatureExcerptsForDoContract(tx, userId, contract)
    if (concurrent) return signatureReady(concurrent, false, afterSignPath)

    await tx.pendingSignature.create({
      data: {
        signatureRequestId: created.id,
        userId,
        contractNumero: contract.contractNumber,
        contractData: JSON.stringify({
          doQuoteFlow: true,
          insuranceContractId: contract.id,
          doProjectId: contract.doProjectId,
          productType: "do",
          primeTtc: contract.premium,
          raisonSociale: clientLabel,
          email,
          signatureRecipientEmail: email,
          produitLabel: "Devis dommage ouvrage",
          afterSignNextPath: afterSignPath,
          signatureProvider: created.signatureProvider,
          fallbackPdfBase64: created.fallbackPdfBase64,
        }),
      },
    })
    return signatureReady(created.id, true, afterSignPath)
  })

  if (result.ok && result.created) {
    try {
      await logContractAction(contract.id, "do_quote_signature_opened", {
        signatureRequestId: result.signatureRequestId,
        contractNumber: contract.contractNumber,
      })
    } catch (error) {
      console.warn("[do-quote-signature] journal non écrit", error)
    }
  }
  return result
}

export async function deleteDoQuoteSignatureRequest(signatureRequestId: string): Promise<void> {
  await prisma.pendingSignature.deleteMany({ where: { signatureRequestId } })
}
