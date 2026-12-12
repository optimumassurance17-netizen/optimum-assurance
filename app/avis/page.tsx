import Link from "next/link"
import { Header } from "@/components/Header"
import { absoluteBrandTitle } from "@/lib/seo-title"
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

export default function AvisPage() {
  const profiles = [
    { name: "Google Avis", url: process.env.NEXT_PUBLIC_GOOGLE_REVIEWS_URL },
    { name: "Trustpilot", url: process.env.NEXT_PUBLIC_TRUSTPILOT_URL },
  ].filter(({ url }) => url?.startsWith("https://"))
  return (
    <main className="min-h-screen bg-[var(--background)]">
      <Header />
      <div className="max-w-2xl mx-auto px-6 py-14">
        <h1 className="text-3xl font-bold text-[#0a0a0a] mb-2">Avis clients</h1>
        <p className="text-[#171717] mb-10">
          Une assurance simple, rapide et sans surprise. Attestation après validation du dossier — pas d&apos;attente
          inutile.
        </p>

        {profiles.length > 0 && <div className="text-center mb-12 p-6 bg-white rounded-2xl border border-[#e5e5e5] shadow-sm">
          <h2 className="font-semibold">Consulter les avis sur les plateformes externes</h2>
          <div className="flex flex-wrap justify-center gap-4 mt-4">
            {profiles.map(({ name, url }) => (
              <a key={name} href={url} target="_blank" rel="noopener noreferrer" className="rounded-lg bg-slate-100 px-4 py-2 text-sm font-medium text-blue-700 underline">{name}</a>
            ))}
          </div>
        </div>}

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
