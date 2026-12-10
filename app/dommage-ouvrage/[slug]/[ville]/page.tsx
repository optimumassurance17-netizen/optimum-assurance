import dynamic from "next/dynamic"
import Link from "next/link"
import { notFound } from "next/navigation"
import { JsonLd } from "@/components/JsonLd"
import { Header } from "@/components/Header"
import { CtaDevis } from "@/components/seo-programmatic/CtaDevis"
import { InternalLinkSection } from "@/components/seo-programmatic/InternalLinkSection"
import { SeoTextBlock } from "@/components/seo-programmatic/SeoTextBlock"
import { DO_SEO } from "@/lib/dommage-ouvrage-seo"
import { buildFaqDoLocal } from "@/lib/seo-programmatic/content"
import {
  nationalDoResourceLinks,
  relatedNationalDoLinks,
  resolveDoCityIndex,
} from "@/lib/seo-programmatic/indexability"
import {
  fetchDoSiblingVilles,
  fetchDoStaticParams,
  getDoLocalPage,
} from "@/lib/seo-programmatic/queries"
import { buildDoLocalEnrichment } from "@/lib/seo-programmatic/local-enrichment"
import {
  seoBreadcrumbListNode,
  seoFaqPageNode,
  seoJsonLdGraph,
  seoWebPageNode,
} from "@/lib/seo-jsonld-helpers"
import { buildProgrammaticMetaDescription } from "@/lib/seo-metadata-utils"
import { absoluteBrandTitle } from "@/lib/seo-title"
import { SITE_URL } from "@/lib/site-url"

const FaqSEO = dynamic(() =>
  import("@/components/seo-programmatic/FaqSEO").then((m) => m.FaqSEO)
)

export const revalidate = 60

export async function generateStaticParams() {
  return fetchDoStaticParams()
}

const baseUrl = SITE_URL
const defaultOgImage = { url: `${baseUrl}/opengraph-image`, width: 1200, height: 630, alt: "Optimum Assurance" }

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string; ville: string }>
}) {
  const { slug, ville } = await params
  const data = await getDoLocalPage(slug, ville)
  if (!data) return {}

  const decision = resolveDoCityIndex(data.slug, data.villeSlug)
  const canonical = `${baseUrl}${decision.canonicalPath}`
  const title = absoluteBrandTitle(`Assurance dommage ouvrage ${data.nom} à ${data.villeNom}`).absolute
  const description = buildProgrammaticMetaDescription(
    `Assurance dommage ouvrage ${data.nom} : obligation, pièces du dossier et devis. Le contrat suit le projet, y compris à ${data.villeNom}.`,
    data.description,
    158
  )

  return {
    title: { absolute: title },
    description,
    alternates: { canonical },
    robots: { index: decision.index, follow: decision.follow },
    openGraph: {
      type: "website",
      locale: "fr_FR",
      siteName: "Optimum Assurance",
      url: canonical,
      title,
      description,
      images: [defaultOgImage],
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: [`${baseUrl}/opengraph-image`],
    },
  }
}

export default async function DoVillePage({
  params,
}: {
  params: Promise<{ slug: string; ville: string }>
}) {
  const { slug, ville } = await params
  const data = await getDoLocalPage(slug, ville)
  if (!data) notFound()

  const staticDo = DO_SEO.find((d) => d.slug === data.slug)
  const baseFaq = staticDo?.faq ?? []
  const faq = buildFaqDoLocal(data.nom, data.villeNom, baseFaq)
  const localEnrichment = buildDoLocalEnrichment({
    profilNom: data.nom,
    villeNom: data.villeNom,
    villeSlug: data.villeSlug,
  })

  const path = `/dommage-ouvrage/${data.slug}/${data.villeSlug}`
  const decision = resolveDoCityIndex(data.slug, data.villeSlug)
  const parentPath = `/dommage-ouvrage/${data.slug}`
  const siblingVilles = decision.index ? await fetchDoSiblingVilles(data.slug, data.villeSlug) : []

  const jsonLd = seoJsonLdGraph([
    seoBreadcrumbListNode([
      { name: "Accueil", path: "/" },
      { name: "Dommage ouvrage", path: "/dommage-ouvrage" },
      { name: data.nom, path: parentPath },
      { name: data.villeNom, path },
    ]),
    ...(decision.index
      ? [
          seoWebPageNode({
            path,
            name: `Assurance dommage ouvrage ${data.nom} à ${data.villeNom}`,
            description: data.description,
          }),
          seoFaqPageNode(faq),
        ]
      : []),
  ])

  return (
    <main className="min-h-screen bg-[var(--background)]">
      <JsonLd id={`jsonld-do-${data.slug}-${data.villeSlug}`} data={jsonLd} />
      <Header />

      <div className="max-w-3xl mx-auto px-6 py-14">
        <nav aria-label="Fil d'Ariane" className="text-sm mb-8">
          <Link href="/" className="text-blue-600 hover:underline">
            Accueil
          </Link>
          <span className="text-[#333333] mx-2">/</span>
          <Link href="/dommage-ouvrage" className="text-blue-600 hover:underline">
            Dommage ouvrage
          </Link>
          <span className="text-[#333333] mx-2">/</span>
          <Link href={parentPath} className="text-blue-600 hover:underline">
            {data.nom}
          </Link>
          <span className="text-[#333333] mx-2">/</span>
          <span className="text-[#0a0a0a] font-medium">{data.villeNom}</span>
        </nav>

        <h1 className="text-3xl md:text-4xl font-bold text-[#0a0a0a] mb-3">
          Assurance dommage ouvrage {data.nom} à {data.villeNom}
        </h1>
        <p className="text-base md:text-lg text-blue-600 font-semibold mb-4">
          Obligation légale — devis personnalisé sous 24 h
        </p>

        <SeoTextBlock title="Page de référence">
          <p>{data.description}</p>
          <p>
            L’assurance dommages-ouvrage pour le profil <strong>{data.nom}</strong> est nationale. Un chantier à{" "}
            <strong>{data.villeNom}</strong>
            {data.population != null ? (
              <> (agglomération d’environ {data.population.toLocaleString("fr-FR")} habitants)</>
            ) : null}{" "}
            se décrit dans le dossier, sans créer un contrat local. Le cadre du profil, les pièces et le devis sont sur{" "}
            <Link href={parentPath} className="text-blue-600 font-medium hover:underline">
              dommage ouvrage {data.nom}
            </Link>
            .
          </p>
        </SeoTextBlock>

        {data.bodyExtra ? (
          <SeoTextBlock title="Contexte local">
            <p>{data.bodyExtra}</p>
          </SeoTextBlock>
        ) : null}

        <SeoTextBlock title={`Contexte chantier à ${data.villeNom}`}>
          {localEnrichment.context.map((paragraph) => (
            <p key={paragraph}>{paragraph}</p>
          ))}
        </SeoTextBlock>

        <SeoTextBlock title="Pièces et informations à préparer">
          <ul className="list-disc pl-5 space-y-2">
            {localEnrichment.checklist.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </SeoTextBlock>

        <SeoTextBlock title="Obligations">
          <p>
            L’assurance dommage ouvrage est obligatoire pour les maîtres d’ouvrage concernés avant le début des
            travaux. Elle garantit les dommages affectant la solidité de l’ouvrage ou le rendant impropre à sa
            destination. Pour comprendre le cadre légal en détail, consultez aussi notre{" "}
            <Link href="/guides/obligation-dommage-ouvrage" className="text-blue-600 font-medium hover:underline">
              guide sur l&apos;obligation dommage ouvrage
            </Link>
            .
          </p>
        </SeoTextBlock>

        <div className="mb-12">
          <CtaDevis
            href="/devis-dommage-ouvrage"
            label="Demander un devis dommage ouvrage"
            utm={{ source: "seo", medium: "programmatic", campaign: `do-${data.slug}-${data.villeSlug}` }}
            entryPath={`/dommage-ouvrage/${data.slug}/${data.villeSlug}`}
          />
        </div>

        {decision.index ? <InternalLinkSection title="Autres villes pour ce profil" links={siblingVilles} /> : null}
        <InternalLinkSection title="Autres profils" links={relatedNationalDoLinks(data.slug)} />
        <InternalLinkSection title="Devis et guides" links={nationalDoResourceLinks()} />
        <InternalLinkSection title="Ressources utiles pour ce projet" links={localEnrichment.links} />

        <FaqSEO items={faq} />
      </div>
    </main>
  )
}
