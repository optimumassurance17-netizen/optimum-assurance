import Link from "next/link"
import { getServerSession } from "next-auth"
import { redirect } from "next/navigation"
import { AnnualCertificateRenewalPanel } from "@/components/gestion/AnnualCertificateRenewalPanel"
import { isAdmin } from "@/lib/admin"
import { authOptions } from "@/lib/auth"
import { nextCertificateYear } from "@/lib/annual-certificate-period"

export default async function AnnualRenewalsPage({ searchParams }: { searchParams: Promise<{ client?: string; year?: string }> }) {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) redirect("/connexion?callbackUrl=%2Fgestion%2Frenouvellements-attestations")
  if (!isAdmin(session)) redirect("/espace-client")
  const { client, year } = await searchParams
  const clientId = typeof client === "string" && /^[a-z0-9]{1,60}$/i.test(client) ? client : undefined
  const nextYear = nextCertificateYear()
  const requestedYear = typeof year === "string" && /^\d{4}$/.test(year) ? Number(year) : nextYear
  const initialYear = requestedYear >= Math.min(nextYear - 1, 2027) && requestedYear <= nextYear ? requestedYear : nextYear
  return (
    <main className="mx-auto max-w-5xl space-y-5 px-4 py-8 text-slate-950">
      <Link href={clientId ? `/gestion/clients/${clientId}` : "/gestion"} className="text-blue-800 underline">
        {clientId ? "Retour à la fiche client" : "Retour à Gestion"}
      </Link>
      <h1 className="text-2xl font-semibold">Renouvellement annuel des attestations</h1>
      <Link href="/gestion/attestations-2027" className="inline-block text-sm text-blue-800 underline">Voir la campagne historique 2027</Link>
      <AnnualCertificateRenewalPanel key={`${clientId ?? "all"}:${initialYear}`} clientId={clientId} nextYear={nextYear} initialYear={initialYear} />
    </main>
  )
}
