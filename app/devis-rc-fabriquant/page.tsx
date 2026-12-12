import type { Metadata } from "next"
import Link from "next/link"
import { Header } from "@/components/Header"
import { Breadcrumb } from "@/components/Breadcrumb"
import { FormulaireRcFabriquant } from "@/components/FormulaireRcFabriquant"
import { JsonLd } from "@/components/JsonLd"
import {
  seoBreadcrumbListNode,
  seoInsuranceBrokerageServiceNode,
  seoJsonLdGraph,
  seoWebPageNode,
} from "@/lib/seo-jsonld-helpers"
import { absoluteBrandTitle } from "@/lib/seo-title"
import { SITE_URL } from "@/lib/site-url"

const path = "/devis-rc-fabriquant"
const canonical = `${SITE_URL}${path}`
const pageName = "Devis d’assurance RC fabricant"
const title = absoluteBrandTitle("Devis RC fabricant : étude des risques produits")
const description =
  "Fabricants, industriels et distributeurs : demandez une étude de responsabilité civile fabricant selon vos produits et leur zone de distribution."

const rcFabricantJsonLd = seoJsonLdGraph([
  seoBreadcrumbListNode([
    { name: "Accueil", path: "/" },
    { name: "RC fabricant", path },
  ]),
  seoWebPageNode({ path, name: pageName, description }),
  seoInsuranceBrokerageServiceNode({
    path,
    name: "Assurance RC fabricant",
    serviceType: "Courtage en assurance responsabilité civile fabricant",
    description,
  }),
])

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical },
  openGraph: {
    type: "website",
    url: canonical,
    title: title.absolute,
    description,
    locale: "fr_FR",
    siteName: "Optimum Assurance",
    images: [{ url: `${SITE_URL}/opengraph-image`, width: 1200, height: 630, alt: "Optimum Assurance" }],
  },
  twitter: {
    card: "summary_large_image",
    title: title.absolute,
    description,
    images: [`${SITE_URL}/opengraph-image`],
  },
}

export default function DevisRcFabriquantPage() {
  return (
    <main className="min-h-screen bg-slate-50/80">
      <JsonLd id="jsonld-devis-rc-fabricant" data={rcFabricantJsonLd} />
      <Header />
      <div className="max-w-3xl mx-auto px-4 sm:px-6 py-10 sm:py-14">
        <Breadcrumb
          items={[
            { label: "Accueil", href: "/" },
            { label: "RC fabricant" },
          ]}
        />
        <h1 className="text-3xl sm:text-4xl font-bold text-slate-900 mt-4 mb-3">
          {pageName}
        </h1>
        <p className="text-slate-600 mb-2 leading-relaxed">
          La <strong>responsabilité civile fabricant</strong> couvre les dommages causés aux tiers par vos produits
          après leur mise sur le marché (défaut de conception, fabrication, absence ou insuffisance de consignes,
          etc.), selon les garanties et exclusions du contrat proposé par l’assureur.
        </p>
        <p className="text-slate-600 mb-8 leading-relaxed text-sm">
          Il n’y a pas de tarificateur en ligne pour ce risque : chaque dossier (nature des produits, zone de
          distribution, chiffre d’affaires, sinistralité) fait l’objet d’une <strong>étude</strong>. Le formulaire compte{" "}
          <strong>quatre étapes</strong> (entreprise, activité fabricant, chiffre d’affaires, sinistralité). Un conseiller
          Optimum vous recontacte en général sous <strong>24 à 48 h ouvrées</strong>.
        </p>
        <div className="bg-white rounded-2xl border border-slate-200/90 shadow-sm p-6 sm:p-8 mb-10">
          <FormulaireRcFabriquant />
        </div>
        <p className="text-sm text-slate-500">
          Décennale BTP ou dommage ouvrage ?{" "}
          <Link href="/devis" className="text-blue-600 font-medium hover:underline">
            Devis décennale
          </Link>
          {" · "}
          <Link href="/devis-dommage-ouvrage" className="text-blue-600 font-medium hover:underline">
            Devis dommage ouvrage
          </Link>
        </p>
      </div>
    </main>
  )
}
