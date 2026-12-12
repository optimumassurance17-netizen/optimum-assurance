import type { Metadata } from "next"
import { JsonLd } from "@/components/JsonLd"
import { seoBreadcrumbListNode, seoJsonLdGraph, seoWebPageNode } from "@/lib/seo-jsonld-helpers"
import { SITE_URL } from "@/lib/site-url"
import { absoluteBrandTitle } from "@/lib/seo-title"

const path = "/contact"
const canonical = `${SITE_URL}${path}`
const title = absoluteBrandTitle("Contact : assistance, devis et sinistres")
const description =
  "Contactez Optimum Assurance : assistance client par message WhatsApp ; formulaire pour un devis décennale ou dommages-ouvrage, un sinistre ou une autre demande."

const contactJsonLd = seoJsonLdGraph([
  seoBreadcrumbListNode([
    { name: "Accueil", path: "/" },
    { name: "Contact", path },
  ]),
  seoWebPageNode({ path, name: "Contact et assistance Optimum Assurance", description, type: "ContactPage" }),
])

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical },
  openGraph: {
    url: canonical,
    title: title.absolute,
    description,
    locale: "fr_FR",
    siteName: "Optimum Assurance",
    type: "website",
    images: [{ url: `${SITE_URL}/opengraph-image`, width: 1200, height: 630, alt: "Optimum Assurance" }],
  },
  twitter: {
    card: "summary_large_image",
    title: title.absolute,
    description,
    images: [`${SITE_URL}/opengraph-image`],
  },
}

export default function ContactLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <>
      <JsonLd id="jsonld-contact" data={contactJsonLd} />
      {children}
    </>
  )
}
