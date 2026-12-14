import { NextRequest, NextResponse } from "next/server"
import { createMollieClient, PaymentMethod } from "@mollie/api-client"
import { stringMapFromUnknown } from "@/lib/card-link-lifetime"
import { createStoredCardPayment } from "@/lib/gestion-card-link"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { getMolliePublicBaseUrl } from "@/lib/mollie-public-base-url"
import { premierTrimestrePaymentMatches } from "@/lib/client-echeances"
import { attestationCardMatch, resolveOpenCardLink } from "@/lib/open-card-link"
import { prisma } from "@/lib/prisma"
import { expectedDecennaleCardAmount, readSignedDecennalePaymentTerms } from "@/lib/decennale-paid-attestation"
import { getIbanValidationMessage, normalizeIban } from "@/lib/iban"
import { loadSignedContratPaymentData } from "@/lib/client-dossier-excerpt"
import { calendarDateInParis } from "@/lib/decennale-reprise-passe"
import { periodiciteDecennale } from "@/lib/premium"
import { FRAIS_GESTION_PRELEVEMENT } from "@/lib/types"
import { isReplacedDecennaleQuote, REPLACED_DECENNALE_QUOTE_ERROR } from "@/lib/decennale-quote-replacement-rules"
import { hasManualDecennaleOpening } from "@/lib/manual-activation-sepa"

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const ALLOWED_METHODS = new Set([
  "sepa",
  "directdebit",
  "creditcard",
  "cb",
  "carte",
  "banktransfer",
  "virement",
])

function asPositiveAmount(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) return value
  if (typeof value === "string") {
    const parsed = Number(value.replace(",", ".").trim())
    if (Number.isFinite(parsed) && parsed > 0) return parsed
  }
  return null
}

function asTrimmedString(value: unknown, max = 512): string | undefined {
  if (typeof value !== "string") return undefined
  const normalized = value.trim()
  if (!normalized || normalized.length > max) return undefined
  return normalized
}

function asJsonObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {}
  return value as Record<string, unknown>
}

function isSafeHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url)
    return parsed.protocol === "https:" || parsed.protocol === "http:"
  } catch {
    return false
  }
}

export async function POST(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Non authentifié" }, { status: 401 })
    }

    const apiKey = process.env.MOLLIE_API_KEY
    if (!apiKey) {
      return NextResponse.json(
        { error: "Mollie non configuré (MOLLIE_API_KEY manquant)" },
        { status: 500 }
      )
    }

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
    const {
      amount: rawAmount,
      description: rawDescription,
      redirectUrl: rawRedirectUrl,
      metadata: rawMetadata,
      customerEmail: rawCustomerEmail,
      method: rawMethod = "directdebit",
      consumerName: rawConsumerName,
      consumerAccount: rawConsumerAccount,
    } = raw

    const amount = asPositiveAmount(rawAmount)
    const redirectUrl = asTrimmedString(rawRedirectUrl, 2048)
    const description = asTrimmedString(rawDescription, 255) || "Assurance décennale Optimum"
    const methodRaw = asTrimmedString(rawMethod, 32)?.toLowerCase() || "directdebit"
    const customerEmail = asTrimmedString(rawCustomerEmail, 254) || session.user.email?.trim() || undefined
    const metadata = asJsonObject(rawMetadata)
    const consumerName = asTrimmedString(rawConsumerName, 128)
    const consumerAccount = asTrimmedString(rawConsumerAccount, 64)

    if (amount == null) {
      return NextResponse.json({ error: "Montant invalide" }, { status: 400 })
    }
    if (!redirectUrl || !isSafeHttpUrl(redirectUrl)) {
      return NextResponse.json({ error: "redirectUrl invalide" }, { status: 400 })
    }
    if (customerEmail && !EMAIL_RE.test(customerEmail)) {
      return NextResponse.json({ error: "customerEmail invalide" }, { status: 400 })
    }
    if (!ALLOWED_METHODS.has(methodRaw)) {
      return NextResponse.json({ error: "Méthode de paiement invalide" }, { status: 400 })
    }

    const quoteIds = [metadata.documentId, metadata.sourceDevisId]
      .filter((value): value is string => typeof value === "string" && Boolean(value.trim())).map((value) => value.trim())
    const quoteNumeros = [metadata.documentNumero, metadata.sourceDevisNumero, metadata.contractNumero, metadata.signedContractNumero, metadata.contractNumber, metadata.numero]
      .filter((value): value is string => typeof value === "string" && Boolean(value.trim())).map((value) => value.trim())
    const storedQuote = quoteIds.length || quoteNumeros.length
      ? await prisma.document.findFirst({
          where: {
            userId: session.user.id,
            type: "devis",
            OR: [{ id: { in: quoteIds } }, { numero: { in: quoteNumeros } }],
          },
          select: { type: true, status: true },
        })
      : null
    // The supported décennale payment entry point requires a signed contract, not a quote.
    if (storedQuote || metadata.type === "devis") {
      return NextResponse.json({
        error: storedQuote && isReplacedDecennaleQuote(storedQuote)
          ? REPLACED_DECENNALE_QUOTE_ERROR
          : "Le premier règlement décennale exige un contrat signé.",
      }, { status: 409 })
    }

    const mollieClient = createMollieClient({ apiKey })
    const attestationId = typeof metadata.attestationId === "string" ? metadata.attestationId.trim() : ""
    const isRegularisation = metadata.type === "regularisation" && attestationId.length > 0
    const contractNumero = typeof metadata.contractNumero === "string" ? metadata.contractNumero.trim() : ""
    const isPremierTrimestre = metadata.type === "decennale_premier_trimestre"
    const account = isRegularisation || isPremierTrimestre
      ? await prisma.user.findUnique({
          where: { id: session.user.id },
          select: { raisonSociale: true, email: true },
        })
      : null
    const raisonSociale = account?.raisonSociale || account?.email || customerEmail || ""

    if (isPremierTrimestre) {
      if (!["creditcard", "cb", "carte"].includes(methodRaw) || !contractNumero) {
        return NextResponse.json({ error: "Le premier règlement nécessite un contrat signé et un paiement par carte." }, { status: 400 })
      }
      const contract = await loadSignedContratPaymentData(session.user.id, contractNumero)
      const terms = contract ? readSignedDecennalePaymentTerms(contract.data) : null
      if (!terms || !account) {
        return NextResponse.json({ error: "Le contrat signé n'a pas pu être vérifié. Reprenez votre dossier depuis l'espace client." }, { status: 409 })
      }
      const periodicite = periodiciteDecennale(terms.periodicity)
      if (Math.round(amount * 100) !== Math.round(expectedDecennaleCardAmount(terms.annual, periodicite) * 100)) {
        return NextResponse.json({ error: "Le montant ne correspond pas au contrat signé. Reprenez votre dossier depuis l'espace client." }, { status: 409 })
      }
      const iban = normalizeIban(typeof metadata.iban === "string" ? metadata.iban : "")
      const ibanError = getIbanValidationMessage(iban)
      const titulaireCompte = asTrimmedString(metadata.titulaireCompte, 128)
      if (ibanError || !titulaireCompte || metadata.accepteMandat !== true) {
        return NextResponse.json({
          error: ibanError || (!titulaireCompte
            ? "Le titulaire du mandat SEPA est requis (128 caractères maximum)."
            : "Signez le mandat SEPA avant de passer au paiement."),
        }, { status: 400 })
      }
      const cardMetadata = {
        type: "decennale_premier_trimestre",
        contractNumero,
        primeAnnuelle: String(terms.annual),
        fraisGestion: String(FRAIS_GESTION_PRELEVEMENT),
        periodicite,
        premierPaiementCarte: "true",
        email: account.email,
        raisonSociale,
        siret: typeof terms.data.siret === "string" ? terms.data.siret : "",
        iban,
        titulaireCompte,
        mandatSepaDate: calendarDateInParis(new Date()),
        userId: session.user.id,
      }
      const match = (row: string | null) => premierTrimestrePaymentMatches(row, contractNumero)
      const userId = session.user.id
      return await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('decennale-card'), hashtext(${contractNumero}))`
        if (await hasManualDecennaleOpening(userId, contractNumero, tx)) {
          return NextResponse.json({ error: "Ce contrat a été activé en gestion. Pour régler une échéance, contactez votre courtier." }, { status: 409 })
        }
        const paidRows = await tx.payment.findMany({
          where: { userId, status: "paid" },
          select: { metadata: true },
          orderBy: { createdAt: "desc" },
          take: 100,
        })
        const existing = paidRows.some((row) => match(row.metadata))
          ? { kind: "paid" } as const
          : await resolveOpenCardLink({
              mollie: mollieClient, userId, match, raisonSociale,
              onPaid: "mark-only", sepaMandate: { iban, holder: titulaireCompte },
            }, tx)
        if (existing.kind === "paid") {
          return NextResponse.json({ error: "Ce premier règlement est déjà payé.", alreadyPaid: true }, { status: 409 })
        }
        if (existing.kind === "open") {
          return NextResponse.json({ id: existing.paymentId, checkoutUrl: existing.checkoutUrl, status: "open", reused: true })
        }
        if (existing.kind === "blocked") {
          return NextResponse.json({ error: existing.message }, { status: 409 })
        }
        const created = await createStoredCardPayment({
          mollie: mollieClient, userId, amount, description, redirectTo: redirectUrl, metadata: cardMetadata,
        }, tx)
        if (created.kind === "blocked") {
          return NextResponse.json({ error: created.message }, { status: 502 })
        }
        return NextResponse.json({ id: created.paymentId, checkoutUrl: created.checkoutUrl, status: "open" })
      }, { timeout: 20_000 })
    }

    if (isRegularisation) {
      const existing = await resolveOpenCardLink({
        mollie: mollieClient,
        userId: session.user.id,
        match: attestationCardMatch(attestationId),
        raisonSociale,
      })
      if (existing.kind === "open") {
        return NextResponse.json({
          id: existing.paymentId,
          checkoutUrl: existing.checkoutUrl,
          status: "open",
          reused: true,
        })
      }
      if (existing.kind === "paid") {
        return NextResponse.json(
          {
            error: "Cette régularisation est déjà payée.",
            alreadyPaid: true,
          },
          { status: 409 }
        )
      }
      if (existing.kind === "blocked") {
        return NextResponse.json({ error: existing.message }, { status: 409 })
      }
    }

    const baseUrl = getMolliePublicBaseUrl()

    const mollieMethod =
      methodRaw === "sepa" || methodRaw === "directdebit"
        ? PaymentMethod.directdebit
        : methodRaw === "creditcard" || methodRaw === "cb" || methodRaw === "carte"
        ? PaymentMethod.creditcard
        : methodRaw === "banktransfer" || methodRaw === "virement"
        ? PaymentMethod.banktransfer
        : PaymentMethod.directdebit

    const isSepa =
      mollieMethod === PaymentMethod.directdebit &&
      (methodRaw === "sepa" || methodRaw === "directdebit")
    const isCard = mollieMethod === PaymentMethod.creditcard

    if (isCard) {
      const created = await createStoredCardPayment({
        mollie: mollieClient,
        userId: session.user.id,
        amount,
        description,
        redirectTo: redirectUrl,
        metadata: {
          ...stringMapFromUnknown(metadata),
          userId: session.user.id,
        },
      })
      if (created.kind === "blocked") {
        return NextResponse.json({ error: created.message }, { status: 502 })
      }
      return NextResponse.json({
        id: created.paymentId,
        checkoutUrl: created.checkoutUrl,
        status: "open",
      })
    }

    // Le webhook est toujours piloté côté serveur: on ignore toute valeur client.
    const paymentParams = {
      amount: {
        currency: "EUR" as const,
        value: String(amount.toFixed(2)),
      },
      description,
      redirectUrl,
      webhookUrl: `${baseUrl}/api/mollie/webhook`,
      metadata: {
        ...metadata,
        userId: session.user.id,
      },
      method: mollieMethod,
      ...(customerEmail && { consumerEmail: customerEmail }),
      ...(consumerName && { consumerName }),
      ...(isSepa &&
        consumerAccount && {
          consumerAccount,
        }),
    }

    const payment = await mollieClient.payments.create(paymentParams)
    const checkoutUrl = payment._links?.checkout?.href

    if ((isRegularisation || isPremierTrimestre) && checkoutUrl) {
      const numero = typeof metadata.attestationNumero === "string" ? metadata.attestationNumero.trim() : ""
      const storedMetadata = isRegularisation
        ? {
            type: "regularisation",
            attestationId,
            attestationNumero: numero,
            label: numero ? `Régularisation ${numero}` : "Régularisation",
            userId: session.user.id,
            email: (customerEmail || account?.email || "").trim().toLowerCase(),
            raisonSociale: account?.raisonSociale || "",
            checkoutUrl,
          }
        : {
            type: "decennale_premier_trimestre",
            contractNumero,
            label: metadata.periodicite === "trimestriel" ? "1er trimestre" : "1er mois",
            premierPaiementCarte: "true",
            userId: session.user.id,
            email: (customerEmail || account?.email || "").trim().toLowerCase(),
            raisonSociale: account?.raisonSociale || "",
            checkoutUrl,
          }
      try {
        await prisma.payment.create({
          data: {
            userId: session.user.id,
            molliePaymentId: payment.id,
            amount,
            status: "pending",
            metadata: JSON.stringify(storedMetadata),
          },
        })
      } catch (error) {
        console.error("[mollie/create-payment] enregistrement du lien carte", error)
      }
    }

    return NextResponse.json({
      id: payment.id,
      checkoutUrl,
      status: payment.status,
    })
  } catch (error) {
    console.error("Erreur Mollie:", error)
    return NextResponse.json(
      { error: "Erreur lors de la création du paiement" },
      { status: 500 }
    )
  }
}
