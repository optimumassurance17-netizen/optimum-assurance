"use client"

import { useSession } from "next-auth/react"
import { useRouter, useSearchParams } from "next/navigation"
import { Suspense, useEffect } from "react"
import Link from "next/link"
import { Header } from "@/components/Header"
import { Breadcrumb } from "@/components/Breadcrumb"
import { FormulaireDoEtudeEspaceClient } from "@/components/FormulaireDoEtudeEspaceClient"
import { GedUpload } from "@/components/GedUpload"
import { doProjectHref } from "@/lib/do-project"

export default function QuestionnaireDoEtudePage() {
  return <Suspense fallback={<p>Chargement…</p>}><QuestionnaireDoEtude /></Suspense>
}

function QuestionnaireDoEtude() {
  const { status } = useSession()
  const router = useRouter()
  const projectId = useSearchParams()?.get("projet") ?? undefined
  const path = "/espace-client/questionnaire-do-etude"

  useEffect(() => {
    if (status === "unauthenticated") {
      router.replace(`/connexion?callbackUrl=${encodeURIComponent(projectId === undefined ? path : doProjectHref(path, projectId))}`)
    }
  }, [status, router, projectId])

  if (status === "loading") {
    return (
      <main className="min-h-screen bg-[var(--background)] flex items-center justify-center">
        <p className="text-[#171717]">Chargement…</p>
      </main>
    )
  }

  if (status === "unauthenticated") {
    return null
  }

  return (
    <main className="min-h-screen bg-[var(--background)]">
      <Header />
      <div className="max-w-3xl mx-auto px-4 sm:px-6 py-10 sm:py-14">
        <Breadcrumb
          items={[
            { label: "Accueil", href: "/" },
            { label: "Espace client", href: "/espace-client" },
            { label: "Questionnaire d’étude DO" },
          ]}
        />
        <h1 className="text-2xl md:text-3xl font-bold text-[#0a0a0a] mt-4 mb-2">Questionnaire d’étude — dommages ouvrage</h1>
        <p className="text-[#525252] text-sm mb-8">
          Les réponses de la demande de devis de ce chantier sont reprises ci-dessous lorsque c&apos;est possible.
        </p>
        {projectId !== undefined && <Link href="/espace-client#dossiers-do" className="mb-5 inline-flex text-blue-700">Retour aux dossiers DO</Link>}
        {projectId !== undefined && <div id="pieces-do" className="mb-8 scroll-mt-24"><GedUpload key={projectId} doProjectId={projectId} /></div>}
        <FormulaireDoEtudeEspaceClient key={projectId ?? "historique"} projectId={projectId} />
      </div>
    </main>
  )
}
