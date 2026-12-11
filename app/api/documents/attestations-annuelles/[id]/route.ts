import React from "react"
import { getServerSession } from "next-auth"
import { NextResponse } from "next/server"
import { Document, renderToBuffer } from "@react-pdf/renderer"
import { authOptions } from "@/lib/auth"
import { isAdmin } from "@/lib/admin"
import { prisma } from "@/lib/prisma"
import { annualEditionIsActive } from "@/lib/decennale-2027-service"
import { annualDispatchOpen } from "@/lib/decennale-2027"
import { parseJsonObject } from "@/lib/decennale-contract-data"
import { pdfBytesResponse } from "@/lib/esign/pdf-bytes-response"
import { AttestationPDFPage } from "@/lib/pdf-pages"
import { qrCodePngDataUri } from "@/lib/qr-pdf"
import { SITE_URL } from "@/lib/site-url"

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) {
    const callback = `/espace-client/attestations-annuelles/${encodeURIComponent(id)}`
    return NextResponse.redirect(`${SITE_URL}/connexion?callbackUrl=${encodeURIComponent(callback)}`)
  }
  const edition = await prisma.decennaleAnnualEdition.findUnique({
    where: { id }, include: { document: { select: { numero: true, userId: true, status: true } } },
  })
  if (!edition?.snapshot || !edition.firstAttemptAt || !annualDispatchOpen(edition.firstAttemptAt) ||
      (edition.document.userId !== session.user.id && !isAdmin(session)) || !(await annualEditionIsActive(edition))) {
    return NextResponse.json({ error: "Attestation indisponible." }, { status: 404 })
  }
  const data = parseJsonObject(edition.snapshot)
  const verificationUrl = `${SITE_URL}/v/${edition.verificationToken}`
  const pdf = await renderToBuffer(React.createElement(Document, {},
    React.createElement(AttestationPDFPage, {
      numero: edition.document.numero,
      data: { ...data, verificationUrl, verificationQrDataUri: await qrCodePngDataUri(verificationUrl) },
    })))
  const filename = edition.document.numero.replace(/[^A-Za-z0-9._-]/g, "") || "attestation"
  return pdfBytesResponse(pdf, `${filename}-${edition.year}.pdf`, "attachment")
}
