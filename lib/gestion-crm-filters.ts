import { companySiren } from "@/lib/decennale-company-rules"

export const CRM_PRODUCTS = {
  decennale: "Assurance décennale",
  do: "Dommages-ouvrage",
  rc_pro: "RC professionnelle",
  rc_fabriquant: "RC fabricant",
  trc: "Tous risques chantier",
  gfa: "Garantie financière d’achèvement",
  assurance_titre: "Assurance titre",
  autres: "Autres demandes",
} as const

export const CRM_VIEWS = {
  tous: "Tous les dossiers",
  demandes: "Demandes",
  nouvelles: "Nouvelles demandes",
  etude: "En cours d’étude",
  incomplets: "Questionnaire chantier manquant",
  abandonnes: "Brouillons à reprendre",
  devis: "Devis enregistrés",
  expires: "Devis expirés",
  refuses: "Dossiers refusés",
  a_relancer: "Devis sans signature à relancer",
  signatures: "Signatures en attente",
  signes: "Signature enregistrée",
  futur: "En attente de prise d’effet",
  actifs: "Contrats actifs",
  suspendus: "Contrats suspendus",
  resilies: "Contrats résiliés",
  echeance: "Échéance dans les 30 jours",
  paiements: "Paiements en attente (registre interne)",
  echecs: "Paiements échoués (registre interne)",
  archives: "Dossiers archivés ou remplacés",
  aujourd_hui: "À traiter aujourd’hui",
} as const

export type CrmProduct = keyof typeof CRM_PRODUCTS
export type CrmView = keyof typeof CRM_VIEWS
export const CRM_SORTS = {
  priorite: "Priorité et rappel",
  recent: "Dernière activité connue",
  creation: "Date de création",
  echeance: "Échéance la plus proche",
  montant: "Montant décroissant",
} as const

function isKey<T extends object>(value: string, object: T): value is Extract<keyof T, string> {
  return Object.hasOwn(object, value)
}

export function isCrmProduct(value: string): value is CrmProduct {
  return isKey(value, CRM_PRODUCTS)
}

export function crmIsoDate(raw: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return ""
  const date = new Date(raw)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === raw ? raw : ""
}

export const CRM_PRIORITIES = { urgente: "Urgente", haute: "Haute", normale: "Normale", faible: "Faible" } as const
export function isCrmPriority(value: string): value is keyof typeof CRM_PRIORITIES {
  return isKey(value, CRM_PRIORITIES)
}

export const CRM_FOLLOWUP_SOURCES = [
  "contrat", "chantier", "document", "brouillon", "invitation", "demande-decennale",
  "demande-etude", "demande-rc_fabriquant", "demande-assurance_titre",
] as const
export type CrmFollowupSource = (typeof CRM_FOLLOWUP_SOURCES)[number]

export function isCrmFollowupSource(value: string): value is CrmFollowupSource {
  return CRM_FOLLOWUP_SOURCES.some((source) => source === value)
}

function amount(raw: string): number | undefined {
  if (!/^\d{1,9}([.,]\d{1,2})?$/.test(raw)) return undefined
  return Number(raw.replace(",", "."))
}

export function readCrmFilters(params: Pick<URLSearchParams, "get">, product: CrmProduct) {
  const value = (key: string) => (params.get(key) || "").trim()
  const view = value("vue")
  const sort = value("tri")
  const page = value("page")
  const priority = value("priorite")
  const min = amount(value("min"))
  const max = amount(value("max"))
  return {
    view: isKey(view, CRM_VIEWS) ? view : "tous" as const,
    sort: isKey(sort, CRM_SORTS) ? sort : "recent" as const,
    q: value("q").slice(0, 120),
    siren: product === "decennale" ? companySiren(value("siren")) || "" : "",
    since: crmIsoDate(value("du")),
    until: crmIsoDate(value("au")),
    priority: isCrmPriority(priority) ? priority : "",
    manager: value("gestionnaire").slice(0, 254).toLowerCase(),
    min,
    max,
    page: /^\d{1,4}$/.test(page) ? Math.min(1000, Math.max(1, Number(page))) : 1,
  }
}

export type CrmFilters = ReturnType<typeof readCrmFilters>
export const CRM_PAGE_SIZE = 25
export const CRM_EXPORT_MAX = 2000

export function crmCsvCell(value: string | number | null): string {
  const text = value == null ? "" : String(value)
  // Les informations de contact et libellés ne doivent pas devenir des formules tableur.
  const safe = typeof value === "string" && /^[\s\u0000-\u001f]*[=+\-@]/.test(value) ? `'${text}` : text
  return `"${safe.replaceAll('"', '""')}"`
}
