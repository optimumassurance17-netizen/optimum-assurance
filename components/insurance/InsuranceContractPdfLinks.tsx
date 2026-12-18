"use client"

import { useState } from "react"
import Link from "next/link"
import { DownloadPdfLink } from "@/components/gestion/DownloadPdfLink"
import { canIssueRcFabCertificate, CONTRACT_STATUS } from "@/lib/insurance-contract-status"
import {
  insuranceProductHasBundledQuotePolicy,
  insuranceProductHasFic,
  insuranceContractScheduleDownloadable,
} from "@/lib/insurance-product"

type Props = {
  contractId: string
  contractNumber: string
  status: string
  productType: string
  paidAt?: string | null
  quoteSigned?: boolean
  signedQuoteAvailable?: boolean
  manualCoverage?: { inForce: boolean } | null
  className?: string
}

const linkClass =
  "text-sm text-[#2563eb] font-medium hover:underline"

/**
 * Liens PDF authentifiés (session) — pas de doublon d’URL ailleurs.
 */
export function InsuranceContractPdfLinks({
  contractId,
  contractNumber,
  status,
  productType,
  paidAt,
  quoteSigned,
  signedQuoteAvailable,
  manualCoverage,
  className,
}: Props) {
  const [scheduleError, setScheduleError] = useState<string | null>(null)
  const base = `/api/contracts/${contractId}/pdf`
  const isActive = status === CONTRACT_STATUS.active
  const certificateAvailable = manualCoverage?.inForce ??
    (productType === "rc_fabriquant" ? canIssueRcFabCertificate(status, paidAt) : isActive)
  const showQuarterlySchedule = !manualCoverage && insuranceContractScheduleDownloadable(productType, status)
  const bundleDevisCp = insuranceProductHasBundledQuotePolicy(productType)
  const hasSignedQuote = manualCoverage ? signedQuoteAvailable : productType === "do" && quoteSigned
  const showFic = insuranceProductHasFic(productType)

  return (
    <div className={`flex flex-wrap gap-x-4 gap-y-2 items-center ${className ?? ""}`}>
      {hasSignedQuote ? (
        <>
          <a href={`${base}/quote`} target="_blank" rel="noreferrer" className={linkClass}>
            Ouvrir le devis signé
          </a>
          <a href={`${base}/quote?download=1`} className={linkClass}>
            Télécharger le devis signé
          </a>
          {(isActive || manualCoverage) && (
            <a href={`${base}/policy`} target="_blank" rel="noreferrer" className={linkClass}>
              Conditions (CP)
            </a>
          )}
        </>
      ) : manualCoverage ? (
        <a href={`${base}/policy`} target="_blank" rel="noreferrer" className={linkClass}>
          Conditions (CP)
        </a>
      ) : bundleDevisCp ? (
        <a href={`${base}/quote`} target="_blank" rel="noreferrer" className={linkClass}>
          Devis et conditions (PDF)
        </a>
      ) : (
        <>
          <a href={`${base}/quote`} target="_blank" rel="noreferrer" className={linkClass}>
            Devis PDF
          </a>
          {showFic ? (
            <a href={`${base}/fic`} target="_blank" rel="noreferrer" className={linkClass}>
              FIC
            </a>
          ) : null}
          <a href={`${base}/policy`} target="_blank" rel="noreferrer" className={linkClass}>
            Conditions (CP)
          </a>
        </>
      )}
      {showQuarterlySchedule ? (
        <DownloadPdfLink
          href={`${base}/schedule`}
          className={linkClass}
          onError={setScheduleError}
        >
          Télécharger l&apos;échéancier
        </DownloadPdfLink>
      ) : null}
      {scheduleError ? (
        <p role="alert" className="w-full text-sm text-red-700">
          {scheduleError}
        </p>
      ) : null}
      {certificateAvailable ? (
        <a href={`${base}/certificate`} target="_blank" rel="noreferrer" className={linkClass}>
          Attestation
        </a>
      ) : null}
      {(manualCoverage ? Boolean(paidAt) : isActive) ? (
        <a href={`${base}/invoice`} target="_blank" rel="noreferrer" className={linkClass}>
          {manualCoverage ? "Reçu de règlement" : "Facture"}
        </a>
      ) : null}
      <Link href={`/verify/${encodeURIComponent(contractNumber)}`} className={linkClass}>
        Vérification publique
      </Link>
    </div>
  )
}
