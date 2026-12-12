import { NextRequest, NextResponse } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { isAdmin } from "@/lib/admin"
import { prisma } from "@/lib/prisma"
import { lockDecennaleQuoteDossier } from "@/lib/decennale-quote-replacement.server"
import { lockDoQuoteForSignature } from "@/lib/do-quote-signature-lock"
import { doQuotePaymentAllowed, isDoQuoteSignatureData } from "@/lib/do-quote-signature-rules"
import { readContractObject } from "@/lib/esign/local-signature-fallback"

export const runtime = "nodejs"

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Annule une signature en attente et libère le client pour une nouvelle invitation. */
export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ signatureRequestId: string }> }
) {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user?.id || !isAdmin(session)) {
      return NextResponse.json({ error: "Accès refusé" }, { status: 403 })
    }

    const { signatureRequestId: raw } = await params
    const signatureRequestId = raw?.trim() ?? ""
    if (!UUID_RE.test(signatureRequestId)) {
      return NextResponse.json({ error: "Identifiant de demande invalide" }, { status: 400 })
    }

    const adminEmail = session.user.email || "admin"
    const result = await prisma.$transaction(async (tx) => {
      const pending = await tx.pendingSignature.findUnique({
        where: { signatureRequestId },
        select: { id: true, userId: true, contractData: true, contractNumero: true },
      })
      if (!pending) return "missing"

      const data = readContractObject(pending.contractData)
      // Même ordre de verrous que la finalisation : dossier, puis invitation.
      if (isDoQuoteSignatureData(data)) {
        const contract = await lockDoQuoteForSignature(tx, data.insuranceContractId.trim())
        if (contract && (contract.userId !== pending.userId || doQuotePaymentAllowed("do", contract.signedQuoteStorageKey))) {
          return "conflict"
        }
      } else if (data?.customUploadedDevisFlow !== true) {
        await lockDecennaleQuoteDossier(tx, pending.userId)
        // Une ancienne version pouvait archiver le contrat avant de consommer l'invitation.
        const signed = await tx.document.findUnique({
          where: { numero: pending.contractNumero, userId: pending.userId, type: "contrat" },
          select: { data: true },
        })
        if (readContractObject(signed?.data)?.decennaleSignatureRequestId === signatureRequestId) return "conflict"
      }

      const deleted = await tx.pendingSignature.deleteMany({
        where: { id: pending.id, userId: pending.userId, signatureRequestId },
      })
      if (deleted.count === 0) return "missing"

      await tx.adminActivityLog.create({
        data: {
          adminEmail,
          action: "pending_signature_cancelled",
          targetType: "pending_signature",
          targetId: signatureRequestId,
          details: JSON.stringify({ userId: pending.userId }),
        },
      })
      return "cancelled"
    })
    if (result === "missing") {
      return NextResponse.json(
        { error: "Demande introuvable ou déjà finalisée (contrat créé ou déjà annulée)." },
        { status: 404 }
      )
    }
    if (result === "conflict") {
      return NextResponse.json(
        { error: "Une signature est déjà enregistrée ou le dossier a changé. Vérifiez le dossier." },
        { status: 409 }
      )
    }

    return NextResponse.json({ ok: true, message: "Demande de signature annulée." })
  } catch (e) {
    console.error("[gestion/pending-signatures DELETE]", e)
    return NextResponse.json({ error: "Annulation impossible." }, { status: 500 })
  }
}
