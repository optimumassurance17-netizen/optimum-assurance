import Link from "next/link"
import { Breadcrumb } from "@/components/Breadcrumb"
import { Header } from "@/components/Header"
import { JsonLd } from "@/components/JsonLd"
import { SeoTextBlock } from "@/components/seo-programmatic/SeoTextBlock"
import { TAUX_ACTIVITES_SUR_ETUDE_LIBELLE } from "@/lib/activites-sur-etude"
import { ACTIVITES_SUR_ETUDE_SEO } from "@/lib/activites-sur-etude-seo"
import { seoBreadcrumbListNode, seoJsonLdGraph, seoWebPageNode } from "@/lib/seo-jsonld-helpers"

export function ActiviteSurEtudeSeoPage({ activite }: { activite: (typeof ACTIVITES_SUR_ETUDE_SEO)[number] }) {
  const jsonLd = seoJsonLdGraph([
    seoBreadcrumbListNode([
      { name: "Accueil", path: "/" },
      { name: "Assurance décennale", path: "/assurance-decennale" },
      { name: "Activités et exclusions", path: "/assurance-decennale/activites" },
      { name: activite.label, path: activite.path },
    ]),
    seoWebPageNode({ path: activite.path, name: activite.titre, description: activite.description }),
  ])
  return (
    <main className="min-h-screen bg-[var(--background)]">
      <JsonLd id={`jsonld-activite-etude-${activite.slug}`} data={jsonLd} />
      <Header />
      <article className="mx-auto max-w-3xl px-6 py-14">
        <Breadcrumb items={[
          { label: "Accueil", href: "/" },
          { label: "Assurance décennale", href: "/assurance-decennale" },
          { label: "Activités et exclusions", href: "/assurance-decennale/activites" },
          { label: activite.label },
        ]} />
        <h1 className="mb-4 text-3xl font-bold text-slate-950 md:text-4xl">{activite.titre}</h1>
        <p className="mb-8 text-lg leading-relaxed text-slate-800">{activite.introduction}</p>
        <SeoTextBlock title="Que déclarer pour l’étude ?">
          <p>{activite.declaration}</p>
        </SeoTextBlock>
        <SeoTextBlock title={activite.question}>
          <p>{activite.reponse}</p>
        </SeoTextBlock>
        <SeoTextBlock title="Tarif indicatif et demande d’étude">
          <p>
            L’estimation est de {TAUX_ACTIVITES_SUR_ETUDE_LIBELLE} du chiffre d’affaires annuel déclaré. Le taux
            ne se cumule pas si vous cochez plusieurs de ces activités. Le devis définitif et les garanties restent soumis à étude.
          </p>
          <Link className="inline-block rounded-xl bg-blue-700 px-5 py-3 font-semibold text-white hover:bg-blue-800" href={activite.etudePath}>
            Demander une étude personnalisée
          </Link>
        </SeoTextBlock>
        <SeoTextBlock title="Autres activités sur étude">
          <ul className="flex flex-wrap gap-x-6 gap-y-3">
            {ACTIVITES_SUR_ETUDE_SEO.filter(({ id }) => id !== activite.id).map(({ id, path, label }) => (
              <li key={id}><Link href={path} className="font-semibold text-blue-700 hover:underline">{label}</Link></li>
            ))}
          </ul>
        </SeoTextBlock>
      </article>
    </main>
  )
}
