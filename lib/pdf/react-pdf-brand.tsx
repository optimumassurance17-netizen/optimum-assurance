/**
 * En-tête et styles communs pour les PDF @react-pdf/renderer (contrats, attestations, résumés).
 */
import React from "react"
import { Image, Text, View, StyleSheet } from "@react-pdf/renderer"
import { LEGAL_ORIAS_LINE } from "@/lib/legal-branding"
import { PDF_PAGE } from "@/lib/pdf/shared/pdfLayout"
import {
  ACCELERANT_LOGO_HEIGHT_PT,
  ACCELERANT_LOGO_WIDTH_PT,
  getAccelerantLogoDataUriSync,
} from "@/lib/pdf/shared/accelerantLogoDataUri"

export const pdfTheme = StyleSheet.create({
  page: {
    paddingVertical: 40,
    paddingHorizontal: PDF_PAGE.marginX,
    fontSize: 10,
    color: "#171717",
    fontFamily: "Helvetica",
  },
  /** Titre document principal (sous l’en-tête marque) */
  h2: {
    fontSize: 13,
    fontFamily: "Helvetica-Bold",
    marginBottom: 10,
    marginTop: 4,
    color: "#0a0a0a",
    letterSpacing: 0.3,
  },
  /** Titres centrés (attestations, factures) */
  h2Center: {
    fontSize: 15,
    textAlign: "center",
    fontFamily: "Helvetica-Bold",
    marginBottom: 8,
    marginTop: 4,
    color: "#0f172a",
  },
  subtitleCenter: {
    textAlign: "center",
    marginBottom: 18,
    fontSize: 10,
    color: "#64748b",
  },
  h3: {
    fontSize: 11,
    fontFamily: "Helvetica-Bold",
    marginBottom: 8,
    marginTop: 12,
    color: "#0f172a",
  },
  p: { marginBottom: 6, lineHeight: 1.45 },
  section: { marginBottom: 12 },
  /** Bloc conditions financières */
  tableCard: {
    marginTop: 8,
    borderWidth: 1,
    borderColor: "#e2e8f0",
    borderRadius: 4,
    backgroundColor: "#f8fafc",
  },
  tableHeader: {
    backgroundColor: "#eff6ff",
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderBottomWidth: 1,
    borderBottomColor: "#bfdbfe",
  },
  amountHeader: { width: 110, textAlign: "right" },
  tableHeaderText: {
    fontSize: 9,
    fontFamily: "Helvetica-Bold",
    color: "#1e40af",
  },
  row: {
    flexDirection: "row",
    paddingVertical: 7,
    paddingHorizontal: 10,
    borderBottomWidth: 1,
    borderBottomColor: "#e2e8f0",
  },
  rowLast: {
    flexDirection: "row",
    paddingVertical: 7,
    paddingHorizontal: 10,
    borderBottomWidth: 0,
  },
  cellLeft: { flex: 1, fontSize: 9, color: "#334155" },
  cellRight: { width: 110, textAlign: "right", fontSize: 9, fontFamily: "Helvetica-Bold", color: "#0f172a" },
  signatureZone: {
    marginTop: 36,
    paddingTop: 18,
    borderTopWidth: 1,
    borderTopColor: "#cbd5e1",
  },
  legalBlock: {
    marginTop: 22,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: "#e2e8f0",
  },
  legalText: { fontSize: 8, color: "#475569", lineHeight: 1.4 },
  /** Carte attestations / encadré principal */
  attestCard: {
    borderWidth: 1,
    borderColor: "#e2e8f0",
    borderLeftWidth: 4,
    borderLeftColor: "#2563eb",
    padding: 18,
    backgroundColor: "#fafafa",
  },
})

const brandStyles = StyleSheet.create({
  header: { marginBottom: 18 },
  brandRow: { flexDirection: "row", alignItems: "center", marginBottom: 10 },
  monogram: {
    width: 44,
    height: 44,
    backgroundColor: "#2563eb",
    justifyContent: "center",
    alignItems: "center",
  },
  monogramLetter: {
    color: "#ffffff",
    fontSize: 18,
    fontFamily: "Helvetica-Bold",
  },
  brandCol: { marginLeft: 12, flex: 1 },
  brandName: {
    fontSize: 15,
    fontFamily: "Helvetica-Bold",
    color: "#2563eb",
    marginBottom: 3,
  },
  brandMeta: { fontSize: 7.5, color: "#64748b", lineHeight: 1.35 },
  accentBar: { height: 2.5, backgroundColor: "#2563eb", width: "100%", marginBottom: 8 },
  tagline: { fontSize: 9, color: "#64748b" },
  logoWrap: { alignItems: "center", marginBottom: 10 },
  /** Ratio large ≈ 4:1 (logo paysage Accelerant) */
  logoImage: {
    width: ACCELERANT_LOGO_WIDTH_PT,
    height: ACCELERANT_LOGO_HEIGHT_PT,
    objectFit: "contain" as const,
  },
})

export function PdfBrandHeader({ tagline, compact = false }: { tagline: string; compact?: boolean }) {
  const accelerantLogoUri = getAccelerantLogoDataUriSync()
  // eslint-disable-next-line jsx-a11y/alt-text -- @react-pdf/Image : logo marque
  const logo = accelerantLogoUri ? <Image src={accelerantLogoUri} style={brandStyles.logoImage} /> : null
  return (
    <View style={[brandStyles.header, { marginBottom: compact ? 12 : 18 }]} wrap={false}>
      {logo && !compact ? <View style={brandStyles.logoWrap}>{logo}</View> : null}
      <View style={brandStyles.brandRow}>
        <View style={brandStyles.monogram}>
          <Text style={brandStyles.monogramLetter}>O</Text>
        </View>
        <View style={brandStyles.brandCol}>
          <Text style={brandStyles.brandName}>Optimum Assurance</Text>
          <Text style={brandStyles.brandMeta}>{LEGAL_ORIAS_LINE}</Text>
        </View>
        {compact ? logo : null}
      </View>
      <View style={brandStyles.accentBar} />
      <Text style={brandStyles.tagline}>{tagline}</Text>
    </View>
  )
}

const pdfAmount = new Intl.NumberFormat("fr-FR", {
  style: "currency", currency: "EUR", minimumFractionDigits: 2, maximumFractionDigits: 2,
})

export function pdfHelveticaText(value: string): string {
  // Helvetica standard n'encode pas l’espace fine U+202F utilisée par Intl.
  return value.replace(/\u202F/g, "\u00A0")
}

export function formatPdfAmount(value: number): string {
  return pdfHelveticaText(pdfAmount.format(value))
}

export function hyphenatePdfField(word: string): string[] {
  // Les références et adresses peuvent contenir un bloc sans espace plus large que la page.
  return word.match(/.{1,24}/gu) ?? [word]
}

export function wrapLongPdfField(word: string): string[] {
  return word.length > 45 ? hyphenatePdfField(word) : [word]
}

export function PdfInvoiceRecipient({ name, siret, email, address }: {
  name?: string | null
  siret?: string | null
  email?: string | null
  address?: string | null
}) {
  return (
    <View style={pdfTheme.section}>
      <Text style={[pdfTheme.p, { fontFamily: "Helvetica-Bold" }]} hyphenationCallback={hyphenatePdfField}>
        Client : {pdfHelveticaText(name ?? "—")}
      </Text>
      {siret ? <Text style={pdfTheme.p}>SIRET : {siret}</Text> : null}
      {email ? <Text style={pdfTheme.p} hyphenationCallback={hyphenatePdfField}>{email}</Text> : null}
      {address ? <Text style={pdfTheme.p} hyphenationCallback={hyphenatePdfField}>{pdfHelveticaText(address)}</Text> : null}
    </View>
  )
}

export function PdfInvoiceTable({
  rows, totalLabel, total,
}: {
  rows: readonly { label: string; amount: number }[]
  totalLabel: string
  total: number
}) {
  return (
    <View style={pdfTheme.tableCard} wrap={false}>
      <View style={[pdfTheme.tableHeader, { flexDirection: "row" }]}>
        <Text style={[pdfTheme.tableHeaderText, { flex: 1 }]}>Désignation</Text>
        <Text style={[pdfTheme.tableHeaderText, pdfTheme.amountHeader]}>Montant TTC</Text>
      </View>
      {rows.map(({ label, amount }) => (
        <View key={label} style={pdfTheme.row}>
          <Text style={pdfTheme.cellLeft} hyphenationCallback={hyphenatePdfField}>{pdfHelveticaText(label)}</Text>
          <Text style={pdfTheme.cellRight}>{formatPdfAmount(amount)}</Text>
        </View>
      ))}
      <View style={pdfTheme.rowLast}>
        <Text style={[pdfTheme.cellLeft, { fontFamily: "Helvetica-Bold" }]}>{totalLabel}</Text>
        <Text style={pdfTheme.cellRight}>{formatPdfAmount(total)}</Text>
      </View>
    </View>
  )
}
