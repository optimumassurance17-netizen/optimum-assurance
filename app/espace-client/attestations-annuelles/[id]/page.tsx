import Link from "next/link"
import { getServerSession } from "next-auth"
import { notFound, redirect } from "next/navigation"
import { isAdmin } from "@/lib/admin"
import { authOptions } from "@/lib/auth"
import { prisma } from "@/lib/prisma"
import { annualEditionIsActive } from "@/lib/decennale-2027-service"
import { annualDispatchOpen } from "@/lib/decennale-2027"

export default async function AttestationAnnuellePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const session = await getServerSession(authOptions)
  const path = `/espace-client/attestations-annuelles/${encodeURIComponent(id)}`
  if (!session?.user?.id) redirect(`/connexion?callbackUrl=${encodeURIComponent(path)}`)
  const admin = isAdmin(session)
  const edition = await prisma.decennaleAnnualEdition.findFirst({
    // Même autorisation que le téléchargement : titulaire ou administrateur.
    where: { id, ...(!admin ? { document: { userId: session.user.id } } : {}) },
    select: { year: true, firstAttemptAt: true, contractKey: true,
      document: { select: { numero: true, userId: true, status: true } } },
  })
  if (!edition?.firstAttemptAt || !annualDispatchOpen(edition.firstAttemptAt)) notFound()
  const active = await annualEditionIsActive(edition)
  return (
    <main className="mx-auto max-w-2xl space-y-4 px-4 py-10 text-slate-900">
      <Link href={admin ? "/gestion/attestations-2027" : "/espace-client"} className="text-blue-700 underline">
        {admin ? "Retour à Gestion" : "Retour à mon espace client"}
      </Link>
      <h1 className="text-2xl font-semibold">Attestation décennale {edition.year}</h1>
      <p>N° {edition.document.numero} — édition du 1er janvier au 31 décembre {edition.year}.</p>
      {active ? (
        <a href={`/api/documents/attestations-annuelles/${encodeURIComponent(id)}`}
          className="inline-block rounded-lg bg-blue-700 px-4 py-2 font-semibold text-white">
          Télécharger le PDF
        </a>
      ) : <p>Cette attestation n’est plus disponible. Écrivez à l’assistance sur WhatsApp.</p>}
    </main>
  )
}
