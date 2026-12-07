import { NextRequest, NextResponse } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { prisma } from "@/lib/prisma"
import { asJsonObject } from "@/lib/json-object"
import { getNextNumero } from "@/lib/documents"
import { resolveUserActivitiesHierarchy } from "@/lib/activity-hierarchy"
import { generateOptimizedExclusions } from "@/lib/optimized-exclusions"

export async function POST(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Non authentifié" }, { status: 401 })
    }

    const body = asJsonObject<{ type?: string; data?: unknown; numero?: string; paymentId?: string }>(
      await request.json()
    )
    const { type, data, numero: customNumero } = body

    if (!type || !["devis", "contrat", "attestation"].includes(type)) {
      return NextResponse.json({ error: "Type invalide" }, { status: 400 })
    }

    if (type !== "devis") {
      // Compatibilité avec un onglet ouvert avant la mise à jour : lecture du document
      // existant seulement. La signature et le paiement ne sont finalisés que côté serveur.
      const paymentId = typeof body.paymentId === "string" ? body.paymentId.trim() : ""
      const reference = type === "contrat" && typeof customNumero === "string" && customNumero.trim()
        ? { numero: customNumero.trim() }
        : type === "attestation" && /^tr_[A-Za-z0-9]+$/.test(paymentId)
          ? { data: { contains: `"molliePaymentId":${JSON.stringify(paymentId)}` } }
          : null
      if (reference) {
        const existing = await prisma.document.findFirst({
          where: { userId: session.user.id, type, ...reference },
          select: { id: true, numero: true, verificationToken: true },
        })
        if (existing) return NextResponse.json(existing)
      }
      return NextResponse.json({ error: "Le document est finalisé côté serveur." }, { status: 409 })
    }

    const numero =
      customNumero && typeof customNumero === "string" && customNumero.length > 0
        ? customNumero
        : await getNextNumero(type)

    let normalizedData: unknown = data
    if (data && typeof data === "object" && !Array.isArray(data)) {
      const dataRecord = { ...(data as Record<string, unknown>) }
      const activitesInput = Array.isArray(dataRecord.activites)
        ? dataRecord.activites
            .filter((value): value is string => typeof value === "string")
            .map((value) => value.trim())
            .filter((value) => value.length > 0)
        : []

      if (activitesInput.length > 0) {
        const hierarchy = await resolveUserActivitiesHierarchy(activitesInput, {
          userId: session.user.id,
        })
        if (hierarchy.guaranteedHierarchyLines.length > 0) {
          const optimizedExclusions = generateOptimizedExclusions(
            hierarchy.guaranteedHierarchyLines,
            { selections: hierarchy.selections }
          )
          dataRecord.activites = hierarchy.guaranteedHierarchyLines
          dataRecord.activitesStructurees = hierarchy.guaranteedHierarchyLines
          dataRecord.activitesNormalisees = hierarchy.guaranteedActivitiesFlat
          dataRecord.confidenceNomenclature = hierarchy.confidence
          dataRecord.activitesHorsNomenclature = hierarchy.unmatched.map((item) => item.input)
          dataRecord.alertsNomenclature = hierarchy.unmatched.map(
            (item) =>
              `Activité hors nomenclature: ${item.input}${
                item.suggestedActivity
                  ? ` (suggestion: ${item.suggestedActivity.code} ${item.suggestedActivity.name})`
                  : ""
              }`
          )
          dataRecord.exclusionsOptimisees = optimizedExclusions.lines
          dataRecord.exclusionScore = optimizedExclusions.score
          dataRecord.activityExclusions = optimizedExclusions.lines
          dataRecord.exclusions = optimizedExclusions.lines
        }
      }
      normalizedData = dataRecord
    }

    const document = await prisma.document.create({
      data: {
        userId: session.user.id,
        type,
        numero,
        data: JSON.stringify(normalizedData),
      },
    })

    return NextResponse.json({
      id: document.id,
      numero: document.numero,
      verificationToken: document.verificationToken,
    })
  } catch (error) {
    console.error("Erreur création document:", error)
    return NextResponse.json(
      { error: "Erreur lors de la création" },
      { status: 500 }
    )
  }
}
