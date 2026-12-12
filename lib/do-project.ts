import { TYPES_OUVRAGE, type DevisDommageOuvrageData } from "@/lib/dommage-ouvrage-types"

export const NEW_DO_PROJECT_HREF = "/devis-dommage-ouvrage?from=espace-client&nouveau=1"

export function doProjectHref(path: string, projectId: string): string {
  return `${path}?projet=${encodeURIComponent(projectId)}`
}

export function doProjectContact(profile: Record<string, unknown>): Partial<DevisDommageOuvrageData> {
  const keys = ["email", "raisonSociale", "siret", "adresse", "codePostal", "ville", "telephone"] as const
  const contact: Partial<DevisDommageOuvrageData> = {}
  for (const key of keys) {
    const value = profile[key]
    if (typeof value === "string" && value.trim()) contact[key] = value.trim()
  }
  return contact
}

export function parseDoProjectJson<T>(raw: string | null | undefined): Partial<T> | null {
  try {
    const data: unknown = JSON.parse(raw ?? "")
    return data && typeof data === "object" && !Array.isArray(data) ? data as Partial<T> : null
  } catch {
    return null
  }
}

export function describeDoProject(data: Partial<DevisDommageOuvrageData>) {
  const clean = (value: unknown) => typeof value === "string" ? value.trim() : ""
  const nature = TYPES_OUVRAGE.find(({ value }) => value === data.typeOuvrage)?.label
  const ville = clean(data.villeConstruction)
  const permis = clean(data.permisConstruireNumero)
  return {
    title: [permis ? `Permis ${permis}` : nature ?? "Chantier dommage ouvrage", ville].filter(Boolean).join(" — "),
    address: [clean(data.adresseConstruction), clean(data.codePostalConstruction), ville].filter(Boolean).join(", "),
    nature,
  }
}

export function isDoSubmissionKey(key: unknown): key is string {
  return typeof key === "string" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(key)
}

export function isUniqueDoProjectConflict(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "P2002"
}

export type DoProjectListItem = {
  id: string
  title: string
  address: string
  contractId: string | null
  estimationNumber: string | null
  canContinueOnline: boolean
  hasEtudeSaved: boolean
}
