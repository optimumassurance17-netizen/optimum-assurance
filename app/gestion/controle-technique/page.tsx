import Link from "next/link"
import { getServerSession } from "next-auth"
import { redirect } from "next/navigation"
import { authOptions } from "@/lib/auth"
import { isAdmin } from "@/lib/admin"
import { readOperationalControl } from "@/lib/operational-control"

export default async function ControleTechniquePage() {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) redirect("/connexion?callbackUrl=%2Fgestion%2Fcontrole-technique")
  if (!isAdmin(session)) redirect("/espace-client")
  const { pdf, mollie, pending } = await readOperationalControl()
  return (
    <main className="mx-auto max-w-4xl space-y-6 px-4 py-8 text-slate-900">
      <Link href="/gestion" className="text-blue-700 underline">Retour à Gestion</Link>
      <h1 className="text-2xl font-semibold">Contrôle technique</h1>
      <section aria-labelledby="incidents">
        <h2 id="incidents" className="mb-2 text-lg font-semibold">Incidents journalisés dans Gestion</h2>
        <table className="w-full text-left text-sm sm:text-base">
          <thead><tr className="border-b">
            <th scope="col" className="py-2">Contrôle</th>
            <th scope="col">24 h</th><th scope="col">7 j</th><th scope="col">30 j</th>
          </tr></thead>
          <tbody>
            <tr className="border-b"><th scope="row" className="py-2 font-normal">Mise en page décennale</th>
              <td>{pdf.h24}</td><td>{pdf.d7}</td><td>{pdf.d30}</td>
            </tr>
            <tr className="border-b"><th scope="row" className="py-2 font-normal">Webhooks Mollie à vérifier</th>
              <td>{mollie.h24}</td><td>{mollie.d7}</td><td>{mollie.d30}</td>
            </tr>
          </tbody>
        </table>
        <p className="mt-2 text-sm text-slate-700">Les incidents répétés sont regroupés. Zéro incident journalisé ne prouve pas l’absence d’erreur chez le fournisseur.</p>
      </section>
      <section aria-labelledby="attente">
        <h2 id="attente" className="mb-2 text-lg font-semibold">À vérifier : de 24 h à 30 jours</h2>
        <dl className="space-y-2">
          <div className="flex justify-between gap-4"><dt>Demandes de signature non finalisées</dt><dd>{pending.signatures}</dd></div>
          <div className="flex justify-between gap-4"><dt>Références Mollie en attente dans Gestion</dt><dd>{pending.payments}</dd></div>
          <div className="flex justify-between gap-4"><dt>Contrats plateforme payés et non actifs</dt><dd>{pending.contracts}</dd></div>
        </dl>
        <p className="mt-2 text-sm text-slate-700">Une attente n’est pas nécessairement un blocage. Vérifiez le dossier avant toute relance ou activation.</p>
      </section>
      <Link href="/gestion/attestations-2027" className="inline-block text-blue-700 underline">Voir les contrôles PDF décennale récents</Link>
    </main>
  )
}
