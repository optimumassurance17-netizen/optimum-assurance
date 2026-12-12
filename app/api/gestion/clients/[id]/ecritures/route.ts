import { getServerSession } from "next-auth"
import { NextResponse } from "next/server"
import { isAdmin } from "@/lib/admin"
import { authOptions } from "@/lib/auth"
import { stringRecordFromMetadata } from "@/lib/client-echeances"
import { MANUAL_PAYMENT_TYPE } from "@/lib/manual-payment-input"
import { prisma } from "@/lib/prisma"

const limit = 10_000
const selectPayment = {
  id: true, molliePaymentId: true, createdAt: true, paidAt: true, amount: true, status: true,
} as const

function csvCell(value: string) {
  const text = value.replace(/[\u0000-\u001f\u007f]/g, " ")
  // Les références et numéros de contrat restent du texte lors d'une ouverture dans un tableur.
  const looksLikeNumber = /^-\d+,\d{2}$/.test(text)
  const safe = !looksLikeNumber && /^[\s\uFEFF]*[=+\-@]/.test(text) ? `'${text}` : text
  return `"${safe.replaceAll('"', '""')}"`
}

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user?.id || !isAdmin(session)) return NextResponse.json({ error: "Accès refusé" }, { status: 403 })
    const { id } = await params
    const [user, payments, contractPayments] = await prisma.$transaction([
      prisma.user.findUnique({ where: { id }, select: { id: true } }),
      prisma.payment.findMany({ where: { userId: id }, select: { ...selectPayment, metadata: true }, take: limit + 1 }),
      prisma.contractLifecyclePayment.findMany({
        where: { contract: { userId: id } },
        select: { ...selectPayment, contract: { select: { contractNumber: true } } },
        take: limit + 1,
      }),
    ], { isolationLevel: "RepeatableRead" })
    if (!user) return NextResponse.json({ error: "Client introuvable" }, { status: 404 })
    if (payments.length + contractPayments.length > limit) {
      return NextResponse.json({ error: "Plus de 10 000 écritures : l’export ne peut pas être produit sans être tronqué." }, { status: 409 })
    }

    const rows = [
      ...payments.map((payment) => ({
        ...payment,
        source: stringRecordFromMetadata(payment.metadata).type === MANUAL_PAYMENT_TYPE ? "Demande manuelle" : "Fiche client",
        contractNumber: "",
      })),
      ...contractPayments.map((payment) => ({
        ...payment, source: "Contrat plateforme", contractNumber: payment.contract.contractNumber,
      })),
    ].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || a.id.localeCompare(b.id))
    const lines = [
      ["Origine", "Identifiant de ligne", "Contrat", "Référence de règlement", "Montant enregistré", "Devise",
        "Statut local", "Création (UTC)", "Date de règlement enregistrée (UTC)"],
      ...rows.map((row) => [
        row.source, row.id, row.contractNumber, row.molliePaymentId,
        Number.isFinite(row.amount) ? row.amount.toFixed(2).replace(".", ",") : "", "EUR",
        row.status, row.createdAt.toISOString(), row.paidAt?.toISOString() ?? "",
      ]),
    ].map((line) => line.map(csvCell).join(";"))

    return new NextResponse(`\uFEFF${lines.join("\r\n")}\r\n`, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="ecritures-client.csv"',
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    })
  } catch (error) {
    console.error("[gestion/ecritures] export indisponible", error)
    return NextResponse.json({ error: "Impossible de produire l’export des écritures." }, { status: 500 })
  }
}
