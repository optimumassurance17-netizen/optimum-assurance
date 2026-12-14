import Link from "next/link"
import { redirect } from "next/navigation"
import { getServerSession } from "next-auth"
import { Header } from "@/components/Header"
import { authOptions } from "@/lib/auth"
import { LEGAL_POSTAL_ADDRESS } from "@/lib/legal-branding"
import { standaloneSepaActivationScope, STANDALONE_SEPA_MANDATE_ACTION } from "@/lib/manual-activation-sepa"
import { prisma } from "@/lib/prisma"
import { StandaloneSepaForm } from "./standalone-sepa-form"

export default async function StandaloneSepaMandatePage({ searchParams }: { searchParams: Promise<{ contrat?: string }> }) {
  const { contrat } = await searchParams
  const target = typeof contrat === "string" && /^[a-z0-9]{10,64}$/i.test(contrat) ? contrat : undefined
  const viewer = (await getServerSession(authOptions))?.user
  if (!viewer?.id) {
    const path = `/mandat-sepa/independant${target ? `?contrat=${encodeURIComponent(target)}` : ""}`
    redirect(`/connexion?callbackUrl=${encodeURIComponent(path)}`)
  }

  const activations = await prisma.insuranceContractManualActivation.findMany({
    where: { ...standaloneSepaActivationScope(viewer.id), ...(target ? { id: target } : {}) },
    select: { id: true, contract: { select: { contractNumber: true } }, document: { select: { numero: true } } },
    orderBy: { createdAt: "desc" },
  })
  const recorded = activations.length ? await prisma.adminActivityLog.findMany({
    where: {
      action: STANDALONE_SEPA_MANDATE_ACTION,
      targetType: "insurance_contract_manual_activation",
      targetId: { in: activations.map(({ id }) => id) },
    },
    select: { targetId: true },
  }) : []
  const signedIds = new Set(recorded.map(({ targetId }) => targetId))
  const dossiers = activations.map(({ id, contract, document }) => ({
    id, reference: contract?.contractNumber ?? document?.numero ?? "", recorded: signedIds.has(id),
  }))

  return (
    <main className="min-h-screen bg-slate-50">
      <Header />
      <div className="mx-auto max-w-2xl px-6 py-12 text-black">
        <h1 className="mb-3 text-3xl font-semibold">Signer un mandat SEPA sans paiement</h1>
        <p className="mb-5">
          Vous pouvez enregistrer un mandat pour un contrat déjà activé en gestion.
          Cette signature ne règle aucune échéance, ne programme aucun prélèvement et ne modifie pas votre couverture.
        </p>
        {dossiers.length ? (
          <>
            <p className="mb-4 text-sm">Adresse du courtier : {LEGAL_POSTAL_ADDRESS}</p>
            <StandaloneSepaForm dossiers={dossiers} />
          </>
        ) : <p>Aucun contrat éligible sur votre compte.</p>}
        <Link href="/espace-client" className="mt-6 inline-block text-blue-700 underline">Retour à l’espace client</Link>
      </div>
    </main>
  )
}
