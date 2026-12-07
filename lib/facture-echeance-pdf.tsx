import React from "react"
import { Document, Page, Text, renderToBuffer } from "@react-pdf/renderer"
import { pdfLegalLinksLine } from "@/lib/pdf-legal-links"
import { PdfBrandHeader, PdfInvoiceRecipient, PdfInvoiceTable, pdfTheme } from "@/lib/pdf/react-pdf-brand"

export type FactureEcheancePdfData = {
  numero: string
  raisonSociale: string
  email?: string | null
  siret?: string | null
  adresse?: string | null
  codePostal?: string | null
  ville?: string | null
  label: string
  amount: number
  echeanceLe: string
}

function FactureEcheancePDFPage({ data }: { data: FactureEcheancePdfData }) {
  const address = [data.adresse, data.codePostal, data.ville].filter(Boolean).join(", ")
  return (
    <Page size="A4" style={pdfTheme.page}>
      <PdfBrandHeader tagline="Assurance décennale — facturation" />
      <Text style={pdfTheme.h2Center}>FACTURE</Text>
      <Text style={pdfTheme.subtitleCenter}>
        N° {data.numero} — échéance du {data.echeanceLe}
      </Text>
      <PdfInvoiceRecipient name={data.raisonSociale} siret={data.siret} email={data.email} address={address} />
      <PdfInvoiceTable rows={[{ label: `Assurance décennale — ${data.label}`, amount: data.amount }]}
        totalLabel="Total TTC à régler" total={data.amount} />
      <Text style={[pdfTheme.p, { marginTop: 12 }]}>
        Cette facture accompagne l’échéance du {data.echeanceLe}. Ce n’est pas une facture acquittée : le règlement
        intervient à cette date, par prélèvement si le mandat SEPA est actif.
      </Text>
      <Text style={[pdfTheme.legalText, { marginTop: 16 }]}>{pdfLegalLinksLine()}</Text>
      <Text style={[pdfTheme.legalText, { marginTop: 6 }]}>
        Optimum Courtage agit par délégation de Accelerant Insurance.
      </Text>
    </Page>
  )
}

export async function renderFactureEcheancePdf(data: FactureEcheancePdfData): Promise<Buffer> {
  const element = React.createElement(Document, {}, React.createElement(FactureEcheancePDFPage, { data }))
  const bytes = await renderToBuffer(element as Parameters<typeof renderToBuffer>[0])
  return Buffer.from(bytes)
}
