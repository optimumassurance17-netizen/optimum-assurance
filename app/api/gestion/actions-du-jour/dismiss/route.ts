import { NextRequest, NextResponse } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { isAdmin } from "@/lib/admin"
import { prisma } from "@/lib/prisma"

function startOfUtcDay(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()))
}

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

    const actionId = typeof (body as { actionId?: unknown }).actionId === "string"
      ? (body as { actionId?: string }).actionId?.trim() ?? ""
      : ""

    if (!actionId || actionId.length > 160) {
      return NextResponse.json({ error: "actionId invalide" }, { status: 400 })
    }

    const adminEmail = session.user.email || "admin"
    const dismissed = await prisma.$transaction(async (tx) => {
      // L’écriture du journal est le changement d’état, elle doit précéder toute confirmation.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('dashboard-action-dismissed'), hashtext(${actionId}))`
      const now = new Date()
      const target = {
        action: "dashboard_action_dismissed",
        targetType: "dashboard_action",
        targetId: actionId,
      }
      const already = await tx.adminActivityLog.findFirst({
        where: { ...target, createdAt: { gte: startOfUtcDay(now) } },
        select: { id: true },
      })
      if (already) return false
      await tx.adminActivityLog.create({
        data: { ...target, adminEmail, createdAt: now, details: JSON.stringify({ dayKey: now.toISOString().slice(0, 10) }) },
      })
      return true
    }, { isolationLevel: "ReadCommitted" })

    return NextResponse.json(dismissed ? { ok: true, dismissed: true } : { ok: true, alreadyDismissed: true })
  } catch (error) {
    console.error("[gestion/actions-du-jour/dismiss]", error)
    return NextResponse.json({ error: "Erreur serveur" }, { status: 500 })
  }
}
