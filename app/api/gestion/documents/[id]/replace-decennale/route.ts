import { getServerSession } from "next-auth"
import { NextResponse } from "next/server"
import { isAdmin } from "@/lib/admin"
import { authOptions } from "@/lib/auth"
import { DecennaleQuoteError, replaceDecennaleQuote } from "@/lib/decennale-quote-replacement.server"
import { prisma } from "@/lib/prisma"

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id || !isAdmin(session)) return NextResponse.json({ error: "Accès refusé" }, { status: 403 })

  const body: unknown = await request.json().catch(() => null)
  if (!body || typeof body !== "object" || !("data" in body) ||
    !body.data || typeof body.data !== "object" || Array.isArray(body.data)) {
    return NextResponse.json({ error: "Données du nouveau devis requises." }, { status: 400 })
  }

  try {
    const { id } = await params
    const old = await prisma.document.findFirst({ where: { id, type: "devis" }, select: { userId: true } })
    if (!old) return NextResponse.json({ error: "Devis décennale introuvable." }, { status: 404 })
    const created = await replaceDecennaleQuote({
      oldId: id,
      userId: old.userId,
      adminEmail: session.user.email || "admin",
      data: body.data,
    })
    return NextResponse.json(created, { status: 201 })
  } catch (error) {
    if (error instanceof DecennaleQuoteError) return NextResponse.json({ error: error.message }, { status: error.status })
    if (typeof error === "object" && error !== null && "code" in error && error.code === "P2002") {
      return NextResponse.json({ error: "Un autre devis vient d’être créé. Réessayez le remplacement." }, { status: 409 })
    }
    console.error("[replace-decennale]", error)
    return NextResponse.json({ error: "Le nouveau devis n’a pas pu être enregistré." }, { status: 500 })
  }
}
