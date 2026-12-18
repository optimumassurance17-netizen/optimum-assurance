import { CONTRACT_STATUS } from "@/lib/insurance-contract-status"
import { isManualContractCoverageInForce } from "@/lib/manual-contract-activation-policy"

export const manualCoverageSelect = {
  validFrom: true,
  validUntil: true,
  manualActivation: { select: { effectiveDate: true } },
} as const

export const manualCertificateSelect = {
  select: { effectiveDate: true, coverageUntil: true, document: { select: { status: true } } },
} as const

type CoverageContract = Parameters<typeof isManualContractCoverageInForce>[0]

export const MANUAL_ATTESTATION_UNAVAILABLE = "Attestation indisponible : la garantie n’est pas en vigueur."
export const MANUAL_ATTESTATION_COPY =
  "Garantie en vigueur avec l’accord de l’assureur. Cette attestation ne vaut pas quittance."
export const MANUAL_POLICY_COPY =
  "Date d’effet et modalités de règlement selon l’accord de l’assureur et les pièces contractuelles. Ce document ne vaut pas quittance."

export function manualCoveragePresentation(contract: CoverageContract, now = new Date()) {
  if (!contract.manualActivation) return null
  const effectiveDate = contract.manualActivation.effectiveDate
  const date = effectiveDate.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" })
  const inForce = isManualContractCoverageInForce(contract, now)
  const scheduled = !inForce && contract.status === CONTRACT_STATUS.active && effectiveDate > now
  return {
    inForce,
    effectiveDate: effectiveDate.toISOString(),
    label: inForce ? `Garantie en vigueur depuis le ${date}`
      : scheduled ? `Garantie à effet au ${date}`
      : "Garantie non en vigueur",
  }
}
