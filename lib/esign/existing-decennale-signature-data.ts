export function isExistingDecennaleSignature(data: Record<string, unknown> | null): data is Record<string, unknown> & {
  insuranceContractId: string
  contractUpdatedAt: string
} {
  return data?.existingDecennaleSignature === true && typeof data.insuranceContractId === "string" &&
    data.insuranceContractId !== "" && typeof data.contractUpdatedAt === "string"
}

export function existingDecennaleSignedPdfUrl(contractId: string): string {
  return `/api/contracts/${encodeURIComponent(contractId)}/pdf/quote?download=1&connexion=1`
}

export function signedContractLoginUrl(callbackUrl: string): string {
  return `/connexion?${new URLSearchParams({ from: "contrat-signe", callbackUrl })}`
}
