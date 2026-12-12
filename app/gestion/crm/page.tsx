import Link from "next/link"
import { CRM_PRODUCTS } from "@/lib/gestion-crm-filters"

export default function CrmHome() {
  return (
    <>
      <header>
        <h1 className="text-3xl font-semibold">CRM · Optimum Assurance</h1>
        <p className="mt-2 text-slate-300">Choisissez une assurance pour consulter les dossiers et le suivi métier.</p>
      </header>
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {Object.entries(CRM_PRODUCTS).map(([id, label]) => (
          <li key={id} className="rounded-xl border border-slate-700 bg-slate-900 p-4">
            <Link href={`/gestion/crm/${id}`} className="block font-semibold text-sky-200 underline">{label}</Link>
            {id !== "gfa" && id !== "rc_pro" && <Link href={`/gestion/crm/${id}?vue=aujourd_hui`} className="mt-3 inline-block text-sm text-slate-300 underline">
              File du produit
            </Link>}
          </li>
        ))}
      </ul>
      <section className="rounded-xl border border-slate-700 bg-slate-900 p-4" aria-labelledby="gestion-queues">
        <h2 className="text-xl font-semibold" id="gestion-queues">À traiter aujourd’hui</h2>
        <p className="mt-2 text-sm text-slate-300">Les files par produit complètent les contrôles financiers et techniques existants.</p>
        <div className="mt-3 flex flex-wrap gap-4 text-sky-300">
          <Link className="underline" href="/gestion#actions-du-jour">Actions du jour</Link>
          <Link className="underline" href="/gestion#factures-en-retard">Factures en retard</Link>
          <Link className="underline" href="/gestion/anomalies">Anomalies et régularisations</Link>
          <Link className="underline" href="/gestion/controle-technique">Contrôle technique</Link>
        </div>
      </section>
    </>
  )
}
