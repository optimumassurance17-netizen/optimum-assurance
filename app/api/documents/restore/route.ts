import { NextRequest, NextResponse } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { isAdmin } from "@/lib/admin"
import { prisma } from "@/lib/prisma"
import { asJsonObject } from "@/lib/json-object"

const DECENNALE_ATTESTATION_TYPES = ["attestation", "attestation_nominative"] as const

export async function POST(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Non authentifié" }, { status: 401 })
    }
    if (!isAdmin(session)) {
      return NextResponse.json({ error: "La remise en vigueur est vérifiée côté serveur." }, { status: 403 })
    }

    const body = asJsonObject<{ attestationId?: string }>(await request.json())
    const { attestationId } = body

    if (!attestationId) {
      return NextResponse.json({ error: "attestationId requis" }, { status: 400 })
    }

    const document = await prisma.document.findFirst({
      where: {
        id: attestationId,
        userId: session.user.id,
        type: { in: [...DECENNALE_ATTESTATION_TYPES] },
        status: "suspendu",
      },
    })

    if (!document) {
      return NextResponse.json({ error: "Attestation introuvable" }, { status: 404 })
    }

    await prisma.document.update({
      where: { id: attestationId },
      data: { status: "valide" },
    })

    return NextResponse.json({ ok: true })
  } catch (error) {
    console.error("Erreur restauration attestation:", error)
    return NextResponse.json(
      { error: "Erreur lors de la restauration" },
      { status: 500 }
    )
  }
}
