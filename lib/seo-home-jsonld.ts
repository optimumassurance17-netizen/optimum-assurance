import { getPublicContactEmail } from "@/lib/public-contact-email"
import { seoOrgId, seoWebPageNode, seoWebsiteId } from "@/lib/seo-jsonld-helpers"
import { insuranceLinks, verificationLink } from "@/lib/seo-priority-links"
import { SITE_URL as baseUrl } from "@/lib/site-url"

const publicContactEmail = getPublicContactEmail()

/** Profils sociaux (optionnel) — ex. NEXT_PUBLIC_SEO_SAME_AS="https://linkedin.com/...,https://..." */
function sameAsFromEnv(): string[] | undefined {
  const raw = process.env.NEXT_PUBLIC_SEO_SAME_AS?.trim()
  if (!raw) return undefined
  const list = raw
    .split(/[,;\s]+/)
    .map((s) => s.trim())
    .filter((s) => {
      try {
        const url = new URL(s)
        return url.protocol === "https:" && !url.username && !url.password
      } catch {
        return false
      }
    })
  return list.length ? [...new Set(list)] : undefined
}

/** Un seul script JSON-LD @graph — évite les SearchAction invalides sans moteur de recherche interne. */
export function buildHomePageJsonLdGraph() {
  const sameAs = sameAsFromEnv()

  const organization = {
    "@type": "InsuranceAgency",
    "@id": seoOrgId,
    name: "Optimum Assurance",
    legalName: "Optimum Courtage",
    description: "Courtier en assurances construction pour professionnels du bâtiment, maîtres d’ouvrage et acteurs de l’immobilier.",
    url: baseUrl,
    logo: { "@type": "ImageObject", url: `${baseUrl}/icon-512.png`, width: 512, height: 512 },
    image: `${baseUrl}/opengraph-image`,
    areaServed: { "@type": "Country", name: "FR" },
    address: {
      "@type": "PostalAddress",
      streetAddress: "14 rue d’Amboise",
      postalCode: "49300",
      addressLocality: "Cholet",
      addressCountry: "FR",
    },
    knowsAbout: [
      "Assurance décennale",
      "Assurance dommage ouvrage",
      "Assurance titre immobilière",
      "Bâtiment et travaux publics",
      "Loi Spinetta",
    ],
    email: publicContactEmail,
    contactPoint: [
      {
        "@type": "ContactPoint",
        contactType: "customer service",
        email: publicContactEmail,
        areaServed: "FR",
        availableLanguage: ["French"],
      },
    ],
    ...(sameAs?.length ? { sameAs } : {}),
  }

  const website = {
    "@type": "WebSite",
    "@id": seoWebsiteId,
    name: "Optimum Assurance",
    url: baseUrl,
    inLanguage: "fr-FR",
    publisher: { "@id": seoOrgId },
    /** Pas de SearchAction : pas de recherche interne — évite les erreurs d’interprétation Google. */
  }

  const serviceRoutes: { name: string; path: string }[] = [
    ...insuranceLinks,
    { name: "Devis assurance décennale BTP", path: "/devis" },
    { name: "Devis assurance dommage ouvrage", path: "/devis-dommage-ouvrage" },
    { name: "Dommage ouvrage particulier", path: "/dommage-ouvrage/particulier" },
    { name: "Dommage ouvrage auto-construction", path: "/dommage-ouvrage/auto-construction" },
    { name: "Dommage ouvrage formule clos et couvert", path: "/dommage-ouvrage/clos-et-couvert" },
    verificationLink,
    { name: "Contact Optimum Assurance", path: "/contact" },
    { name: "FAQ assurance décennale et dommage ouvrage", path: "/faq" },
    { name: "Guides assurance construction", path: "/guides" },
    { name: "Fonctionnement de l'assurance décennale", path: "/guides/fonctionnement-assurance-decennale" },
    { name: "Fonctionnement de la dommage ouvrage", path: "/guides/fonctionnement-dommage-ouvrage" },
    { name: "Guide obligation dommage ouvrage", path: "/guides/obligation-dommage-ouvrage" },
    { name: "Assurance décennale plombier", path: "/assurance-decennale/plombier" },
    { name: "Assurance décennale électricien", path: "/assurance-decennale/electricien" },
    { name: "Assurance décennale maçon", path: "/assurance-decennale/macon" },
    { name: "Avis clients Optimum Assurance", path: "/avis" },
  ]

  const itemList = {
    "@type": "ItemList",
    "@id": `${baseUrl}/#principal-pages`,
    name: "Pages clés Optimum Assurance",
    numberOfItems: serviceRoutes.length,
    itemListElement: serviceRoutes.map((r, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: r.name,
      url: `${baseUrl}${r.path}`,
    })),
  }

  return {
    "@context": "https://schema.org",
    "@graph": [
      organization,
      website,
      seoWebPageNode({ path: "/", name: "Optimum Assurance — assurances construction" }),
      itemList,
    ],
  }
}
