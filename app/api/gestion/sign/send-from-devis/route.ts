import { NextRequest, NextResponse } from "next/server"
import { getServerSession } from "next-auth"
import React from "react"
import { renderToBuffer } from "@react-pdf/renderer"
import { authOptions } from "@/lib/auth"
import { isAdmin } from "@/lib/admin"
import { prisma } from "@/lib/prisma"
import { getNextNumero } from "@/lib/documents"
import { ContratPDF } from "@/components/pdf/ContratPDF"
import {
  buildContractDataFromDevisForSignature,
  validateDevisContractData,
} from "@/lib/gestion-contract-from-devis"
import { createSignRequestWithFallback } from "@/lib/esign/create-sign-request-with-fallback"
import { safeLogMessage } from "@/lib/esign/local-signature-fallback"
import { EMAIL_TEMPLATES, emailNotSentBody, sendEmail } from "@/lib/email"
import { logAdminActivity } from "@/lib/admin-activity"
import { validateSignatureQualityGate } from "@/lib/signature-quality-gates"
import { resolveUserActivitiesHierarchy } from "@/lib/activity-hierarchy"
import { generateOptimizedExclusions } from "@/lib/optimized-exclusions"
import { isQuoteExpired, quoteStillValidSince, QUOTE_EXPIRED_ERROR } from "@/lib/quote-validity"
import { loadPendingSignatureExcerpts } from "@/lib/client-dossier-excerpt"
import { isDecennalePendingSignatureData } from "@/lib/decennale-contract-data"
import { assertSignableDecennaleQuote, DecennaleQuoteError, withDecennaleQuoteLock } from "@/lib/decennale-quote-replacement.server"
import { isReplacedDecennaleQuote, REPLACED_DECENNALE_QUOTE_ERROR } from "@/lib/decennale-quote-replacement-rules"

export const runtime = "nodejs"

/**
 * Admin : à partir d’un document **devis** décennale, génère le contrat PDF, crée une demande
 * de signature locale et envoie le lien `/sign/[id]` par email.
 */
export async function POST(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user?.id || !isAdmin(session)) {
      return NextResponse.json({ error: "Accès refusé" }, { status: 403 })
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
    const payload = body as { documentId?: unknown }
    const documentId = typeof payload.documentId === "string" ? payload.documentId.trim() : ""
    if (!documentId) {
      return NextResponse.json({ error: "documentId requis" }, { status: 400 })
    }

    const doc = await prisma.document.findUnique({
      where: { id: documentId },
      include: {
        user: {
          select: {
            id: true,
            email: true,
            raisonSociale: true,
            siret: true,
            adresse: true,
            codePostal: true,
            ville: true,
          },
        },
      },
    })

    if (!doc || doc.type !== "devis") {
      return NextResponse.json(
        { error: "Document introuvable ou ce n’est pas un devis décennale." },
        { status: 404 }
      )
    }
    if (isReplacedDecennaleQuote(doc)) {
      return NextResponse.json({ error: REPLACED_DECENNALE_QUOTE_ERROR }, { status: 410 })
    }
    if (isQuoteExpired(doc.createdAt)) {
      return NextResponse.json({ error: QUOTE_EXPIRED_ERROR }, { status: 410 })
    }

    let devisData: Record<string, unknown> = {}
    try {
      devisData = JSON.parse(doc.data || "{}") as Record<string, unknown>
    } catch {
      return NextResponse.json({ error: "Données du devis invalides" }, { status: 400 })
    }

    const contractNumero = await getNextNumero("contrat")
    const baseContract = buildContractDataFromDevisForSignature(devisData, doc.user, contractNumero, {
      id: doc.id,
      numero: doc.numero,
    })
    const sourceActivities = Array.isArray(baseContract.activites)
      ? (baseContract.activites as unknown[])
          .filter((item): item is string => typeof item === "string")
          .map((item) => item.trim())
          .filter(Boolean)
      : []
    if (!sourceActivities.length) {
      return NextResponse.json({ error: "Au moins une activité est requise." }, { status: 400 })
    }
    const hierarchy = await resolveUserActivitiesHierarchy(sourceActivities, {
      userId: doc.userId,
    })
    if (!hierarchy.guaranteedHierarchyLines.length) {
      return NextResponse.json(
        {
          error:
            "Aucune activité ne correspond à la nomenclature officielle. Merci d'ajuster les activités du devis.",
          unmatchedActivities: hierarchy.unmatched,
        },
        { status: 400 }
      )
    }
    baseContract.activites = hierarchy.guaranteedHierarchyLines
    baseContract.activitesNormalisees = hierarchy.guaranteedActivitiesFlat
    const optimizedExclusions = generateOptimizedExclusions(
      hierarchy.guaranteedHierarchyLines.length
        ? hierarchy.guaranteedHierarchyLines
        : hierarchy.guaranteedActivitiesFlat,
      { selections: hierarchy.selections }
    )
    baseContract.exclusionsOptimisees = optimizedExclusions.lines
    baseContract.exclusionScore = optimizedExclusions.score
    baseContract.activitesHorsNomenclature = hierarchy.unmatched.map((item) => item.input)
    baseContract.alertsNomenclature = hierarchy.unmatched.map(
      (item) =>
        `Activité hors nomenclature: ${item.input}${
          item.suggestedActivity
            ? ` (suggestion: ${item.suggestedActivity.code} ${item.suggestedActivity.name})`
            : ""
        }`
    )
    baseContract.confidenceNomenclature = hierarchy.confidence

    const validationError = validateDevisContractData(baseContract)
    if (validationError) {
      return NextResponse.json({ error: validationError }, { status: 400 })
    }
    const qualityError = validateSignatureQualityGate({
      flow: "decennale",
      annualTtc: Number(baseContract.primeAnnuelle),
      periodicity: "mensuel",
      clientLabel: String(baseContract.raisonSociale || doc.user.raisonSociale || doc.user.email || "Client"),
      reference: String(baseContract.numero || contractNumero),
      email: String(baseContract.email || doc.user.email || ""),
      address: [baseContract.adresse, baseContract.codePostal, baseContract.ville]
        .map((v) => String(v || "").trim())
        .filter(Boolean)
        .join(" "),
      siret: String(baseContract.siret || ""),
      legalRepresentative: String(baseContract.representantLegal || ""),
      activitiesCount: Array.isArray(baseContract.activites) ? baseContract.activites.length : 0,
    })
    if (qualityError) {
      return NextResponse.json(
        {
          error: qualityError,
        },
        { status: 400 }
      )
    }

    const pending = await loadPendingSignatureExcerpts(doc.userId, {
      since: quoteStillValidSince(),
    })
    if (pending.some((row) => !isQuoteExpired(row.createdAt) && isDecennalePendingSignatureData(row.contractData))) {
      return NextResponse.json(
        {
          error:
            "Une demande de signature est déjà en attente pour ce client. Finalisez ou annulez-la avant d’en créer une nouvelle.",
        },
        { status: 409 }
      )
    }

    const pdfElement = React.createElement(ContratPDF, {
      numero: contractNumero,
      data: baseContract as React.ComponentProps<typeof ContratPDF>["data"],
    })
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const pdfBuffer = Buffer.from(await renderToBuffer(pdfElement as any))

    const baseUrl = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000"
    const created = await createSignRequestWithFallback(pdfBuffer)
    const signRequestId = created.id
    const contractData = {
      ...baseContract,
      signatureRecipientEmail: doc.user.email,
      signatureProvider: created.signatureProvider,
      ...(created.fallbackPdfBase64 ? { fallbackPdfBase64: created.fallbackPdfBase64 } : {}),
    }

    await withDecennaleQuoteLock(doc.userId, async (tx) => {
      const currentQuote = await assertSignableDecennaleQuote(tx, doc.userId, doc.id)
      if (currentQuote.data !== doc.data) {
        throw new DecennaleQuoteError("Le devis a été modifié. Rechargez-le avant d’envoyer la signature.", 409)
      }
      const current = await loadPendingSignatureExcerpts(doc.userId, { since: quoteStillValidSince() }, tx)
      if (current.some((row) => isDecennalePendingSignatureData(row.contractData))) {
        throw new DecennaleQuoteError("Une demande de signature est déjà en attente pour ce client.", 409)
      }
      await tx.pendingSignature.create({
        data: {
          signatureRequestId: signRequestId,
          userId: doc.userId,
          contractData: JSON.stringify(contractData),
          contractNumero,
        },
      })
    })

    const nextPath = "/mandat-sepa"
    const signatureLink = `${baseUrl}/sign/${signRequestId}?next=${encodeURIComponent(nextPath)}`

    const raison = String(baseContract.raisonSociale || doc.user.raisonSociale || doc.user.email)
    const tpl = EMAIL_TEMPLATES.invitationSignatureDecennale(raison, signatureLink, doc.numero)
    const sent = await sendEmail({
      to: doc.user.email,
      subject: tpl.subject,
      text: tpl.text,
      html: tpl.html,
    })
    if (!sent) {
      await prisma.pendingSignature.deleteMany({ where: { signatureRequestId: signRequestId } })
      return NextResponse.json(emailNotSentBody())
    }

    await logAdminActivity({
      adminEmail: session.user.email || "admin",
      action: "signature_send_from_devis",
      targetType: "document",
      targetId: doc.id,
      details: { contractNumero, signatureRequestId: signRequestId, clientUserId: doc.userId },
    })

    return NextResponse.json({
      ok: true,
      signatureRequestId: signRequestId,
      contractNumero,
      signatureLink,
    })
  } catch (error) {
    if (error instanceof DecennaleQuoteError) return NextResponse.json({ error: error.message }, { status: error.status })
    console.error("[gestion/sign/send-from-devis]", safeLogMessage(error))
    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : "Erreur lors de la création de la signature",
      },
      { status: 500 }
    )
  }
}
