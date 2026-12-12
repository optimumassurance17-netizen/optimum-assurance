import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import bcrypt from "bcryptjs"

export async function POST(request: NextRequest) {
  try {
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
    const token = typeof raw.token === "string" ? raw.token.trim() : ""
    const password = typeof raw.password === "string" ? raw.password : ""

    if (!token || !password) {
      return NextResponse.json({ error: "Token et mot de passe requis" }, { status: 400 })
    }
    if (password.length < 8) {
      return NextResponse.json({ error: "Le mot de passe doit contenir au moins 8 caractères" }, { status: 400 })
    }

    const invalidLink = () => NextResponse.json({ error: "Lien invalide ou expiré" }, { status: 400 })
    const resetRecord = await prisma.passwordResetToken.findUnique({
      where: { token },
      select: { id: true, expiresAt: true, userId: true },
    })
    if (!resetRecord || resetRecord.expiresAt <= new Date()) return invalidLink()

    const passwordHash = await bcrypt.hash(password, 10)
    const updated = await prisma.$transaction(async (tx) => {
      // Une seule requête peut consommer ce lien. Une erreur d’écriture annule aussi sa consommation.
      const { count } = await tx.passwordResetToken.deleteMany({
        where: { id: resetRecord.id, expiresAt: { gt: new Date() } },
      })
      if (count !== 1) return false
      await tx.user.update({
        where: { id: resetRecord.userId },
        data: { passwordHash },
        select: { id: true },
      })
      return true
    })
    if (!updated) return invalidLink()

    return NextResponse.json({ ok: true })
  } catch (error) {
    console.error("Erreur reset-password:", error)
    return NextResponse.json({ error: "Erreur" }, { status: 500 })
  }
}
