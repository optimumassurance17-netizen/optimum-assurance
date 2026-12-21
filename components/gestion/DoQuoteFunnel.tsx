"use client"

import { useEffect, useState } from "react"
import { DO_QUOTE_CHANNELS, type DoQuoteFunnelReport } from "@/lib/do-quote-funnel"

const LABELS = {
  google_ads: "Google Ads détecté",
  organic: "Recherche naturelle détectée",
  other: "Autres / non attribués",
}

const STEPS = ["1. Souscripteur", "2. Opération", "3. Ouvrage et coûts", "4. Terrain et technique", "5. Garanties"]

export function DoQuoteFunnel() {
  const [report, setReport] = useState<DoQuoteFunnelReport | null>(null)
  const [error, setError] = useState(false)
  const [revision, setRevision] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    void fetch("/api/gestion/suivi-devis-do", { signal: controller.signal, cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error("Suivi indisponible")
        const nextReport: DoQuoteFunnelReport = await response.json()
        if (!controller.signal.aborted) setReport(nextReport)
      })
      .catch(() => {
        if (!controller.signal.aborted) setError(true)
      })
    return () => controller.abort()
  }, [revision])

  const hasMeasurements = report && DO_QUOTE_CHANNELS.some((channel) => report.channels[channel].steps[0] > 0)

  return (
    <section id="suivi-devis-do" className="scroll-mt-24 rounded-xl border border-emerald-800/60 bg-[#17251f] p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-white">Parcours devis dommages-ouvrage · 30 derniers jours</h2>
          <p className="text-sm text-emerald-100">Étapes atteintes dans le devis en ligne, par source de trafic détectée.</p>
        </div>
        <button type="button" className="rounded-lg border border-emerald-700 px-3 py-2 text-sm text-white"
          onClick={() => { setReport(null); setError(false); setRevision((value) => value + 1) }}>
          Actualiser le suivi
        </button>
      </div>
      {error ? <p role="status" className="mt-4 text-amber-200">Le suivi des devis est temporairement indisponible.</p> : null}
      {!report && !error ? <p role="status" className="mt-4 text-gray-200">Chargement du suivi…</p> : null}
      {report ? (
        <>
          <p className="mt-4 text-sm text-white">
            <strong>{report.received.toLocaleString("fr-FR")}</strong> demandes enregistrées en base, tous canaux DO confondus.
          </p>
          {hasMeasurements ? (
            <div className="mt-4 overflow-x-auto" tabIndex={0} role="region" aria-label="Étapes du devis par source">
              <table className="w-full min-w-[46rem] text-left text-sm text-gray-100">
                <thead>
                  <tr className="border-b border-emerald-800/60">
                    <th scope="col" className="p-2">Source</th>
                    {STEPS.map((step) => <th key={step} scope="col" className="p-2 text-right">{step}</th>)}
                    <th scope="col" className="p-2 text-right">Demande enregistrée</th>
                  </tr>
                </thead>
                <tbody>
                  {DO_QUOTE_CHANNELS.map((channel) => (
                    <tr key={channel} className="border-b border-emerald-800/60">
                      <th scope="row" className="p-2 font-medium">{LABELS[channel]}</th>
                      {report.channels[channel].steps.map((count, i) => <td className="p-2 text-right" key={i}>{count}</td>)}
                      <td className="p-2 text-right font-semibold">{report.channels[channel].converted}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <p className="mt-4 text-sm text-gray-200">Aucun parcours mesuré sur cette période.</p>}
          <p className="mt-3 text-xs leading-relaxed text-gray-300">
            Le détail couvre les parcours mesurés avec accord, pas la totalité des demandes. Un parcours est compté
            jusqu’à sa dernière étape observée, sans doublon lorsqu’on revient en arrière ou actualise. Une étape non
            atteinte à ce jour ne signifie pas un abandon définitif. Les visites sans marqueur probant restent non attribuées.
          </p>
        </>
      ) : null}
    </section>
  )
}
