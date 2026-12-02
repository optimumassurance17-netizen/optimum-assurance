import { NextResponse } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { isAdmin } from "@/lib/admin"
import { prisma } from "@/lib/prisma"
import { logAdminActivity } from "@/lib/admin-activity"

function readRaisonSociale(data: string): string | null {
  try {
    const parsed = JSON.parse(data || "{}") as { raisonSociale?: unknown }
    if (typeof parsed.raisonSociale !== "string") return null
    const normalized = parsed.raisonSociale.trim()
    return normalized.length > 0 ? normalized : null
  } catch {
    return null
  }
}

/** Supprime un brouillon de devis (lien de reprise) depuis l'espace gestion. */
export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user?.id || !isAdmin(session)) {
      return NextResponse.json({ error: "Accès refusé" }, { status: 403 })
    }

    const { id } = await params
    const draftId = id?.trim()
    if (!draftId) {
      return NextResponse.json({ error: "Identifiant requis" }, { status: 400 })
    }

    const draft = await prisma.devisDraft.findUnique({
      where: { id: draftId },
      select: { id: true, email: true, produit: true, data: true },
    })
    if (!draft) {
      return NextResponse.json({ error: "Brouillon introuvable" }, { status: 404 })
    }

    await prisma.devisDraft.delete({ where: { id: draft.id } })

    await logAdminActivity({
      adminEmail: session.user.email || "admin",
      action: "gestion_quote_draft_deleted",
      targetType: "devis_draft",
      targetId: draft.id,
      details: {
        email: draft.email,
        produit: draft.produit,
        raisonSociale: readRaisonSociale(draft.data),
      },
    })

    return NextResponse.json({ ok: true, message: "Brouillon supprimé." })
  } catch (error) {
    console.error("[gestion/devis-drafts DELETE]", error)
    return NextResponse.json({ error: "Erreur lors de la suppression" }, { status: 500 })
  }
}
