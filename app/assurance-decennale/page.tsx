import Link from "next/link"
import { JsonLd } from "@/components/JsonLd"
import { Header } from "@/components/Header"
import { Breadcrumb } from "@/components/Breadcrumb"
import { METIERS_SEO } from "@/lib/metiers-seo"
import { EQ_MENSUEL_MIN } from "@/lib/decennale-affichage-tarif"
import {
  seoBreadcrumbListNode,
  seoFaqPageNode,
  seoJsonLdGraph,
  seoWebPageNode,
  seoBaseUrl,
} from "@/lib/seo-jsonld-helpers"
import { absoluteBrandTitle } from "@/lib/seo-title"
import { truncateForDescription } from "@/lib/seo-metadata-utils"
import { buildTrackedHref } from "@/lib/conversion-tracking"

const decennaleHubFaq = [
  {
    q: "Qu'est-ce que l'assurance décennale ?",
    r: "L'assurance décennale couvre, pendant dix ans après la réception des travaux, les dommages qui compromettent la solidité de l'ouvrage ou le rendent impropre à sa destination. Elle est distincte de la responsabilité civile professionnelle.",
  },
  {
    q: "L'assurance décennale est-elle obligatoire ?",
    r: "Oui pour les constructeurs visés par la loi Spinetta : artisans, entreprises du bâtiment et maîtres d'œuvre. Travailler sans cette assurance expose aux peines de l'article L. 243-3 du code des assurances.",
  },
  {
    q: "Combien coûte une assurance décennale ?",
    r: `Le tarif dépend de l'activité, du chiffre d'affaires et des antécédents. Pour un profil éligible, l'estimation affichée part de ${EQ_MENSUEL_MIN} € par mois, avec un minimum de 600 € par an. Le devis en ligne donne le montant du dossier.`,
  },
  {
    q: "Quels documents faut-il pour un devis décennale ?",
    r: "Le SIRET, l'activité exercée et le chiffre d'affaires suffisent pour une première estimation. Le contrat et l'attestation sont émis après contrôle du dossier, signature et paiement.",
  },
  {
    q: "Quelle est la différence entre décennale et dommage ouvrage ?",
    r: "La décennale est souscrite par le professionnel qui réalise les travaux. L’assurance dommages-ouvrage est souscrite par le maître d'ouvrage pour être indemnisé sans attendre la recherche de responsabilité.",
  },
] as const

const pageDescription = truncateForDescription(
  "Assurance décennale par activité : plomberie, électricité, maçonnerie, couverture, menuiserie, BET, rénovation énergétique et plus de 100 activités du BTP. Accédez à la page adaptée à votre métier et demandez votre devis en ligne.",
  158
)

const decennaleIndexJsonLd = seoJsonLdGraph([
  seoBreadcrumbListNode([
    { name: "Accueil", path: "/" },
    { name: "Assurance décennale", path: "/assurance-decennale" },
  ]),
  seoWebPageNode({
    path: "/assurance-decennale",
    name: "Assurance décennale BTP par métier",
    description: pageDescription,
  }),
  seoFaqPageNode(decennaleHubFaq),
  {
    "@type": "ItemList",
    name: "Activités décennale Optimum Assurance",
    numberOfItems: METIERS_SEO.length,
    itemListElement: METIERS_SEO.map((metier, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: metier.nom,
      url: `${seoBaseUrl}/assurance-decennale/${metier.slug}`,
    })),
  },
])

const DECENNALE_HUB_QUOTE_HREF = buildTrackedHref("/devis", {
  utmSource: "site",
  utmMedium: "decennale-hub",
  utmCampaign: "decennale",
  entryPath: "/assurance-decennale",
})

export const metadata = {
  title: absoluteBrandTitle("Assurance décennale BTP par métier"),
  description: pageDescription,
  alternates: { canonical: `${seoBaseUrl}/assurance-decennale` },
  openGraph: {
    url: `${seoBaseUrl}/assurance-decennale`,
    title: "Assurance décennale BTP par métier | Optimum Assurance",
    description: pageDescription,
    locale: "fr_FR",
    siteName: "Optimum Assurance",
    type: "website",
    images: [{ url: `${seoBaseUrl}/opengraph-image`, width: 1200, height: 630, alt: "Optimum Assurance" }],
  },
  twitter: {
    card: "summary_large_image",
    title: "Assurance décennale BTP par métier | Optimum Assurance",
    description: "Plus de 100 activités BTP couvertes : trouvez la page adaptée à votre métier.",
    images: [`${seoBaseUrl}/opengraph-image`],
  },
}

export default function AssuranceDecennaleIndexPage() {
  const featured = METIERS_SEO.slice(0, 12)
  const secondary = METIERS_SEO.slice(12)
  const categories = Array.from(
    METIERS_SEO.reduce((map, metier) => {
      const bucket = map.get(metier.categorie) ?? []
      bucket.push(metier)
      map.set(metier.categorie, bucket)
      return map
    }, new Map<string, typeof METIERS_SEO>())
  )

  return (
    <main className="min-h-screen bg-[var(--background)]">
      <JsonLd id="jsonld-decennale-index" data={decennaleIndexJsonLd} />
      <Header />

      <div className="max-w-5xl mx-auto px-6 py-14">
        <Breadcrumb items={[{ label: "Accueil", href: "/" }, { label: "Assurance décennale" }]} />
        <h1 className="text-3xl md:text-4xl font-bold text-[#0a0a0a] mb-4">
          Assurance décennale BTP par métier
        </h1>
        <p className="text-lg text-[#171717] mb-8 leading-relaxed">
          Optimum Assurance couvre plus de 100 activités du BTP : second œuvre, gros œuvre, structure, toiture,
          façade, isolation, extérieur, maintenance et prestations intellectuelles du bâtiment.
        </p>

        <aside className="mb-8 rounded-2xl border border-amber-200 bg-amber-50 p-5">
          <p className="text-sm font-bold uppercase tracking-wide text-amber-800">Décennale QBE</p>
          <p className="mt-2 text-[#0a0a0a] leading-relaxed">
            QBE vise une sortie de la garantie décennale au 31 décembre 2026. Optimum Assurance étudie la reprise des
            entreprises concernées avant le 1er janvier 2027.
          </p>
          <Link href="/guides/fin-assurance-decennale-qbe-2027" className="mt-3 inline-block font-semibold text-[#2563eb] hover:underline">
            Lire le guide de remplacement
          </Link>
        </aside>

        <div className="rounded-2xl border border-[#e5e5e5] bg-white p-6 mb-10">
          <h2 className="text-xl font-bold text-[#0a0a0a] mb-3">Trouver votre activité</h2>
          <div className="grid gap-5 lg:grid-cols-[1.4fr_0.9fr] lg:items-center">
            <div>
              <p className="text-sm text-[#171717] leading-relaxed">
                Choisissez la page la plus proche de votre métier pour accéder à un contenu adapté, aux liens utiles et
                au devis en ligne prérempli selon votre activité.
              </p>
              <ul className="mt-4 space-y-2 text-sm text-[#171717]">
                <li>• SIRET, CA et activité principale suffisent pour lancer une première estimation.</li>
                <li>• Tarif indicatif immédiat pour les profils éligibles.</li>
                <li>• Sauvegarde du devis par email disponible après calcul du tarif.</li>
              </ul>
            </div>
            <div className="rounded-2xl border border-blue-100 bg-blue-50 p-5">
              <p className="text-sm font-semibold text-[#0a0a0a] mb-2">Prêt à demander votre tarif ?</p>
              <p className="text-sm text-[#171717] mb-4">
                Lancez directement le devis si vous connaissez déjà votre activité principale.
              </p>
              <Link
                href={DECENNALE_HUB_QUOTE_HREF}
                className="inline-flex items-center justify-center rounded-2xl bg-[#2563eb] px-5 py-3 font-semibold text-white transition-all hover:bg-[#1d4ed8]"
              >
                Lancer mon devis décennale
              </Link>
            </div>
          </div>
        </div>

        <section className="mb-10">
          <h2 className="text-xl font-bold text-[#0a0a0a] mb-4">Activités les plus recherchées</h2>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {featured.map((metier) => (
              <Link
                key={metier.slug}
                href={`/assurance-decennale/${metier.slug}`}
                className="rounded-2xl border border-[#e5e5e5] bg-white p-5 hover:border-blue-600/30 hover:bg-blue-50 transition-all"
              >
                <p className="font-semibold text-[#0a0a0a]">Assurance décennale {metier.nom}</p>
                <p className="mt-2 text-sm text-[#171717]">{metier.description}</p>
              </Link>
            ))}
          </div>
        </section>

        <section className="mb-10">
          <h2 className="text-xl font-bold text-[#0a0a0a] mb-4">Activités classées par catégorie</h2>
          <div className="space-y-6">
            {categories.map(([categorie, items]) => (
              <div key={categorie} className="rounded-2xl border border-[#e5e5e5] bg-white p-6">
                <h3 className="text-lg font-bold text-[#0a0a0a] mb-3">{categorie}</h3>
                <div className="flex flex-wrap gap-3">
                  {items.slice(0, 18).map((metier) => (
                    <Link
                      key={metier.slug}
                      href={`/assurance-decennale/${metier.slug}`}
                      className="rounded-xl border border-[#e5e5e5] bg-[#fafafa] px-4 py-3 text-sm font-medium text-[#0a0a0a] hover:border-blue-600/30 hover:bg-blue-50 transition-all"
                    >
                      {metier.nom}
                    </Link>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </section>

        {secondary.length > 0 && (
          <section className="mb-10">
            <h2 className="text-xl font-bold text-[#0a0a0a] mb-4">Autres activités couvertes</h2>
            <div className="flex flex-wrap gap-3">
              {secondary.map((metier) => (
                <Link
                  key={metier.slug}
                  href={`/assurance-decennale/${metier.slug}`}
                  className="rounded-xl border border-[#e5e5e5] bg-white px-4 py-3 text-sm font-medium text-[#0a0a0a] hover:border-blue-600/30 hover:bg-blue-50 transition-all"
                >
                  {metier.nom}
                </Link>
              ))}
            </div>
          </section>
        )}

        <section className="mb-10" aria-labelledby="decennale-hub-faq">
          <h2 id="decennale-hub-faq" className="text-xl font-bold text-[#0a0a0a] mb-4">
            Questions fréquentes sur l&apos;assurance décennale
          </h2>
          <div className="space-y-4">
            {decennaleHubFaq.map((item) => (
              <article key={item.q} className="rounded-2xl border border-[#e5e5e5] bg-white p-5">
                <h3 className="font-semibold text-[#0a0a0a]">{item.q}</h3>
                <p className="mt-2 text-sm leading-relaxed text-[#171717]">{item.r}</p>
              </article>
            ))}
          </div>
        </section>

        <div className="flex flex-wrap justify-center gap-4">
          <Link
            href={DECENNALE_HUB_QUOTE_HREF}
            className="inline-block bg-[#2563eb] text-white px-8 py-4 rounded-2xl hover:bg-[#1d4ed8] font-semibold transition-all"
          >
            Devis décennale
          </Link>
          <Link
            href="/assurance-decennale/activites"
            className="inline-block border-2 border-[#2563eb] text-[#2563eb] px-8 py-4 rounded-2xl hover:bg-[#eff6ff] font-semibold transition-all"
          >
            Descriptifs et exclusions
          </Link>
          <Link
            href="/dommage-ouvrage"
            className="inline-block border-2 border-slate-300 text-slate-800 px-8 py-4 rounded-2xl hover:bg-slate-100 font-semibold transition-all"
          >
            Dommage ouvrage
          </Link>
          <Link
            href="/guides/fonctionnement-assurance-decennale"
            className="inline-block border-2 border-[#2563eb] text-[#2563eb] px-8 py-4 rounded-2xl hover:bg-[#eff6ff] font-semibold transition-all"
          >
            Comment fonctionne la décennale
          </Link>
          <Link
            href="/guides/obligation-decennale"
            className="inline-block border-2 border-[#2563eb] text-[#2563eb] px-8 py-4 rounded-2xl hover:bg-[#eff6ff] font-semibold transition-all"
          >
            Guide obligation décennale
          </Link>
          <Link
            href="/prix-assurance-decennale"
            className="inline-block border-2 border-[#2563eb] text-[#2563eb] px-8 py-4 rounded-2xl hover:bg-[#eff6ff] font-semibold transition-all"
          >
            Prix de l&apos;assurance décennale
          </Link>
          <Link
            href="/documents-assurance-decennale"
            className="inline-block border-2 border-[#2563eb] text-[#2563eb] px-8 py-4 rounded-2xl hover:bg-[#eff6ff] font-semibold transition-all"
          >
            Documents à fournir
          </Link>
          <Link
            href="/comparatifs/decennale-vs-rc-pro"
            className="inline-block border-2 border-slate-300 text-slate-800 px-8 py-4 rounded-2xl hover:bg-slate-100 font-semibold transition-all"
          >
            Décennale ou RC Pro
          </Link>
        </div>
      </div>
    </main>
  )
}
