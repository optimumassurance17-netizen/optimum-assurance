import Link from "next/link"
import { getServerSession } from "next-auth"
import { redirect } from "next/navigation"
import { isAdmin } from "@/lib/admin"
import { authOptions } from "@/lib/auth"
import {
  ANOMALY_CATEGORIES, ANOMALY_CATEGORY_KEYS, ANOMALY_SCOPE, anomalyReportNotice,
} from "@/lib/gestion-financial-anomalies"
import { loadGestionFinancialAnomalies } from "@/lib/gestion-financial-anomalies-service"

export const dynamic = "force-dynamic"
const pagePath = "/gestion/anomalies"
const dateFormat = new Intl.DateTimeFormat("fr-FR", { dateStyle: "medium", timeZone: "Europe/Paris" })

export default async function AnomaliesPage() {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) redirect(`/connexion?callbackUrl=${encodeURIComponent(pagePath)}`)
  if (!isAdmin(session)) redirect("/espace-client")

  const report = await loadGestionFinancialAnomalies().catch((error: unknown) => {
    console.error("[gestion/anomalies] page", error)
    return null
  })

  return (
    <main className="mx-auto max-w-5xl space-y-6 px-4 py-8 text-slate-900">
      <Link href="/gestion" className="text-blue-800 underline">Retour à Gestion</Link>
      <header className="space-y-2">
        <h1 className="text-2xl font-bold sm:text-3xl">Anomalies et régularisations</h1>
        <p>Identifiez les points à vérifier et ouvrez les fiches ou les pièces pour comparer les justificatifs. Aucune régularisation n’est effectuée depuis cette page.</p>
        {report && (
          <a href="/api/gestion/anomalies" className="inline-block rounded-md bg-blue-800 px-4 py-2 font-semibold text-white hover:bg-blue-900">
            Exporter les signalements (CSV)
          </a>
        )}
      </header>
      <section aria-labelledby="anomalies-perimetre" className="space-y-2 rounded-lg border border-slate-300 bg-slate-50 p-4 text-sm">
        <h2 id="anomalies-perimetre" className="font-bold">Périmètre et limites</h2>
        <p>{ANOMALY_SCOPE[0]}</p>
        {report && (
          <>
            <p>{anomalyReportNotice(report)}</p>
            {report.scans.some((scan) => scan.limited) && (
              <p className="font-semibold text-amber-900">Collecte partielle : au moins un plafond a été dépassé. La liste n’est pas exhaustive.</p>
            )}
          </>
        )}
        <details>
          <summary className="cursor-pointer font-semibold">Voir les critères et les plafonds de collecte</summary>
          <ul className="list-disc space-y-1 py-2 pl-5">
            {ANOMALY_SCOPE.slice(1).map((text) => <li key={text}>{text}</li>)}
          </ul>
          {report && (
            <ul className="list-disc space-y-1 pl-5">
              {report.scans.map(({ label, examined, limit, limited }) => (
                <li key={label}>{label} : {examined} examiné(s), plafond {limit}{limited ? " (partiel)" : ""}.</li>
              ))}
            </ul>
          )}
        </details>
      </section>
      {!report ? (
        <p role="alert" className="rounded-lg border border-red-300 bg-red-50 p-4">
          Impossible de charger les anomalies. Actualisez la page pour réessayer.
        </p>
      ) : (
        ANOMALY_CATEGORY_KEYS.map((category) => {
          const rows = report.rows.filter((row) => row.category === category)
          return (
            <section key={category} aria-labelledby={`anomalies-${category}`} className="space-y-3">
              <h2 id={`anomalies-${category}`} className="text-lg font-bold">
                {ANOMALY_CATEGORIES[category]} <span className="text-sm font-normal text-slate-600">({rows.length} affiché(s))</span>
              </h2>
              {rows.length ? (
                <ul className="space-y-2">
                  {rows.map((row) => (
                    <li key={row.id} className="space-y-2 rounded-lg border border-slate-300 bg-white p-3 break-words">
                      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
                        <p className="font-semibold">{row.client} — {row.item}</p>
                        <time className="text-sm text-slate-600" dateTime={row.at}>{dateFormat.format(new Date(row.at))}</time>
                      </div>
                      <p className="text-sm text-slate-700">{row.reason}</p>
                      <ul className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
                        {row.links.map((link) => (
                          <li key={link.href}><Link href={link.href} prefetch={false} className="text-blue-800 underline">{link.label}</Link></li>
                        ))}
                      </ul>
                    </li>
                  ))}
                </ul>
              ) : <p className="text-sm text-slate-600">Aucun signalement affiché dans cette catégorie.</p>}
            </section>
          )
        })
      )}
    </main>
  )
}
