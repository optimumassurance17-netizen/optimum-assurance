import { getServerSession } from "next-auth"
import { NextResponse } from "next/server"
import { isAdmin } from "@/lib/admin"
import { authOptions } from "@/lib/auth"
import { annualCertificateVersionSelect, annualRenewalVerificationStatus } from "@/lib/annual-certificate-service"
import { pdfBytesResponse } from "@/lib/esign/pdf-bytes-response"
import { prisma } from "@/lib/prisma"
import { SITE_URL } from "@/lib/site-url"

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) {
    const callback = `/api/documents/renouvellements/${encodeURIComponent(id)}`
    return NextResponse.redirect(`${SITE_URL}/connexion?callbackUrl=${encodeURIComponent(callback)}`)
  }
  const admin = isAdmin(session)
  const unavailable = () => NextResponse.json({ error: "Attestation indisponible." }, { status: 404 })
  const version = await prisma.decennaleAnnualVersion.findUnique({ where: { id }, select: annualCertificateVersionSelect })
  if (!version) return unavailable()
  if (!admin) {
    if (!version.publishedAt || version.supersededAt || version.edition?.document.userId !== session.user.id) return unavailable()
    const status = await annualRenewalVerificationStatus(version)
    if (!["Attestation valide", "Attestation à effet futur", "Attestation périmée"].includes(status)) return unavailable()
  }
  const stored = await prisma.decennaleAnnualVersion.findFirst({
    where: { id, ...(!admin ? { publishedAt: { not: null }, supersededAt: null, edition: { document: { userId: session.user.id } } } : {}) },
    select: { pdf: true },
  })
  if (!stored) return unavailable()
  if (admin) {
    await prisma.adminActivityLog.create({ data: {
      adminEmail: session.user.email || session.user.id, action: "attestation_annuelle_telechargement",
      targetType: version.edition ? "user" : "annual_version", targetId: version.edition?.document.userId ?? id,
      details: JSON.stringify({ reference: version.reference }),
    } })
  }
  return pdfBytesResponse(stored.pdf, `${version.reference}.pdf`, "attachment")
}
