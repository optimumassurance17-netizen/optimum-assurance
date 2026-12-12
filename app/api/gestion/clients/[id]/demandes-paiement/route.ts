import { getServerSession } from "next-auth"
import { NextResponse } from "next/server"
import { authOptions } from "@/lib/auth"
import { isAdmin } from "@/lib/admin"
import { manualPaymentAction } from "@/lib/manual-payment-input"
import {
  activeManualMethods, createManualPayment, manualMollie, ManualPaymentError,
  manualPaymentHistoryRow, runManualPaymentAction,
} from "@/lib/manual-payment"
import { prisma } from "@/lib/prisma"

export const maxDuration = 90
const pageSize = 25
const json = (body: object, status = 200) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } })

async function actor() {
  const session = await getServerSession(authOptions)
  return session?.user?.id && isAdmin(session) ? session.user.email : null
}

function failure(error: unknown) {
  if (error instanceof ManualPaymentError) return json({ error: error.message }, error.status)
  console.error("[manual-payment] opération indisponible")
  return json({ error: "Opération indisponible. Actualisez l’historique avant de réessayer." }, 503)
}

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!await actor()) return json({ error: "Accès refusé." }, 403)
  const { id: userId } = await params
  const query = new URL(request.url).searchParams
  try {
    if (!await prisma.user.findUnique({ where: { id: userId }, select: { id: true } })) {
      return json({ error: "Client introuvable." }, 404)
    }
    if (query.get("methods") === "1") return json({ methods: await activeManualMethods(manualMollie()) })
    const rawPage = query.get("page") ?? "1"
    if (!/^[1-9]\d{0,6}$/.test(rawPage)) return json({ error: "Page invalide." }, 400)
    return await prisma.$transaction(async (tx) => {
      const count = await tx.manualPaymentRequest.count({ where: { userId } })
      const totalPages = Math.max(1, Math.ceil(count / pageSize))
      const page = Math.min(Number(rawPage), totalPages)
      const rows = await tx.manualPaymentRequest.findMany({
        where: { userId }, orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (page - 1) * pageSize, take: pageSize,
        include: { emails: { orderBy: [{ createdAt: "desc" }, { id: "desc" }] }, replacement: { select: { id: true } } },
      })
      return json({ rows: rows.map(manualPaymentHistoryRow), page, totalPages })
    }, { isolationLevel: "RepeatableRead" })
  } catch (error) {
    return failure(error)
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const adminEmail = await actor()
  if (!adminEmail) return json({ error: "Accès refusé." }, 403)
  if (request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase() !== "application/json") {
    return json({ error: "Le format JSON est requis." }, 415)
  }
  const input = manualPaymentAction.safeParse(await request.json().catch(() => null))
  if (!input.success) return json({ error: "Vérifiez le montant, le motif, le destinataire, la date et les moyens de paiement." }, 400)
  const { id: userId } = await params
  try {
    const mollie = manualMollie()
    return json(input.data.action === "create"
      ? await createManualPayment(mollie, userId, adminEmail, input.data)
      : await runManualPaymentAction(mollie, userId, adminEmail, input.data))
  } catch (error) {
    return failure(error)
  }
}
