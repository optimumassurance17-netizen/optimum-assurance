"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { readResponseJson } from "@/lib/read-response-json"

export type ClientSireneLookupResult = {
  raisonSociale: string
  adresse: string
  codePostal: string
  ville: string
  dateCreationSociete?: string
}

type ClientSireneLookupResponse = ClientSireneLookupResult & {
  error?: string
}

export function normalizeSiretForLookup(value: string): string {
  return value.replace(/\D/g, "").slice(0, 14)
}

export async function fetchClientSireneLookup(rawSiret: string): Promise<ClientSireneLookupResult> {
  const siret = normalizeSiretForLookup(rawSiret)
  if (siret.length !== 14) {
    throw new Error("SIRET invalide (14 chiffres)")
  }

  const res = await fetch(`/api/siret?siret=${encodeURIComponent(siret)}`)
  const json = await readResponseJson<ClientSireneLookupResponse>(res)
  if (!res.ok) {
    throw new Error(json.error || "Entreprise introuvable")
  }

  return {
    raisonSociale: json.raisonSociale || "",
    adresse: json.adresse || "",
    codePostal: json.codePostal || "",
    ville: json.ville || "",
    ...(json.dateCreationSociete ? { dateCreationSociete: json.dateCreationSociete } : {}),
  }
}

/** Dès que le SIRET a 14 chiffres, les coordonnées se remplissent. `retry` relance la recherche. */
export function useClientSireneAutofill(
  rawSiret: string,
  onResult: (result: ClientSireneLookupResult, source: "auto" | "retry") => void
) {
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const lastFetched = useRef("")
  const requestId = useRef(0)
  const onResultRef = useRef(onResult)
  onResultRef.current = onResult

  const lookup = useCallback(async (value: string, force = false) => {
    const siret = normalizeSiretForLookup(value)
    if (siret.length !== 14) {
      setError(null)
      return
    }
    if (!force && lastFetched.current === siret) return
    const id = ++requestId.current
    setLoading(true)
    setError(null)
    try {
      const result = await fetchClientSireneLookup(siret)
      if (requestId.current !== id) return
      lastFetched.current = siret
      onResultRef.current(result, force ? "retry" : "auto")
    } catch (lookupError) {
      if (requestId.current !== id) return
      lastFetched.current = ""
      setError(lookupError instanceof Error ? lookupError.message : "Entreprise introuvable")
    } finally {
      if (requestId.current === id) setLoading(false)
    }
  }, [])

  useEffect(() => {
    const siret = normalizeSiretForLookup(rawSiret)
    if (siret.length !== 14) return
    const timer = window.setTimeout(() => {
      void lookup(siret)
    }, 250)
    return () => window.clearTimeout(timer)
  }, [lookup, rawSiret])

  return {
    loading,
    error,
    setError,
    retry: () => lookup(rawSiret, true),
  }
}
