"use client"

import { useState, useEffect } from "react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import {
  clearDoQuoteMeasurement,
  COOKIE_PREFERENCES_CHANGED,
  COOKIE_PREFERENCES_KEY,
  COOKIE_PREFERENCES_HASH,
  rememberDoQuoteChannel,
} from "@/lib/do-quote-funnel-browser"

const HIDDEN_PREFIXES = ["/gestion", "/admin", "/espace-client", "/dashboard"]

export function CookieBanner() {
  const pathname = usePathname() || ""
  const hidden = HIDDEN_PREFIXES.some((prefix) => pathname.startsWith(prefix))
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    if (hidden || typeof window === "undefined") return
    const show = () => setVisible(true)
    const showPreferences = () => {
      if (window.location.hash === COOKIE_PREFERENCES_HASH) show()
    }
    window.addEventListener("hashchange", showPreferences)
    rememberDoQuoteChannel()
    // Delay banner rendering slightly to avoid impacting first paint/LCP.
    const timer = window.setTimeout(() => {
      if (window.location.hash === COOKIE_PREFERENCES_HASH) {
        show()
        return
      }
      try {
        const raw = localStorage.getItem(COOKIE_PREFERENCES_KEY)
        const old = JSON.parse(raw ?? "null")
        if (!raw || (pathname === "/devis-dommage-ouvrage" && old?.accepted === true && old.doMeasurement === undefined)) show()
      } catch {
        // Le formulaire reste utilisable sans stockage.
      }
    }, window.location.hash === COOKIE_PREFERENCES_HASH ? 0 : 1200)
    return () => {
      window.removeEventListener("hashchange", showPreferences)
      window.clearTimeout(timer)
    }
  }, [hidden, pathname])

  const choose = (accepted: boolean) => {
    try {
      localStorage.setItem(COOKIE_PREFERENCES_KEY, JSON.stringify({ accepted, doMeasurement: accepted, date: new Date().toISOString() }))
      if (accepted) rememberDoQuoteChannel()
    } catch {
      // Aucun suivi sans préférence lisible.
    }
    if (!accepted) clearDoQuoteMeasurement()
    window.dispatchEvent(new Event(COOKIE_PREFERENCES_CHANGED))
    if (window.location.hash === COOKIE_PREFERENCES_HASH) {
      window.history.replaceState(window.history.state, "", `${window.location.pathname}${window.location.search}`)
    }
    setVisible(false)
  }

  if (hidden || !visible) return null

  return (
    <div
      className="print:hidden fixed bottom-0 left-0 right-0 z-[115] bg-white border-t border-[#e5e5e5] shadow-[0_-4px_20px_rgba(0,0,0,0.08)] px-4 pt-4 md:px-6 md:pt-6 pb-[max(1rem,env(safe-area-inset-bottom))] md:pb-[max(1.5rem,env(safe-area-inset-bottom))]"
      role="dialog"
      aria-labelledby="cookie-title"
      aria-describedby="cookie-desc"
    >
      <div className="max-w-4xl mx-auto flex flex-col md:flex-row md:items-center gap-4">
        <div className="flex-1">
          <h2 id="cookie-title" className="font-semibold text-[#0a0a0a] mb-1">
            Cookies et confidentialité
          </h2>
          <p id="cookie-desc" className="max-w-xl text-xs leading-snug text-[#171717]">
            Les cookies de session sont nécessaires. Avec votre accord, nous mesurons la progression dans le devis
            dommages-ouvrage et distinguons les sources de trafic, sans transmettre vos réponses ni utiliser de cookie publicitaire.{" "}
            <Link href="/confidentialite" className="text-[#2563eb] font-medium hover:underline">
              En savoir plus
            </Link>
          </p>
        </div>
        <div className="flex flex-wrap gap-3 shrink-0">
          <button
            type="button"
            onClick={() => choose(false)}
            className="px-5 py-2.5 border-2 border-[#d4d4d4] rounded-xl font-medium text-[#171717] hover:bg-[#f5f5f5] transition-colors"
          >
            Refuser
          </button>
          <button
            type="button"
            onClick={() => choose(true)}
            className="px-5 py-2.5 bg-[#2563eb] text-white rounded-xl font-medium hover:bg-[#1d4ed8] transition-colors"
          >
            Accepter
          </button>
        </div>
      </div>
    </div>
  )
}
