"use client"

import { Suspense } from "react"
import { Breadcrumb } from "@/components/Breadcrumb"
import { Header } from "@/components/Header"
import { JsonLd } from "@/components/JsonLd"
import {
  seoBreadcrumbListNode,
  seoInsuranceBrokerageServiceNode,
  seoJsonLdGraph,
  seoWebPageNode,
} from "@/lib/seo-jsonld-helpers"
import { RcProForm } from "@/src/modules/rcpro/components/RcProForm"

const path = "/devis/rcpro"
const name = "Devis RC Pro hors bâtiment"
const description = "Simulation de responsabilité civile professionnelle hors bâtiment, avec tarif indicatif."
const rcProJsonLd = seoJsonLdGraph([
  seoBreadcrumbListNode([
    { name: "Accueil", path: "/" },
    { name, path },
  ]),
  seoWebPageNode({ path, name, description }),
  seoInsuranceBrokerageServiceNode({
    path,
    name: "Responsabilité civile professionnelle",
    serviceType: "Courtage en assurance responsabilité civile professionnelle hors bâtiment",
    description,
  }),
])

export default function RcProDevisPage() {
  return (
    <main className="min-h-screen bg-[var(--background)]">
      <JsonLd id="jsonld-devis-rcpro" data={rcProJsonLd} />
      <Header />
      <div className="mx-auto max-w-4xl px-6 py-12">
        <Breadcrumb items={[{ label: "Accueil", href: "/" }, { label: name }]} />
        <h1 className="mb-2 text-3xl font-bold text-[#0a0a0a]">{name}</h1>
        <p className="mb-8 text-[#171717]">
          Responsabilité civile professionnelle (hors bâtiment). Obtenez un tarif indicatif en quelques étapes.
        </p>
        <Suspense fallback={<p className="text-sm text-[#475569]">Chargement du devis RC Pro...</p>}>
          <RcProForm />
        </Suspense>
      </div>
    </main>
  )
}
