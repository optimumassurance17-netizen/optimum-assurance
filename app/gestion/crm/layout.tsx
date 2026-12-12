import Link from "next/link"
import { getServerSession } from "next-auth"
import { notFound, redirect } from "next/navigation"
import { authOptions } from "@/lib/auth"
import { isAdmin } from "@/lib/admin"

export const metadata = { referrer: "no-referrer" as const }

export default async function CrmLayout({ children }: { children: React.ReactNode }) {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) redirect("/connexion?callbackUrl=%2Fgestion%2Fcrm")
  if (!isAdmin(session)) notFound()
  return (
    <main className="min-h-screen bg-slate-950 text-slate-100">
      <div className="mx-auto max-w-screen-2xl space-y-6 px-3 py-6 sm:px-6 lg:px-8">
        <nav className="flex flex-wrap gap-4 text-sm" aria-label="Navigation Gestion">
          <Link className="text-sky-300 underline" href="/gestion">Retour à Gestion</Link>
          <Link className="text-sky-300 underline" href="/gestion/crm">Vue d’ensemble CRM</Link>
          <Link className="text-sky-300 underline" href="/gestion#actions-du-jour">Actions et anomalies Gestion</Link>
        </nav>
        {children}
      </div>
    </main>
  )
}
