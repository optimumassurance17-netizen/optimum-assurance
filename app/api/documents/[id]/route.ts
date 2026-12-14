import { NextRequest, NextResponse } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { loadDocumentExcerptById } from "@/lib/client-dossier-excerpt"
import { prisma } from "@/lib/prisma"
import { extractClientIdentityFromRecord } from "@/lib/client-identity-extract"
import { syncUserFromDocumentMergedData } from "@/lib/sync-user-document-identity"
import { resolveUserActivitiesHierarchy } from "@/lib/activity-hierarchy"
import { generateOptimizedExclusions } from "@/lib/optimized-exclusions"
import { getClientDevisAutonomyConfig } from "@/lib/client-devis-autonomy"
import { getDocumentDevisEdition } from "@/lib/document-devis-edition"
import {
  documentSyncsAccountIdentity,
  isClientQuoteEditionLocked,
  isContractCoverageLocked,
} from "@/lib/devis-edition"
import { stripSignatureBinaries } from "@/lib/esign/local-signature-fallback"
import { logAdminActivity } from "@/lib/admin-activity"
import { ANNUAL_YEAR } from "@/lib/decennale-2027"
import { isManualDocumentCoverageInForce } from "@/lib/manual-contract-activation-policy"
import { MANUAL_ATTESTATION_UNAVAILABLE, manualCertificateSelect } from "@/lib/manual-contract-activation-presentation"
import { annualEditionIsActive } from "@/lib/decennale-2027-service"
import {
  BLOCKING_QUOTE_PAYMENT_STATUSES,
  avenantFeeBlocksDocumentDelete,
  CLIENT_QUOTE_DELETE_ERRORS,
  clientQuoteDeleteRefusal,
  insuranceContractHasPayment,
  isClientDeletableStoredType,
  jsonFieldEqualsNeedles,
  paymentMetadataBlocksQuote,
} from "@/lib/client-quote-delete"
import {
  isReplacedDecennaleQuote,
  REPLACED_DECENNALE_QUOTE_ERROR,
  REPLACED_DECENNALE_QUOTE_STATUS,
} from "@/lib/decennale-quote-replacement-rules"

function parseDocumentData(value: string | null): Record<string, unknown> {
  try {
    return JSON.parse(value || "{}") as Record<string, unknown>
  } catch {
    return {}
  }
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Non authentifié" }, { status: 401 })
    }

    const { id } = await params

    const document = await loadDocumentExcerptById(id, session.user.id)

    if (!document) {
      return NextResponse.json({ error: "Document introuvable" }, { status: 404 })
    }
    if (isReplacedDecennaleQuote(document)) {
      return NextResponse.json({ error: REPLACED_DECENNALE_QUOTE_ERROR }, { status: 410 })
    }
    if (document.type === "attestation") {
      const current = await prisma.document.findFirst({
        where: { id: document.id, userId: session.user.id },
        select: { status: true, manualCertificate: manualCertificateSelect },
      })
      if (!current) return NextResponse.json({ error: "Document introuvable" }, { status: 404 })
      if (current.manualCertificate && !isManualDocumentCoverageInForce(current.manualCertificate, current.status)) {
        return NextResponse.json({ error: MANUAL_ATTESTATION_UNAVAILABLE }, { status: 403 })
      }
    }

    const data = stripSignatureBinaries(parseDocumentData(document.data))
    const identity = extractClientIdentityFromRecord(data)
    data.raisonSociale = identity.raisonSociale ?? data.raisonSociale
    data.email = identity.email ?? data.email
    data.telephone = identity.telephone ?? data.telephone
    data.siret = identity.siret ?? data.siret
    data.adresse = identity.adresse ?? data.adresse
    data.codePostal = identity.codePostal ?? data.codePostal
    data.ville = identity.ville ?? data.ville

    const allowDevisEdition = await getDocumentDevisEdition({
      documentId: document.id,
      userId: session.user.id,
    })
    const annualEdition = document.type === "attestation" && document.status === "valide"
      ? await prisma.decennaleAnnualEdition.findFirst({
        where: { documentId: id, year: ANNUAL_YEAR, firstAttemptAt: { not: null }, snapshot: { not: null } },
        select: { id: true, contractKey: true },
      }).catch((error: unknown) => {
        // Pendant le déploiement, l’attestation historique reste lisible même si
        // la table de campagne n’a pas encore été créée.
        if (error && typeof error === "object" && "code" in error && error.code === "P2021") return null
        throw error
      })
      : null
    const annualEditionId = annualEdition && await annualEditionIsActive({ ...annualEdition, document })
      ? annualEdition.id : null
    const manualOpening = document.type === "contrat" && Boolean(
      await prisma.insuranceContractManualActivation.findUnique({ where: { documentId: id }, select: { id: true } }),
    )
    return NextResponse.json({
      id: document.id,
      userId: document.userId,
      type: document.type,
      numero: document.numero,
      status: document.status,
      verificationToken: document.verificationToken,
      createdAt: document.createdAt,
      data,
      allowDevisEdition,
      annualEditionId,
      ...(manualOpening ? { manualOpening: true } : {}),
    })
  } catch (error) {
    console.error("Erreur récupération document:", error)
    return NextResponse.json(
      { error: "Erreur lors de la récupération" },
      { status: 500 }
    )
  }
}

/**
 * PATCH - Modification d'un devis/contrat depuis l'espace client connecté.
 * Champs autorisés: identité + activités + CA.
 */
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Non authentifié" }, { status: 401 })
    }

    const { id } = await params
    let body: unknown
    try {
      body = await request.json()
    } catch {
      return NextResponse.json({ error: "Corps JSON invalide" }, { status: 400 })
    }
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "Objet JSON attendu" }, { status: 400 })
    }

    const modifications = (body as { data?: unknown }).data
    if (!modifications || typeof modifications !== "object") {
      return NextResponse.json({ error: "data requis (objet)" }, { status: 400 })
    }

    const document = await prisma.document.findFirst({
      where: {
        id,
        userId: session.user.id,
        type: { in: ["devis", "devis_do", "contrat"] },
      },
      select: { id: true, userId: true, type: true, status: true, numero: true, data: true },
    })
    if (!document) {
      return NextResponse.json({ error: "Document introuvable" }, { status: 404 })
    }
    if (isReplacedDecennaleQuote(document)) {
      return NextResponse.json({ error: REPLACED_DECENNALE_QUOTE_ERROR }, { status: 410 })
    }

    const [devisAutonomy, allowDevisEdition] = await Promise.all([
      getClientDevisAutonomyConfig(session.user.id),
      getDocumentDevisEdition({ documentId: document.id, userId: session.user.id }),
    ])
    if (isClientQuoteEditionLocked(document.type, allowDevisEdition)) {
      return NextResponse.json(
        { error: "La modification de ce devis n'est pas autorisée. Contactez la gestion." },
        { status: 409 }
      )
    }

    if (isContractCoverageLocked(document.type, document.status, allowDevisEdition)) {
      return NextResponse.json(
        {
          error:
            "Contrat en vigueur : la modification est verrouillée. Contactez la gestion pour autoriser ce contrat.",
        },
        { status: 409 }
      )
    }

    const currentData = parseDocumentData(document.data)
    const editableKeys = [
      "raisonSociale",
      "siret",
      "adresse",
      "codePostal",
      "ville",
      "telephone",
      "representantLegal",
      "civilite",
      "activites",
      "chiffreAffaires",
    ] as const
    const incoming = modifications as Record<string, unknown>
    const filtered: Record<string, unknown> = {}

    for (const key of editableKeys) {
      if (!(key in incoming)) continue
      const value = incoming[key]
      if (value === undefined) continue
      if (key === "activites") {
        if (Array.isArray(value)) {
          filtered.activites = value
            .filter((item): item is string => typeof item === "string")
            .map((item) => item.trim())
            .filter(Boolean)
        } else if (typeof value === "string") {
          filtered.activites = value
            .split(/[,\n;]/)
            .map((item) => item.trim())
            .filter(Boolean)
        }
        continue
      }
      if (key === "chiffreAffaires") {
        const n = typeof value === "number" ? value : Number(value)
        if (Number.isFinite(n) && n >= 0) {
          filtered.chiffreAffaires = n
        }
        continue
      }
      filtered[key] = value
    }

    if (Object.keys(filtered).length === 0) {
      return NextResponse.json({ error: "Aucun champ modifiable fourni" }, { status: 400 })
    }

    const mergedData: Record<string, unknown> = { ...currentData, ...filtered }
    const forcedActivities =
      devisAutonomy.allowForcedActivities && devisAutonomy.forcedActivities.length > 0
        ? devisAutonomy.forcedActivities
        : []
    const shouldRebuildActivities = "activites" in filtered || forcedActivities.length > 0
    if (shouldRebuildActivities) {
      const baseActivities =
        "activites" in filtered
          ? filtered.activites
          : Array.isArray(currentData.activites)
            ? currentData.activites
            : typeof currentData.activites === "string"
              ? currentData.activites
                  .split(/[,\n;]/)
                  .map((item) => item.trim())
                  .filter(Boolean)
              : []
      const rawActivitiesFromInput = Array.isArray(baseActivities)
        ? baseActivities
        : typeof baseActivities === "string"
          ? baseActivities
              .split(/[,\n;]/)
              .map((item) => item.trim())
              .filter(Boolean)
          : []
      const rawActivities = [...new Set([...rawActivitiesFromInput, ...forcedActivities])]
      const hierarchy = await resolveUserActivitiesHierarchy(
        rawActivities.filter((item): item is string => typeof item === "string"),
        { userId: session.user.id }
      )
      if (!hierarchy.guaranteedActivitiesFlat.length) {
        return NextResponse.json(
          {
            error:
              "Aucune activité ne correspond à la nomenclature officielle. Merci de préciser vos activités.",
            unmatchedActivities: hierarchy.unmatched,
          },
          { status: 400 }
        )
      }
      const exclusions = generateOptimizedExclusions(
        hierarchy.guaranteedHierarchyLines.length
          ? hierarchy.guaranteedHierarchyLines
          : hierarchy.guaranteedActivitiesFlat,
        { selections: hierarchy.selections }
      )
      mergedData.activites = hierarchy.guaranteedHierarchyLines
      mergedData.activitesNormalisees = hierarchy.guaranteedActivitiesFlat
      mergedData.activitesHorsNomenclature = hierarchy.unmatched.map((item) => item.input)
      mergedData.alertsNomenclature = hierarchy.unmatched.map(
        (item) =>
          `Activité hors nomenclature: ${item.input}${
            item.suggestedActivity
              ? ` (suggestion: ${item.suggestedActivity.code} ${item.suggestedActivity.name})`
              : ""
          }`
      )
      mergedData.confidenceNomenclature = hierarchy.confidence
      mergedData.exclusionsOptimisees = exclusions.lines
      mergedData.exclusionScore = exclusions.score
      mergedData.activityExclusions = exclusions.lines
      mergedData.exclusions = exclusions.lines
      mergedData.activitesForcees = forcedActivities
    }
    const updated = await prisma.document.updateMany({
      where: { id: document.id, NOT: { type: "devis", status: REPLACED_DECENNALE_QUOTE_STATUS } },
      data: { data: JSON.stringify(mergedData) },
    })
    if (!updated.count) return NextResponse.json({ error: REPLACED_DECENNALE_QUOTE_ERROR }, { status: 410 })

    const identitySubset: Record<string, unknown> = {}
    for (const key of ["raisonSociale", "siret", "adresse", "codePostal", "ville", "telephone"]) {
      if (key in filtered) {
        identitySubset[key] = mergedData[key]
      }
    }
    if (documentSyncsAccountIdentity(document.type) && Object.keys(identitySubset).length > 0) {
      const sync = await syncUserFromDocumentMergedData(document.userId, identitySubset)
      if (!sync.ok) {
        await prisma.document.update({
          where: { id: document.id },
          data: { data: JSON.stringify(currentData) },
        })
        return NextResponse.json({ error: sync.error }, { status: sync.status })
      }
    }

    await prisma.adminActivityLog.create({
      data: {
        adminEmail: session.user.email || `client:${session.user.id}`,
        action: "client_document_update",
        targetType: "document",
        targetId: document.id,
        details: JSON.stringify({
          documentNumero: document.numero,
          documentType: document.type,
          changedKeys: Object.keys(filtered),
          lockedCoverage: false,
          allowDevisEditionOverride: allowDevisEdition,
          forcedActivitiesApplied: forcedActivities,
        }),
      },
    })

    return NextResponse.json({ ok: true, data: stripSignatureBinaries(mergedData) })
  } catch (error) {
    console.error("Erreur modification document client:", error)
    return NextResponse.json(
      { error: "Erreur lors de la modification" },
      { status: 500 }
    )
  }
}

/**
 * DELETE - Supprime un devis ou un contrat du client connecté.
 * Refusé seulement si un paiement est en cours ou déjà encaissé.
 */
export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Non authentifié" }, { status: 401 })
    }

    const { id } = await params
    const document = await prisma.document.findFirst({
      where: { id, userId: session.user.id },
      select: { id: true, type: true, numero: true, status: true },
    })
    if (!document) {
      return NextResponse.json({ error: "Document introuvable" }, { status: 404 })
    }
    if (isReplacedDecennaleQuote(document)) {
      return NextResponse.json({ error: REPLACED_DECENNALE_QUOTE_ERROR }, { status: 410 })
    }
    if (!isClientDeletableStoredType(document.type)) {
      return NextResponse.json({ error: CLIENT_QUOTE_DELETE_ERRORS.notQuote }, { status: 409 })
    }

    const sourceDevisNeedles = jsonFieldEqualsNeedles("sourceDevisId", document.id)
    const sourceNumeroNeedles = jsonFieldEqualsNeedles("sourceDevisNumero", document.numero)
    const signatureWhere = {
      userId: session.user.id,
      OR: [
        { contractNumero: document.numero },
        ...sourceDevisNeedles.map((needle) => ({ contractData: { contains: needle } })),
        ...sourceNumeroNeedles.map((needle) => ({ contractData: { contains: needle } })),
      ],
    }

    const refusal = await prisma.$transaction(async (tx) => {
      const [payments, fees, insurance] = await Promise.all([
        tx.payment.findMany({
          where: {
            userId: session.user.id,
            status: { in: [...BLOCKING_QUOTE_PAYMENT_STATUSES] },
          },
          select: { status: true, metadata: true },
        }),
        tx.avenantFee.findMany({
          where: { userId: session.user.id, documentId: document.id },
          select: { status: true },
        }),
        document.type === "contrat"
          ? tx.insuranceContract.findUnique({
              where: { contractNumber: document.numero },
              select: {
                id: true,
                userId: true,
                status: true,
                paidAt: true,
                lifecyclePayments: { select: { status: true } },
              },
            })
          : Promise.resolve(null),
      ])

      const ownedInsurance = insurance && insurance.userId === session.user.id ? insurance : null
      const message = clientQuoteDeleteRefusal({
        documentType: document.type,
        blockingPayment:
          payments.some((payment) =>
            paymentMetadataBlocksQuote(
              payment.metadata,
              payment.status,
              document.id,
              document.numero,
              document.type
            )
          ) ||
          fees.some((fee) => avenantFeeBlocksDocumentDelete(fee.status)) ||
          insuranceContractHasPayment(ownedInsurance),
      })
      if (message) return message

      const deleted = await tx.document.deleteMany({
        where: { id: document.id, NOT: { type: "devis", status: REPLACED_DECENNALE_QUOTE_STATUS } },
      })
      if (!deleted.count) return REPLACED_DECENNALE_QUOTE_ERROR
      await tx.pendingSignature.deleteMany({ where: signatureWhere })
      await tx.avenantFee.deleteMany({
        where: {
          userId: session.user.id,
          documentId: document.id,
          status: { notIn: ["paid", "open", "authorized"] },
        },
      })
      if (ownedInsurance) {
        await tx.insuranceContract.delete({ where: { id: ownedInsurance.id } })
      }
      return null
    })
    if (refusal) {
      return NextResponse.json({ error: refusal }, { status: 409 })
    }

    await logAdminActivity({
      adminEmail: session.user.email?.trim() || `client:${session.user.id}`,
      action: "client_quote_deleted",
      targetType: "user",
      targetId: session.user.id,
      details: {
        documentId: document.id,
        documentNumero: document.numero,
        documentType: document.type,
      },
    })

    return NextResponse.json({ ok: true })
  } catch (error) {
    console.error("Erreur suppression devis client:", error)
    return NextResponse.json(
      { error: "Erreur lors de la suppression" },
      { status: 500 }
    )
  }
}
