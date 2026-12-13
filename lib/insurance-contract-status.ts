export const CONTRACT_STATUS = {
  draft: "draft",
  pending_validation: "pending_validation",
  approved: "approved",
  paid: "paid",
  active: "active",
  rejected: "rejected",
} as const

export type ContractStatus = (typeof CONTRACT_STATUS)[keyof typeof CONTRACT_STATUS]

export function isContractStatus(s: string): s is ContractStatus {
  return Object.values(CONTRACT_STATUS).includes(s as ContractStatus)
}

/** En RC fabricant, l'encaissement active la couverture sans validation assureur distincte. */
export function canIssueRcFabCertificate(status: string, paidAt: Date | string | null | undefined): boolean {
  return status === CONTRACT_STATUS.active && Boolean(paidAt)
}

/** Une rectification générique ne constitue ni une preuve de règlement ni une désactivation. */
export function canRectifyContractStatus(current: string, next: string, hasPaymentDate: boolean): boolean {
  if (current === next) return true
  const protectedStatuses: string[] = [CONTRACT_STATUS.paid, CONTRACT_STATUS.active]
  return !hasPaymentDate && !protectedStatuses.includes(current) && !protectedStatuses.includes(next)
}
