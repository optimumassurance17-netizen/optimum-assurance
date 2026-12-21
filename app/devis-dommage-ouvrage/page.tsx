import Link from "next/link"
import { Suspense } from "react"
import { JsonLd } from "@/components/JsonLd"
import { Header } from "@/components/Header"
import { Breadcrumb } from "@/components/Breadcrumb"
import { DevisDommageOuvrageClientGate } from "@/components/DevisDommageOuvrageClientGate"
import { seoBreadcrumbListNode, seoJsonLdGraph, seoWebPageNode } from "@/lib/seo-jsonld-helpers"
import { absoluteBrandTitle } from "@/lib/seo-title"
import { SITE_URL } from "@/lib/site-url"

const baseUrl = SITE_URL
const path = "/devis-dommage-ouvrage"
const canonical = `${baseUrl}${path}`
const pageName = "Devis d’assurance dommages-ouvrage en ligne"
const title = absoluteBrandTitle(pageName)
const description =
  "Demandez votre devis dommages-ouvrage en ligne pour une maison, une extension ou une rénovation. Indiquez le coût TTC du chantier pour obtenir une estimation."

export const metadata = {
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
    images: [{ url: `${baseUrl}/opengraph-image`, width: 1200, height: 630, alt: "Optimum Assurance" }],
  },
  twitter: {
    card: "summary_large_image",
    title: title.absolute,
    description,
    images: [`${baseUrl}/opengraph-image`],
  },
}

const doDevisJsonLd = seoJsonLdGraph([
  seoBreadcrumbListNode([
    { name: "Accueil", path: "/" },
    { name: "Assurance dommages-ouvrage", path: "/dommage-ouvrage" },
    { name: "Devis dommages-ouvrage", path },
  ]),
  seoWebPageNode({
    path,
    name: pageName,
    description,
  }),
])

export default function DevisDommageOuvragePage() {
  return (
    <main className="min-h-screen bg-[var(--background)]">
      <JsonLd id="jsonld-devis-do" data={doDevisJsonLd} />
      <Header />

      <div className="max-w-2xl mx-auto px-4 sm:px-6 py-10 sm:py-14 text-black">
        <Breadcrumb items={[
          { label: "Accueil", href: "/" },
          { label: "Assurance dommages-ouvrage", href: "/dommage-ouvrage" },
          { label: "Devis dommages-ouvrage" },
        ]} />

        <div className="mb-6">
          <span className="inline-block bg-[#eff6ff] text-[#2563eb] text-xs font-semibold px-3 py-1.5 rounded-full mb-4">
            Dommage ouvrage — Devis en ligne
          </span>
          <h1 className="text-2xl md:text-3xl font-bold text-black mb-3">
            {pageName}
          </h1>
          <p className="leading-relaxed">
            Vous faites construire, agrandir ou rénover ? Préparez l’adresse du chantier, les dates des travaux
            et leur coût TTC. Le formulaire vous donne une estimation ; le tarif définitif est établi après étude.
          </p>
        </div>

        <div id="formulaire" className="scroll-mt-24">
          <Suspense fallback={<p>Chargement…</p>}>
            <DevisDommageOuvrageClientGate />
          </Suspense>
        </div>

        <section className="mt-10 rounded-2xl border border-[#e5e5e5] bg-white p-5">
          <h2 className="mb-3 text-xl font-bold">Avant de souscrire</h2>
          <p className="mb-3 leading-relaxed">
            La dommages-ouvrage préfinance les réparations relevant de la garantie décennale après la réception,
            sauf cas particuliers prévus par la loi. La garantie tous risques chantier (TRC), proposée en option,
            vise les dommages pendant les travaux.
          </p>
          <p className="mb-4 leading-relaxed">
            Après l’envoi, vous pouvez poursuivre en ligne et déposer les justificatifs dans votre espace client.
            Après étude et acceptation, le devis se signe et la prime se règle par virement unique.
            Un chantier déjà commencé nécessite une étude spécifique.
          </p>
          <ul className="space-y-2 text-sm text-[#2563eb]">
            <li><Link href="/guides/prix-assurance-dommages-ouvrage" className="underline">Exemples de prix en dommages-ouvrage</Link></li>
            <li><Link href="/guides/dossier-dommage-ouvrage" className="underline">Liste des pièces à préparer</Link></li>
            <li><Link href="/dommage-ouvrage" className="underline">Garanties et profils (particulier, auto-construction, promoteur, clos et couvert)</Link></li>
          </ul>
        </section>
      </div>
    </main>
  )
}
