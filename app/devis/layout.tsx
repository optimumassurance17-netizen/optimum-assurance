import type { Metadata } from "next"
import { SITE_URL } from "@/lib/site-url"
import { absoluteBrandTitle } from "@/lib/seo-title"

const canonical = `${SITE_URL}/devis`
const title = absoluteBrandTitle("Simulateur de devis décennale BTP")
const description =
  "Calculez votre devis décennale BTP avec votre SIRET, vos activités et votre chiffre d’affaires. Tarif indicatif immédiat pour les dossiers éligibles."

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

export default function DevisLayout({ children }: { children: React.ReactNode }) {
  return children
}
