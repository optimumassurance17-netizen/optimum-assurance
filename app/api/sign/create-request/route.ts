import { NextRequest, NextResponse } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { renderToBuffer } from "@react-pdf/renderer"
import React from "react"
import { ContratPDF } from "@/components/pdf/ContratPDF"
import { getNextNumero } from "@/lib/documents"
import type { Prisma } from "@/lib/prisma-client"
import { PLAFOND_DECENNALE_MINIMUM_EUR } from "@/lib/garanties-data"
import { FRANCHISE_DECENNALE_EUR } from "@/lib/tarification"
import { createSignRequestWithFallback } from "@/lib/esign/create-sign-request-with-fallback"
import {
  isLocalSignableContract,
  isRebuildableDecennaleContract,
  readContractObject,
  safeLogMessage,
  stripSignatureBinaries,
} from "@/lib/esign/local-signature-fallback"
import { loadPendingSignatureExcerpts } from "@/lib/client-dossier-excerpt"
import { isDecennalePendingSignatureData, parseJsonObject } from "@/lib/decennale-contract-data"
import { signatureResumePath } from "@/lib/signature-reminder"
import { isQuoteExpired, quoteStillValidSince } from "@/lib/quote-validity"
import { resolveUserActivitiesHierarchy } from "@/lib/activity-hierarchy"
import { generateOptimizedExclusions } from "@/lib/optimized-exclusions"
import { assertRecentDdaConsent } from "@/lib/dda-compliance"
import { periodeDecennale } from "@/lib/decennale-validite"
import { normalizeSignatureEmail } from "@/lib/esign/signature-recipient"
import { assertSignableDecennaleQuote, DecennaleQuoteError, withDecennaleQuoteLock } from "@/lib/decennale-quote-replacement.server"

export const runtime = "nodejs"
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function asTrimmedString(value: unknown): string | null {
  if (typeof value !== "string") return null
  const normalized = value.trim()
  return normalized.length > 0 ? normalized : null
}

function asOptionalTrimmedString(value: unknown): string | undefined {
  return asTrimmedString(value) ?? undefined
}

function asNonNegativeNumber(value: unknown, fallback = 0): number {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) return value
  if (typeof value === "string") {
    const normalized = value.replace(",", ".").trim()
    if (!normalized) return fallback
    const parsed = Number(normalized)
    if (Number.isFinite(parsed) && parsed >= 0) return parsed
  }
  return fallback
}

function asOptionalBoolean(value: unknown): boolean | undefined {
  return typeof value === "boolean" ? value : undefined
}

/** Décennale : PDF contrat + demande de signature locale dans `pendingSignature`. */
export async function POST(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Non authentifié" }, { status: 401 })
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
    const rawBody = body as Record<string, unknown>
    const souscription = rawBody.souscription
    if (!souscription || typeof souscription !== "object") {
      return NextResponse.json(
        { error: "Données de souscription incomplètes" },
        { status: 400 }
      )
    }
    const rawSouscription = souscription as Record<string, unknown>
    const sourceDevisId = asTrimmedString(rawSouscription.sourceDevisId)
    const userId = session.user.id
    const insuranceProductRaw = asTrimmedString(rawSouscription.insuranceProduct)?.toLowerCase()
    if (insuranceProductRaw === "do" || insuranceProductRaw === "dommage-ouvrage") {
      return NextResponse.json(
        {
          error:
            "Ce parcours de signature est réservé à la décennale. Pour le dommage-ouvrage, utilisez le contrat plateforme depuis l'espace client.",
        },
        { status: 400 }
      )
    }
    const raisonSociale = asTrimmedString(rawSouscription.raisonSociale)
    const email = asTrimmedString(rawSouscription.email)?.toLowerCase()
    const representantLegal = asTrimmedString(rawSouscription.representantLegal)
    if (!raisonSociale || !email || !EMAIL_RE.test(email) || !representantLegal) {
      return NextResponse.json(
        { error: "Données de souscription incomplètes" },
        { status: 400 }
      )
    }

    const tarif =
      rawSouscription.tarif && typeof rawSouscription.tarif === "object"
        ? (rawSouscription.tarif as Record<string, unknown>)
        : {}
    const primeAnnuelle = asNonNegativeNumber(tarif.primeAnnuelle, 0)
    const primeMensuelle = asNonNegativeNumber(tarif.primeMensuelle, 0)
    const primeTrimestrielleRaw = asNonNegativeNumber(tarif.primeTrimestrielle, -1)
    const primeTrimestrielle =
      primeTrimestrielleRaw >= 0
        ? primeTrimestrielleRaw
        : primeAnnuelle > 0
          ? Math.round((primeAnnuelle / 4) * 100) / 100
          : undefined
    const activites = Array.isArray(rawSouscription.activites)
      ? rawSouscription.activites
          .filter((value): value is string => typeof value === "string")
          .map((activity) => activity.trim())
          .filter((activity) => activity.length > 0)
          .slice(0, 50)
      : []
    const hierarchy = await resolveUserActivitiesHierarchy(activites, {
      userId: session.user.id,
    })
    if (!hierarchy.guaranteedActivitiesFlat.length) {
      return NextResponse.json(
        {
          error:
            "Aucune activité ne correspond à la nomenclature officielle. Merci de préciser vos activités.",
          unmatchedActivities: hierarchy.unmatched,
          nomenclatureAlerts: hierarchy.unmatched.map(
            (item) =>
              `Activité hors nomenclature: ${item.input}${
                item.suggestedActivity
                  ? ` (suggestion: ${item.suggestedActivity.code} ${item.suggestedActivity.name})`
                  : ""
              }`
          ),
        },
        { status: 400 }
      )
    }
    const matchedActivities = hierarchy.guaranteedActivitiesFlat
    const optimizedExclusions = generateOptimizedExclusions(
      hierarchy.guaranteedHierarchyLines.length ? hierarchy.guaranteedHierarchyLines : matchedActivities,
      { selections: hierarchy.selections }
    )

    const ddaConsent = await assertRecentDdaConsent({
      userId: session.user.id,
      email: session.user.email ?? email,
      produit: "decennale",
      maxAgeHours: 72,
      allowedPages: ["signature", "souscription"],
    })
    if (!ddaConsent.ok) {
      return NextResponse.json(
        {
          error:
            "Validation DDA manquante ou expirée. Merci de confirmer à nouveau vos exigences et besoins avant signature.",
          code: "DDA_CONSENT_REQUIRED",
        },
        { status: 412 }
      )
    }
    const baseUrl = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000"
    const checkExisting = async (tx: Prisma.TransactionClient) => {
      const source = sourceDevisId ? await assertSignableDecennaleQuote(tx, userId, sourceDevisId) : null
      if (source && Math.round(Number(parseJsonObject(source.data).primeAnnuelle) * 100) !== Math.round(primeAnnuelle * 100)) {
        throw new DecennaleQuoteError("La prime a changé. Reprenez le devis dans votre espace client.", 409)
      }
      const existingRows = await loadPendingSignatureExcerpts(userId, { since: quoteStillValidSince() }, tx)
      const activeRows = existingRows.filter((row) =>
        !isQuoteExpired(row.createdAt) && isDecennalePendingSignatureData(row.contractData)
      )
      const reusable = activeRows.find((row) => {
        const data = readContractObject(row.contractData)
        if (source && (data?.sourceDevisId ? data.sourceDevisId !== source.id : data?.sourceDevisNumero !== source.numero)) return false
        return isLocalSignableContract(data) || isRebuildableDecennaleContract(data)
      })
      if (reusable) {
        const data = readContractObject(reusable.contractData)
        if (typeof data?.sourceDevisId === "string") {
          await assertSignableDecennaleQuote(tx, userId, data.sourceDevisId)
        }
        return { source, reusable: NextResponse.json({
          signatureRequestId: reusable.signatureRequestId,
          signatureLink: `${baseUrl}${signatureResumePath(reusable)}`,
          contractNumero: reusable.contractNumero,
          resumed: true,
          signatureMode: "local",
        }) }
      }
      if (activeRows.length > 0) {
        throw new DecennaleQuoteError("Une demande de signature est déjà en attente pour ce dossier. Finalisez-la ou annulez-la avant d'en créer une nouvelle.", 409)
      }
      return { source, reusable: null }
    }

    const existing = await withDecennaleQuoteLock(userId, checkExisting)
    if (existing.reusable) return existing.reusable
    const { dateEffet, dateEffetIso, dateEcheance } = periodeDecennale()

    const baseContract = {
      numero: await getNextNumero("contrat"),
      raisonSociale,
      siret: asOptionalTrimmedString(rawSouscription.siret) || "",
      adresse: asOptionalTrimmedString(rawSouscription.adresse),
      codePostal: asOptionalTrimmedString(rawSouscription.codePostal),
      ville: asOptionalTrimmedString(rawSouscription.ville),
      representantLegal,
      civilite: asOptionalTrimmedString(rawSouscription.civilite),
      activites: hierarchy.guaranteedHierarchyLines,
      activitesNormalisees: matchedActivities,
      activitesHorsNomenclature: hierarchy.unmatched.map((item) => item.input),
      alertsNomenclature: hierarchy.unmatched.map(
        (item) =>
          `Activité hors nomenclature: ${item.input}${
            item.suggestedActivity
              ? ` (suggestion: ${item.suggestedActivity.code} ${item.suggestedActivity.name})`
              : ""
          }`
      ),
      confidenceNomenclature: hierarchy.confidence,
      exclusionsOptimisees: optimizedExclusions.lines,
      exclusionScore: optimizedExclusions.score,
      chiffreAffaires: asNonNegativeNumber(rawSouscription.chiffreAffaires, 0),
      primeAnnuelle,
      primeMensuelle: primeMensuelle > 0 ? primeMensuelle : undefined,
      primeTrimestrielle,
      modePaiement: "prelevement",
      periodicitePrelevement: "mensuel",
      fraisGestionPrelevement: 60,
      // Règle métier: décennale = franchise fixe 1 000 € pour toutes activités.
      franchise: FRANCHISE_DECENNALE_EUR,
      plafond: asNonNegativeNumber(tarif.plafond, PLAFOND_DECENNALE_MINIMUM_EUR),
      dateEffet,
      dateEffetIso,
      dateEcheance,
      jamaisAssure: asOptionalBoolean(rawSouscription.jamaisAssure),
      reprisePasse: asOptionalBoolean(rawSouscription.reprisePasse),
      dateCreationSociete: asOptionalTrimmedString(rawSouscription.dateCreationSociete),
    }

    const pdfElement = React.createElement(ContratPDF, {
      numero: baseContract.numero,
      data: baseContract,
    })
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const pdfBuffer = Buffer.from(await renderToBuffer(pdfElement as any))

    const created = await createSignRequestWithFallback(pdfBuffer)
    const contractData = {
      ...baseContract,
      ...(existing.source ? { sourceDevisId: existing.source.id, sourceDevisNumero: existing.source.numero } : {}),
      signatureProvider: created.signatureProvider,
      ...(created.fallbackPdfBase64 ? { fallbackPdfBase64: created.fallbackPdfBase64 } : {}),
    }

    const reused = await withDecennaleQuoteLock(userId, async (tx) => {
      const current = await checkExisting(tx)
      if (current.reusable) return current.reusable
      if (current.source?.data !== existing.source?.data) {
        throw new DecennaleQuoteError("Le devis a été modifié. Reprenez-le dans votre espace client.", 409)
      }
      const owner = await tx.user.findUnique({ where: { id: userId }, select: { email: true } })
      const signatureRecipientEmail = normalizeSignatureEmail(owner?.email)
      if (!signatureRecipientEmail) {
        throw new DecennaleQuoteError("Renseignez une adresse e-mail valide dans votre dossier avant de signer.", 409)
      }
      await tx.pendingSignature.create({
        data: {
          signatureRequestId: created.id,
          userId,
          contractData: JSON.stringify({ signatureRecipientEmail, ...contractData }),
          contractNumero: baseContract.numero,
        },
      })
      return null
    })
    if (reused) return reused

    const nextPath = "/mandat-sepa"
    const signatureLink = `${baseUrl}/sign/${created.id}?next=${encodeURIComponent(nextPath)}`

    return NextResponse.json({
      signatureRequestId: created.id,
      signatureLink,
      contractNumero: baseContract.numero,
      contractData: stripSignatureBinaries(contractData),
      signatureMode: created.signatureProvider,
    })
  } catch (error) {
    if (error instanceof DecennaleQuoteError) return NextResponse.json({ error: error.message }, { status: error.status })
    console.error("[api/sign/create-request]", safeLogMessage(error))
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Erreur lors de la création de la signature",
      },
      { status: 500 }
    )
  }
}
