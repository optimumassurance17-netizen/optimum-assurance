import Link from "next/link"
import { JsonLd } from "@/components/JsonLd"
import { Header } from "@/components/Header"
import { InternalLinkSection } from "@/components/seo-programmatic/InternalLinkSection"
import { SeoTextBlock } from "@/components/seo-programmatic/SeoTextBlock"
import { buildActivityExpertContent } from "@/lib/decennale-activity-expert-content"
import { ACTIVITE_CATALOGUE, activiteAnchorId } from "@/lib/decennale-activites-catalogue"
import { METIERS_SEO } from "@/lib/metiers-seo"
import {
  seoBreadcrumbListNode,
  seoFaqPageNode,
  seoFinancialProductNode,
  seoJsonLdGraph,
  seoWebPageNode,
} from "@/lib/seo-jsonld-helpers"
import { truncateForDescription } from "@/lib/seo-metadata-utils"
import { absoluteBrandTitle } from "@/lib/seo-title"
import { SITE_URL } from "@/lib/site-url"
import { notFound } from "next/navigation"
import { buildTrackedHref } from "@/lib/conversion-tracking"

const baseUrl = SITE_URL
const defaultOgImage = { url: `${baseUrl}/opengraph-image`, width: 1200, height: 630, alt: "Optimum Assurance" }

export async function generateStaticParams() {
  return METIERS_SEO.map((m) => ({ metier: m.slug }))
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ metier: string }>
}) {
  const { metier } = await params
  const data = METIERS_SEO.find((m) => m.slug === metier)
  if (!data) return {}
  const description = truncateForDescription(data.description, 158)

  return {
    title: absoluteBrandTitle(`Assurance décennale ${data.nom}`),
    description,
    keywords: [
      `assurance décennale ${data.nom.toLowerCase()}`,
      `décennale ${data.nom.toLowerCase()}`,
      `devis décennale ${data.nom.toLowerCase()}`,
    ],
    alternates: { canonical: `${baseUrl}/assurance-decennale/${data.slug}` },
    openGraph: {
      type: "website",
      locale: "fr_FR",
      siteName: "Optimum Assurance",
      url: `${baseUrl}/assurance-decennale/${data.slug}`,
      title: `Assurance décennale ${data.nom} | Optimum Assurance`,
      description,
      images: [defaultOgImage],
    },
    twitter: {
      card: "summary_large_image",
      title: `Assurance décennale ${data.nom} | Optimum Assurance`,
      description,
      images: [`${baseUrl}/opengraph-image`],
    },
  }
}

export default async function MetierPage({
  params,
}: {
  params: Promise<{ metier: string }>
}) {
  const { metier } = await params
  const data = METIERS_SEO.find((m) => m.slug === metier)
  if (!data) notFound()

  const faqComparatif = {
    q: "En quoi Optimum se distingue des grandes plateformes d’assurance en ligne ?",
    r: "Optimum est centré sur l’assurance construction : décennale et dommage ouvrage, avec des parcours pensés pour les chantiers et les métiers du bâtiment. Les plateformes généralistes proposent souvent un catalogue plus large (RC pro, mutuelle, multirisque…) et une acquisition à très grande échelle ; nous privilégions la lisibilité du devis, le suivi du dossier et une spécialisation sur votre risque.",
  }
  const fiche = data.kind === "activity" ? ACTIVITE_CATALOGUE[data.activite] : undefined
  const parentHeadterm = METIERS_SEO.find(
    (entry) =>
      entry.kind === "headterm" &&
      entry.slug !== data.slug &&
      entry.relatedActivitySlugs.includes(data.slug)
  )
  const sameCategory = METIERS_SEO.filter(
    (entry) => entry.kind === "activity" && entry.categorie === data.categorie && entry.slug !== data.slug
  )
  const otherHeadterms = METIERS_SEO.filter((entry) => entry.kind === "headterm" && entry.slug !== data.slug)
  const otherMetiers = [parentHeadterm, ...sameCategory, ...otherHeadterms]
    .filter((entry): entry is NonNullable<typeof entry> => entry != null)
    .filter((entry, index, list) => list.findIndex((item) => item.slug === entry.slug) === index)
    .slice(0, 4)
  const relatedActivities = data.relatedActivitySlugs
    .map((slug) => METIERS_SEO.find((entry) => entry.slug === slug))
    .filter(
      (entry): entry is NonNullable<(typeof METIERS_SEO)[number]> =>
        entry != null && entry.slug !== data.slug
    )
  const isHeadtermPage = data.kind === "headterm"
  const expert = buildActivityExpertContent(data)

  const path = `/assurance-decennale/${data.slug}`
  const trackedQuoteHref = buildTrackedHref(`/devis?metier=${encodeURIComponent(data.slug)}`, {
    utmSource: "seo",
    utmMedium: isHeadtermPage ? "metier-headterm" : "metier-page",
    utmCampaign: `decennale-${data.slug}`,
    entryPath: path,
  })
  const metierJsonLd = seoJsonLdGraph([
    seoBreadcrumbListNode([
      { name: "Accueil", path: "/" },
      { name: "Devis décennale", path: "/devis" },
      { name: `Décennale ${data.nom}`, path },
    ]),
    seoWebPageNode({
      path,
      name: `Assurance décennale ${data.nom}`,
      description: data.description,
    }),
    seoFinancialProductNode({
      path,
      name: `Assurance décennale ${data.nom}`,
      description: data.description,
      category: "Assurance Décennale BTP",
    }),
    seoFaqPageNode([...data.faq, faqComparatif]),
  ])

  return (
    <main className="min-h-screen bg-[var(--background)]">
      <JsonLd id={`jsonld-metier-${data.slug}`} data={metierJsonLd} />
      <Header />

      <div className="max-w-3xl mx-auto px-6 py-14">
        <nav aria-label="Fil d'Ariane" className="text-sm mb-8">
          <Link href="/" className="text-blue-600 hover:underline">Accueil</Link>
          <span className="text-[#333333] mx-2">/</span>
          <Link href="/devis" className="text-blue-600 hover:underline">Devis</Link>
          <span className="text-[#333333] mx-2">/</span>
          <span className="text-[#0a0a0a] font-medium">{data.nom}</span>
        </nav>

        <h1 className="text-3xl md:text-4xl font-bold text-[#0a0a0a] mb-3">
          Assurance décennale {data.nom}
        </h1>
        <p className="text-base md:text-lg text-blue-600 font-semibold mb-4">
          {isHeadtermPage
            ? "Page métier — trouver l'activité exacte à déclarer et demander un devis"
            : "Spécialiste construction — pas une plateforme « tout-en-un »"}
        </p>
        <p className="text-lg text-[#171717] mb-8 leading-relaxed">
          {data.description}
        </p>

        {fiche ? (
          <>
            <SeoTextBlock title={`Activités assurables : ${data.nom}`}>
              <p>{fiche.description}</p>
              <p>
                Le devis et l’attestation reprennent les activités déclarées. Un lot qui n’est pas dans ce périmètre
                doit être déclaré à part. Le détail figure dans la{" "}
                <Link
                  href={`/assurance-decennale/activites#${activiteAnchorId(data.activite)}`}
                  className="text-blue-600 font-medium hover:underline"
                >
                  fiche {data.nom}
                </Link>
                .
              </p>
            </SeoTextBlock>
            <SeoTextBlock title="Limites et exclusions de cette activité">
              <ul className="list-disc pl-5 space-y-2">
                {fiche.exclusions.map((exclusion) => (
                  <li key={exclusion}>{exclusion}</li>
                ))}
              </ul>
              <p>
                Ces limites reprennent la nomenclature utilisée dans le devis. Les exclusions générales du contrat
                s’y ajoutent. Elles ne sont pas une condition particulière négociée sur cette page.
              </p>
            </SeoTextBlock>
          </>
        ) : null}

        <SeoTextBlock title="Ce qui fait varier le tarif">
          <ul className="list-disc pl-5 space-y-2">
            <li>le chiffre d’affaires annuel déclaré</li>
            <li>les activités réellement exercées, y compris les lots complémentaires</li>
            <li>la sinistralité et les antécédents d’assurance</li>
            <li>
              le niveau d’entrée constaté pour {data.kind === "headterm" ? "ce métier" : "cette activité"} :{" "}
              {data.prixMinAnnuel.toLocaleString("fr-FR")} €/an, soit environ {data.prixMin} €/mois
            </li>
          </ul>
          <p>
            Ce niveau d’entrée n’est pas un devis. Le montant est calculé dans le parcours de tarification. Le contrat
            est national : la ville du chantier ne crée pas un tarif local.
          </p>
          <p>
            <Link href="/prix-assurance-decennale" className="text-blue-600 font-medium hover:underline">
              Comprendre le prix de la décennale
            </Link>
          </p>
        </SeoTextBlock>

        {isHeadtermPage && relatedActivities.length > 0 && (
          <div className="bg-white rounded-2xl border border-[#e5e5e5] p-6 mb-10 shadow-sm">
            <h2 className="text-xl font-bold text-[#0a0a0a] mb-4">Choisir la bonne activité à déclarer</h2>
            <p className="text-[#171717] text-sm leading-relaxed mb-5">
              Cette page métier sert de point d&apos;entrée SEO pour les recherches génériques comme{" "}
              <strong>{data.nom.toLowerCase()}</strong>. Pour obtenir un devis fidèle à votre activité réelle,
              sélectionnez ensuite l&apos;activité la plus proche de vos travaux effectivement réalisés.
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              {relatedActivities.map((activity) => (
                <Link
                  key={activity.slug}
                  href={`/assurance-decennale/${activity.slug}`}
                  className="rounded-xl border border-[#e5e5e5] bg-[#fafafa] p-4 hover:border-blue-600/30 hover:bg-blue-50 transition-all"
                >
                  <p className="font-semibold text-[#0a0a0a]">{activity.nom}</p>
                  <p className="mt-1 text-sm text-[#171717]">
                    {ACTIVITE_CATALOGUE[activity.activite]?.description ?? activity.description}
                  </p>
                </Link>
              ))}
            </div>
          </div>
        )}

        <div className="bg-white rounded-2xl border border-[#e5e5e5] border-l-4 border-l-blue-600 p-6 mb-10 shadow-sm">
          <h2 className="text-lg font-bold text-[#0a0a0a] mb-3">Optimum ou une plateforme généraliste ?</h2>
          <p className="text-[#171717] text-sm leading-relaxed mb-5">
            Les acteurs généralistes mettent souvent le paquet sur le catalogue (RC pro, mutuelle, multirisque…) et la
            rapidité de souscription. Chez Optimum, nous faisons un pari différent :{" "}
            <strong>être excellents sur l’assurance construction</strong> — décennale, suivi de dossier, et dommage{" "}
            ouvrage pour les maîtres d’ouvrage — plutôt que dispersés sur dix produits.
          </p>
          <div className="overflow-x-auto rounded-xl border border-[#e5e5e5]">
            <table className="w-full text-sm text-left min-w-[280px]">
              <caption className="sr-only">Comparaison Optimum Assurance et plateformes généralistes typiques</caption>
              <thead>
                <tr className="bg-[#fafafa] border-b border-[#e5e5e5]">
                  <th scope="col" className="p-3 font-semibold text-[#0a0a0a] w-[34%]">
                    Critère
                  </th>
                  <th scope="col" className="p-3 font-semibold text-blue-600 w-[33%]">
                    Optimum
                  </th>
                  <th scope="col" className="p-3 font-semibold text-[#525252] w-[33%]">
                    Plateforme généraliste (typique)
                  </th>
                </tr>
              </thead>
              <tbody className="text-[#171717]">
                <tr className="border-b border-[#e5e5e5]">
                  <th scope="row" className="p-3 font-medium text-[#0a0a0a] align-top">
                    Cœur de métier
                  </th>
                  <td className="p-3 align-top">Décennale, dommage ouvrage, contenus par métier</td>
                  <td className="p-3 align-top">Souvent plusieurs branches (santé, RC, flotte, etc.)</td>
                </tr>
                <tr className="border-b border-[#e5e5e5]">
                  <th scope="row" className="p-3 font-medium text-[#0a0a0a] align-top">
                    Promesse
                  </th>
                  <td className="p-3 align-top">Clarté du risque, parcours chantier, espace client</td>
                  <td className="p-3 align-top">Volume, choix de produits, vitesse de souscription</td>
                </tr>
                <tr>
                  <th scope="row" className="p-3 font-medium text-[#0a0a0a] align-top">
                    Pour vous si…
                  </th>
                  <td className="p-3 align-top">Vous voulez un interlocuteur aligné sur le BTP et vos attestations</td>
                  <td className="p-3 align-top">Vous cherchez à tout regrouper chez un même opérateur digital</td>
                </tr>
              </tbody>
            </table>
          </div>
          <p className="text-xs text-[#525252] mt-3 text-center">
            Comparaison indicative — non exhaustive. Les offres varient selon les courtiers.
          </p>
        </div>

        <div className="bg-blue-50 border border-blue-600/30 rounded-2xl p-6 mb-10">
          <p className="font-semibold text-[#0a0a0a] mb-4">Pourquoi choisir Optimum pour votre activité {data.activite} ?</p>
          <ul className="space-y-2 text-[#171717]">
            {data.avantages.map((a, i) => (
              <li key={i} className="flex items-center gap-2">
                <span className="text-blue-600">✓</span>
                {a}
              </li>
            ))}
          </ul>
        </div>

        <SeoTextBlock title={`Analyse du risque ${data.nom}`}>
          {expert.riskLines.map((line) => (
            <p key={line}>{line}</p>
          ))}
        </SeoTextBlock>

        <SeoTextBlock title="Documents et informations à préparer">
          <ul className="list-disc pl-5 space-y-2">
            {expert.documentLines.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </SeoTextBlock>

        <SeoTextBlock title="Points à déclarer avant signature">
          <ul className="list-disc pl-5 space-y-2">
            {expert.declarationTips.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </SeoTextBlock>

        <div className="bg-white rounded-2xl border border-[#e5e5e5] p-6 mb-10">
          <h2 className="text-xl font-bold text-[#0a0a0a] mb-4">Bien préparer votre demande</h2>
          <p className="text-[#171717] text-sm leading-relaxed mb-4">
            Pour obtenir un devis décennale cohérent avec votre activité {data.activite.toLowerCase()}, préparez votre
            <strong> SIRET</strong>, la liste exacte des travaux réalisés, votre <strong>chiffre d&apos;affaires</strong>{" "}
            et, si besoin, vos informations de sinistralité. Une déclaration précise réduit les risques d&apos;écart entre
            le devis, l&apos;attestation remise au client et le contrat final.
          </p>
          <p className="text-[#171717] text-sm leading-relaxed">
            En pratique, le maître d&apos;ouvrage attend souvent une attestation à jour avant signature du chantier.{" "}
            {isHeadtermPage
              ? "Sur une page métier générique, l'étape importante consiste à choisir la ou les activités exactes réellement exécutées avant de passer au devis."
              : "Si vous intervenez sur plusieurs activités proches, mieux vaut les déclarer correctement dès le départ plutôt que de devoir modifier votre contrat après coup."}
          </p>
        </div>

        <div className="bg-white rounded-2xl border border-[#e5e5e5] p-6 mb-10">
          <h2 className="text-xl font-bold text-[#0a0a0a] mb-4">Questions fréquentes {data.nom}</h2>
          <div className="space-y-4">
            {data.faq.map((f, i) => (
              <div key={i} className="border-b border-[#e5e5e5] pb-4 last:border-0">
                <p className="font-semibold text-[#0a0a0a] mb-1">{f.q}</p>
                <p className="text-[#171717] text-sm leading-relaxed">{f.r}</p>
              </div>
            ))}
            <div className="pt-4 border-t border-[#e5e5e5]">
              <p className="font-semibold text-[#0a0a0a] mb-1">{faqComparatif.q}</p>
              <p className="text-[#171717] text-sm leading-relaxed">{faqComparatif.r}</p>
            </div>
          </div>
        </div>

        <div className="bg-[#fafafa] rounded-2xl border border-[#e5e5e5] p-6 mb-10">
          <h2 className="text-xl font-bold text-[#0a0a0a] mb-4">Guides utiles pour votre activité</h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Link
              href="/guides/fonctionnement-assurance-decennale"
              className="rounded-xl border border-[#e5e5e5] bg-white p-4 hover:border-blue-600/40 hover:bg-blue-50 transition-all"
            >
              <p className="font-semibold text-[#0a0a0a]">Comment ça fonctionne</p>
              <p className="mt-1 text-sm text-[#171717]">Réception, délais d&apos;un an, de deux ans et de dix ans.</p>
            </Link>
            <Link
              href="/guides/obligation-decennale"
              className="rounded-xl border border-[#e5e5e5] bg-white p-4 hover:border-blue-600/40 hover:bg-blue-50 transition-all"
            >
              <p className="font-semibold text-[#0a0a0a]">Obligation décennale</p>
              <p className="mt-1 text-sm text-[#171717]">Rappel des règles, sanctions et attestation à remettre.</p>
            </Link>
            <Link
              href="/guides/declaration-sinistre"
              className="rounded-xl border border-[#e5e5e5] bg-white p-4 hover:border-blue-600/40 hover:bg-blue-50 transition-all"
            >
              <p className="font-semibold text-[#0a0a0a]">Déclarer un sinistre</p>
              <p className="mt-1 text-sm text-[#171717]">Délais, documents et réflexes utiles en cas de dommage.</p>
            </Link>
            <Link
              href="/guides/resiliation-decennale"
              className="rounded-xl border border-[#e5e5e5] bg-white p-4 hover:border-blue-600/40 hover:bg-blue-50 transition-all"
            >
              <p className="font-semibold text-[#0a0a0a]">Résilier sa décennale</p>
              <p className="mt-1 text-sm text-[#171717]">Préavis, échéance et changement d&apos;assureur.</p>
            </Link>
          </div>
        </div>

        <InternalLinkSection title="Devis, prix et documents" links={expert.referenceLinks} />

        <div className="text-center space-y-4">
          <Link
            href={trackedQuoteHref}
            className="inline-block bg-blue-600 text-white px-10 py-4 rounded-2xl hover:bg-blue-700 font-semibold shadow-lg shadow-[blue-600]/25 transition-all"
          >
            Devis {data.nom} personnalisé
          </Link>
          <p className="text-sm text-[#171717] max-w-lg mx-auto">
            Tarif selon votre CA et vos activités — devis en ligne, sans engagement. Dès {data.prixMin} €/mois
            • Paiement mensuel • Attestation après validation du dossier
          </p>
          {isHeadtermPage && relatedActivities.length > 0 && (
            <p className="text-sm text-[#171717] max-w-lg mx-auto">
              Depuis cette page métier, vous pourrez ensuite affiner votre déclaration avec l&apos;activité exacte la plus
              proche de vos travaux.
            </p>
          )}
          <p className="text-sm">
            <Link href="/devis-dommage-ouvrage" className="text-blue-600 font-medium hover:underline">
              Maître d&apos;ouvrage ? Dommage ouvrage
            </Link>
          </p>
        </div>

        <div className="mt-10 rounded-2xl border border-[#e5e5e5] bg-white p-6">
          <h2 className="text-xl font-bold text-[#0a0a0a] mb-4">Autres métiers couverts</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            {otherMetiers.map((metierLink) => (
              <Link
                key={metierLink.slug}
                href={`/assurance-decennale/${metierLink.slug}`}
                className="rounded-xl border border-[#e5e5e5] bg-[#fafafa] p-4 hover:border-blue-600/30 hover:bg-blue-50 transition-all"
              >
                <p className="font-semibold text-[#0a0a0a]">Assurance décennale {metierLink.nom}</p>
                <p className="mt-1 text-sm text-[#171717]">{metierLink.description}</p>
              </Link>
            ))}
          </div>
        </div>

        <p className="text-center mt-10">
          <Link href="/" className="text-blue-600 font-medium hover:underline">
            ← Retour à l&apos;accueil
          </Link>
        </p>
      </div>
    </main>
  )
}
