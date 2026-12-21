import { classifyDoQuoteChannel, readDoQuoteJourney, type DoQuoteJourney, type DoQuoteStep } from "./do-quote-funnel"

export const COOKIE_PREFERENCES_KEY = "optimum-cookies-consent"
export const COOKIE_PREFERENCES_HASH = "#choix-confidentialite"
export const COOKIE_PREFERENCES_CHANGED = "optimum:cookies:changed"
const SOURCE_KEY = "optimum-do-source"
const JOURNEY_KEY = "optimum-do-journey"
const JOURNEY_MAX_AGE = 24 * 60 * 60 * 1000

export function doMeasurementAccepted(raw: string | null): boolean {
  try {
    const preference = JSON.parse(raw ?? "null")
    return preference?.accepted === true && preference?.doMeasurement === true
  } catch {
    return false
  }
}

export function rememberDoQuoteChannel() {
  try {
    if (!doMeasurementAccepted(localStorage.getItem(COOKIE_PREFERENCES_KEY))) return
    const channel = classifyDoQuoteChannel(new URL(location.href), document.referrer)
    const previous = sessionStorage.getItem(SOURCE_KEY)
    // Un clic interne ne réinterprète pas le premier canal observé de l’onglet.
    if (!previous || channel === "google_ads") {
      sessionStorage.setItem(SOURCE_KEY, channel)
    }
  } catch {
    // La mesure n’affecte jamais le devis.
  }
}

export function getDoQuoteJourney(): DoQuoteJourney | null {
  try {
    if (!doMeasurementAccepted(localStorage.getItem(COOKIE_PREFERENCES_KEY))) return null
    rememberDoQuoteChannel()
    const saved = JSON.parse(sessionStorage.getItem(JOURNEY_KEY) ?? "null")
    const previous = readDoQuoteJourney(saved)
    if (previous && typeof saved.expires === "number" && saved.expires > Date.now()) return previous
    const journey = readDoQuoteJourney({ id: crypto.randomUUID(), channel: sessionStorage.getItem(SOURCE_KEY) })
    if (!journey) return null
    sessionStorage.setItem(JOURNEY_KEY, JSON.stringify({ ...journey, expires: Date.now() + JOURNEY_MAX_AGE }))
    return journey
  } catch {
    return null
  }
}

export function finishDoQuoteJourney() {
  try {
    sessionStorage.removeItem(JOURNEY_KEY)
  } catch {
    // Aucun impact sur l’enregistrement.
  }
}

export function clearDoQuoteMeasurement() {
  finishDoQuoteJourney()
  try {
    sessionStorage.removeItem(SOURCE_KEY)
  } catch {
    // Stockage indisponible.
  }
}

export async function trackDoQuoteStep(journey: DoQuoteJourney, step: DoQuoteStep) {
  try {
    const response = await fetch("/api/conversion/track", {
      method: "POST",
      credentials: "omit",
      referrerPolicy: "no-referrer",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ event: "do_quote_step", journey, step }),
      keepalive: true,
    })
    return response.ok
  } catch {
    return false
  }
}
