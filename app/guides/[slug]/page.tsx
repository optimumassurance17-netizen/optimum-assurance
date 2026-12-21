import Link from "next/link"
import { JsonLd } from "@/components/JsonLd"
import { Header } from "@/components/Header"
import { Breadcrumb } from "@/components/Breadcrumb"
import { GUIDES_SEO } from "@/lib/guides-seo"
import { truncateForDescription } from "@/lib/seo-metadata-utils"
import { absoluteBrandTitle } from "@/lib/seo-title"
import { buildGuideArticleJsonLdGraph } from "@/lib/seo-guide-article-jsonld"
import { buildTrackedHref } from "@/lib/conversion-tracking"
import { SITE_URL } from "@/lib/site-url"
import { calculerTarifDommageOuvrage } from "@/lib/tarification-dommage-ouvrage"
import { notFound } from "next/navigation"

const baseUrl = SITE_URL
const defaultOgImage = { url: `${baseUrl}/opengraph-image`, width: 1200, height: 630, alt: "Optimum Assurance" }
const euros = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR", minimumFractionDigits: 0 })

function getRelatedGuides(slug: string) {
  const current = GUIDES_SEO.find((guide) => guide.slug === slug)
  if (!current) return []
  const sameTopic = GUIDES_SEO.filter((guide) => guide.topic === current.topic && guide.slug !== slug)
  const counterpartSlug =
    slug === "fonctionnement-assurance-decennale"
      ? "fonctionnement-dommage-ouvrage"
      : slug === "fonctionnement-dommage-ouvrage"
        ? "fonctionnement-assurance-decennale"
        : null
  const priority = current.topic === "dommage-ouvrage"
    ? sameTopic.find((guide) => guide.slug === (
      slug === "prix-assurance-dommages-ouvrage" ? "dossier-dommage-ouvrage" : "prix-assurance-dommages-ouvrage"
    ))
    : undefined
  const counterpart = counterpartSlug
    ? GUIDES_SEO.find((guide) => guide.slug === counterpartSlug)
    : undefined
  return [
    ...(counterpart ? [counterpart] : []),
    ...(priority ? [priority] : []),
    ...sameTopic.filter((guide) => guide !== priority),
  ].slice(0, 4)
}

export async function generateStaticParams() {
  return GUIDES_SEO.map((g) => ({ slug: g.slug }))
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>
}) {
  const { slug } = await params
  const data = GUIDES_SEO.find((g) => g.slug === slug)
  if (!data) return {}
  const description = truncateForDescription(data.description, 158)

  return {
    title: absoluteBrandTitle(data.title),
    description,
    alternates: { canonical: `${baseUrl}/guides/${data.slug}` },
    openGraph: {
      type: "article",
      locale: "fr_FR",
      siteName: "Optimum Assurance",
      url: `${baseUrl}/guides/${data.slug}`,
      title: data.title,
      description,
      images: [defaultOgImage],
    },
    twitter: {
      card: "summary_large_image",
      title: data.title,
      description,
      images: [`${baseUrl}/opengraph-image`],
    },
  }
}

export default async function GuidePage({
  params,
}: {
  params: Promise<{ slug: string }>
}) {
  const { slug } = await params
  const data = GUIDES_SEO.find((g) => g.slug === slug)
  if (!data) notFound()
  const relatedGuides = getRelatedGuides(data.slug)
  const isDoGuide = data.topic === "dommage-ouvrage"
  const quoteHref = isDoGuide ? buildTrackedHref("/devis-dommage-ouvrage", {
    utmSource: "site",
    utmMedium: "do-guide",
    utmCampaign: "dommage-ouvrage",
    entryPath: `/guides/${data.slug}`,
  }) : "/devis"

  const guideJsonLd = buildGuideArticleJsonLdGraph({
    slug: data.slug,
    title: data.title,
    description: data.description,
    h1: data.h1,
    datePublished: "datePublished" in data ? data.datePublished : undefined,
    dateModified: "dateModified" in data ? data.dateModified : undefined,
  })

  return (
    <main className="min-h-screen bg-[var(--background)]">
      <JsonLd id={`jsonld-guide-${data.slug}`} data={guideJsonLd} />
      <Header />

      <article className="max-w-3xl mx-auto px-6 py-14">
        <Breadcrumb
          items={[
            { label: "Accueil", href: "/" },
            { label: "Guides", href: "/guides" },
            { label: data.title },
          ]}
        />

        <h1 className="text-3xl md:text-4xl font-bold text-[#0a0a0a] mb-8">
          {data.h1}
        </h1>

        {"shortAnswer" in data && typeof data.shortAnswer === "string" ? (
          <aside className="mb-8 rounded-2xl border border-blue-100 bg-blue-50 p-5">
            <p className="mb-2 text-sm font-bold uppercase tracking-wide text-blue-700">Réponse courte</p>
            <p className="text-base leading-relaxed text-[#0a0a0a]">{data.shortAnswer}</p>
          </aside>
        ) : null}

        <div className="prose prose-[#171717] max-w-none">
          {data.content.map((block, i) => {
            if (block.type === "doPriceExamples") {
              return (
                <table key={i} className="mb-6 w-full border-collapse text-left text-sm text-[#171717]">
                  <caption className="caption-top mb-3 text-left">
                    Exemples calculés avec le barème en ligne Optimum, hors options. Montants indicatifs, sous réserve d’étude.
                  </caption>
                  <thead>
                    <tr className="border-b border-slate-300">
                      <th scope="col" className="p-2">Coût TTC du chantier</th>
                      <th scope="col" className="p-2">Prime unique estimée</th>
                    </tr>
                  </thead>
                  <tbody>
                    {block.constructionCosts.flatMap((cost) => {
                      const estimate = calculerTarifDommageOuvrage(cost)
                      if (!estimate) return []
                      return <tr key={cost} className="border-b border-slate-200">
                        <th scope="row" className="p-2 font-medium">{euros.format(cost)}</th>
                        <td className="p-2">{euros.format(estimate.primeAnnuelle)}</td>
                      </tr>
                    })}
                  </tbody>
                </table>
              )
            }
            if (block.type === "h2") {
              return (
                <h2 key={i} className="text-xl font-bold text-[#0a0a0a] mt-8 mb-4">
                  {block.text}
                </h2>
              )
            }
            if (block.type === "ol" || block.type === "ul") {
              const ListTag = block.type === "ol" ? "ol" : "ul"
              return (
                <ListTag
                  key={i}
                  className={`mb-4 space-y-2 pl-5 text-[#171717] leading-relaxed ${
                    block.type === "ol" ? "list-decimal" : "list-disc"
                  }`}
                >
                  {block.items.map((item, itemIndex) => (
                    <li key={itemIndex}>{item}</li>
                  ))}
                </ListTag>
              )
            }
            return (
              <p key={i} className="text-[#171717] leading-relaxed mb-4">
                {block.text}
              </p>
            )
          })}
        </div>

        <section className="mt-12 rounded-2xl border border-[#e5e5e5] bg-[#fafafa] p-6">
          <h2 className="text-xl font-bold text-[#0a0a0a] mb-3">Aller plus loin</h2>
          <p className="text-sm text-[#171717] mb-5">
            Complétez votre lecture avec des pages liées pour préparer votre dossier, comprendre vos obligations et passer à l&apos;action.
          </p>
          <div className="grid gap-4 sm:grid-cols-2">
            {relatedGuides.map((guide) => (
              <Link
                key={guide.slug}
                href={`/guides/${guide.slug}`}
                className="rounded-xl border border-[#e5e5e5] bg-white p-4 hover:border-[#2563eb]/40 hover:bg-[#eff6ff] transition-all"
              >
                <p className="font-semibold text-[#0a0a0a]">{guide.title}</p>
                <p className="mt-1 text-sm text-[#171717]">{guide.description}</p>
              </Link>
            ))}
          </div>
          <div className="mt-6 flex flex-col gap-3 sm:flex-row">
            <Link
              href={quoteHref}
              className="inline-flex items-center justify-center rounded-2xl bg-[#2563eb] px-6 py-3 text-center font-semibold text-white hover:bg-[#1d4ed8] transition-all"
            >
              {isDoGuide ? "Demander un devis dommages-ouvrage" : "Obtenir mon devis décennale"}
            </Link>
            <Link
              href={
                isDoGuide
                  ? "/dommage-ouvrage"
                  : "/assurance-decennale"
              }
              className="inline-flex items-center justify-center rounded-2xl border-2 border-[#2563eb] px-6 py-3 text-center font-semibold text-[#2563eb] hover:bg-[#eff6ff] transition-all"
            >
              {isDoGuide ? "Tous les profils dommage ouvrage" : "Toutes les activités décennale"}
            </Link>
          </div>
        </section>

        <div className="mt-12 pt-8 border-t border-[#e5e5e5] flex flex-col sm:flex-row gap-4 justify-center">
          <Link
            href={quoteHref}
            className="inline-block bg-[#2563eb] text-white px-8 py-4 rounded-2xl hover:bg-[#1d4ed8] font-semibold text-center transition-all"
          >
            {isDoGuide ? "Demander un devis dommages-ouvrage" : "Obtenir mon devis"}
          </Link>
          <Link
            href="/faq"
            className="inline-block border-2 border-[#2563eb] text-[#2563eb] px-8 py-4 rounded-2xl hover:bg-[#eff6ff] font-semibold text-center transition-all"
          >
            Voir la FAQ
          </Link>
        </div>

        <p className="text-center mt-8">
          <Link href="/guides" className="text-[#2563eb] font-medium hover:underline">
            ← Tous les guides
          </Link>
        </p>
      </article>
    </main>
  )
}
