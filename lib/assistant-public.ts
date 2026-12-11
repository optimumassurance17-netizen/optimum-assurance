export const ASSISTANT_LINKS = {
  decennale: { href: "/devis", label: "Devis décennale" },
  do: { href: "/devis-dommage-ouvrage", label: "Devis dommage ouvrage" },
  client: { href: "/espace-client", label: "Ouvrir mon espace client" },
  connexion: { href: "/mot-de-passe-oublie", label: "Réinitialiser mon mot de passe" },
  titre: { href: "/assurance-titre", label: "Assurance titre" },
  fabricant: { href: "/devis-rc-fabriquant", label: "Devis RC fabricant" },
  faq: { href: "/faq", label: "Consulter la FAQ" },
} as const

export type AssistantLink = keyof typeof ASSISTANT_LINKS
export type AssistantProduct = "decennale" | "do"
export type AssistantReply = {
  reply: string
  source: "ia" | "guide"
  links: AssistantLink[]
  product: AssistantProduct | null
}

export function isAssistantLink(value: unknown): value is AssistantLink {
  return typeof value === "string" && Object.hasOwn(ASSISTANT_LINKS, value)
}

export function isAssistantProduct(value: unknown): value is AssistantProduct {
  return value === "decennale" || value === "do"
}

export function assistantProductForPath(path: string): AssistantProduct | null {
  if (/^\/(?:devis-dommage-ouvrage|dommage-ouvrage|souscription-dommage-ouvrage|espace-client\/questionnaire-do-etude)(?:\/|$)/.test(path)) return "do"
  if (/^\/(?:devis|assurance-decennale|souscription|mandat-sepa)(?:\/|$)/.test(path)) return "decennale"
  return null
}
