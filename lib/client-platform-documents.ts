import { canIssueRcFabCertificate } from "@/lib/insurance-contract-status"
import { insuranceContractScheduleDownloadable } from "@/lib/insurance-product"
import { manualCoveragePresentation } from "@/lib/manual-contract-activation-presentation"

type ContractDocumentSource = Parameters<typeof manualCoveragePresentation>[0] & {
  productType: string
  paidAt: Date | null
  storedDocuments: readonly { type: string }[]
}

/** Une attestation plateforme est générable à la lecture ; elle ne nécessite pas de fichier ni de ligne ajoutée. */
export function clientPlatformDocumentTypes(contract: ContractDocumentSource, now = new Date()): string[] {
  const manualCoverage = manualCoveragePresentation(contract, now)
  const stored = contract.storedDocuments.map((doc) => doc.type)
  const required = manualCoverage
    ? ["quote", "policy", ...(manualCoverage.inForce ? ["certificate"] : []), ...(contract.paidAt ? ["invoice"] : [])]
    : contract.productType === "do" ? ["quote", "policy", "certificate", "invoice"]
      : insuranceContractScheduleDownloadable(contract.productType, contract.status) ? ["schedule"] : []

  return [...new Set([...stored, ...required])].filter((type) => {
    if (manualCoverage) {
      if (type === "certificate") return manualCoverage.inForce
      if (type === "invoice") return Boolean(contract.paidAt)
      if (type === "schedule") return false
    }
    return type !== "certificate" || contract.productType !== "rc_fabriquant" ||
      canIssueRcFabCertificate(contract.status, contract.paidAt)
  })
}
