import Link from "next/link"
import { incidentMessage, type ClientIncident } from "@/lib/client-incident"
import { getPublicContactEmail } from "@/lib/public-contact-email"

export function IncidentNotice({ incident, nonBlocking = false }: { incident: ClientIncident; nonBlocking?: boolean }) {
  const { kind, reference } = incident
  const supportEmail = `mailto:${getPublicContactEmail()}?subject=${encodeURIComponent(reference ? `Incident ${reference}` : "Assistance Optimum Assurance")}`
  return (
    <div role={nonBlocking ? "status" : "alert"} className="space-y-2 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-slate-900">
      <p>{incidentMessage(kind)}</p>
      {(kind === "signature" || kind === "signature-document" || kind === "paiement" || kind === "verification-paiement") && (
        <p><Link className="font-semibold underline" href="/espace-client">Vérifier dans mon espace client</Link></p>
      )}
      <p>
        <Link className="font-semibold underline" href="/contact" target="_blank" rel="noopener noreferrer">Contacter un conseiller</Link>
        {" · "}<a className="font-semibold underline" href={supportEmail}>Écrire par e-mail</a>
      </p>
      {reference && <p>Code de suivi : <code className="break-all">{reference}</code></p>}
    </div>
  )
}
