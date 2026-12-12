import { createHash } from "node:crypto"
import { NextRequest, NextResponse } from "next/server"
import { getServerSession } from "next-auth"
import { createMollieClient, Locale, PaymentMethod } from "@mollie/api-client"
import { authOptions } from "@/lib/auth"
import { prisma } from "@/lib/prisma"
import { CONTRACT_STATUS } from "@/lib/insurance-contract-status"
import { mollieExpectedAmountForInsuranceContract } from "@/lib/insurance-contract-service"
import { insuranceContractPayLockKeys } from "@/lib/insurance-contract-pay-lock"
import { inspectContractPaymentAttempts } from "@/lib/insurance-contract-payment-review"
import { assertDecennaleCompanyCoverage, companySiren, DecennaleCompanyConflict } from "@/lib/decennale-company-contracts"
import { calendarDateInParis } from "@/lib/decennale-reprise-passe"
import { finValiditeDecennale } from "@/lib/decennale-validite"
import { getMolliePublicBaseUrl } from "@/lib/mollie-public-base-url"
import { getInsuranceProductLabel } from "@/lib/insurance-product"
import {
  DO_QUOTE_SIGNATURE_REQUIRED_ERROR,
  doQuotePaymentAllowed,
} from "@/lib/do-quote-signature-rules"
import { lockDecennaleQuoteDossier, platformDecennalePaymentHasReplacedQuote } from "@/lib/decennale-quote-replacement.server"
import { REPLACED_DECENNALE_QUOTE_ERROR } from "@/lib/decennale-quote-replacement-rules"

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const CONTRACT_ID_RE = /^[a-z0-9]{10,64}$/i

/**
 * Crée un paiement Mollie (virement) pour un InsuranceContract approuvé.
 * Verrou advisory PostgreSQL par contrat pour éviter deux créations en parallèle.
 * Réutilise un paiement Mollie encore ouvert si le montant correspond.
 */
export async function POST(request: NextRequest) {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 })
  }

  const apiKey = process.env.MOLLIE_API_KEY
  if (!apiKey) {
    return NextResponse.json({ error: "Mollie non configuré" }, { status: 503 })
  }

  const userId = session.user.id

  try {
    let body: unknown
    try {
      body = await request.json()
    } catch {
      return NextResponse.json({ error: "Corps JSON invalide" }, { status: 400 })
    }
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "Objet JSON attendu" }, { status: 400 })
    }
    const input = body as { contractId?: unknown }
    const contractId = typeof input.contractId === "string" ? input.contractId.trim() : ""
    if (!contractId || !CONTRACT_ID_RE.test(contractId)) {
      return NextResponse.json({ error: "contractId requis" }, { status: 400 })
    }

    const contractPreview = await prisma.insuranceContract.findFirst({
      where: {
        id: contractId,
        userId,
        OR: [
          { status: CONTRACT_STATUS.approved },
          /** RC Fabriquant : échéances suivantes après activation (trimestriel manuel). */
          { status: CONTRACT_STATUS.active, productType: "rc_fabriquant" },
        ],
      },
    })

    if (!contractPreview) {
      return NextResponse.json({ error: "Contrat introuvable ou non payable" }, { status: 404 })
    }
    if (!doQuotePaymentAllowed(contractPreview.productType, contractPreview.signedQuoteStorageKey)) {
      return NextResponse.json({ error: DO_QUOTE_SIGNATURE_REQUIRED_ERROR }, { status: 409 })
    }

    const email = session.user.email?.trim().toLowerCase()
    if (!email || !EMAIL_RE.test(email)) {
      return NextResponse.json({ error: "Email requis" }, { status: 400 })
    }

    const baseUrl = getMolliePublicBaseUrl()
    const due = new Date()
    due.setDate(due.getDate() + 14)
    const dueDate = due.toISOString().slice(0, 10)

    const mollieClient = createMollieClient({ apiKey })
    const contractIdLocked = contractPreview.id

    const payload = await prisma.$transaction(async (tx) => {
      if (contractPreview.productType === "decennale") await lockDecennaleQuoteDossier(tx, userId)
      const [k1, k2] = insuranceContractPayLockKeys(contractIdLocked)
      await tx.$executeRawUnsafe(
        "SELECT pg_advisory_xact_lock($1::integer, $2::integer)",
        k1,
        k2
      )

      const contract = await tx.insuranceContract.findFirst({
        where: {
          id: contractIdLocked,
          userId,
          OR: [
            { status: CONTRACT_STATUS.approved },
            { status: CONTRACT_STATUS.active, productType: "rc_fabriquant" },
          ],
        },
      })

      if (!contract) {
        return { type: "gone" as const }
      }
      if (contract.productType === "decennale" && await platformDecennalePaymentHasReplacedQuote(tx, userId, contract)) {
        return { type: "quote-replaced" as const }
      }
      if (!doQuotePaymentAllowed(contract.productType, contract.signedQuoteStorageKey)) return { type: "unsigned" as const }
      const recurrent = contract.status === CONTRACT_STATUS.active && contract.productType === "rc_fabriquant"
      if (!recurrent && contract.paidAt) return { type: "review" as const }
      if (contract.productType === "decennale") {
        const now = new Date()
        await assertDecennaleCompanyCoverage(tx, {
          siren: companySiren(contract.siret), exceptId: contract.id,
          start: calendarDateInParis(now), end: calendarDateInParis(finValiditeDecennale(now)),
        })
      }
      const amount = mollieExpectedAmountForInsuranceContract(contract.productType, contract.premium)
      if (!Number.isFinite(amount) || amount <= 0) return { type: "invalid" as const }

      const priorPayments = await tx.contractLifecyclePayment.findMany({
        where: { contractId: contractIdLocked },
        orderBy: { molliePaymentId: "asc" },
      })
      const previous = await inspectContractPaymentAttempts({
        mollie: mollieClient, contractId: contract.id, amount, attempts: priorPayments,
        previouslyAllocatedAt: recurrent ? contract.paidAt : null,
      })
      if (previous.kind === "reuse") return { type: "reuse" as const, id: previous.id, checkoutUrl: previous.checkoutUrl, amount }
      if (previous.kind === "paid" || previous.kind === "uncertain") return { type: "review" as const }
      const idempotencyKey = createHash("sha256").update(JSON.stringify([
        "insurance-contract", contract.id, amount.toFixed(2), priorPayments.map((row) => row.molliePaymentId),
      ])).digest("hex")

      const payment = await mollieClient.payments.create({
        amount: { currency: "EUR", value: String(amount.toFixed(2)) },
        description:
          contract.productType === "do"
            ? `${getInsuranceProductLabel(contract.productType)} — virement unique — ${contract.contractNumber}`
            : `${getInsuranceProductLabel(contract.productType)} — ${contract.contractNumber}`,
        redirectUrl: `${baseUrl}/confirmation`,
        webhookUrl: `${baseUrl}/api/mollie/webhook`,
        method: PaymentMethod.banktransfer,
        locale: Locale.fr_FR,
        billingEmail: email,
        dueDate,
        idempotencyKey,
        metadata: {
          type: "insurance_contract",
          insuranceContractId: contract.id,
          email,
          raisonSociale: contract.clientName,
        },
      })

      const stored = await tx.contractLifecyclePayment.upsert({
        where: { molliePaymentId: payment.id },
        create: { contractId: contract.id, molliePaymentId: payment.id, amount, status: payment.status },
        update: {},
      })
      if (stored.contractId !== contract.id) return { type: "review" as const }

      return {
        type: "new" as const,
        id: payment.id,
        checkoutUrl: payment._links?.checkout?.href,
        amount,
      }
    }, { timeout: 45_000 })

    if (payload.type === "gone") {
      return NextResponse.json({ error: "Contrat introuvable ou non payable" }, { status: 404 })
    }
    if (payload.type === "quote-replaced") return NextResponse.json({ error: REPLACED_DECENNALE_QUOTE_ERROR }, { status: 409 })
    if (payload.type === "unsigned") return NextResponse.json({ error: DO_QUOTE_SIGNATURE_REQUIRED_ERROR }, { status: 409 })
    if (payload.type === "invalid") return NextResponse.json({ error: "Montant invalide" }, { status: 400 })
    if (payload.type === "review") {
      return NextResponse.json({ error: "Un règlement est déjà enregistré ou doit être vérifié. Aucun nouveau paiement n’a été créé." }, { status: 409 })
    }

    if (!payload.checkoutUrl) {
      return NextResponse.json({ error: "Lien de paiement indisponible" }, { status: 502 })
    }

    return NextResponse.json({
      id: payload.id,
      checkoutUrl: payload.checkoutUrl,
      amount: payload.amount,
      reused: payload.type === "reuse",
    })
  } catch (e) {
    if (e instanceof DecennaleCompanyConflict) {
      return NextResponse.json(e.forClient(userId), { status: 409 })
    }
    console.error(e)
    return NextResponse.json({ error: "Erreur paiement" }, { status: 500 })
  }
}
