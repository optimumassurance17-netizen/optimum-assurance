import Link from "next/link"
import { JsonLd } from "@/components/JsonLd"
import { Header } from "@/components/Header"
import { Breadcrumb } from "@/components/Breadcrumb"
import { DO_SEO } from "@/lib/dommage-ouvrage-seo"
import {
  seoBreadcrumbListNode,
  seoFaqPageNode,
  seoInsuranceBrokerageServiceNode,
  seoJsonLdGraph,
  seoWebPageNode,
} from "@/lib/seo-jsonld-helpers"
import { SITE_URL } from "@/lib/site-url"
import { absoluteBrandTitle } from "@/lib/seo-title"
import { buildTrackedHref } from "@/lib/conversion-tracking"

const baseUrl = SITE_URL
const path = "/dommage-ouvrage"
const canonical = `${baseUrl}${path}`
const pageName = "Assurance dommages-ouvrage : garanties et souscription"
const title = absoluteBrandTitle(pageName)
const description =
  "Que couvre l’assurance dommages-ouvrage, qui doit la souscrire et quand ? Comparez les garanties selon votre chantier : maison, rénovation ou promotion."

export const metadata = {
  title,
  description,
  alternates: { canonical },
  openGraph: {
    url: canonical,
    title: title.absolute,
    description,
    locale: "fr_FR",
    siteName: "Optimum Assurance",
    type: "website",
    images: [{ url: `${baseUrl}/opengraph-image`, width: 1200, height: 630, alt: "Optimum Assurance" }],
  },
  twitter: {
    card: "summary_large_image",
    title: title.absolute,
    description,
    images: [`${baseUrl}/opengraph-image`],
  },
}

const HUB_DO_FAQ: readonly { q: string; r: string; id?: string }[] = [
  {
    q: "Quelle est la différence entre l’assurance dommages-ouvrage et l’assurance décennale ?",
    r: "Le maître d’ouvrage souscrit la dommages-ouvrage pour préfinancer les réparations couvertes, sans attendre la détermination des responsabilités. Les constructeurs souscrivent leur propre assurance décennale pour garantir leur responsabilité. Les deux assurances ne se remplacent pas.",
  },
  {
    q: "L’assurance dommages-ouvrage est-elle obligatoire pour un particulier ?",
    r: "Le particulier qui fait réaliser des travaux de construction soumis à l’obligation d’assurance doit souscrire avant l’ouverture du chantier (article L. 242-1 du Code des assurances). L’absence de sanction pénale dans certains cas, notamment lorsqu’une personne fait construire pour elle-même, ne supprime pas l’obligation.",
  },
  {
    q: "Quand la garantie dommages-ouvrage intervient-elle ?",
    r: "Elle intervient normalement après la garantie de parfait achèvement, un an après la réception, et s’achève dix ans après la réception. La loi prévoit une intervention anticipée dans certains cas précis lorsque l’entrepreneur n’exécute pas ses obligations.",
  },
  {
    q: "Combien coûte une assurance dommage ouvrage ?",
    r: "La prime dépend notamment du coût des travaux, du projet et des garanties demandées. Le devis est établi à partir des informations de votre chantier.",
  },
  {
    q: "Pourquoi choisir la formule clos et couvert ?",
    r: "La formule clos et couvert protège l'ossature et l'enveloppe étanche du bâtiment (terrassement, gros œuvre, charpente, toiture, menuiseries extérieures).",
  },
  {
    id: "tous-risques-chantier",
    q: "L’assurance tous risques chantier (TRC) est-elle incluse dans la dommages-ouvrage ?",
    r: "Non. La TRC est une option à demander dans le devis dommages-ouvrage. Elle vise les dommages aux biens pendant la construction et est réservée au maître d’ouvrage dans ce formulaire.",
  },
] as const

const dommageOuvrageHubJsonLd = seoJsonLdGraph([
  seoBreadcrumbListNode([
    { name: "Accueil", path: "/" },
    { name: "Assurance dommages-ouvrage", path },
  ]),
  seoWebPageNode({
    path,
    name: pageName,
    description,
  }),
  seoInsuranceBrokerageServiceNode({
    path,
    name: "Assurance dommages-ouvrage",
    serviceType: "Courtage en assurance dommages-ouvrage",
    description,
  }),
  seoFaqPageNode(HUB_DO_FAQ),
])

const DOMMAGE_OUVRAGE_HUB_QUOTE_HREF = buildTrackedHref("/devis-dommage-ouvrage", {
  utmSource: "site",
  utmMedium: "do-hub",
  utmCampaign: "dommage-ouvrage",
  entryPath: "/dommage-ouvrage",
})

export default function DommageOuvrageHubPage() {
  return (
    <main className="min-h-screen bg-[var(--background)]">
      <JsonLd id="jsonld-do-hub" data={dommageOuvrageHubJsonLd} />
      <Header />

      <div className="mx-auto max-w-5xl px-6 py-14">
        <Breadcrumb items={[{ label: "Accueil", href: "/" }, { label: "Assurance dommages-ouvrage" }]} />

        <div className="mb-10">
          <h1 className="mb-4 text-3xl font-bold text-[#0a0a0a] md:text-4xl">
            {pageName}
          </h1>
          <p className="max-w-3xl text-lg leading-relaxed text-[#171717]">
            Vous faites construire ou rénover un bâtiment ? L’assurance dommages-ouvrage (DO) permet
            de financer les réparations de dommages qui compromettent la solidité de l’ouvrage ou empêchent
            son usage normal, sans attendre que la responsabilité des entreprises soit établie.
          </p>
          <div className="mt-5 flex flex-wrap items-center gap-4">
            <Link
              href={DOMMAGE_OUVRAGE_HUB_QUOTE_HREF}
              className="inline-flex items-center justify-center rounded-2xl bg-[#2563eb] px-6 py-3 font-semibold text-white hover:bg-[#1d4ed8]"
            >
              Demander un devis dommages-ouvrage
            </Link>
            <Link href="/guides/prix-assurance-dommages-ouvrage" className="font-semibold text-[#2563eb] underline">
              Voir des exemples de prix
            </Link>
          </div>
        </div>

        <div className="grid gap-5 md:grid-cols-2">
          {DO_SEO.map((item) => (
            <Link
              key={item.slug}
              href={`/dommage-ouvrage/${item.slug}`}
              className="rounded-2xl border border-[#e5e5e5] bg-white p-6 shadow-sm transition-all hover:border-[#2563eb]/30 hover:bg-[#eff6ff] hover:shadow-md"
            >
              <h2 className="mb-2 text-xl font-bold text-[#0a0a0a]">{item.nom}</h2>
              <p className="text-sm leading-relaxed text-[#171717]">{item.description}</p>
              <p className="mt-4 font-medium text-[#2563eb]">Voir cette page →</p>
            </Link>
          ))}
        </div>

        <div className="mt-10 rounded-2xl border border-[#e5e5e5] bg-white p-6">
          <h2 className="mb-4 text-xl font-bold text-[#0a0a0a]">Comment choisir le bon profil ?</h2>
          <div className="grid gap-4 md:grid-cols-2">
            <div className="rounded-xl border border-[#e5e5e5] bg-[#fafafa] p-4">
              <p className="font-semibold text-[#0a0a0a]">Auto-construction / particulier</p>
              <p className="mt-2 text-sm leading-relaxed text-[#171717]">
                Si vous faites construire pour vous-même ou pour un projet patrimonial, commencez par les
                profils <strong>auto-construction</strong> ou <strong>particulier faisant construire</strong>.
                Vous verrez plus clairement les pièces à réunir, le calendrier de souscription et le
                niveau de garantie utile.
              </p>
            </div>
            <div className="rounded-xl border border-[#e5e5e5] bg-[#fafafa] p-4">
              <p className="font-semibold text-[#0a0a0a]">Constructeur / promoteur / clos et couvert</p>
              <p className="mt-2 text-sm leading-relaxed text-[#171717]">
                Si vous portez une opération plus structurée ou si vous cherchez à réduire le périmètre
                de garantie, comparez les pages <strong>constructeur-promoteur</strong> et{" "}
                <strong>clos et couvert</strong> avant de lancer la demande de devis.
              </p>
            </div>
          </div>
        </div>

        <div className="mt-10 rounded-2xl border border-[#e5e5e5] bg-white p-6 shadow-sm">
          <h2 className="mb-4 text-xl font-bold text-[#0a0a0a]">Questions fréquentes sur l’assurance dommages-ouvrage</h2>
          <div className="space-y-4">
            {HUB_DO_FAQ.map((faq) => (
              <div key={faq.q} id={faq.id} className="scroll-mt-24 border-b border-[#e5e5e5] pb-4 last:border-0 last:pb-0">
                <h3 className="font-semibold text-[#0a0a0a] mb-1.5 text-base">{faq.q}</h3>
                <p className="text-[#171717] text-sm leading-relaxed">{faq.r}</p>
              </div>
            ))}
          </div>
          <p className="mt-4 text-sm">
            Source officielle : <a className="text-[#2563eb] underline" href="https://www.service-public.gouv.fr/particuliers/vosdroits/F2032">
              assurance dommages-ouvrage sur Service Public
            </a>.
          </p>
        </div>

        <div className="mt-10 rounded-2xl border border-[#e5e5e5] bg-[#fafafa] p-6">
          <h2 className="mb-3 text-xl font-bold text-[#0a0a0a]">Démarrer une demande</h2>
          <p className="mb-5 text-sm leading-relaxed text-[#171717]">
            Si votre profil est déjà identifié, vous pouvez passer directement au formulaire de demande
            de devis dommage ouvrage. Si vous hésitez entre plusieurs profils, commencez par la page
            la plus proche de votre projet puis revenez au devis.
          </p>
          <div className="mb-5 rounded-xl border border-[#2563eb]/20 bg-white p-4 text-sm text-[#171717]">
            <p className="font-semibold text-[#0a0a0a] mb-2">Avant de commencer</p>
            <ul className="space-y-1">
              <li>• Prévoyez l&apos;adresse du chantier, le coût prévisionnel et le profil du maître d&apos;ouvrage.</li>
              <li>• Le brouillon reste enregistré sur votre appareil pendant la saisie.</li>
              <li>• Après l&apos;envoi, poursuivez la souscription en ligne, signez le devis, puis réglez par un virement unique.</li>
            </ul>
          </div>
          <div className="flex flex-wrap gap-3">
            <Link
              href={DOMMAGE_OUVRAGE_HUB_QUOTE_HREF}
              className="inline-flex items-center justify-center rounded-2xl bg-[#2563eb] px-6 py-3 font-semibold text-white transition-all hover:bg-[#1d4ed8]"
            >
              Demander un devis dommages-ouvrage
            </Link>
            <Link
              href="/guides/fonctionnement-dommage-ouvrage"
              className="inline-flex items-center justify-center rounded-2xl border-2 border-[#2563eb] px-6 py-3 font-semibold text-[#2563eb] transition-all hover:bg-[#eff6ff]"
            >
              Comment fonctionne l’assurance dommages-ouvrage
            </Link>
            <Link
              href="/guides/obligation-dommage-ouvrage"
              className="inline-flex items-center justify-center rounded-2xl border-2 border-[#2563eb] px-6 py-3 font-semibold text-[#2563eb] transition-all hover:bg-[#eff6ff]"
            >
              Guide obligation dommage ouvrage
            </Link>
          </div>
        </div>
      </div>
    </main>
  )
}
