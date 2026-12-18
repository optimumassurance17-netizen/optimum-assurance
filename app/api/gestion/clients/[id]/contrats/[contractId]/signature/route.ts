import { getServerSession } from "next-auth"
import { NextResponse } from "next/server"
import { isAdmin } from "@/lib/admin"
import { authOptions } from "@/lib/auth"
import { sendEmail } from "@/lib/email"
import { LocalSignatureError } from "@/lib/esign/local-signature-error"
import { openExistingDecennaleSignature } from "@/lib/existing-decennale-signature"
import { logAdminActivity } from "@/lib/admin-activity"
import { SITE_URL } from "@/lib/site-url"

export const runtime = "nodejs"
export const maxDuration = 30

const json = (body: object, status = 200) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } })

export async function POST(request: Request, { params }: { params: Promise<{ id: string; contractId: string }> }) {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id || !session.user.email || !isAdmin(session)) return json({ error: "Accès refusé." }, 403)
  if (request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase() !== "application/json") {
    return json({ error: "Le format JSON est requis." }, 415)
  }
  const body: unknown = await request.json().catch(() => null)
  if (!body || typeof body !== "object" || !("confirmed" in body) || body.confirmed !== true) {
    return json({ error: "Confirmez l’envoi à la signature." }, 400)
  }
  try {
    const { id, contractId } = await params
    const opened = await openExistingDecennaleSignature(id, contractId, session.user.email)
    const signatureLink = `${SITE_URL}/sign/${opened.signatureRequestId}?next=%2Fespace-client`
    if (!opened.created) return json({ signatureLink, alreadyOpen: true })
    let emailSent = false
    try {
      emailSent = await sendEmail({
        to: opened.email,
        subject: "Optimum Assurance – Votre contrat décennale à signer",
        text: `Bonjour,\n\nVeuillez signer votre contrat décennale ${opened.contractNumber} :\n${signatureLink}\n\nCe lien sert uniquement à signer le contrat. Il ne vous demande aucun mandat de prélèvement ni règlement.\n\nCordialement,\nOptimum Assurance`,
        idempotencyKey: `signature-contrat-existant/${opened.signatureRequestId}`,
      })
    } catch { /* Le lien déjà créé reste disponible pour la relance manuelle. */ }
    await logAdminActivity({
      adminEmail: session.user.email, action: "signature_contrat_existant_invitation", targetType: "user", targetId: id,
      details: { contractId, signatureRequestId: opened.signatureRequestId, emailSent },
    })
    return json({ signatureLink, emailSent })
  } catch (error) {
    if (error instanceof LocalSignatureError) return json({ error: error.message }, error.status)
    console.error("[signature-contrat-existant] opération indisponible")
    return json({ error: "Impossible de confirmer l’envoi. Vérifiez le suivi des signatures avant de réessayer." }, 503)
  }
}
