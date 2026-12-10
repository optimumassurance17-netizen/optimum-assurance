const incidentAdvice = {
  page: "Cette page n’a pas pu s’afficher. Réessayez ou contactez-nous si le problème persiste.",
  "explication-devis": "L’explication IA est momentanément indisponible. Vous pouvez continuer avec l’aide du formulaire.",
  "envoi-devis-do": "Nous ne pouvons pas confirmer la réception de votre demande. Gardez cette page ouverte et vérifiez vos e-mails. Sans confirmation, contactez-nous avant de renvoyer la demande.",
  "estimation-do": "Votre demande est enregistrée, mais l’envoi de l’estimation par e-mail n’a pas pu être confirmé. Inutile de renvoyer la demande.",
  "email-devis-decennale": "Nous ne pouvons pas confirmer l’envoi du lien. Vérifiez vos e-mails, y compris les indésirables. Vous pouvez continuer votre souscription depuis cette page.",
  "reprise-devis-decennale": "Le navigateur n’a pas pu conserver le devis pour l’étape suivante. Gardez cette page ouverte, autorisez le stockage du site dans votre navigateur, puis réessayez.",
  signature: "L’ouverture de la signature n’a pas pu être confirmée. Vérifiez d’abord dans votre espace client si une demande est déjà disponible.",
  "signature-document": "Nous ne pouvons pas confirmer l’enregistrement de votre signature. Vérifiez si le document est déjà signé dans votre espace client ou contactez un conseiller avant de recommencer.",
  paiement: "L’ouverture du paiement n’a pas pu être confirmée. Vérifiez son état dans l’espace client avant toute nouvelle tentative. Si vous avez déjà payé, ne payez pas une seconde fois.",
  "verification-paiement": "Nous ne pouvons pas vérifier l’état de votre paiement pour le moment. Cela ne signifie pas qu’il a échoué. Vérifiez son état dans votre espace client et ne payez pas une seconde fois.",
  "mandat-sepa": "Le navigateur n’a pas pu enregistrer le mandat. Autorisez le stockage pour ce site et réessayez depuis cette page.",
} as const

export type IncidentKind = keyof typeof incidentAdvice
export type ClientIncident = { kind: IncidentKind; reference: string }

export function isIncidentKind(value: unknown): value is IncidentKind {
  return typeof value === "string" && Object.hasOwn(incidentAdvice, value)
}

export function isIncidentReference(value: unknown): value is string {
  return typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value)
}

export function incidentMessage(kind: IncidentKind) {
  return incidentAdvice[kind]
}

export function pageIncidentKind(pathname: string): IncidentKind {
  if (pathname === "/sign" || pathname.startsWith("/sign/") || pathname.startsWith("/signature/")) return "signature-document"
  if (pathname === "/signature") return "signature"
  if (pathname === "/paiement" || pathname.startsWith("/paiement/")) return "paiement"
  if (pathname === "/confirmation") return "verification-paiement"
  return "page"
}

export function reportClientIncident(kind: IncidentKind, status?: number): ClientIncident {
  const reference = globalThis.crypto?.randomUUID?.() ?? ""
  if (reference) {
    void fetch("/api/incidents-client", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind, reference, status }),
      credentials: "omit",
      referrerPolicy: "no-referrer",
      keepalive: true,
    }).catch(() => {
      // L’aide reste disponible même si la remontée technique ne peut pas partir.
    })
  }
  return { kind, reference }
}
