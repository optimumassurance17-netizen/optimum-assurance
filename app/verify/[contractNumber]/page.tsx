import Link from "next/link"
import { notFound, redirect } from "next/navigation"
import { prisma } from "@/lib/prisma"
import { parseActivitiesJson, parseExclusionsJson } from "@/lib/insurance-contract-activities"
import { getVerifyPaymentRow } from "@/lib/insurance-contract-verify-labels"
import { CONTRACT_STATUS } from "@/lib/insurance-contract-status"
import { DelegationLegalLine } from "@/components/premium/DelegationLegalLine"
import { extractOptimizedExclusionLines } from "@/lib/optimized-exclusions"
import { getInsuranceProductLabel } from "@/lib/insurance-product"
import { frenchStatusLabel } from "@/lib/status-labels"
import { readAssuranceTitreContractConfig } from "@/lib/assurance-titre-contract-config"
import { loadDoAttestationFacts } from "@/lib/do-attestation-source"
import { afficherValiditeDecennale, validiteDecennaleEnCours } from "@/lib/decennale-validite"
import { calendarDateInParis, isoToFrenchDate } from "@/lib/decennale-reprise-passe"
import { manualCoveragePresentation, manualCoverageSelect } from "@/lib/manual-contract-activation-presentation"

export const dynamic = "force-dynamic"
export const metadata = {
  robots: "noindex, nofollow",
}

/**
 * Vérification publique : plateforme SaaS (InsuranceContract) ou anciennes attestations (/v/[token]).
 */
export default async function VerifyByContractNumberPage({
  params,
}: {
  params: Promise<{ contractNumber: string }>
}) {
  const { contractNumber: raw } = await params
  const contractNumber = decodeURIComponent(raw)

  const ic = await prisma.insuranceContract.findUnique({
    where: { contractNumber },
    include: { manualActivation: manualCoverageSelect.manualActivation },
  })

  if (ic) {
    const now = new Date()
    const manualCoverage = manualCoveragePresentation(ic, now)
    const validiteDecennale =
      ic.productType === "decennale"
        ? afficherValiditeDecennale({
            dateEffet: ic.validFrom ? isoToFrenchDate(calendarDateInParis(ic.validFrom)) : "",
            dateEcheance: ic.validUntil ? isoToFrenchDate(calendarDateInParis(ic.validUntil)) : "",
          })
        : null
    const decennaleEnCours = validiteDecennale
      ? validiteDecennaleEnCours({
          dateEffet: ic.validFrom ? isoToFrenchDate(calendarDateInParis(ic.validFrom)) : "",
          dateEcheance: ic.validUntil ? isoToFrenchDate(calendarDateInParis(ic.validUntil)) : "",
        })
      : null
    const isActive = manualCoverage?.inForce ?? (
      ic.productType === "decennale"
        ? ic.status === CONTRACT_STATUS.active && decennaleEnCours === true
        : ic.status === CONTRACT_STATUS.active && ic.validUntil != null && ic.validUntil > now
    )

    const activities = parseActivitiesJson(ic.activitiesJson)
    const exclusions = parseExclusionsJson(ic.exclusionsJson)
    const optimizedExclusions = extractOptimizedExclusionLines({
      activityExclusions: exclusions,
    })
    const paymentRow = manualCoverage ? null : getVerifyPaymentRow(ic, isActive)
    const inactiveDetail = manualCoverage?.label ?? paymentRow?.detail ?? "Attestation invalide ou contrat non actif."
    const titleConfig =
      ic.productType === "assurance_titre"
        ? readAssuranceTitreContractConfig(ic.exclusionsJson, ic.premium, ic.contractNumber)
        : null
    const doFacts = ic.productType === "do" ? await loadDoAttestationFacts(ic) : null

    return (
      <main className="flex min-h-screen items-center justify-center bg-gradient-to-b from-slate-50 to-slate-100 px-4 py-12">
        <div className="w-full max-w-lg">
          <div className="overflow-hidden rounded-3xl border border-slate-200/90 bg-white shadow-xl shadow-slate-900/5">
            <div
              className={`px-8 py-6 text-center ${
                isActive ? "bg-emerald-600 text-white" : "bg-red-600 text-white"
              }`}
            >
              <p className="text-xs font-semibold uppercase tracking-wider text-white/90">
                Vérification
              </p>
              <p className="mt-1 text-xl font-bold">
                {isActive ? "Contrat valide" : "Contrat invalide"}
              </p>
            </div>
            <div className="space-y-4 px-8 py-8">
              {!isActive && (
                <p className="rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-sm font-medium text-blue-950">
                  {inactiveDetail}
                </p>
              )}
              <dl className="space-y-3 text-sm">
                <div className="flex flex-col gap-0.5 sm:flex-row sm:justify-between sm:gap-4">
                  <dt className="font-semibold text-slate-900">N° contrat</dt>
                  <dd className="font-mono text-slate-800">{ic.contractNumber}</dd>
                </div>
                <div className="flex flex-col gap-0.5 sm:flex-row sm:justify-between sm:gap-4">
                  <dt className="font-semibold text-slate-900">Client</dt>
                  <dd className="text-slate-800">{ic.clientName}</dd>
                </div>
                <div className="flex flex-col gap-0.5 sm:flex-row sm:justify-between sm:gap-4">
                  <dt className="font-semibold text-slate-900">Produit</dt>
                  <dd className="text-slate-800">{getInsuranceProductLabel(ic.productType)}</dd>
                </div>
                <div className="flex flex-col gap-0.5 sm:flex-row sm:justify-between sm:gap-4">
                  <dt className="font-semibold text-slate-900">Statut</dt>
                  <dd className="text-slate-800">
                    {manualCoverage?.label ?? `${frenchStatusLabel(ic.status)} ${isActive ? "(actif)" : "(inactif)"}`}
                  </dd>
                </div>
                {paymentRow && <div className="flex flex-col gap-0.5 sm:flex-row sm:justify-between sm:gap-4">
                  <dt className="font-semibold text-slate-900">Paiement</dt>
                  <dd className="text-right text-slate-800">{paymentRow.label}</dd>
                </div>}
                {validiteDecennale ? (
                  <div className="flex flex-col gap-0.5 sm:flex-row sm:justify-between sm:gap-4">
                    <dt className="font-semibold text-slate-900">Validité</dt>
                    <dd className="text-slate-800">
                      du {validiteDecennale.dateEffet} au {validiteDecennale.dateEcheance}
                      <span className="mt-1 block text-xs text-slate-600">
                        Renouvelable automatiquement du 01/01 au 31/12 des années suivantes.
                      </span>
                    </dd>
                  </div>
                ) : (
                  ic.validFrom &&
                  ic.validUntil && (
                    <div className="flex flex-col gap-0.5 sm:flex-row sm:justify-between sm:gap-4">
                      <dt className="font-semibold text-slate-900">Validité</dt>
                      <dd className="text-slate-800">
                        du {ic.validFrom.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" })} au{" "}
                        {ic.validUntil.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" })}
                      </dd>
                    </div>
                  )
                )}
                {ic.productType === "decennale" && (
                  <div className="border-t border-slate-100 pt-3">
                    <dt className="font-semibold text-slate-900">Activité(s) assurée(s)</dt>
                    <dd className="mt-1 text-slate-800">
                      {activities.length > 0 ? activities.join(", ") : "—"}
                    </dd>
                  </div>
                )}
                {ic.productType === "decennale" && (
                  <div className="border-t border-slate-100 pt-3">
                    <dt className="font-semibold text-slate-900">Exclusion(s) d&apos;activité</dt>
                    <dd className="mt-1 text-slate-800">
                      {optimizedExclusions.length > 0
                        ? optimizedExclusions.join(", ")
                        : exclusions.length > 0
                          ? exclusions.join(", ")
                          : "Aucune exclusion d’activité déclarée au contrat."}
                    </dd>
                  </div>
                )}
                {ic.productType === "decennale" && (
                  <div className="border-t border-slate-100 pt-3">
                    <dt className="font-semibold text-slate-900">Exclusions de garantie</dt>
                    <dd className="mt-1 text-slate-800">
                      {optimizedExclusions.length > 0
                        ? `Ne sont pas couverts : ${optimizedExclusions.join("; ")}`
                        : "Aucune exclusion d’activité déclarée au contrat."}
                    </dd>
                  </div>
                )}
                {ic.productType === "do" && activities.length > 0 && (
                  <div className="border-t border-slate-100 pt-3">
                    <dt className="font-semibold text-slate-900">Activité(s) / nature assurée(s)</dt>
                    <dd className="mt-1 text-slate-800">{activities.join(", ")}</dd>
                  </div>
                )}
                {ic.productType === "do" && (
                  <div className="border-t border-slate-100 pt-3">
                    <dt className="font-semibold text-slate-900">Exclusion(s) d&apos;activité</dt>
                    <dd className="mt-1 text-slate-800">
                      {optimizedExclusions.length > 0
                        ? optimizedExclusions.join(", ")
                        : exclusions.length > 0
                          ? exclusions.join(", ")
                          : "Aucune exclusion d’activité déclarée au contrat."}
                    </dd>
                  </div>
                )}
                {ic.productType === "do" && (ic.projectName || doFacts?.constructionAddress) && (
                  <div className="border-t border-slate-100 pt-3">
                    <dt className="font-semibold text-slate-900">Projet</dt>
                    <dd className="mt-1 text-slate-800">
                      {ic.projectName}
                      {doFacts?.constructionAddress ? ` — ${doFacts.constructionAddress}` : ""}
                    </dd>
                  </div>
                )}
                {doFacts && (
                  <div className="border-t border-slate-100 pt-3">
                    <dt className="font-semibold text-slate-900">Adresse de construction</dt>
                    <dd className="mt-1 text-slate-800">
                      {doFacts.constructionAddress || "Non renseignée"}
                    </dd>
                  </div>
                )}
                {doFacts && (
                  <div className="border-t border-slate-100 pt-3">
                    <dt className="text-lg font-bold text-slate-900">Montant des garanties</dt>
                    <dd className="mt-1 text-2xl font-bold text-slate-900">
                      {doFacts.guaranteeAmount != null
                        ? `${doFacts.guaranteeAmount.toLocaleString("fr-FR")} €`
                        : "Non renseigné"}
                    </dd>
                  </div>
                )}
                {titleConfig &&
                  (titleConfig.dossier.propertyAddress ||
                    titleConfig.dossier.propertyPostalCode ||
                    titleConfig.dossier.propertyCity) && (
                    <div className="border-t border-slate-100 pt-3">
                      <dt className="font-semibold text-slate-900">Actif / bien couvert</dt>
                      <dd className="mt-1 text-slate-800">
                        {[
                          titleConfig.dossier.propertyAddress,
                          [titleConfig.dossier.propertyPostalCode, titleConfig.dossier.propertyCity]
                            .filter(Boolean)
                            .join(" "),
                        ]
                          .filter(Boolean)
                          .join(", ")}
                      </dd>
                    </div>
                  )}
                {titleConfig &&
                  (titleConfig.dossier.operationLabel ||
                    titleConfig.dossier.propertyTypeLabel ||
                    titleConfig.dossier.needLabel) && (
                    <div className="border-t border-slate-100 pt-3">
                      <dt className="font-semibold text-slate-900">Contexte du dossier</dt>
                      <dd className="mt-1 text-slate-800">
                        {[
                          titleConfig.dossier.operationLabel,
                          titleConfig.dossier.propertyTypeLabel,
                          titleConfig.dossier.needLabel,
                        ]
                          .filter(Boolean)
                          .join(" — ")}
                      </dd>
                    </div>
                  )}
                {titleConfig && titleConfig.dossier.riskLabels.length > 0 && (
                  <div className="border-t border-slate-100 pt-3">
                    <dt className="font-semibold text-slate-900">Points analysés</dt>
                    <dd className="mt-1 text-slate-800">
                      {titleConfig.dossier.riskLabels.join(", ")}
                    </dd>
                  </div>
                )}
              </dl>
              <div className="border-t border-slate-100 pt-6">
                <DelegationLegalLine size="xs" />
                <p className="mt-2 text-xs text-slate-600">ORIAS LPS 28931947 — Optimum Courtage</p>
              </div>
              <p className="text-center">
                <Link href="/" className="text-sm font-semibold text-blue-600 hover:underline">
                  ← Accueil
                </Link>
              </p>
            </div>
          </div>
        </div>
      </main>
    )
  }

  const fallbackDocuments = await prisma.document.findMany({
    where: {
      numero: contractNumber,
      type: { in: ["attestation", "attestation_do", "attestation_nominative"] },
      verificationToken: { not: null },
    },
    orderBy: { createdAt: "desc" },
    select: { verificationToken: true },
    take: 2,
  })

  if (fallbackDocuments.length !== 1 || !fallbackDocuments[0]?.verificationToken) {
    notFound()
  }

  redirect(`/v/${fallbackDocuments[0].verificationToken}`)
}
