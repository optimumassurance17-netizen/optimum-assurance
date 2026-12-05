import { NextRequest, NextResponse } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { isAdmin } from "@/lib/admin"
import { loadDocumentExcerptById } from "@/lib/client-dossier-excerpt"
import { prisma } from "@/lib/prisma"
import { sendEmail, EMAIL_TEMPLATES } from "@/lib/email"
import { logAdminActivity } from "@/lib/admin-activity"

function parseDocumentData(value: string): { raisonSociale?: string } {
  try {
    return JSON.parse(value || "{}") as { raisonSociale?: string }
  } catch {
    return {}
  }
}

const DECENNALE_ATTESTATION_TYPES = ["attestation", "attestation_nominative"] as const

/** Suspension pour impayé : attestations décennale uniquement. L’attestation DO n’est pas dans ce flux. */
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user?.id || !isAdmin(session)) {
      return NextResponse.json({ error: "Accès refusé" }, { status: 403 })
    }

    const { id } = await params
    let body: unknown
    try {
      body = await request.json()
    } catch {
      return NextResponse.json({ error: "Corps JSON invalide" }, { status: 400 })
    }
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "Objet JSON attendu" }, { status: 400 })
    }
    const payload = body as Record<string, unknown>
    const status = typeof payload.status === "string" ? payload.status.trim() : ""
    const motif = typeof payload.motif === "string" ? payload.motif.trim() : undefined

    if (!["valide", "suspendu", "resilie"].includes(status)) {
      return NextResponse.json({ error: "Statut invalide" }, { status: 400 })
    }

    const allowedTypes =
      status === "resilie"
        ? [...DECENNALE_ATTESTATION_TYPES, "contrat"]
        : [...DECENNALE_ATTESTATION_TYPES]
    const document = await loadDocumentExcerptById(id)

    if (!document || !allowedTypes.includes(document.type) || !document.user?.email) {
      return NextResponse.json({ error: "Document introuvable" }, { status: 404 })
    }

    await prisma.document.update({
      where: { id },
      data: { status },
    })

    await logAdminActivity({
      adminEmail: session.user.email || "admin",
      action: status === "resilie" ? "resiliation" : "status_change",
      targetType: "document",
      targetId: id,
      details: { status, documentType: document.type },
    })

    if (status === "suspendu") {
      const data = parseDocumentData(document.data)
      const template = EMAIL_TEMPLATES.alerteImpaye(data.raisonSociale || document.user.raisonSociale || document.user.email)
      const sent = await sendEmail({
        to: document.user.email,
        subject: template.subject,
        text: template.text,
        html: (template as { html?: string }).html,
      })
      if (!sent) {
        return NextResponse.json({
          ok: true,
          status,
          emailSent: false,
          warning:
            "Statut suspendu enregistré, mais email impayé non envoyé (RESEND_API_KEY / domaine expéditeur).",
        })
      }
    }

    if (status === "resilie") {
      await prisma.resiliationLog.create({
        data: {
          documentId: id,
          adminEmail: session.user.email || "admin",
          motif: motif || null,
        },
      })
      const data = parseDocumentData(document.data)
      const typeDoc = DECENNALE_ATTESTATION_TYPES.includes(
        document.type as (typeof DECENNALE_ATTESTATION_TYPES)[number]
      )
        ? "attestation"
        : "contrat"
      const template = EMAIL_TEMPLATES.confirmationResiliation(
        data.raisonSociale || document.user.raisonSociale || document.user.email,
        document.numero,
        typeDoc
      )
      const sent = await sendEmail({
        to: document.user.email,
        subject: template.subject,
        text: template.text,
        html: (template as { html?: string }).html,
      })
      if (!sent) {
        return NextResponse.json({
          ok: true,
          status,
          emailSent: false,
          warning:
            "Résiliation enregistrée, mais email client non envoyé (RESEND_API_KEY / domaine expéditeur).",
        })
      }
    }

    return NextResponse.json({ ok: true, status, emailSent: status === "valide" ? null : true })
  } catch (error) {
    console.error("Erreur mise à jour statut:", error)
    return NextResponse.json(
      { error: "Erreur lors de la mise à jour" },
      { status: 500 }
    )
  }
}
