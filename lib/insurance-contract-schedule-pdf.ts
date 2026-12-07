import { PDFDocument, StandardFonts } from "pdf-lib"
import type { InsuranceContract } from "@/lib/prisma-client"
import {
  COMPANY_BRAND,
  INSURER_NAME,
  QUARTERLY_SCHEDULE_LEGAL_PARAGRAPHS,
} from "@/lib/legal-branding"
import { SITE_URL } from "@/lib/site-url"
import { loadAccelerantLogoImage } from "@/lib/pdf/shared/accelerantLogo"
import { finalizeWithFooters } from "@/lib/pdf/shared/finalizePdf"
import { createPrintFlow } from "@/lib/pdf/shared/printFlow"
import { formatEuro } from "@/lib/pdf/shared/pdfUtils"
import { PdfValidationError } from "@/lib/pdf/errors"
import { periodiciteSepaDecennale } from "@/lib/decennale-sepa-periodicite"
import { normalizeInsurancePlatformProductType } from "@/lib/insurance-product"
import { primeEcheanceDecennale } from "@/lib/premium"
import {
  getRcFabPeriodicityMeta,
  normalizeRcFabPeriodicity,
  type RcFabPeriodicity,
} from "@/lib/rc-fabriquant-dossier-config"

function addMonths(d: Date, months: number): Date {
  const out = new Date(d.getTime())
  out.setMonth(out.getMonth() + months)
  return out
}

function readPositiveEuro(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return Math.round(value * 100) / 100
  }
  if (typeof value !== "string") return null
  const cleaned = value.replace(/[^\d,.-]/g, "")
  if (!cleaned) return null
  const normalized = cleaned.includes(",") ? cleaned.replace(/\./g, "").replace(",", ".") : cleaned
  const parsed = Number(normalized)
  if (!Number.isFinite(parsed) || parsed <= 0) return null
  return Math.round(parsed * 100) / 100
}

/** Prime annuelle lue sur un contrat décennale, y compris un montant saisi « 2 480,40 € ». */
export function readSchedulePrime(data: Record<string, unknown>): number | null {
  for (const value of [data.primeAnnuelle, data.premium, data.prime]) {
    const amount = readPositiveEuro(value)
    if (amount) return amount
  }
  const tarif = data.tarif
  if (tarif && typeof tarif === "object" && !Array.isArray(tarif)) {
    const nested = readPositiveEuro((tarif as { primeAnnuelle?: unknown }).primeAnnuelle)
    if (nested) return nested
  }
  const mensuelle = readPositiveEuro(data.primeMensuelle)
  if (mensuelle) return Math.round(mensuelle * 12 * 100) / 100
  const trimestrielle = readPositiveEuro(data.primeTrimestrielle)
  if (trimestrielle) return Math.round(trimestrielle * 4 * 100) / 100
  return null
}

function finitePremium(value: unknown): number {
  return readPositiveEuro(value) ?? 0
}

function scheduleAnchor(c: Pick<InsuranceContract, "validFrom" | "paidAt" | "createdAt">): Date {
  for (const value of [c.validFrom, c.paidAt, c.createdAt]) {
    if (value instanceof Date && !Number.isNaN(value.getTime())) return value
    if (typeof value === "string" || typeof value === "number") {
      const parsed = new Date(value)
      if (!Number.isNaN(parsed.getTime())) return parsed
    }
  }
  return new Date()
}

function parseRcFabPeriodicityFromExclusionsJson(raw: string | null | undefined): RcFabPeriodicity | null {
  if (!raw?.trim()) return null
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null
    const cfgRaw = (parsed as { rcFabriquantDossierConfig?: unknown }).rcFabriquantDossierConfig
    if (!cfgRaw || typeof cfgRaw !== "object" || Array.isArray(cfgRaw)) return null
    const periodicite = (cfgRaw as { periodicite?: unknown }).periodicite
    if (
      periodicite === "mensuel" ||
      periodicite === "trimestriel" ||
      periodicite === "semestriel" ||
      periodicite === "annuel"
    ) {
      return periodicite
    }
  } catch {
    return null
  }
  return null
}

async function scheduleAmounts(
  c: InsuranceContract,
  periodiciteHint?: string | null
): Promise<{
  perQuarter: number
  annualIndicative: number
  modeLabel: string
  assumptionNote: string
  scheduleLabel: string
}> {
  if (c.productType === "rc_fabriquant") {
    const periodicityRaw = parseRcFabPeriodicityFromExclusionsJson(c.exclusionsJson)
    const periodicity = normalizeRcFabPeriodicity(periodicityRaw)
    const meta = getRcFabPeriodicityMeta(periodicity)
    const per = finitePremium(c.premium)
    const annual = Math.round(per * meta.installmentsPerYear * 100) / 100
    const scheduleLabel =
      periodicity === "mensuel"
        ? "mensuel"
        : periodicity === "semestriel"
          ? "semestriel"
          : periodicity === "annuel"
            ? "annuel"
            : "trimestriel"
    return {
      perQuarter: per,
      annualIndicative: annual,
      modeLabel: "Virement bancaire sécurisé (Mollie) — montant du contrat à chaque échéance",
      assumptionNote:
        `Échéancier ${scheduleLabel} paramétré en gestion : ${meta.installmentsPerYear} échéance(s) par an. La prime annuelle indicative est calculée à partir du montant d'échéance × ${meta.installmentsPerYear} (sauf avenant).`,
      scheduleLabel,
    }
  }
  if (normalizeInsurancePlatformProductType(c.productType) === "decennale") {
    const annual = finitePremium(c.premium)
    const periodicite = await periodiciteSepaDecennale(c.userId, periodiciteHint)
    const per = primeEcheanceDecennale(annual, periodicite)
    const mensuel = periodicite === "mensuel"
    return {
      perQuarter: per,
      annualIndicative: annual,
      modeLabel: mensuel
        ? "1er mois : carte bancaire (Mollie) + frais de dossier selon parcours ; mois suivants : prélèvement SEPA sur mandat"
        : "1er trimestre : carte bancaire (Mollie) + frais de dossier selon parcours ; trimestres suivants : prélèvement SEPA sur mandat",
      assumptionNote: mensuel
        ? "Hypothèse : la prime TTC du contrat correspond à la prime annuelle, répartie en 12 échéances mensuelles égales (hors frais éventuels du 1er appel)."
        : "Hypothèse : la prime TTC du contrat correspond à la prime annuelle, répartie en 4 échéances trimestrielles égales (hors frais éventuels du 1er appel).",
      scheduleLabel: periodicite,
    }
  }
  throw new PdfValidationError("Échéancier trimestriel non applicable à ce produit.", "SCHEDULE_NOT_APPLICABLE")
}

/**
 * PDF « Échéancier annuel » + mentions légales — fréquence selon le contrat
 * (décennale ou RC Fabriquant).
 */
export async function generateQuarterlyScheduleInsurancePdf(
  c: InsuranceContract,
  options?: { periodicite?: string | null }
): Promise<Uint8Array> {
  const { perQuarter, annualIndicative, modeLabel, assumptionNote, scheduleLabel } = await scheduleAmounts(
    c,
    options?.periodicite
  )

  const anchor = scheduleAnchor(c)
  const t1 = anchor
  const t2 = addMonths(anchor, 3)
  const t3 = addMonths(anchor, 6)
  const t4 = addMonths(anchor, 9)

  const produitLib =
    c.productType === "rc_fabriquant" ? "Responsabilité civile fabriquant" : "Assurance décennale (contrat plateforme)"

  const pdf = await PDFDocument.create()
  const font = await pdf.embedFont(StandardFonts.Helvetica)
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold)

  const scheduleTitle =
    scheduleLabel === "mensuel"
      ? "ÉCHÉANCIER ANNUEL DE COTISATION (MENSUEL)"
      : scheduleLabel === "semestriel"
        ? "ÉCHÉANCIER ANNUEL DE COTISATION (SEMESTRIEL)"
        : scheduleLabel === "annuel"
          ? "ÉCHÉANCIER ANNUEL DE COTISATION (ANNUEL)"
          : "ÉCHÉANCIER ANNUEL DE COTISATION (TRIMESTRIEL)"
  const flow = createPrintFlow({
    pdf, font, bold, logo: await loadAccelerantLogoImage(pdf), title: scheduleTitle,
    reference: `Contrat n° ${c.contractNumber}`,
  })
  flow.text(`${COMPANY_BRAND} — ${INSURER_NAME}`)
  flow.text(`Produit : ${produitLib}`)
  flow.text(`Souscripteur : ${c.clientName}`)
  flow.text(`Adresse : ${c.address}`)
  flow.text(`Période de référence : du ${t1.toLocaleDateString("fr-FR")} au ${addMonths(t1, 12).toLocaleDateString("fr-FR")} (12 mois)`, { size: 9, gap: 12 })

  const rows: [string, string, string][] =
    scheduleLabel === "mensuel"
      ? Array.from({ length: 12 }).map((_, idx) => {
          const d = addMonths(t1, idx)
          return [`M${idx + 1}`, d.toLocaleDateString("fr-FR"), formatEuro(perQuarter)] as [string, string, string]
        })
      : scheduleLabel === "semestriel"
        ? [
            ["S1", t1.toLocaleDateString("fr-FR"), formatEuro(perQuarter)],
            ["S2", addMonths(t1, 6).toLocaleDateString("fr-FR"), formatEuro(perQuarter)],
          ]
        : scheduleLabel === "annuel"
          ? [["A1", t1.toLocaleDateString("fr-FR"), formatEuro(perQuarter)]]
          : [
              ["1er trimestre (T1)", t1.toLocaleDateString("fr-FR"), formatEuro(perQuarter)],
              ["2e trimestre (T2)", t2.toLocaleDateString("fr-FR"), formatEuro(perQuarter)],
              ["3e trimestre (T3)", t3.toLocaleDateString("fr-FR"), formatEuro(perQuarter)],
              ["4e trimestre (T4)", t4.toLocaleDateString("fr-FR"), formatEuro(perQuarter)],
            ]

  flow.table(["Échéance", "Date indicative", "Montant TTC / terme"], rows)
  const totalIndicatif = rows.length * perQuarter
  flow.text(`Total indicatif sur 12 mois (${rows.length} × échéance) : ${formatEuro(totalIndicatif)}`, { size: 9, bold: true })
  flow.text(`Prime annuelle de référence (indicatif) : ${formatEuro(annualIndicative)}`, { size: 9, gap: 12 })
  flow.heading("Modalités de règlement")
  flow.text(modeLabel, { size: 9 })
  flow.text(assumptionNote, { size: 9, gap: 12 })

  flow.heading("MENTIONS LÉGALES")
  for (const para of QUARTERLY_SCHEDULE_LEGAL_PARAGRAPHS) {
    flow.text(para, { size: 9 })
  }
  flow.text(`CGV / informations : ${SITE_URL}/cgv`, { size: 8 })
  return finalizeWithFooters(pdf, font, bold)
}
