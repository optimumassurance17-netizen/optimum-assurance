import React from "react"
import { renderToBuffer } from "@react-pdf/renderer"
import { DocumentsCombinedPDF, type PdfDocumentItem } from "@/components/pdf/DocumentsCombinedPDF"
import { qrCodePngDataUri } from "@/lib/qr-pdf"
import { SITE_URL } from "@/lib/site-url"
import { assertDecennaleCertificateLayout, CertificateLayoutError, type CertificateLayout } from "./checkCertificateLayout"

export async function renderCheckedDocumentPdf(documents: PdfDocumentItem[]) {
  const checks = documents.flatMap(({ type }, index) => {
    const layout: CertificateLayout | undefined =
      type === "attestation" ? "general" : type === "attestation_nominative" ? "nominative" : undefined
    return layout ? [{ layout, destination: documents.length > 1 ? `certificate-${index}` : undefined }] : []
  })
  const element = React.createElement(DocumentsCombinedPDF, {
    documents, markCertificatePages: checks.length > 0 && documents.length > 1,
  })
  let bytes: Buffer
  try {
    bytes = await renderToBuffer(element as Parameters<typeof renderToBuffer>[0])
  } catch (error) {
    if (!checks.length) throw error
    throw new CertificateLayoutError("rendu PDF impossible", undefined, error)
  }
  await assertDecennaleCertificateLayout(bytes, checks)
  return bytes
}

export async function prepareCheckedDecennaleCertificate(input: {
  numero: string
  data: Record<string, unknown>
  verificationToken?: string | null
  nominative?: boolean
}) {
  const data = { ...input.data }
  if (input.verificationToken) {
    const verificationUrl = `${SITE_URL.replace(/\/+$/, "")}/v/${input.verificationToken}`
    data.verificationUrl = verificationUrl
    try {
      data.verificationQrDataUri = await qrCodePngDataUri(verificationUrl)
    } catch (error) {
      throw new CertificateLayoutError("QR indisponible", undefined, error)
    }
  }
  return renderCheckedDocumentPdf([{
    id: input.numero, numero: input.numero, type: input.nominative ? "attestation_nominative" : "attestation", data,
  }])
}
