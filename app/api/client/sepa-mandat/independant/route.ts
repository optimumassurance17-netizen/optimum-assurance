import { createHmac } from "node:crypto"
import { createMollieClient, MandateMethod, MandateStatus } from "@mollie/api-client"
import { NextRequest, NextResponse } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { calendarDateInParis } from "@/lib/decennale-reprise-passe"
import { getIbanValidationMessage, normalizeIban } from "@/lib/iban"
import { standaloneSepaActivationScope, STANDALONE_SEPA_MANDATE_ACTION } from "@/lib/manual-activation-sepa"
import { prisma } from "@/lib/prisma"
import { STANDALONE_SEPA_CONSENT, STANDALONE_SEPA_CONSENT_VERSION } from "@/lib/standalone-sepa-consent"

const targetType = "insurance_contract_manual_activation"
const headers = { "Cache-Control": "private, no-store" }

export async function POST(request: NextRequest) {
  const viewer = (await getServerSession(authOptions))?.user
  if (!viewer?.id) return NextResponse.json({ error: "Non authentifié" }, { status: 401, headers })
  const userId = viewer.id
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return NextResponse.json({ error: "Format de requête invalide." }, { status: 415, headers })
  }
  const body = await request.json().catch(() => null) as {
    activationId?: unknown
    titulaireCompte?: unknown
    iban?: unknown
    accepteMandat?: unknown
    version?: unknown
  } | null
  const activationId = typeof body?.activationId === "string" ? body.activationId.trim() : ""
  const holder = typeof body?.titulaireCompte === "string" ? body.titulaireCompte.trim() : ""
  const iban = normalizeIban(typeof body?.iban === "string" ? body.iban : "")
  const ibanError = getIbanValidationMessage(iban)
  if (!/^[a-z0-9]{10,64}$/i.test(activationId) || !holder || holder.length > 128 ||
      body?.accepteMandat !== true || body.version !== STANDALONE_SEPA_CONSENT_VERSION || ibanError) {
    return NextResponse.json({
      error: ibanError || "Vérifiez le titulaire du compte et acceptez le texte du mandat affiché.",
    }, { status: 400, headers })
  }

  const apiKey = process.env.MOLLIE_API_KEY?.trim()
  if (!apiKey) return NextResponse.json({ error: "Le service de mandat SEPA est indisponible." }, { status: 503, headers })
  try {
    const result = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`standalone-sepa:${activationId}`}))`
      const activation = await tx.insuranceContractManualActivation.findFirst({
        where: { id: activationId, ...standaloneSepaActivationScope(userId) },
        select: { id: true },
      })
      if (!activation) return "not-found"
      const existing = await tx.adminActivityLog.findFirst({
        where: { targetType, targetId: activation.id, action: STANDALONE_SEPA_MANDATE_ACTION },
        select: { id: true },
      })
      if (existing) return "recorded"
      const user = await tx.user.findUnique({ where: { id: userId }, select: { email: true, raisonSociale: true } })
      if (!user?.email) return "not-found"

      const mollie = createMollieClient({ apiKey })
      const signedAt = new Date()
      // Ce client n'est jamais réutilisé dans SepaSubscription ou dans le parcours carte.
      const customer = await mollie.customers.create({
        name: user.raisonSociale || user.email,
        email: user.email,
        metadata: { userId, purpose: "standalone_sepa_mandate" },
        idempotencyKey: `standalone-sepa-customer-${activation.id}`,
      })
      const consentKey = createHmac("sha256", apiKey).update(JSON.stringify([activation.id, iban, holder])).digest("hex")
      const mandateReference = `OA-${consentKey.slice(0, 32)}`
      const mandate = await mollie.customerMandates.create({
        customerId: customer.id,
        method: MandateMethod.directdebit,
        consumerName: holder,
        consumerAccount: iban,
        mandateReference,
        signatureDate: calendarDateInParis(signedAt),
        idempotencyKey: `standalone-sepa-${consentKey}`,
      })
      if (mandate.status !== MandateStatus.valid && mandate.status !== MandateStatus.pending) return "rejected"

      await tx.adminActivityLog.create({
        data: {
          action: STANDALONE_SEPA_MANDATE_ACTION,
          targetType,
          targetId: activation.id,
          adminEmail: user.email,
          details: JSON.stringify({
            userId, customerId: customer.id, mandateId: mandate.id, mandateReference,
            statusAtRegistration: mandate.status, signatureDate: mandate.signatureDate || calendarDateInParis(signedAt),
            consentVersion: STANDALONE_SEPA_CONSENT_VERSION, consent: STANDALONE_SEPA_CONSENT,
          }),
        },
      })
      return "recorded"
    }, { timeout: 20_000 })

    if (result === "not-found") return NextResponse.json({ error: "Contrat introuvable ou non éligible." }, { status: 404, headers })
    if (result === "rejected") return NextResponse.json({ error: "Mollie n’a pas accepté le mandat." }, { status: 422, headers })
    return NextResponse.json({ ok: true }, { headers })
  } catch (error) {
    const statusCode = error && typeof error === "object" && "statusCode" in error ? error.statusCode : null
    if (statusCode === 422) {
      return NextResponse.json({ error: "Mollie n’a pas accepté les coordonnées bancaires." }, { status: 422, headers })
    }
    console.error("[sepa-mandat-independant]", error instanceof Error ? error.name : "UnknownError")
    return NextResponse.json({ error: "L’enregistrement du mandat n’a pas pu être confirmé. Réessayez." }, { status: 502, headers })
  }
}
