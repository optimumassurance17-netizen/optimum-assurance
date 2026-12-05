import { NextRequest, NextResponse } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { isAdmin } from "@/lib/admin"
import { loadDocumentExcerpts } from "@/lib/client-dossier-excerpt"
import { parseJsonObject } from "@/lib/decennale-contract-data"
import { stripSignatureBinaries } from "@/lib/esign/local-signature-fallback"
import { prisma } from "@/lib/prisma"
import { getNextNumero } from "@/lib/documents"
import { logAdminActivity } from "@/lib/admin-activity"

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
    const payload = body as Record<string, unknown>
    const userId = typeof payload.userId === "string" ? payload.userId.trim() : ""
    const contractNumero =
      typeof payload.contractNumero === "string" ? payload.contractNumero.trim() : ""
    const modifications =
      payload.modifications && typeof payload.modifications === "object"
        ? (payload.modifications as Record<string, unknown>)
        : null
    const motif = typeof payload.motif === "string" ? payload.motif.trim() : ""

    if (!userId || !contractNumero || !modifications) {
      return NextResponse.json(
        { error: "userId, contractNumero et modifications requis" },
        { status: 400 }
      )
    }

    const contracts = await loadDocumentExcerpts({ userId, limit: 40 })
    const contract = contracts.find((row) => row.type === "contrat" && row.numero === contractNumero)

    if (!contract) {
      return NextResponse.json({ error: "Contrat introuvable" }, { status: 404 })
    }

    const contractData = stripSignatureBinaries(parseJsonObject(contract.data))
    const mergedData = {
      ...contractData,
      ...modifications,
      contractNumero,
      motifAvenant: motif || "Modification contractuelle",
      dateAvenant: new Date().toLocaleDateString("fr-FR"),
      fraisAvenant: 60,
      fraisAvenantReport: "Les frais de 60 € seront automatiquement reportés sur la prochaine échéance de prélèvement.",
    }

    const numero = await getNextNumero("avenant")

    const document = await prisma.document.create({
      data: {
        userId,
        type: "avenant",
        numero,
        data: JSON.stringify(mergedData),
      },
    })

    await prisma.avenantFee.create({
      data: {
        userId,
        documentId: document.id,
        amount: 60,
        status: "pending",
      },
    })

    await logAdminActivity({
      adminEmail: session.user.email || "admin",
      action: "dda_avenant_created",
      targetType: "document",
      targetId: document.id,
      details: {
        numero: document.numero,
        contractNumero,
        motif: motif || "Modification contractuelle",
        modifiedKeys: Object.keys(modifications),
        requirementSummary:
          "Demande d’avenant suite à évolution de situation déclarée par le client.",
        recommendationSummary:
          "Maintien du produit en cours avec adaptation des paramètres contractuels (avenant).",
        adequacyConfirmed: true,
        produit: "avenant",
      },
    })

    return NextResponse.json({
      id: document.id,
      numero: document.numero,
    })
  } catch (error) {
    console.error("Erreur création avenant:", error)
    return NextResponse.json(
      { error: "Erreur lors de la création" },
      { status: 500 }
    )
  }
}
