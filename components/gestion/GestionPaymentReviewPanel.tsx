import Link from "next/link"
import type { GestionPaymentReview, GestionPaymentReviewRow } from "@/lib/gestion-payment-review"

const reasons: Record<GestionPaymentReviewRow["kind"], string> = {
  pointage: "Pointage sans confirmation",
  sepa: "Incident SEPA",
  activation: "Paiement enregistré, contrat non activé",
  attestation: "Paiement enregistré, attestation manquante",
}
const currency = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" })
const date = new Intl.DateTimeFormat("fr-FR", { dateStyle: "medium", timeZone: "Europe/Paris" })

function ReviewRows({ rows }: { rows: GestionPaymentReviewRow[] }) {
  return (
    <ul className="divide-y divide-gray-700">
      {rows.map((row) => (
        <li key={row.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3">
          <div className="min-w-0 break-words">
            <p className="font-medium text-white">{row.client} — {row.item}</p>
            <p className="text-sm text-amber-200">{reasons[row.kind]}</p>
            <p className="text-xs text-gray-300">
              {currency.format(row.amount)} · <time dateTime={row.at}>{date.format(new Date(row.at))}</time>
              {row.reference ? <> · {row.reference}</> : null}
            </p>
          </div>
          <Link
            href={row.href}
            prefetch={false}
            aria-label={`Ouvrir la fiche de ${row.client} — ${row.item}`}
            className="rounded-md border border-gray-500 px-3 py-1.5 text-sm text-white hover:bg-gray-700"
          >
            Ouvrir la fiche
          </Link>
        </li>
      ))}
    </ul>
  )
}

export function GestionPaymentReviewPanel({ review }: { review: GestionPaymentReview }) {
  const { count, rows, scanLimited } = review
  const visible = rows.slice(0, 5)
  const more = rows.slice(5)

  return (
    <section
      id="paiements-a-verifier"
      aria-labelledby="titre-paiements-a-verifier"
      className="scroll-mt-24 rounded-xl border border-amber-700/60 bg-[#252525] p-5"
    >
      <h2 id="titre-paiements-a-verifier" className="text-lg font-semibold text-white">Paiements à vérifier</h2>
      <p className="mt-1 text-sm text-gray-300">
        Écarts détectés dans Gestion. Cette liste ne confirme ni un encaissement auprès de Mollie ni un impayé.
      </p>
      {count === 0 ? (
        <p className="mt-3 text-sm text-gray-200">Aucun écart détecté dans les données analysées.</p>
      ) : (
        <>
          <p className="mt-3 text-sm font-medium text-white">
            {count} {count === 1 ? "écart détecté" : "écarts détectés"}
          </p>
          <ReviewRows rows={visible} />
          {more.length > 0 ? (
            <details className="mt-2">
              <summary className="cursor-pointer rounded-md border border-gray-500 px-3 py-2 text-sm text-white hover:bg-gray-700">
                Afficher les autres écarts ({more.length})
              </summary>
              <ReviewRows rows={more} />
            </details>
          ) : null}
        </>
      )}
      {count > rows.length ? (
        <p className="mt-3 text-xs text-gray-300">Seuls les {rows.length} premiers écarts sont affichés.</p>
      ) : null}
      {scanLimited ? (
        <p className="mt-2 text-xs text-gray-300">
          Analyse partielle : certaines données sont indisponibles ou hors de la période couverte par le tableau de bord.
        </p>
      ) : null}
    </section>
  )
}
