const BINARY_KEYS = ["localSignedPdfBase64", "fallbackPdfBase64"] as const

/** Retire le PDF avant de le mettre dans le navigateur. Le formulaire n'en a pas besoin. */
export function slimStoredSignature<T extends Record<string, unknown>>(payload: T): T {
  const copy: Record<string, unknown> = { ...payload }
  for (const key of BINARY_KEYS) delete copy[key]
  const signed = copy.signedContractData
  if (signed && typeof signed === "object" && !Array.isArray(signed)) {
    const inner = { ...(signed as Record<string, unknown>) }
    for (const key of BINARY_KEYS) delete inner[key]
    copy.signedContractData = inner
  }
  return copy as T
}
