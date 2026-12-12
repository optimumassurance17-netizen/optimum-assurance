"use client"

import { useState } from "react"
import Link from "next/link"
import { Breadcrumb } from "@/components/Breadcrumb"
import { Header } from "@/components/Header"
import { WhatsAppAssistanceLink } from "@/components/WhatsAppAssistanceLink"
import { readResponseJson } from "@/lib/read-response-json"

export default function ContactPage() {
  const [nom, setNom] = useState("")
  const [email, setEmail] = useState("")
  const [sujet, setSujet] = useState("")
  const [message, setMessage] = useState("")
  const [loading, setLoading] = useState(false)
  const [done, setDone] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    setLoading(true)
    try {
      const res = await fetch("/api/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ nom, email, sujet, message }),
      })
      const data = await readResponseJson<{ error?: string }>(res)
      if (!res.ok) throw new Error(data.error || "Erreur")
      setDone(true)
      setNom("")
      setEmail("")
      setSujet("")
      setMessage("")
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erreur lors de l'envoi")
    } finally {
      setLoading(false)
    }
  }

  return (
    <main className="min-h-screen bg-[var(--background)]">
      <Header />
      <div className="max-w-xl mx-auto px-4 sm:px-6 py-10 sm:py-14">
        <Breadcrumb items={[{ label: "Accueil", href: "/" }, { label: "Contact" }]} />
        <h1 className="text-3xl font-bold text-[#0a0a0a] mb-2">Contact et assistance Optimum Assurance</h1>
        <section aria-labelledby="contact-assistance" className="mb-8 space-y-3 rounded-2xl border border-emerald-200 bg-emerald-50 p-5 text-emerald-950">
          <h2 id="contact-assistance" className="text-lg font-semibold">Assistance client</h2>
          <p>Un problème avec votre dossier, votre signature ou votre paiement ? L’assistance répond uniquement par message WhatsApp. Merci de ne pas appeler.</p>
          <WhatsAppAssistanceLink className="inline-block rounded-xl bg-emerald-700 px-4 py-2 font-semibold text-white hover:bg-emerald-800" />
        </section>
        <h2 className="mb-2 text-lg font-semibold text-[#0a0a0a]">Autres demandes</h2>
        <p className="text-[#171717] mb-8">Pour une demande de devis, un sinistre, un partenariat ou une question générale, utilisez le formulaire ci-dessous.</p>

        {done ? (
          <div className="p-6 bg-emerald-50 border border-emerald-200 rounded-2xl">
            <p className="font-semibold text-emerald-900 mb-2">Message envoyé ✓</p>
            <p className="text-emerald-800 text-sm">
              Nous avons bien reçu votre message et vous répondrons à l&apos;adresse indiquée sous 24 h.
            </p>
            <button
              type="button"
              onClick={() => setDone(false)}
              className="mt-4 text-[#2563eb] font-medium hover:underline"
            >
              Envoyer un autre message
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-6">
            <div>
              <label htmlFor="nom" className="block text-sm font-semibold text-[#0a0a0a] mb-2">
                Nom / Raison sociale *
              </label>
              <input
                id="nom"
                type="text"
                value={nom}
                onChange={(e) => setNom(e.target.value)}
                required
                className="w-full border border-[#d4d4d4] rounded-xl px-4 py-3 bg-[#e4e4e4] focus:ring-2 focus:ring-[#2563eb]/50 focus:border-[#2563eb] outline-none"
                placeholder="Votre nom ou société"
              />
            </div>
            <div>
              <label htmlFor="email" className="block text-sm font-semibold text-[#0a0a0a] mb-2">
                Email *
              </label>
              <input
                id="email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                className="w-full border border-[#d4d4d4] rounded-xl px-4 py-3 bg-[#e4e4e4] focus:ring-2 focus:ring-[#2563eb]/50 focus:border-[#2563eb] outline-none"
                placeholder="votre@email.com"
              />
            </div>
            <div>
              <label htmlFor="sujet" className="block text-sm font-semibold text-[#0a0a0a] mb-2">
                Sujet
              </label>
              <select
                id="sujet"
                value={sujet}
                onChange={(e) => setSujet(e.target.value)}
                className="w-full border border-[#d4d4d4] rounded-xl px-4 py-3 bg-[#e4e4e4] focus:ring-2 focus:ring-[#2563eb]/50 focus:border-[#2563eb] outline-none"
              >
                <option value="">Sélectionnez un sujet</option>
                <option value="Devis décennale">Devis décennale</option>
                <option value="Avenant décennale">Avenant décennale</option>
                <option value="Renouvellement décennale">Renouvellement décennale</option>
                <option value="Devis dommage ouvrage">Devis dommage ouvrage</option>
                <option value="Sinistre">Déclaration de sinistre</option>
                <option value="Question générale">Question générale</option>
                <option value="Partenariat">Partenariat</option>
              </select>
            </div>
            <div>
              <label htmlFor="message" className="block text-sm font-semibold text-[#0a0a0a] mb-2">
                Message *
              </label>
              <textarea
                id="message"
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                required
                rows={5}
                className="w-full border border-[#d4d4d4] rounded-xl px-4 py-3 bg-[#e4e4e4] focus:ring-2 focus:ring-[#2563eb]/50 focus:border-[#2563eb] outline-none resize-none"
                placeholder="Décrivez votre demande..."
              />
            </div>
            {error && (
              <p className="text-red-600 text-sm font-medium">{error}</p>
            )}
            <button
              type="submit"
              disabled={loading}
              className="w-full bg-[#2563eb] text-white py-4 rounded-2xl hover:bg-[#1d4ed8] font-semibold disabled:opacity-50 disabled:cursor-not-allowed transition-all"
            >
              {loading ? "Envoi en cours..." : "Envoyer"}
            </button>
          </form>
        )}

        <p className="text-center text-sm text-[#171717] mt-8">
          <Link href="/" className="text-[#2563eb] font-medium hover:underline">
            Retour à l&apos;accueil
          </Link>
        </p>
      </div>
    </main>
  )
}
