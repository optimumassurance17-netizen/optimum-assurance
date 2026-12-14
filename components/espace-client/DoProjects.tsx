"use client"

import Link from "next/link"
import { useEffect } from "react"
import { InsuranceContractPdfLinks } from "@/components/insurance/InsuranceContractPdfLinks"
import { PayInsuranceContractButton } from "@/components/insurance/PayInsuranceContractButton"
import { CONTRACT_STATUS } from "@/lib/insurance-contract-status"
import type { InsuranceContractListItem } from "@/lib/insurance-contract-types"
import { doProjectHref, NEW_DO_PROJECT_HREF, type DoProjectListItem } from "@/lib/do-project"
import { frenchStatusLabel } from "@/lib/status-labels"

const linkStyle = "text-sm font-semibold text-[#2563eb] hover:underline"

export function DoProjects({
  projects, contracts, pendingSignatures, unavailable,
}: {
  projects: DoProjectListItem[]
  contracts: InsuranceContractListItem[]
  pendingSignatures: { contractNumero?: string | null; signatureLink: string }[]
  unavailable: boolean
}) {
  useEffect(() => {
    const anchor = window.location.hash.slice(1)
    if (anchor.startsWith("do-project-")) document.getElementById(anchor)?.scrollIntoView()
  }, [projects])
  const contractsById = new Map(contracts.map((contract) => [contract.id, contract]))
  const legacyContracts = contracts.filter((contract) => contract.productType === "do" && !contract.doProjectId)
  return (
    <section id="dossiers-do" className="mb-8 scroll-mt-24 rounded-2xl border border-[#bfdbfe] bg-[#eff6ff] p-5 text-[#0a0a0a]">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-bold">Dommages-ouvrage</h2>
        <Link href={NEW_DO_PROJECT_HREF} className="rounded-xl bg-[#2563eb] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#1d4ed8]">
          Nouvelle demande
        </Link>
      </div>
      {unavailable && <p className="mt-3 text-sm text-red-700">Impossible de charger les demandes. Réessayez en actualisant la page.</p>}
      {(projects.length > 0 || legacyContracts.length > 0) && (
        <ul className="mt-4 space-y-3">
          {projects.map((project) => {
            const contract = project.contractId ? contractsById.get(project.contractId) : undefined
            const etudeHref = doProjectHref("/espace-client/questionnaire-do-etude", project.id)
            const souscriptionHref = doProjectHref("/souscription-dommage-ouvrage", project.id)
            const signature = contract && pendingSignatures.find((item) => item.contractNumero === contract.contractNumber)
            const actionable = contract && (contract.status === CONTRACT_STATUS.approved || contract.status === CONTRACT_STATUS.pending_validation)
            const status = contract?.manualCoverage?.label ?? (contract
              ? actionable && !contract.quoteSigned ? "Devis à signer" : frenchStatusLabel(contract.status)
              : project.contractId ? "Devis émis" : "Demande reçue")
            return (
              <li key={project.id} id={`do-project-${project.id}`} className="scroll-mt-24 rounded-xl border border-blue-100 bg-white p-4">
                <h3 className="font-bold">{project.title}</h3>
                <p className="text-sm">{project.address}</p>
                <p className="text-sm"><strong>{status}</strong>{contract && ` · ${contract.contractNumber}`}</p>
                <p className="mb-3 break-all text-xs text-[#475569]">Réf. demande {project.id}</p>
                {contract?.rejectedReason && <p className="mb-2 text-sm text-red-700">{contract.rejectedReason}</p>}
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                  {project.estimationNumber && (
                    <a className={linkStyle} href={`/api/client/do-projects/${encodeURIComponent(project.id)}/estimation`}>Estimation PDF</a>
                  )}
                  {project.canContinueOnline && !contract?.manualCoverage && <Link className={linkStyle} href={souscriptionHref}>Continuer la souscription</Link>}
                  <Link className={linkStyle} href={etudeHref}>{project.hasEtudeSaved ? "Modifier" : "Compléter"} le questionnaire</Link>
                  <Link className={linkStyle} href={`${etudeHref}#pieces-do`}>Pièces du chantier</Link>
                  {contract && (
                    <InsuranceContractPdfLinks contractId={contract.id} contractNumber={contract.contractNumber}
                      status={contract.status} productType="do" quoteSigned={contract.quoteSigned}
                      paidAt={contract.paidAt} signedQuoteAvailable={contract.signedQuoteAvailable}
                      manualCoverage={contract.manualCoverage} />
                  )}
                  {actionable && !contract.quoteSigned && (signature ? (
                    <a className={linkStyle} href={signature.signatureLink}>Signer le devis</a>
                  ) : <Link className={linkStyle} href={souscriptionHref}>Reprendre la signature</Link>)}
                  {contract?.status === CONTRACT_STATUS.approved && contract.quoteSigned && (
                    <PayInsuranceContractButton contractId={contract.id} label="Payer par virement unique" />
                  )}
                  {contract && <a className={linkStyle} href="/api/client/do-pv-reception">PV de réception vierge</a>}
                </div>
              </li>
            )
          })}
          {legacyContracts.map((contract) => (
            <li key={contract.id} className="rounded-xl border border-blue-100 bg-white p-4">
              <h3 className="font-bold">{contract.projectName || "Chantier dommage ouvrage"}</h3>
              {contract.projectAddress && <p className="text-sm">{contract.projectAddress}</p>}
                <p className="mb-2 text-sm"><strong>{contract.manualCoverage?.label ?? frenchStatusLabel(contract.status)}</strong> · {contract.contractNumber}</p>
              <a className={linkStyle} href={`#contrat-plateforme-${contract.id}`}>Voir les documents et actions</a>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
