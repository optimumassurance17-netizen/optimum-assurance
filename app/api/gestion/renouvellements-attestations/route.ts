import { getServerSession } from "next-auth"
import { NextResponse } from "next/server"
import { z } from "zod"
import { isAdmin } from "@/lib/admin"
import { authOptions } from "@/lib/auth"
import { nextCertificateYear } from "@/lib/annual-certificate-period"
import {
  AnnualCertificateBlocked, confirmAnnualRenewal, issueAnnualRenewal, listAnnualRenewals,
  previewAnnualRenewal, publishAnnualRenewal, sendAnnualRenewal,
} from "@/lib/annual-certificate-service"
import { pdfBytesResponse } from "@/lib/esign/pdf-bytes-response"
import { CertificateLayoutError } from "@/lib/pdf/decennale/checkCertificateLayout"
import { recordCertificateLayoutIncident } from "@/lib/pdf/decennale/certificateLayoutIncidents"

export const runtime = "nodejs"
export const maxDuration = 180

const id = z.string().regex(/^[a-z0-9]{1,60}$/i)
const period = z.object({
  year: z.number().int().min(2000).max(9999),
  start: z.iso.date(),
  end: z.iso.date(),
})
const source = { documentId: id, period }
const input = z.discriminatedUnion("action", [
  z.object({ action: z.literal("confirm"), ...source, evidence: z.string().trim().min(5).max(500) }),
  z.object({ action: z.literal("preview"), ...source }),
  z.object({ action: z.literal("issue"), ...source }),
  z.object({ action: z.literal("correct"), ...source, replaceId: id, reason: z.string().trim().min(5).max(500) }),
  z.object({ action: z.literal("publish"), versionId: id }),
  z.object({ action: z.literal("send"), versionId: id }),
  z.object({ action: z.literal("batch"), ids: z.array(id).min(1).max(6), period, publish: z.boolean(), send: z.boolean() }),
])

async function actorEmail() {
  const session = await getServerSession(authOptions)
  return session?.user?.id && isAdmin(session) ? session.user.email : null
}

export async function GET(request: Request) {
  if (!(await actorEmail())) return NextResponse.json({ error: "Accès réservé à Gestion." }, { status: 403 })
  const query = new URL(request.url).searchParams
  const next = nextCertificateYear()
  const year = query.has("year") ? Number(query.get("year")) : next
  const userId = query.get("client") || undefined
  const after = query.get("after") || undefined
  if (!Number.isInteger(year) || year < Math.min(next - 1, 2027) || year > next ||
    [userId, after].some((value) => value && !id.safeParse(value).success)) {
    return NextResponse.json({ error: "Année, client ou pagination invalide." }, { status: 400 })
  }
  return NextResponse.json(await listAnnualRenewals({ year, userId, after }), {
    headers: { "Cache-Control": "private, no-store" },
  })
}

async function classify(error: unknown, documentId?: string) {
  if (error instanceof AnnualCertificateBlocked) return { status: 409, message: error.message }
  if (error instanceof CertificateLayoutError) {
    await recordCertificateLayoutIncident(error, "renouvellement annuel", documentId)
    return { status: 422, message: "Contrôle PDF en échec : aucun PDF non conforme n’a été délivré." }
  }
  if (error && typeof error === "object" && "code" in error && ["P2002", "P2034"].includes(String(error.code))) {
    return { status: 409, message: "Une action concurrente a modifié ce dossier. Actualisez avant de réessayer." }
  }
  console.error("[renouvellement-attestation]", error)
  return { status: 500, message: "L’opération n’a pas pu être terminée. Actualisez le dossier avant de réessayer." }
}

export async function POST(request: Request) {
  const actor = await actorEmail()
  if (!actor) return NextResponse.json({ error: "Accès réservé à Gestion." }, { status: 403 })
  if (request.headers.get("sec-fetch-site") === "cross-site" || !request.headers.get("content-type")?.startsWith("application/json")) {
    return NextResponse.json({ error: "Requête non autorisée." }, { status: 403 })
  }
  const parsed = input.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "Paramètres invalides (dates, confirmation d’assureur ou sélection)." }, { status: 400 })
  const data = parsed.data
  try {
    switch (data.action) {
      case "confirm":
        await confirmAnnualRenewal({ ...data, actor })
        return NextResponse.json({ ok: true })
      case "preview":
        return pdfBytesResponse(await previewAnnualRenewal(data.documentId, data.period, actor), "apercu-attestation-annuelle.pdf", "inline")
      case "issue":
      case "correct":
        return NextResponse.json(await issueAnnualRenewal({ ...data, actor }))
      case "publish":
        await publishAnnualRenewal(data.versionId, actor)
        return NextResponse.json({ ok: true })
      case "send":
        return NextResponse.json({ sent: await sendAnnualRenewal(data.versionId, actor) })
      case "batch": {
        const summary = { generated: 0, sent: 0, blocked: 0, errors: 0, existing: 0 }
        const rows: { documentId: string; versionId?: string; message?: string }[] = []
        for (const documentId of new Set(data.ids)) {
          let versionId: string | undefined
          try {
            const result = await issueAnnualRenewal({ documentId, period: data.period, actor })
            versionId = result.id
            summary[result.created ? "generated" : "existing"]++
            if (data.send && await sendAnnualRenewal(versionId, actor)) summary.sent++
            else if (!data.send && data.publish) await publishAnnualRenewal(versionId, actor)
            rows.push({ documentId, versionId })
          } catch (error) {
            const result = await classify(error, documentId)
            summary[result.status === 409 && !versionId ? "blocked" : "errors"]++
            rows.push({ documentId, versionId, message: result.message })
          }
        }
        return NextResponse.json({ ...summary, rows })
      }
    }
  } catch (error) {
    const result = await classify(error, "documentId" in data ? data.documentId : undefined)
    return NextResponse.json({ error: result.message }, { status: result.status })
  }
}
