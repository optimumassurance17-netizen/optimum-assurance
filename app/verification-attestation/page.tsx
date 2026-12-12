import type { Metadata } from "next"
import Link from "next/link"
import { Header } from "@/components/Header"
import { JsonLd } from "@/components/JsonLd"
import { seoBreadcrumbListNode, seoJsonLdGraph, seoWebPageNode } from "@/lib/seo-jsonld-helpers"
import { verificationLink } from "@/lib/seo-priority-links"

const description = "Vérifiez une attestation Optimum Assurance avec le QR code ou le lien figurant sur le PDF. En cas de doute sur sa validité, contactez-nous par message."
const crumb = seoBreadcrumbListNode([{ name: "Accueil", path: "/" }, verificationLink])
const page = seoWebPageNode({ ...verificationLink, description, breadcrumb: crumb })

export const metadata: Metadata = {
  title: "Vérification d’une attestation d’assurance",
  description,
  alternates: { canonical: verificationLink.path },
  openGraph: { url: verificationLink.path, title: verificationLink.name, description },
}

export default function VerificationAttestationGuide() {
  return (
    <main className="min-h-screen bg-white">
      <JsonLd id="verification-attestation-jsonld" data={seoJsonLdGraph([page, crumb])} />
      <Header />
      <div className="mx-auto max-w-3xl space-y-6 px-6 py-12 text-slate-800">
        <nav aria-label="Fil d’Ariane" className="text-sm"><Link href="/" className="text-blue-700 underline">Accueil</Link> / <span aria-current="page">Vérification d’attestation</span></nav>
        <h1 className="text-3xl font-bold text-slate-950">Vérifier une attestation d’assurance</h1>
        <section className="space-y-2">
          <h2 className="text-xl font-semibold">Utilisez le QR code ou le lien du PDF</h2>
          <p>Scannez le QR code de l’attestation avec l’appareil photo de votre téléphone, ou ouvrez le lien de vérification imprimé sur le document. Vérifiez que le lien mène au domaine <strong>www.optimum-assurance.fr</strong>.</p>
        </section>
        <section className="space-y-2">
          <h2 className="text-xl font-semibold">Comparez les informations avec votre document</h2>
          <p>Contrôlez la référence et les dates affichées. Pour le détail des activités et garanties, reportez-vous à l’attestation et aux conditions du contrat. Un document peut ne plus être valide, même si vous en possédez encore le PDF.</p>
          <p>Si le QR code est illisible ou si les informations diffèrent, <Link href="/contact" className="text-blue-700 underline">contactez Optimum Assurance par message</Link>.</p>
        </section>
        <p>Vous êtes assuré ? Retrouvez vos documents après connexion à votre <Link href="/espace-client" className="text-blue-700 underline">espace client</Link>.</p>
      </div>
    </main>
  )
}
