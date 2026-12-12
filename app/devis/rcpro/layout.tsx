import type { Metadata } from "next"
import { absoluteBrandTitle } from "@/lib/seo-title"
import { SITE_URL } from "@/lib/site-url"

const canonical = `${SITE_URL}/devis/rcpro`
const title = absoluteBrandTitle("Devis RC Pro hors bâtiment : simulation en ligne")
const description =
  "Simulez votre assurance responsabilité civile professionnelle hors bâtiment. Renseignez votre activité pour obtenir un tarif indicatif en ligne."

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

export default function RcProLayout({ children }: { children: React.ReactNode }) {
  return children
}
