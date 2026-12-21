export const DO_QUOTE_CHANNELS = ["google_ads", "organic", "other"] as const
export type DoQuoteChannel = (typeof DO_QUOTE_CHANNELS)[number]

export const DO_QUOTE_STEPS = [1, 2, 3, 4, 5] as const
export type DoQuoteStep = (typeof DO_QUOTE_STEPS)[number]

export type DoQuoteJourney = { id: string; channel: DoQuoteChannel }

export type DoQuoteFunnelReport = {
  received: number
  channels: Record<DoQuoteChannel, { steps: [number, number, number, number, number]; converted: number }>
}

export function readDoQuoteJourney(value: unknown): DoQuoteJourney | null {
  if (!value || typeof value !== "object") return null
  const { id, channel } = value as Partial<DoQuoteJourney>
  if (
    typeof id !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id) ||
    !channel || !DO_QUOTE_CHANNELS.includes(channel)
  ) return null
  return { id, channel }
}

export function isDoQuoteStep(value: unknown): value is DoQuoteStep {
  return DO_QUOTE_STEPS.some((step) => value === step)
}

const GOOGLE_SEARCH_HOST = /^(?:www\.)?google\.(?:com|fr|be|ch|ca|de|es|it|nl|lu|co\.uk|com\.[a-z]{2})$/
const OTHER_SEARCH_HOST = /^(?:(?:www\.)?(?:bing\.com|duckduckgo\.com|qwant\.com|ecosia\.org)|(?:[a-z]{2}\.)?search\.yahoo\.com)$/

export function classifyDoQuoteChannel(url: URL, referrer: string): DoQuoteChannel {
  const source = url.searchParams.get("utm_source")?.trim().toLowerCase()
  const medium = url.searchParams.get("utm_medium")?.trim().toLowerCase() ?? ""
  const paid = /^(cpc|ppc|sem|paid|paid[_ -]?search|paid[_ -]?social|display|cpm)$/.test(medium)
  if (["gclid", "gbraid", "wbraid"].some((key) => url.searchParams.get(key)?.trim()) ||
    (source === "google" && paid)) return "google_ads"
  if (paid || url.searchParams.get("msclkid")) return "other"
  if (medium === "organic") return "organic"
  try {
    const host = new URL(referrer).hostname
    // L’UTM « seo » est aussi utilisée par les liens internes : elle ne prouve pas une visite Google.
    if (GOOGLE_SEARCH_HOST.test(host) || OTHER_SEARCH_HOST.test(host)) return "organic"
  } catch {
    // Une arrivée directe ou masquée ne peut pas être attribuée.
  }
  return "other"
}
