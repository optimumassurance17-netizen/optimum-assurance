import type { Metadata } from "next"
import { SITE_URL } from "@/lib/site-url"
import { truncateForDescription } from "@/lib/seo-metadata-utils"
import { absoluteBrandTitle } from "@/lib/seo-title"

const baseUrl = SITE_URL

export const metadata: Metadata = {
  title: absoluteBrandTitle("Contact assurance décennale, dommage ouvrage et sinistre"),
  description: truncateForDescription(
    "Assistance Optimum Assurance : écrivez-nous sur WhatsApp pour votre dossier. Formulaire de contact pour les autres demandes, dont les devis et sinistres.",
    158
  ),
  alternates: { canonical: `${baseUrl}/contact` },
  openGraph: {
    url: `${baseUrl}/contact`,
    title: "Contact décennale, dommage ouvrage et sinistre | Optimum Assurance",
    description:
      "Assistance client par message WhatsApp. Pour les autres demandes, utilisez le formulaire de contact.",
    locale: "fr_FR",
    siteName: "Optimum Assurance",
    type: "website",
    images: [{ url: `${baseUrl}/opengraph-image`, width: 1200, height: 630, alt: "Optimum Assurance" }],
  },
  twitter: {
    card: "summary_large_image",
    title: "Contact décennale, dommage ouvrage et sinistre | Optimum Assurance",
    description:
      "Assistance client par message WhatsApp. Formulaire de contact pour les autres demandes.",
    images: [`${baseUrl}/opengraph-image`],
  },
}

export default function ContactLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return children
}
