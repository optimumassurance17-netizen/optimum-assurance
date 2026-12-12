"use client"

import { useState, useRef, useEffect } from "react"
import Link from "next/link"
import { usePathname } from "next/navigation"

import { readResponseJson } from "@/lib/read-response-json"
import { WhatsAppAssistanceLink } from "@/components/WhatsAppAssistanceLink"
import {
  ASSISTANT_LINKS, assistantProductForPath, isAssistantLink, isAssistantProduct,
  type AssistantProduct, type AssistantReply,
} from "@/lib/assistant-public"

/** Même logique que StickyMobileCta : barre Devis décennale / Devis DO en bas (mobile). */
const STICKY_DEVIS_PREFIXES = ["/gestion", "/admin", "/v/"]
const SUGGESTIONS = {
  general: ["Quelle différence entre la décennale et la dommage ouvrage ?", "Comment obtenir mon attestation ?", "Comment déclarer un sinistre ?"],
  decennale: ["Comment faire un devis décennale ?", "Comment fonctionne le prélèvement SEPA ?", "Comment signer le contrat ?"],
  do: ["Comment faire un devis dommage ouvrage ?", "Comment se passe le paiement ?", "Comment reprendre mon devis ?"],
}
type Message = {
  role: "user" | "assistant"
  content: string
  source?: AssistantReply["source"]
  links?: AssistantReply["links"]
}

export default function Chatbot() {
  const pathname = usePathname() || ""
  const stickyDevisBarVisible =
    !STICKY_DEVIS_PREFIXES.some((p) => pathname.startsWith(p)) && !pathname.startsWith("/api")

  const [open, setOpen] = useState(false)
  const launcherRef = useRef<HTMLButtonElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const inFlight = useRef(false)
  const [context, setContext] = useState<{ path: string; product: AssistantProduct | null } | null>(null)
  const product = context?.path === pathname ? context.product : assistantProductForPath(pathname)
  const close = () => {
    setOpen(false)
    launcherRef.current?.focus()
  }

  useEffect(() => {
    const handler = () => setOpen(true)
    window.addEventListener("open-chatbot", handler)
    return () => window.removeEventListener("open-chatbot", handler)
  }, [])
  useEffect(() => {
    if (open) inputRef.current?.focus({ preventScroll: true })
  }, [open])

  const [messages, setMessages] = useState<Message[]>([
    {
      role: "assistant",
      content: "Bonjour ! Je peux vous guider dans vos devis, la signature, les paiements et les documents. Je n’ai pas accès à votre dossier.",
    },
  ])
  const [input, setInput] = useState("")
  const [loading, setLoading] = useState(false)
  const scrollRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const id = requestAnimationFrame(() => {
      const el = scrollRef.current
      if (el) el.scrollTo(0, el.scrollHeight)
    })
    return () => cancelAnimationFrame(id)
  }, [messages, loading, open])

  const sendMessage = async (text: string) => {
    const trimmed = text.trim().slice(0, 500)
    if (!trimmed || inFlight.current) return

    inFlight.current = true
    setInput("")
    setMessages((m) => [...m, { role: "user", content: trimmed }])
    setLoading(true)

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: trimmed, product }),
        signal: AbortSignal.timeout(12000),
      })
      if (res.status === 429) {
        setMessages((m) => [...m, { role: "assistant", content: "Trop de demandes. Réessayez dans un instant ou écrivez à l’assistance sur WhatsApp." }])
        setInput((value) => value || trimmed)
        return
      }
      if (!res.ok) throw new Error("Chat indisponible")
      const data = await readResponseJson<Partial<AssistantReply>>(res)
      if (typeof data.reply !== "string" || !data.reply) throw new Error("Réponse manquante")
      const reply = data.reply
      const links = Array.isArray(data.links) ? data.links.filter(isAssistantLink) : []
      const source = data.source === "ia" || data.source === "guide" ? data.source : undefined
      if (data.product === null || isAssistantProduct(data.product)) {
        setContext({ path: pathname, product: data.product })
      }
      setMessages((m) => [...m, { role: "assistant", content: reply, links, source }])
    } catch {
      setMessages((m) => [
        ...m,
        {
          role: "assistant",
          content: "Une erreur est survenue. Écrivez à l’assistance sur WhatsApp, sans appeler.",
        },
      ])
      setInput((value) => value || trimmed)
    } finally {
      inFlight.current = false
      setLoading(false)
    }
  }

  const send = () => sendMessage(input)

  return (
    <>
      <button
        ref={launcherRef}
        type="button"
        onClick={() => setOpen((o) => !o)}
        className={
          stickyDevisBarVisible
            ? "print:hidden fixed z-[110] flex items-center gap-2 bg-[#2563eb] text-white px-4 py-3 rounded-full shadow-lg hover:bg-[#1d4ed8] transition-all hover:scale-105 bottom-[max(9.25rem,calc(env(safe-area-inset-bottom)+7.75rem))] md:bottom-[max(1.5rem,env(safe-area-inset-bottom))] right-[max(1.5rem,env(safe-area-inset-right))]"
            : "print:hidden fixed z-[110] flex items-center gap-2 bg-[#2563eb] text-white px-4 py-3 rounded-full shadow-lg hover:bg-[#1d4ed8] transition-all hover:scale-105 bottom-[max(1.5rem,env(safe-area-inset-bottom))] right-[max(1.5rem,env(safe-area-inset-right))]"
        }
        aria-label={open ? "Fermer le chat" : "Ouvrir l'assistant"}
        aria-expanded={open}
        aria-haspopup="dialog"
      >
        <svg
          className="w-6 h-6"
          fill="none"
          stroke="currentColor"
          viewBox="0 0 24 24"
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={2}
            d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z"
          />
        </svg>
        <span className="font-semibold text-sm hidden sm:inline">Assistant</span>
      </button>

      {open && (
        <div
          className={
            stickyDevisBarVisible
              ? "print:hidden fixed z-[110] w-[calc(100vw-2rem)] max-w-[calc(100vw-2rem)] sm:w-96 sm:max-w-none max-h-[calc(100dvh-max(14.5rem,env(safe-area-inset-bottom)+12.25rem))] md:max-h-[min(70dvh,100dvh-8rem)] flex flex-col bg-white rounded-2xl shadow-2xl border border-[#e5e5e5] overflow-hidden max-md:bottom-[max(13.5rem,calc(env(safe-area-inset-bottom)+11.25rem))] md:bottom-24 right-[max(1rem,env(safe-area-inset-right))] sm:right-6"
              : "print:hidden fixed z-[110] w-[calc(100vw-2rem)] max-w-[calc(100vw-2rem)] sm:w-96 sm:max-w-none max-h-[min(70vh,100dvh-8rem)] flex flex-col bg-white rounded-2xl shadow-2xl border border-[#e5e5e5] overflow-hidden bottom-[max(6.5rem,calc(env(safe-area-inset-bottom)+5.5rem))] right-[max(1rem,env(safe-area-inset-right))] sm:bottom-24 sm:right-6"
          }
          role="dialog"
          aria-label="Chat assistant Optimum Assurance"
          onKeyDown={(e) => {
            if (e.key === "Escape") close()
          }}
        >
          <div className="flex items-center justify-between px-4 py-3 bg-[#2563eb] text-white">
            <span className="font-semibold">Assistant Optimum</span>
            <button
              type="button"
              onClick={close}
              className="p-1 hover:bg-white/20 rounded-lg transition-colors"
              aria-label="Fermer"
            >
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>

          <div
            ref={scrollRef}
            role="log"
            aria-label="Conversation"
            className="flex-1 overflow-y-auto p-4 space-y-4 min-h-0 max-h-[400px]"
          >
            {messages.map((msg, i) => (
              <div
                key={i}
                className={`flex ${msg.role === "user" ? "justify-end" : "justify-start"}`}
              >
                <div
                  className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-sm ${
                    msg.role === "user"
                      ? "bg-[#2563eb] text-white rounded-br-md"
                      : "bg-[#f5f5f5] text-[#0a0a0a] rounded-bl-md"
                  }`}
                >
                  {msg.source && (
                    <p className="text-xs font-medium text-slate-600 mb-1">
                      {msg.source === "ia" ? "Orientation par l’IA" : "Guide Optimum"}
                    </p>
                  )}
                  <p className="whitespace-pre-wrap break-words">{msg.content}</p>
                  {!!msg.links?.length && (
                    <div className="mt-2 flex flex-wrap gap-2">
                      {msg.links.map((id) => (
                        <Link key={id} href={ASSISTANT_LINKS[id].href} className="text-[#2563eb] font-medium hover:underline">
                          {ASSISTANT_LINKS[id].label} →
                        </Link>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ))}
            {messages.length === 1 && !loading && (
              <div className="flex flex-wrap gap-2">
                {SUGGESTIONS[product ?? "general"].map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => sendMessage(s)}
                    className="text-xs px-3 py-2 rounded-xl bg-[#eff6ff] border border-[#2563eb]/30 text-[#2563eb] hover:bg-[#2563eb] hover:text-white transition-all"
                  >
                    {s}
                  </button>
                ))}
              </div>
            )}
            {loading && (
              <div className="flex justify-start">
                <div className="bg-[#f5f5f5] rounded-2xl rounded-bl-md px-4 py-2.5">
                  <span className="sr-only">L’assistant prépare sa réponse.</span>
                  <span className="inline-flex gap-1" aria-hidden="true">
                    <span className="w-2 h-2 bg-[#2563eb] rounded-full animate-bounce" style={{ animationDelay: "0ms" }} />
                    <span className="w-2 h-2 bg-[#2563eb] rounded-full animate-bounce" style={{ animationDelay: "150ms" }} />
                    <span className="w-2 h-2 bg-[#2563eb] rounded-full animate-bounce" style={{ animationDelay: "300ms" }} />
                  </span>
                </div>
              </div>
            )}
          </div>

          <div className="p-3 border-t border-[#e5e5e5]">
            <div className="flex gap-2">
              <input
                ref={inputRef}
                type="text"
                aria-label="Votre question"
                aria-describedby="assistant-privacy"
                maxLength={500}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && send()}
                placeholder="Posez votre question..."
                className="flex-1 min-w-0 border border-[#d4d4d4] rounded-xl px-4 py-2.5 text-sm bg-[#e4e4e4] text-[#0a0a0a] placeholder:text-[#404040] focus:ring-2 focus:ring-[#2563eb]/50 focus:border-[#2563eb] outline-none"
              />
              <button
                type="button"
                onClick={send}
                disabled={loading || !input.trim()}
                className="bg-[#2563eb] text-white px-4 py-2.5 rounded-xl font-semibold text-sm disabled:opacity-50 disabled:cursor-not-allowed hover:bg-[#1d4ed8] transition-all"
              >
                Envoyer
              </button>
            </div>
            <p id="assistant-privacy" className="text-xs text-slate-600 mt-2">
              Une question générale peut être transmise à OpenAI. Ne saisissez aucune donnée personnelle ou bancaire.
            </p>
            <p className="text-xs text-[#171717] mt-2 text-center">
              <WhatsAppAssistanceLink className="font-semibold text-[#2563eb] hover:underline" />
            </p>
          </div>
        </div>
      )}
    </>
  )
}
