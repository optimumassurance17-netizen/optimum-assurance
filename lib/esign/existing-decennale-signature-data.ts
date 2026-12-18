export function isExistingDecennaleSignature(data: Record<string, unknown> | null): data is Record<string, unknown> & {
  insuranceContractId: string
  contractUpdatedAt: string
} {
  return data?.existingDecennaleSignature === true && typeof data.insuranceContractId === "string" &&
    data.insuranceContractId !== "" && typeof data.contractUpdatedAt === "string"
}
