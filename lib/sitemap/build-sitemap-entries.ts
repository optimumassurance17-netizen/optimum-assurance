import { METIERS_SEO } from "@/lib/metiers-seo"
import { ACTIVITES_SUR_ETUDE_SEO } from "@/lib/activites-sur-etude-seo"
import { DO_SEO } from "@/lib/dommage-ouvrage-seo"
import { GUIDES_SEO } from "@/lib/guides-seo"
import { SITE_URL } from "@/lib/site-url"
import { verificationLink } from "@/lib/seo-priority-links"
import type { SitemapEntry } from "@/lib/sitemap/xml"

const baseUrl = SITE_URL

/**
 * Construit la liste statique des URLs SEO.
 * Les pages ville ne sont pas listées ici : leur canonique est la page métier ou le profil DO.
 * /sitemap-programmatic.xml ne reçoit une URL que si elle est explicitement indexable.
 */
export function buildStaticSitemapEntries(): SitemapEntry[] {
  const metiers: SitemapEntry[] = METIERS_SEO.map((m) => ({
    url: `${baseUrl}/assurance-decennale/${m.slug}`,
    changeFrequency: "monthly" as const,
    priority: 0.8,
  }))

  const doPages: SitemapEntry[] = DO_SEO.map((m) => ({
    url: `${baseUrl}/dommage-ouvrage/${m.slug}`,
    changeFrequency: "weekly" as const,
    priority: 0.88,
  }))

  const guides: SitemapEntry[] = GUIDES_SEO.map((g) => ({
    url: `${baseUrl}/guides/${g.slug}`,
    changeFrequency: "monthly" as const,
    priority: 0.7,
  }))

  return [
    {
      url: baseUrl,
      changeFrequency: "weekly",
      priority: 1,
    },
    { url: `${baseUrl}/assurance-decennale`, changeFrequency: "weekly", priority: 0.92 },
    { url: `${baseUrl}/assurance-decennale/activites`, changeFrequency: "monthly", priority: 0.84 },
    { url: `${baseUrl}/dommage-ouvrage`, changeFrequency: "weekly", priority: 0.92 },
    {
      url: `${baseUrl}/devis-assurance-decennale-en-ligne`,
      changeFrequency: "weekly",
      priority: 0.95,
    },
    { url: `${baseUrl}/devis`, changeFrequency: "weekly", priority: 0.95 },
    { url: `${baseUrl}/prix-assurance-decennale`, changeFrequency: "monthly", priority: 0.86 },
    { url: `${baseUrl}/documents-assurance-decennale`, changeFrequency: "monthly", priority: 0.84 },
    { url: `${baseUrl}/devis-dommage-ouvrage`, changeFrequency: "weekly", priority: 0.95 },
    { url: `${baseUrl}/devis-rc-fabriquant`, changeFrequency: "weekly", priority: 0.85 },
    { url: `${baseUrl}/devis/rcpro`, changeFrequency: "weekly", priority: 0.65 },
    { url: `${baseUrl}/assurance-titre`, changeFrequency: "weekly", priority: 0.78 },
    { url: `${baseUrl}/faq`, changeFrequency: "monthly", priority: 0.85 },
    { url: `${baseUrl}/a-propos`, changeFrequency: "monthly", priority: 0.78 },
    { url: `${baseUrl}/comparatifs/decennale-vs-rc-pro`, changeFrequency: "monthly", priority: 0.76 },
    { url: `${baseUrl}/comparatifs/dommage-ouvrage-vs-decennale`, changeFrequency: "monthly", priority: 0.76 },
    { url: `${baseUrl}/guides`, changeFrequency: "monthly", priority: 0.82 },
    ...guides,
    { url: `${baseUrl}/avis`, changeFrequency: "weekly", priority: 0.8 },
    ...metiers,
    ...ACTIVITES_SUR_ETUDE_SEO.map(({ path }) => ({
      url: `${baseUrl}${path}`,
      changeFrequency: "monthly" as const,
      priority: 0.8,
    })),
    ...doPages,
    { url: `${baseUrl}/contact`, changeFrequency: "monthly", priority: 0.75 },
    { url: `${baseUrl}${verificationLink.path}`, changeFrequency: "monthly" },
    { url: `${baseUrl}/cgv`, changeFrequency: "monthly", priority: 0.5 },
    {
      url: `${baseUrl}/conditions-generales-dommage-ouvrage`,
      changeFrequency: "yearly",
      priority: 0.45,
    },
    { url: `${baseUrl}/conditions-attestations`, changeFrequency: "yearly", priority: 0.35 },
    { url: `${baseUrl}/mentions-legales`, changeFrequency: "yearly", priority: 0.3 },
    { url: `${baseUrl}/confidentialite`, changeFrequency: "yearly", priority: 0.3 },
    { url: `${baseUrl}/etude`, changeFrequency: "monthly", priority: 0.4 },
    { url: `${baseUrl}/etude/domaine`, changeFrequency: "monthly", priority: 0.45 },
    { url: `${baseUrl}/droits-personnes`, changeFrequency: "yearly", priority: 0.25 },
  ]
}

/** Compat ancien import. */
export async function buildSitemapEntries(): Promise<SitemapEntry[]> {
  return buildStaticSitemapEntries()
}

export function minimalSitemapEntries(): SitemapEntry[] {
  return [
    {
      url: baseUrl,
      changeFrequency: "weekly",
      priority: 1,
    },
  ]
}
