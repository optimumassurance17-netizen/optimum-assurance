import { z } from "zod"
import { addCalendarDays } from "@/lib/echeance-reminder"
import { manualPaymentExpiry } from "@/lib/manual-payment-input"
import { calendarDateInParis } from "@/lib/decennale-reprise-passe"
import { CONTRACT_STATUS } from "@/lib/insurance-contract-status"

export const manualContractPaymentModes = {
  bank_transfer: "Virement bancaire",
  card: "Carte bancaire",
  manual: "Paiement manuel",
  pending: "Paiement en attente",
} as const

export const manualContractActivationInput = z.strictObject({
  effectiveDate: z.iso.date(),
  paymentMode: z.enum(["bank_transfer", "card", "manual", "pending"]),
  reason: z.string().trim().min(5).max(1000),
  insurerApprovalReference: z.string().trim().min(3).max(240),
  confirmed: z.literal(true),
  retroactiveApprovalDate: z.iso.date().optional(),
  source: z.enum(["platform", "document"]).default("platform"),
})

export type ManualContractActivationInput = z.infer<typeof manualContractActivationInput>

export function manualActivationStart(day: string): Date | null {
  if (!z.iso.date().safeParse(day).success || day < "1900-01-02") return null
  const start = manualPaymentExpiry(addCalendarDays(day, -1))
  return start && calendarDateInParis(start) === day ? start : null
}

export function isManualContractCoverageInForce(contract: {
  status: string
  validFrom: Date | null
  validUntil: Date | null
  manualActivation?: { effectiveDate: Date } | null
}, now = new Date()): boolean {
  return Boolean(contract.manualActivation && contract.status === CONTRACT_STATUS.active &&
    contract.validFrom && +now >= +contract.validFrom && +now >= +contract.manualActivation.effectiveDate &&
    contract.validUntil && +now <= +contract.validUntil)
}

export function isManualDocumentCoverageInForce(activation: {
  effectiveDate: Date
  coverageUntil: Date
  document: { status: string } | null
}, status: string, now = new Date()): boolean {
  return status === "valide" && activation.document?.status === "valide" &&
    +activation.effectiveDate <= +now && +now <= +activation.coverageUntil
}
