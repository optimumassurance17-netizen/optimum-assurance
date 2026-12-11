import Link from "next/link"
import { getServerSession } from "next-auth"
import { redirect } from "next/navigation"
import { authOptions } from "@/lib/auth"
import { isAdmin } from "@/lib/admin"
import { ANNUAL_YEAR } from "@/lib/decennale-2027"
import { approveAnnualEdition, listAnnualCandidates } from "@/lib/decennale-2027-service"
import { prisma } from "@/lib/prisma"

const pagePath = "/gestion/attestations-2027"

async function updateCampaign(form: FormData) {
  "use server"
  const session = await getServerSession(authOptions)
  if (!session?.user?.email || !isAdmin(session)) redirect("/connexion")
  const id = form.get("id")
  const after = form.get("after")
  const action = form.get("action")
  let success = false
  if (typeof id === "string" && /^[a-z0-9]{1,60}$/i.test(id)) {
    if (action === "confirm") success = await approveAnnualEdition(id, session.user.email)
    if (action === "remove") {
      const { count } = await prisma.decennaleAnnualEdition.deleteMany({
        where: { documentId: id, year: ANNUAL_YEAR, firstAttemptAt: null },
      })
      success = count > 0
    }
  }
  const query = new URLSearchParams({ result: success ? action === "remove" ? "removed" : "confirmed" : "blocked" })
  if (typeof after === "string" && after && after.length <= 60) query.set("after", after)
  redirect(`${pagePath}?${query}`)
}

const labels = {
  blocked: "À vérifier", confirmed: "Couverture 2027 enregistrée", confirmable: "Reconduction à confirmer",
  queued: "Programmé", sending: "Envoi en cours de vérification ou de réessai",
  sent: "Accepté par le service d’envoi", review: "Envoi à vérifier dans Resend",
}

export default async function Attestations2027Page({ searchParams }: {
  searchParams: Promise<{ after?: string; result?: string }>
}) {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) redirect(`/connexion?callbackUrl=${encodeURIComponent(pagePath)}`)
  if (!isAdmin(session)) redirect("/espace-client")
  const { after, result } = await searchParams
  const cursor = typeof after === "string" && after.length <= 60 ? after : undefined
  const { rows, next } = await listAnnualCandidates(cursor)
  return (
    <main className="mx-auto max-w-5xl space-y-5 px-4 py-8 text-slate-900">
      <Link href="/gestion" className="text-blue-700 underline">Retour à Gestion</Link>
      <h1 className="text-2xl font-semibold">Attestations décennales 2027</h1>
      <p>Vérifiez la liste avant l’envoi. Les éditions autorisées sont envoyées automatiquement par e-mail à partir du 15 décembre 2026 si les échéances sont toujours à jour. Le numéro d’attestation est conservé.</p>
      {result && <p role="status" className="rounded border bg-slate-50 p-3">
        {result === "confirmed" ? "Édition programmée. Aucun e-mail n’a été envoyé par cette action."
          : result === "removed" ? "Édition retirée de la campagne."
          : "Impossible de modifier l’envoi : vérifiez l’éligibilité, un éventuel doublon ou un envoi déjà commencé."}
      </p>}
      {rows.length ? (
        <ul className="space-y-3">
          {rows.map((row) => (
            <li key={row.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-4">
              <div>
                <Link href={`/gestion/clients/${row.userId}`} className="font-semibold text-blue-700 underline">{row.label}</Link>
                <p>N° {row.numero} — {labels[row.status]}</p>
                {row.reason && <p className="text-sm text-slate-600">{row.reason}</p>}
              </div>
              {(row.status === "confirmable" || row.status === "confirmed" || row.status === "queued") && (
                <form action={updateCampaign}>
                  <input type="hidden" name="id" value={row.id} />
                  <input type="hidden" name="after" value={cursor ?? ""} />
                  <button name="action" value={row.status === "queued" ? "remove" : "confirm"}
                    className="rounded-lg border border-blue-700 px-3 py-2 font-semibold text-blue-700 hover:bg-blue-50">
                    {row.status === "queued" ? "Retirer de la campagne"
                      : row.status === "confirmable" ? "Confirmer la reconduction et programmer"
                      : "Programmer l’envoi"}
                  </button>
                </form>
              )}
            </li>
          ))}
        </ul>
      ) : <p>Aucune attestation à afficher.</p>}
      <nav className="flex gap-5" aria-label="Pagination">
        {cursor && <Link href={pagePath} className="text-blue-700 underline">Première page</Link>}
        {next && <Link href={`${pagePath}?after=${encodeURIComponent(next)}`} className="text-blue-700 underline">Page suivante</Link>}
      </nav>
    </main>
  )
}
