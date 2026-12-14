import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { parseActivitiesJson, parseExclusionsJson } from "@/lib/insurance-contract-activities"
import { canIssueRcFabCertificate, CONTRACT_STATUS } from "@/lib/insurance-contract-status"
import { extractOptimizedExclusionLines } from "@/lib/optimized-exclusions"
import { readAssuranceTitreContractConfig } from "@/lib/assurance-titre-contract-config"
import { afficherValiditeDecennale, validiteDecennaleEnCours } from "@/lib/decennale-validite"
import { calendarDateInParis, isoToFrenchDate } from "@/lib/decennale-reprise-passe"
import { manualCoveragePresentation, manualCoverageSelect } from "@/lib/manual-contract-activation-presentation"

export const dynamic = "force-dynamic"

/**
 * Vérification publique par numéro de contrat (JSON).
 * Par défaut : réponse minimale (pas de nom client ni adresse chantier — limite l’énumération).
 * Ajouter `?detail=1` pour l’ancien format détaillé (compatibilité).
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ contractNumber: string }> }
) {
  const { contractNumber: raw } = await params
  const contractNumber = decodeURIComponent(raw)
  const detail = request.nextUrl.searchParams.get("detail") === "1"

  let contract
  try {
    contract = await prisma.insuranceContract.findUnique({
      where: { contractNumber },
      include: { manualActivation: manualCoverageSelect.manualActivation },
    })
  } catch {
    return NextResponse.json({
      valid: false,
      displayStatus: "inactive",
      message: "Vérification temporairement indisponible",
    })
  }

  if (!contract) {
    return NextResponse.json({
      valid: false,
      displayStatus: "inactive",
      message: "Attestation invalide ou contrat non actif",
    })
  }

  const now = new Date()
  const manualCoverage = manualCoveragePresentation(contract, now)
  const validiteDecennale =
    contract.productType === "decennale"
      ? afficherValiditeDecennale({
          dateEffet: contract.validFrom ? isoToFrenchDate(calendarDateInParis(contract.validFrom)) : "",
          dateEcheance: contract.validUntil ? isoToFrenchDate(calendarDateInParis(contract.validUntil)) : "",
        })
      : null
  const decennaleEnCours = validiteDecennale
    ? validiteDecennaleEnCours({
        dateEffet: contract.validFrom ? isoToFrenchDate(calendarDateInParis(contract.validFrom)) : "",
        dateEcheance: contract.validUntil ? isoToFrenchDate(calendarDateInParis(contract.validUntil)) : "",
      })
    : null
  const isActive = manualCoverage?.inForce ?? (
    contract.productType === "decennale"
      ? contract.status === CONTRACT_STATUS.active && decennaleEnCours === true
      : (contract.productType === "rc_fabriquant"
          ? canIssueRcFabCertificate(contract.status, contract.paidAt)
          : contract.status === CONTRACT_STATUS.active) &&
        contract.validUntil != null &&
        contract.validUntil > now
  )
  const message = isActive ? undefined : manualCoverage?.label ?? "Attestation invalide ou contrat non actif"

  if (!detail) {
    return NextResponse.json({
      valid: isActive,
      displayStatus: isActive ? "active" : "inactive",
      productType: contract.productType,
      validFrom: contract.validFrom?.toISOString() ?? null,
      validUntil: contract.validUntil?.toISOString() ?? null,
      ...(validiteDecennale
        ? { dateEffet: validiteDecennale.dateEffet, dateEcheance: validiteDecennale.dateEcheance }
        : {}),
      message,
    })
  }

  const activities = parseActivitiesJson(contract.activitiesJson)
  const activityExclusions = parseExclusionsJson(contract.exclusionsJson)
  const optimizedExclusions = extractOptimizedExclusionLines({
    activityExclusions,
  })
  const titleConfig =
    contract.productType === "assurance_titre"
      ? readAssuranceTitreContractConfig(
          contract.exclusionsJson,
          contract.premium,
          contract.contractNumber
        )
      : null

  return NextResponse.json({
    valid: isActive,
    clientName: contract.clientName,
    status: manualCoverage && !isActive && contract.status === CONTRACT_STATUS.active ? "inactive" : contract.status,
    displayStatus: isActive ? "active" : "inactive",
    productType: contract.productType,
    validFrom: contract.validFrom?.toISOString() ?? null,
    validUntil: contract.validUntil?.toISOString() ?? null,
    ...(validiteDecennale
      ? { dateEffet: validiteDecennale.dateEffet, dateEcheance: validiteDecennale.dateEcheance }
      : {}),
    activities: contract.productType === "decennale" ? activities : activities.length ? activities : undefined,
    activityExclusions:
      optimizedExclusions.length > 0
        ? optimizedExclusions
        : activityExclusions.length
          ? activityExclusions
          : undefined,
    projectName: contract.productType === "do" ? contract.projectName : undefined,
    projectAddress: contract.productType === "do" ? contract.projectAddress : undefined,
    assetAddress:
      contract.productType === "assurance_titre"
        ? titleConfig?.dossier.propertyAddress ?? null
        : undefined,
    assetCity:
      contract.productType === "assurance_titre"
        ? titleConfig?.dossier.propertyCity ?? null
        : undefined,
    operationLabel:
      contract.productType === "assurance_titre"
        ? titleConfig?.dossier.operationLabel ?? null
        : undefined,
    message,
  })
}
