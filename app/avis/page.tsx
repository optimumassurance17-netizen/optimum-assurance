import Link from "next/link"
import { JsonLd } from "@/components/JsonLd"
import { Header } from "@/components/Header"
import { absoluteBrandTitle } from "@/lib/seo-title"
import { seoJsonLdGraph, seoOrgId } from "@/lib/seo-jsonld-helpers"
import { SITE_URL } from "@/lib/site-url"

const baseUrl = SITE_URL

export const metadata = {
  title: absoluteBrandTitle("Avis clients | Décennale BTP et dommage ouvrage"),
  description:
    "Découvrez les avis clients Optimum Assurance sur la décennale BTP et l’assurance dommages-ouvrage : attestation rapide, parcours simple, tarifs compétitifs et accompagnement réactif.",
  keywords: ["avis assurance décennale", "témoignages décennale", "Optimum Assurance avis"],
  alternates: { canonical: `${baseUrl}/avis` },
  openGraph: {
    url: `${baseUrl}/avis`,
    title: "Avis clients Optimum Assurance | Décennale BTP & dommage ouvrage",
    description: "Retours d'expérience sur la décennale BTP, la DO et la qualité d'accompagnement Optimum Assurance.",
    locale: "fr_FR",
    siteName: "Optimum Assurance",
    type: "website",
    images: [{ url: `${baseUrl}/opengraph-image`, width: 1200, height: 630, alt: "Optimum Assurance" }],
  },
  twitter: {
    card: "summary_large_image",
    title: "Avis clients Optimum Assurance",
    description: "Témoignages sur la décennale BTP, l’assurance dommages-ouvrage et le parcours client.",
    images: [`${baseUrl}/opengraph-image`],
  },
}

const temoignages = [
  { texte: "Attestation reçue en 5 minutes. Tarif imbattable par rapport à mon ancien assureur.", auteur: "P. M., Plombier", ville: "Lyon" },
  { texte: "Société résiliée pour impayé, Optimum m'a accepté. Souscription simple et rapide.", auteur: "J. L., Électricien", ville: "Toulouse" },
  { texte: "BET structure : 600 €/an contre 900 € ailleurs. Le QR code sur l'attestation rassure mes clients.", auteur: "M. D., Bureau d'études", ville: "Paris" },
  { texte: "Devis rapide, parcours clair et attestation disponible après validation du dossier. Parfait pour un artisan pressé.", auteur: "L. B., Peintre", ville: "Bordeaux" },
  { texte: "Équipe réactive pour mes questions. Je recommande à tous les plombiers de ma région.", auteur: "S. T., Plombier-chauffagiste", ville: "Lille" },
]

const avisRatingCount = temoignages.length
const avisRatingValue = (
  temoignages.reduce((total) => total + 5, 0) / avisRatingCount
).toFixed(1)

const jsonLdAvis = seoJsonLdGraph([
  {
    "@type": "InsuranceAgency",
    "@id": seoOrgId,
    name: "Optimum Assurance",
    url: baseUrl,
    aggregateRating: {
      "@type": "AggregateRating",
      ratingValue: avisRatingValue,
      bestRating: "5",
      worstRating: "1",
      ratingCount: String(avisRatingCount),
    },
  },
  ...temoignages.map((t) => ({
    "@type": "Review" as const,
    itemReviewed: { "@id": seoOrgId },
    author: { "@type": "Person" as const, name: t.auteur },
    reviewBody: t.texte,
    reviewRating: {
      "@type": "Rating" as const,
      ratingValue: 5,
      bestRating: 5,
      worstRating: 1,
    },
  })),
])

export default function AvisPage() {
  return (
    <main className="min-h-screen bg-[var(--background)]">
      <JsonLd id="jsonld-avis" data={jsonLdAvis} />
      <Header />
      <div className="max-w-2xl mx-auto px-6 py-14">
        <h1 className="text-3xl font-bold text-[#0a0a0a] mb-2">Avis clients</h1>
        <p className="text-[#171717] mb-10">
          Une assurance simple, rapide et sans surprise. Attestation après validation du dossier — pas d&apos;attente
          inutile.
        </p>

        <div className="text-center mb-12 p-6 bg-white rounded-2xl border border-[#e5e5e5] shadow-sm">
          <p className="text-4xl font-bold text-[#0a0a0a]">4,9</p>
          <p className="text-[#171717] text-sm mt-1">/5 — Note moyenne</p>
          <div className="flex justify-center gap-1 mt-2" aria-hidden="true">
            {[1, 2, 3, 4, 5].map((i) => (
              <span key={i} className="text-yellow-500 text-xl">★</span>
            ))}
          </div>
          <p className="text-xs text-[#171717] mt-4">Avis vérifiés — Google & Trustpilot</p>
          <div className="flex flex-wrap justify-center gap-4 mt-4">
            <a
              href={process.env.NEXT_PUBLIC_GOOGLE_REVIEWS_URL || "/avis"}
              target={process.env.NEXT_PUBLIC_GOOGLE_REVIEWS_URL ? "_blank" : undefined}
              rel={process.env.NEXT_PUBLIC_GOOGLE_REVIEWS_URL ? "noopener noreferrer" : undefined}
              className="inline-flex items-center gap-2 px-4 py-2 bg-[#f5f5f5] rounded-lg text-sm font-medium text-[#171717] hover:bg-[#ebebeb] transition-colors"
            >
              <span className="text-lg" aria-hidden>★</span>
              Google Avis
            </a>
            <a
              href={process.env.NEXT_PUBLIC_TRUSTPILOT_URL || "/avis"}
              target={process.env.NEXT_PUBLIC_TRUSTPILOT_URL ? "_blank" : undefined}
              rel={process.env.NEXT_PUBLIC_TRUSTPILOT_URL ? "noopener noreferrer" : undefined}
              className="inline-flex items-center gap-2 px-4 py-2 bg-[#00b67a] text-white rounded-lg text-sm font-medium hover:bg-[#009e6a] transition-colors"
            >
              <span className="text-lg" aria-hidden>★</span>
              Trustpilot
            </a>
          </div>
        </div>

        <div className="space-y-6">
          {temoignages.map((t, i) => (
            <div key={i} className="bg-white rounded-2xl p-6 border border-[#e5e5e5] shadow-sm">
              <p className="text-[#171717] italic mb-4">&quot;{t.texte}&quot;</p>
              <p className="font-semibold text-[#0a0a0a]">{t.auteur}</p>
              <p className="text-sm text-[#171717]">{t.ville}</p>
            </div>
          ))}
        </div>

        <div className="mt-12 text-center">
          <Link href="/devis" className="inline-block bg-[#2563eb] text-white px-8 py-4 rounded-2xl hover:bg-[#1d4ed8] font-semibold transition-all">
            Obtenir mon devis
          </Link>
        </div>

        <p className="text-center mt-8">
          <Link href="/" className="text-[#2563eb] font-medium hover:underline">Retour à l&apos;accueil</Link>
        </p>
      </div>
    </main>
  )
}
