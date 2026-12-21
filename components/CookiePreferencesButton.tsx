"use client"

import { COOKIE_PREFERENCES_OPEN } from "@/lib/do-quote-funnel-browser"

export function CookiePreferencesButton() {
  return (
    <button
      type="button"
      className="font-medium text-[#2563eb] underline"
      onClick={() => window.dispatchEvent(new Event(COOKIE_PREFERENCES_OPEN))}
    >
      Modifier mes choix de confidentialité
    </button>
  )
}
