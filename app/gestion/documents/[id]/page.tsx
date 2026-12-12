"use client"

import { useEffect, useState } from "react"
import dynamic from "next/dynamic"
import { useParams, useRouter } from "next/navigation"
import Link from "next/link"
import { useSession } from "next-auth/react"
import { readResponseJson } from "@/lib/read-response-json"
import { Toast } from "@/components/Toast"
import { AutoriserDevisButton } from "@/components/gestion/AutoriserDevisButton"
import { ModifierDevisButton } from "@/components/gestion/ModifierDevisButton"
import { DeleteErroneousContractButton } from "@/components/gestion/DeleteErroneousContractButton"
import { isPerDocumentDevisEditionType } from "@/lib/devis-edition"
import { isQuoteExpired, QUOTE_EXPIRED_ERROR } from "@/lib/quote-validity"
import { isReplacedDecennaleQuote } from "@/lib/decennale-quote-replacement-rules"

const DevisTemplate = dynamic(() => import("@/components/documents/DevisTemplate").then((m) => m.DevisTemplate), { ssr: false })
const DevisDoTemplate = dynamic(() => import("@/components/documents/DevisDoTemplate").then((m) => m.DevisDoTemplate), { ssr: false })
const ContratTemplate = dynamic(() => import("@/components/documents/ContratTemplate").then((m) => m.ContratTemplate), { ssr: false })
const AttestationTemplate = dynamic(() => import("@/components/documents/AttestationTemplate").then((m) => m.AttestationTemplate), { ssr: false })
const AttestationDoTemplate = dynamic(() => import("@/components/documents/AttestationDoTemplate").then((m) => m.AttestationDoTemplate), { ssr: false })
const AttestationNonSinistraliteTemplate = dynamic(() => import("@/components/documents/AttestationNonSinistraliteTemplate").then((m) => m.AttestationNonSinistraliteTemplate), { ssr: false })
const FactureDoTemplate = dynamic(() => import("@/components/documents/FactureDoTemplate").then((m) => m.FactureDoTemplate), { ssr: false })
const FactureDecennaleTemplate = dynamic(
  () => import("@/components/documents/FactureDecennaleTemplate").then((m) => m.FactureDecennaleTemplate),
  { ssr: false }
)
const AvenantTemplate = dynamic(() => import("@/components/documents/AvenantTemplate").then((m) => m.AvenantTemplate), { ssr: false })

export default function GestionDocumentPage() {
  const params = useParams()
  const routeId = typeof params?.id === "string" ? params.id : null
  const router = useRouter()
  const { status } = useSession()
  const [document, setDocument] = useState<{
    id: string
    type: string
    numero: string
    status: string
    data: Record<string, unknown>
    userId: string
    verificationToken?: string | null
    allowDevisEdition?: boolean
    createdAt?: string
  } | null>(null)
  const [loading, setLoading] = useState(true)
  const [signatureSendLoading, setSignatureSendLoading] = useState(false)
  const [toast, setToast] = useState<{ message: string; type?: "success" | "warning" | "error" } | null>(null)

  useEffect(() => {
    if (status === "unauthenticated") {
      router.replace("/connexion?callbackUrl=/gestion")
      return
    }
    if (status !== "authenticated") return
    if (!routeId) {
      setDocument(null)
      setLoading(false)
      return
    }

    const fetchDoc = async () => {
      try {
        const res = await fetch(`/api/gestion/documents/${routeId}`)
        const data = await readResponseJson<{
          id: string
          type: string
          numero: string
          status: string
          data: Record<string, unknown>
          userId: string
          verificationToken?: string | null
          allowDevisEdition?: boolean
          createdAt?: string
        }>(res)
        if (!res.ok) throw new Error("Document introuvable")
        setDocument(data)
      } catch {
        setDocument(null)
      } finally {
        setLoading(false)
      }
    }

    fetchDoc()
  }, [routeId, status, router])

  if (status === "loading" || loading) {
    return (
      <main className="gestion-app min-h-screen bg-[#1a1a1a] flex items-center justify-center">
        <p className="text-gray-200">Chargement...</p>
      </main>
    )
  }

  if (!document) {
    return (
      <main className="gestion-app min-h-screen bg-[#1a1a1a] flex items-center justify-center">
        <div className="text-center">
          <p className="text-red-400 mb-4">Document introuvable</p>
          <Link href="/gestion" className="text-[#2563eb] hover:underline">← Retour au dashboard</Link>
        </div>
      </main>
    )
  }

  const quoteReplaced = isReplacedDecennaleQuote(document)
  const replacement = document.data.quoteReplacement as { id?: string; numero?: string } | undefined
  const quoteExpired = !quoteReplaced &&
    (document.type === "devis" || document.type === "devis_do") &&
    Boolean(document.createdAt && isQuoteExpired(document.createdAt))

  return (
    <main className="gestion-app min-h-screen bg-[#1a1a1a] text-gray-200">
      <header className="border-b border-gray-700 px-6 py-4 print:hidden">
        <div className="max-w-4xl mx-auto flex justify-between items-center">
          <Link href={`/gestion/clients/${document.userId}`} className="text-gray-200 hover:text-white text-sm">
            ← Fiche client
          </Link>
          <div className="flex flex-wrap gap-3 items-center justify-end">
            {quoteExpired && (
              <p className="text-sm text-amber-300">{QUOTE_EXPIRED_ERROR}</p>
            )}
            {quoteReplaced && (
              <p className="text-sm text-gray-200">
                Remplacé{replacement?.id && replacement.numero ? (
                  <> par <Link href={`/gestion/documents/${replacement.id}`} className="text-sky-300 underline">{replacement.numero}</Link></>
                ) : null}
              </p>
            )}
            {document.type === "devis" && !quoteReplaced && (
              <ModifierDevisButton
                documentId={document.id}
                documentType={document.type}
                numero={document.numero}
                onDone={(message, type) => setToast({ message, type })}
                onReplaced={(id) => router.push(`/gestion/documents/${id}`)}
              />
            )}
            {document.type === "devis" && !quoteExpired && !quoteReplaced && (
              <button
                type="button"
                disabled={signatureSendLoading}
                onClick={async () => {
                  setSignatureSendLoading(true)
                  setToast(null)
                  try {
                    const res = await fetch("/api/gestion/sign/send-from-devis", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ documentId: document.id }),
                    })
                    const json = await readResponseJson<{
                      error?: string
                      ok?: boolean
                      contractNumero?: string
                      emailSent?: boolean
                      warning?: string
                    }>(res)
                    if (!res.ok) throw new Error(json.error || "Erreur")
                    if (json.emailSent === false) {
                      setToast({
                        message: json.warning || "Email non envoyé.",
                        type: "warning",
                      })
                      return
                    }
                    setToast({
                      message: `Contrat ${json.contractNumero ?? ""} — lien de signature envoyé à l’email du client.`,
                      type: "success",
                    })
                  } catch (e) {
                    setToast({
                      message: e instanceof Error ? e.message : "Erreur d’envoi",
                      type: "error",
                    })
                  } finally {
                    setSignatureSendLoading(false)
                  }
                }}
                className="text-sm font-medium bg-[#2563eb] text-white px-3 py-1.5 rounded-lg hover:bg-[#1d4ed8] disabled:opacity-50"
              >
                {signatureSendLoading ? "Envoi…" : "Envoyer pour signature"}
              </button>
            )}
            {!quoteReplaced && isPerDocumentDevisEditionType(document.type) && (
              <AutoriserDevisButton
                documentId={document.id}
                allowed={document.allowDevisEdition === true}
                onDone={(message, type, allowed) => {
                  setToast({ message, type })
                  if (type === "success") {
                    setDocument((current) => (current ? { ...current, allowDevisEdition: allowed } : current))
                  }
                }}
              />
            )}
            {!quoteReplaced && (document.type === "devis" || document.type === "devis_do") && (
              <ModifierDevisButton
                documentId={document.id}
                documentType={document.type}
                numero={document.numero}
                onDone={(message, type) => setToast({ message, type })}
                onSaved={(data) => setDocument((current) => (current ? { ...current, data } : current))}
              />
            )}
            {(document.type === "contrat" || document.type === "avenant") && (
              <Link
                href={`/gestion?editDoc=${document.id}`}
                className="text-sm font-medium text-amber-400 hover:text-amber-300"
              >
                Modifier les données
              </Link>
            )}
            {document.type === "contrat" && (
              <DeleteErroneousContractButton
                contractNumber={document.numero}
                endpoint={`/api/gestion/documents/${document.id}`}
                className="text-sm font-medium text-red-400 hover:text-red-300"
                onDeleted={() => router.push("/gestion")}
                onError={(message) => setToast({ message, type: "error" })}
              />
            )}
            {document.type === "contrat" || document.type === "attestation" || document.type === "attestation_nominative" ? (
              <a
                href={`/api/documents/${document.id}/pdf?inline=1`}
                target="_blank"
                rel="noopener noreferrer"
                className="text-sm text-[#2563eb] hover:text-[#1d4ed8]"
              >
                Imprimer / PDF
              </a>
            ) : (
              <button
                type="button"
                onClick={() => window.print()}
                className="text-sm text-[#2563eb] hover:text-[#1d4ed8]"
              >
                Imprimer / PDF
              </button>
            )}
            {document.type === "contrat" && (
              <a href={`/api/documents/${document.id}/pdf`} className="text-sm text-[#2563eb] hover:text-[#1d4ed8]">
                Télécharger le contrat PDF
              </a>
            )}
            <Link href="/gestion" className="text-gray-200 hover:text-white text-sm">Dashboard</Link>
          </div>
        </div>
      </header>

      {toast && (
        <div className="max-w-4xl mx-auto px-6 pt-4 print:hidden">
          <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />
        </div>
      )}

      <div className="max-w-4xl mx-auto px-6 py-8 print:max-w-none print:px-0 print:py-0">
        <div className="document-sheet bg-white rounded-2xl shadow-lg overflow-hidden print:rounded-none print:shadow-none print:overflow-visible text-black">
          {document.type === "devis" && (
            <DevisTemplate numero={document.numero} data={document.data as never} />
          )}
          {document.type === "devis_do" && (
            <DevisDoTemplate numero={document.numero} data={document.data as never} />
          )}
          {document.type === "contrat" && (
            <ContratTemplate numero={document.numero} data={document.data as never} />
          )}
          {(document.type === "attestation" || document.type === "attestation_nominative") && (
            <AttestationTemplate
              numero={document.numero}
              verificationUrl={
                document.verificationToken
                  ? `${process.env.NEXT_PUBLIC_APP_URL || (typeof window !== "undefined" ? window.location.origin : "")}/v/${document.verificationToken}`
                  : undefined
              }
              data={document.data as never}
            />
          )}
          {document.type === "attestation_do" && (
            <AttestationDoTemplate
              numero={document.numero}
              verificationUrl={
                document.verificationToken
                  ? `${process.env.NEXT_PUBLIC_APP_URL || (typeof window !== "undefined" ? window.location.origin : "")}/v/${document.verificationToken}`
                  : undefined
              }
              data={document.data as never}
            />
          )}
          {document.type === "attestation_non_sinistralite" && (
            <AttestationNonSinistraliteTemplate
              numero={document.numero}
              data={document.data as never}
            />
          )}
          {document.type === "facture_do" && (
            <FactureDoTemplate numero={document.numero} data={document.data as never} />
          )}
          {document.type === "facture_decennale" && (
            <FactureDecennaleTemplate numero={document.numero} data={document.data as never} />
          )}
          {document.type === "avenant" && (
            <AvenantTemplate numero={document.numero} data={document.data as never} />
          )}
        </div>
      </div>
    </main>
  )
}
