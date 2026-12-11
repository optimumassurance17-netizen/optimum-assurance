import { createHash } from "node:crypto"
import { prisma } from "@/lib/prisma"
import type { CertificateLayoutError } from "./checkCertificateLayout"

export const CERTIFICATE_LAYOUT_INCIDENT = "attestation_decennale_layout_failed"
const HALF_HOUR = 30 * 60_000
export const CERTIFICATE_LAYOUT_LOOKBACK = 24 * 60 * 60_000

/** Un rejet identique dans la même demi-heure ne remplit pas le journal. */
export async function recordCertificateLayoutIncident(error: CertificateLayoutError, source: string, documentId?: string) {
  const now = new Date()
  const key = createHash("sha256").update(JSON.stringify([
    Math.floor(now.getTime() / HALF_HOUR), source, documentId ?? "", error.control,
  ])).digest("hex")
  console.error("[attestation décennale] contrôle PDF", source, error.control, error.page)
  try {
    await prisma.adminActivityLog.createMany({
      data: [{
        id: `pdf-layout-${key}`,
        adminEmail: "Contrôle automatique PDF",
        action: CERTIFICATE_LAYOUT_INCIDENT,
        targetType: documentId ? "document" : null,
        targetId: documentId ?? null,
        details: JSON.stringify({ source, controle: error.control, page: error.page }),
        createdAt: now,
      }],
      skipDuplicates: true,
    })
  } catch {
    // Une indisponibilité du journal ne doit jamais lever le blocage du PDF.
    console.error("[attestation décennale] journal de contrôle PDF indisponible")
  }
}

export async function hasRecentCertificateLayoutIncident(now = new Date()) {
  const cutoff = new Date(now.getTime() - CERTIFICATE_LAYOUT_LOOKBACK)
  return Boolean(await prisma.adminActivityLog.findFirst({
    where: { action: CERTIFICATE_LAYOUT_INCIDENT, createdAt: { gte: cutoff, lte: now } },
    select: { id: true },
  }))
}

export async function listRecentCertificateLayoutIncidents(now = new Date()) {
  const rows = await prisma.adminActivityLog.findMany({
    where: { action: CERTIFICATE_LAYOUT_INCIDENT, createdAt: {
      gte: new Date(now.getTime() - CERTIFICATE_LAYOUT_LOOKBACK), lte: now,
    } },
    select: { id: true, targetId: true, details: true, createdAt: true },
    orderBy: { createdAt: "desc" },
    take: 8,
  })
  return rows.map(({ details, ...row }) => {
    try {
      const { source, controle, page } = JSON.parse(details || "{}")
      return {
        ...row,
        source: typeof source === "string" ? source : null,
        controle: typeof controle === "string" ? controle : null,
        page: Number.isInteger(page) ? Number(page) : null,
      }
    } catch {
      return { ...row, source: null, controle: null, page: null }
    }
  })
}
