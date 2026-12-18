import { NextResponse } from "next/server"
import { getServerSession } from "next-auth"
import { isAdmin } from "@/lib/admin"
import { authOptions } from "@/lib/auth"
import { isDecennaleContractData, parseJsonObject } from "@/lib/decennale-contract-data"
import { generateQuarterlyScheduleInsurancePdf, readSchedulePrime } from "@/lib/insurance-contract-schedule-pdf"
import type { InsuranceContract } from "@/lib/prisma-client"
import { loadDocumentExcerptById } from "@/lib/client-dossier-excerpt"
import { prisma } from "@/lib/prisma"

function parseAnchor(value: unknown, fallback: Date): Date {
  if (typeof value !== "string" || !value.trim()) return fallback
  const match = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(value.trim())
  if (match) {
    const date = new Date(Number(match[3]), Number(match[2]) - 1, Number(match[1]))
    if (!Number.isNaN(date.getTime())) return date
  }
  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime()) ? fallback : parsed
}

/** Télécharge l'échéancier PDF d'un contrat décennale enregistré dans le dossier. */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Non authentifié" }, { status: 401 })
    }

    const { id } = await params
    const document = await loadDocumentExcerptById(id)
    if (!document || (document.userId !== session.user.id && !isAdmin(session))) {
      return NextResponse.json({ error: "Document introuvable" }, { status: 404 })
    }
    if (document.type !== "contrat" || !isDecennaleContractData(document.data)) {
      return NextResponse.json({ error: "L'échéancier concerne le contrat décennale." }, { status: 400 })
    }
    if (await prisma.insuranceContractManualActivation.findUnique({ where: { documentId: id }, select: { id: true } })) {
      return NextResponse.json({ error: "L’activation manuelle n’a pas créé d’échéancier SEPA pour ce contrat." }, { status: 404 })
    }

    const data = parseJsonObject(document.data)
    let prime = readSchedulePrime(data)
    if (!prime && document.numero) {
      const byNumber = await prisma.insuranceContract.findFirst({
        where: {
          contractNumber: document.numero,
          premium: { gt: 0 },
          ...(document.userId ? { userId: document.userId } : {}),
        },
        select: { premium: true },
      })
      if (byNumber) prime = byNumber.premium
    }
    if (!prime) {
      return NextResponse.json({ error: "Prime annuelle introuvable sur le contrat." }, { status: 409 })
    }

    const address = [data.adresse, data.codePostal, data.ville]
      .filter((part): part is string => typeof part === "string" && part.trim().length > 0)
      .join(" ")
    const clientName = typeof data.raisonSociale === "string" && data.raisonSociale.trim()
      ? data.raisonSociale.trim()
      : "Assuré"
    const periodicite = typeof data.periodicitePrelevement === "string" ? data.periodicitePrelevement : null
    const bytes = await generateQuarterlyScheduleInsurancePdf(
      {
        productType: "decennale",
        premium: prime,
        userId: document.userId,
        contractNumber: document.numero,
        clientName,
        address: address || "Adresse non renseignée",
        validFrom: parseAnchor(data.dateEffet, document.createdAt),
        paidAt: null,
        createdAt: document.createdAt,
      } as InsuranceContract,
      { periodicite }
    )
    const body = new Uint8Array(bytes.byteLength)
    body.set(bytes)
    const safeName = `${document.numero.replace(/[^A-Za-z0-9._-]/g, "") || "echeancier"}-echeancier.pdf`
    return new NextResponse(body, {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${safeName}"`,
        "Content-Length": String(body.byteLength),
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    })
  } catch (error) {
    console.error("[documents/:id/echeancier]", error instanceof Error ? error.message : error)
    return NextResponse.json({ error: "Impossible de télécharger l'échéancier." }, { status: 500 })
  }
}
