import { getServerSession } from "next-auth"
import { NextResponse } from "next/server"
import { isAdmin } from "@/lib/admin"
import { authOptions } from "@/lib/auth"
import { sendEmail } from "@/lib/email"
import { standaloneSepaActivationScope, STANDALONE_SEPA_MANDATE_ACTION } from "@/lib/manual-activation-sepa"
import { prisma } from "@/lib/prisma"
import { SITE_URL } from "@/lib/site-url"

const action = "manual_activation_sepa_reminder"

export async function POST(request: Request, { params }: { params: Promise<{ id: string; contractId: string }> }) {
  const session = await getServerSession(authOptions)
  const actor = session?.user?.email
  if (!actor || !isAdmin(session)) return NextResponse.json({ error: "Accès refusé." }, { status: 403 })
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return NextResponse.json({ error: "Format de requête invalide." }, { status: 415 })
  }
  const { id, contractId } = await params
  try {
    const result = await prisma.$transaction(async (tx) => {
      const activation = await tx.insuranceContractManualActivation.findFirst({
        where: { AND: [standaloneSepaActivationScope(id), { OR: [{ contractId }, { documentId: contractId }] }] },
        select: { id: true, contract: { select: { contractNumber: true } }, document: { select: { numero: true } } },
      })
      if (!activation) return "not-found"
      const activationId = activation.id
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`standalone-sepa:${activationId}`}))`
      const recorded = await tx.adminActivityLog.findFirst({
        where: { action: STANDALONE_SEPA_MANDATE_ACTION, targetType: "insurance_contract_manual_activation", targetId: activationId },
        select: { id: true },
      })
      if (recorded) return "recorded"
      const user = await tx.user.findUnique({ where: { id }, select: { email: true } })
      if (!user?.email) return "not-found"
      const hour = Math.floor(Date.now() / 3_600_000)
      const bucket = new Date(hour * 3_600_000)
      const recent = await tx.adminActivityLog.findFirst({
        where: { action, targetType: "user", targetId: id, createdAt: { gte: bucket },
          details: { contains: `"activationId":"${activationId}"`, endsWith: `"sent":true}` } },
        select: { id: true },
      })
      if (recent) return "recent"
      const link = `${SITE_URL}/mandat-sepa/independant?contrat=${encodeURIComponent(activation.id)}`
      const reference = activation.contract?.contractNumber ?? activation.document?.numero
      const sent = await sendEmail({
        to: user.email,
        subject: "Optimum Assurance – Signature de votre mandat SEPA",
        text: `Bonjour,\n\nVous pouvez signer le mandat SEPA de votre contrat ${reference} depuis votre espace client :\n${link}\n\nCette signature ne déclenche aucun prélèvement et ne modifie pas votre garantie.\n\nCordialement,\nLe service gestion\nOptimum Assurance`,
        idempotencyKey: `standalone-sepa-reminder-${activationId}-${hour}`,
      }).catch(() => false)
      await tx.adminActivityLog.create({ data: {
        adminEmail: actor, action, targetType: "user", targetId: id,
        details: JSON.stringify({ activationId, reference, sent }),
      } })
      return sent ? "sent" : "failed"
    }, { timeout: 12_000 })
    if (result === "not-found") return NextResponse.json({ error: "Contrat introuvable ou non éligible." }, { status: 404 })
    if (result === "recorded") return NextResponse.json({ error: "Un mandat a déjà été enregistré pour ce contrat." }, { status: 409 })
    if (result === "failed") return NextResponse.json({ error: "L’envoi n’a pas pu être confirmé." }, { status: 502 })
    return NextResponse.json({ sent: true, alreadySent: result === "recent" })
  } catch {
    return NextResponse.json({ error: "La relance n’a pas pu être confirmée. Réessayez." }, { status: 503 })
  }
}
