"use client"

import { JsonLd } from "@/components/JsonLd"
import { faqDevis } from "@/lib/garanties-data"
import {
  seoBreadcrumbListNode,
  seoFaqPageNode,
  seoJsonLdGraph,
  seoWebPageNode,
} from "@/lib/seo-jsonld-helpers"

const devisJsonLd = seoJsonLdGraph([
  seoBreadcrumbListNode([
    { name: "Accueil", path: "/" },
    { name: "Devis décennale", path: "/devis" },
  ]),
  seoWebPageNode({
    path: "/devis",
    name: "Simulateur de devis décennale BTP",
    description: "Simulation en ligne selon le chiffre d’affaires et les activités BTP déclarées.",
  }),
  seoFaqPageNode(faqDevis),
])

export function DecennaleDevisJsonLd() {
  return <JsonLd id="jsonld-devis" data={devisJsonLd} />
}
