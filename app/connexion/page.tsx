"use client"

import { useState, Suspense } from "react"
import { signIn, signOut, useSession } from "next-auth/react"
import { useSearchParams } from "next/navigation"
import Link from "next/link"
import { Header } from "@/components/Header"

function normalizeCallbackUrl(raw: string | null, fallback: string): string {
  if (!raw) return fallback
  if (typeof window === "undefined") return fallback
  try {
    const parsed = new URL(raw, window.location.origin)
    if (parsed.origin === window.location.origin && !parsed.pathname.startsWith("//")) {
      return `${parsed.pathname}${parsed.search}${parsed.hash}` || fallback
    }
  } catch {
    // ignore invalid callback urls
  }
  return fallback
}

function ConnexionForm() {
  const searchParams = useSearchParams()
  const safeSearchParams = searchParams ?? new URLSearchParams()
  const from = safeSearchParams.get("from")
  const { status } = useSession()
  const signedContract = from === "contrat-signe"
  const rawCallbackUrl = safeSearchParams.get("callbackUrl")
  const fallbackCallbackUrl = from === "signature" ? "/signature" : "/espace-client"
  const callbackUrl = normalizeCallbackUrl(rawCallbackUrl, fallbackCallbackUrl)
  const intro = signedContract
    ? "Pour télécharger le contrat signé, connectez-vous avec le compte client titulaire du contrat."
    : from === "signature"
      ? "Connectez-vous pour accéder à la signature de votre contrat."
      : "Accédez à votre espace client."

  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [signedContractConnected, setSignedContractConnected] = useState(false)

  const changeAccount = async () => {
    setError(null)
    setLoading(true)
    try {
      await signOut({ redirect: false })
    } catch {
      setError("Impossible de déconnecter le compte actuel. Réessayez.")
    } finally {
      setLoading(false)
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    setLoading(true)

    try {
      const result = await signIn("credentials", {
        email,
        password,
        redirect: false,
        callbackUrl,
      })

      if (result?.error) {
        setError("Email ou mot de passe incorrect")
        setLoading(false)
        return
      }

      const nextUrl = normalizeCallbackUrl(result?.url ?? callbackUrl, callbackUrl)
      if (signedContract) setSignedContractConnected(true)
      window.location.assign(nextUrl)
      return
    } catch {
      setError("Erreur de connexion")
    } finally {
      setLoading(false)
    }
  }

  return (
    <main className="min-h-screen bg-slate-50">
      <Header />

      <div className="max-w-md mx-auto px-6 py-12">
        <h1 className="text-3xl font-semibold mb-2 text-black">
          Connexion
        </h1>
        <p className="text-[#171717] mb-8">{intro}</p>

        {signedContractConnected ? (
          <a href={callbackUrl} className="font-medium text-blue-700 underline">Accéder au contrat signé</a>
        ) : signedContract && status === "loading" ? (
          <p role="status">Vérification de la session…</p>
        ) : signedContract && status === "authenticated" ? (
          <div className="space-y-4">
            <p>Un compte est déjà connecté. Déconnectez-le pour utiliser le compte titulaire du contrat.</p>
            <button type="button" onClick={changeAccount} disabled={loading}
              className="w-full rounded-xl bg-[#2563eb] py-4 font-medium text-white hover:bg-[#1d4ed8] disabled:bg-slate-300">
              Se déconnecter et changer de compte
            </button>
            {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
          </div>
        ) : (
        <form onSubmit={handleSubmit} className="space-y-6">
          <div>
            <label htmlFor="connexion-email" className="block mb-2 font-medium text-black">
              Email
            </label>
            <input
              id="connexion-email"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              className="w-full border border-[#d4d4d4] rounded-xl px-4 py-3 focus:ring-2 focus:ring-[#2563eb] focus:border-[#2563eb] outline-none bg-[#e4e4e4]"
            />
          </div>

          <div>
            <div className="flex justify-between items-center mb-2">
              <label htmlFor="connexion-password" className="block font-medium text-black">
                Mot de passe
              </label>
              <Link href="/mot-de-passe-oublie" className="text-sm text-[#2563eb] hover:underline">
                Mot de passe oublié ?
              </Link>
            </div>
            <input
              id="connexion-password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              className="w-full border border-[#d4d4d4] rounded-xl px-4 py-3 focus:ring-2 focus:ring-[#2563eb] focus:border-[#2563eb] outline-none bg-[#e4e4e4]"
            />
          </div>

          {error && (
            <div className="p-4 bg-red-50 border border-red-200 rounded-xl text-red-700 text-sm">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full bg-[#2563eb] text-white py-4 rounded-xl hover:bg-[#1d4ed8] transition font-medium disabled:bg-slate-300 disabled:cursor-not-allowed"
          >
            {loading ? "Connexion..." : "Se connecter"}
          </button>
        </form>
        )}

        <p className="text-center text-sm text-[#171717] mt-6">
          <Link href="/" className="text-[#2563eb] hover:underline">
            Retour à l&apos;accueil
          </Link>
        </p>
      </div>
    </main>
  )
}

export default function ConnexionPage() {
  return (
    <Suspense fallback={
      <main className="min-h-screen bg-slate-50 flex items-center justify-center">
        <p className="text-[#171717]">Chargement...</p>
      </main>
    }>
      <ConnexionForm />
    </Suspense>
  )
}
