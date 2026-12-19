import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import { getServerSession } from "next-auth"
import { SignDocumentClient } from "@/components/esign/SignDocumentClient"
import { isAdmin } from "@/lib/admin"
import { authOptions } from "@/lib/auth"
import { existingDecennaleSignedPdfUrl, signedContractLoginUrl } from "@/lib/esign/existing-decennale-signature-data"
import { LOCAL_DOCUMENT_KEY_PREFIX } from "@/lib/esign/local-signature-fallback"
import { resolveExistingDecennaleSignatureReceipt, resolveSignPreview } from "@/lib/esign/resolve-sign-preview"
import { signaturePageNotice } from "@/lib/esign/signature-page-notice"
import { QUOTE_EXPIRED_ERROR } from "@/lib/quote-validity"

// Le reçu doit refléter la session courante, y compris après un changement de compte.
export const dynamic = "force-dynamic"

function normalizeInternalNext(next: string | string[] | undefined): string | undefined {
  const raw = Array.isArray(next) ? next[0] : next
  if (!raw || typeof raw !== "string") return undefined
  const t = raw.trim()
  if (!t.startsWith("/") || t.startsWith("//")) return undefined
  return t
}

type PageProps = {
  params: Promise<{ id: string }>
  searchParams: Promise<{ next?: string | string[] }>
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { id } = await params
  return {
    title: `Signer le document · ${id.slice(0, 8)}…`,
    robots: { index: false, follow: false },
    referrer: "no-referrer",
  }
}

export default async function SignDocumentPage({ params, searchParams }: PageProps) {
  const { id } = await params
  const sp = await searchParams
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound()

  const preview = await resolveSignPreview(id)
  if (preview.kind === "missing") {
    const receipt = await resolveExistingDecennaleSignatureReceipt(id)
    if (!receipt) notFound()
    const session = await getServerSession(authOptions)
    const canDownload = session?.user?.id && (session.user.id === receipt.userId || isAdmin(session))
    return (
      <main className="mx-auto max-w-xl px-4 py-16">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Contrat déjà signé</h1>
        <p className="mt-3 text-sm text-slate-700">La signature a été enregistrée. Il n’est pas nécessaire de signer à nouveau.</p>
        <p className="mt-6">
          {!canDownload ? (
            <Link href={signedContractLoginUrl(`/sign/${encodeURIComponent(id)}`)} className="font-medium text-blue-700 underline">
              Se connecter avec le compte client titulaire
            </Link>
          ) : receipt.signedQuoteStorageKey?.startsWith(LOCAL_DOCUMENT_KEY_PREFIX) ? (
            <a href={existingDecennaleSignedPdfUrl(receipt.id)} className="font-medium text-blue-700 underline">
              Télécharger le PDF signé
            </a>
          ) : "Le PDF signé est indisponible. Contactez le service gestion."}
        </p>
      </main>
    )
  }
  if (preview.kind === "expired") {
    return (
      <main className="mx-auto max-w-xl px-4 py-16">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Devis expiré</h1>
        <p className="mt-3 text-sm leading-relaxed text-slate-700">{QUOTE_EXPIRED_ERROR}</p>
        <p className="mt-6">
          <Link href="/devis" className="font-medium text-blue-700 underline">
            Demander un nouveau devis
          </Link>
        </p>
      </main>
    )
  }

  // La signature d’un contrat existant s’arrête au reçu, même si le lien comporte un ancien `next`.
  const afterSignRedirect = preview.existingDecennaleContract ? undefined : normalizeInternalNext(sp.next)
  return (
    <main className="mx-auto max-w-4xl px-4 py-10">
      <header className="mb-8">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 md:text-3xl">Signature électronique</h1>
        <p className="mt-2 text-sm text-slate-600">Consultez le document, signez et recevez le PDF signé.</p>
      </header>
      <SignDocumentClient
        documentId={preview.documentId}
        documentSignedUrl={`/api/sign/local-pdf/${preview.documentId}`}
        afterSignRedirect={afterSignRedirect}
        signedPdfRequiresAccount={preview.existingDecennaleContract}
        notice={signaturePageNotice(afterSignRedirect)}
      />
    </main>
  )
}
