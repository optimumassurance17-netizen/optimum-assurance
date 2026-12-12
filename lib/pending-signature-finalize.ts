/**
 * Finalisation contrat après signature (POST /api/sign).
 */
import type { PendingSignature } from "@/lib/prisma-client"
import { prisma } from "@/lib/prisma"
import { logAdminActivity } from "@/lib/admin-activity"
import { getNextNumero } from "@/lib/documents"
import { allocateNextContractNumber } from "@/lib/pdf/shared/contractNumber"
import { SITE_URL } from "@/lib/site-url"
import { assertDecennaleCompanyCoverage, companySiren, signedDecennaleStart } from "@/lib/decennale-company-contracts"
import { assertActiveDecennaleSignature, lockDecennaleQuoteDossier } from "@/lib/decennale-quote-replacement.server"
import { logContractAction } from "@/lib/insurance-contract-service"
import { CONTRACT_STATUS } from "@/lib/insurance-contract-status"
import { IDENTITY_DOC_KEYS, syncUserFromDocumentMergedData } from "@/lib/sync-user-document-identity"
import {
  buildRcFabDossierConfig,
  normalizeRcFabPeriodicity,
  readRcFabDossierConfig,
  serializeRcFabDossierConfig,
  type RcFabPeriodicity,
} from "@/lib/rc-fabriquant-dossier-config"
import {
  buildAssuranceTitreContractConfig,
  readAssuranceTitreContractConfig,
  serializeAssuranceTitreContractConfig,
} from "@/lib/assurance-titre-contract-config"
import { normalizeInsurancePlatformProductType } from "@/lib/insurance-product"
import {
  FALLBACK_PDF_KEY,
  LOCAL_DOCUMENT_KEY_PREFIX,
  LOCAL_SIGNED_DOCUMENT_TYPE,
  LOCAL_SIGNED_PDF_KEY,
  MAX_LOCAL_SIGNED_PDF_BYTES,
  decodeStoredPdfBase64,
  readContractObject,
} from "@/lib/esign/local-signature-fallback"
import { sha256Hex } from "@/lib/esign/hash-pdf"
import type { LocalSignatureArchive } from "@/lib/esign/local-signature-archive"
import { LocalSignatureError } from "@/lib/esign/local-signature-error"

function dateMoins3Mois(dateIso: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateIso)) return null
  const [y, m, d] = dateIso.split("-").map(Number)
  const date = new Date(Date.UTC(y, m - 1, d))
  if (Number.isNaN(date.getTime())) return null
  date.setUTCMonth(date.getUTCMonth() - 3)
  return date.toISOString().split("T")[0]
}

export type PendingFinalizeResult = {
  documentId: string | null
  archivedDocumentHash?: string
}

function isContractFromThisSignature(
  document: { userId: string; type: string },
  data: Record<string, unknown> | null,
  userId: string,
  signatureRequestId: string,
): boolean {
  return document.userId === userId && document.type === "contrat" && data?.decennaleSignatureRequestId === signatureRequestId
}

async function createDecennaleContractDocument(
  userId: string,
  preferredNumero: string,
  contractData: Record<string, unknown>,
  signatureRequestId: string
): Promise<{ id: string; archivedDocumentHash?: string }> {
  const siren = companySiren(contractData.siret) || companySiren(contractData.siren)
  const { [LOCAL_SIGNED_PDF_KEY]: signedPdf, ...metadata } = contractData
  const data = { ...metadata, siren, decennaleSignatureRequestId: signatureRequestId, [LOCAL_SIGNED_PDF_KEY]: signedPdf }
  return prisma.$transaction(async (tx) => {
    await lockDecennaleQuoteDossier(tx, userId)
    // A replaced quote must not be signed by a request that already loaded its PDF.
    await assertActiveDecennaleSignature(tx, userId, signatureRequestId, contractData.sourceDevisId)
    const occupied = await tx.document.findUnique({
      where: { numero: preferredNumero },
      select: { id: true, userId: true, type: true, data: true },
    })
    let archivedDocumentHash: string | undefined
    if (occupied) {
      const saved = readContractObject(occupied.data)
      if (!isContractFromThisSignature(occupied, saved, userId, signatureRequestId)) {
        throw new LocalSignatureError("Cette référence est déjà attribuée. Contactez votre courtier pour un nouveau lien de signature.", 409)
      }
      // Earlier releases committed the contract before consuming the invitation.
      const proof = saved?.localSignatureAudit as { documentHash?: unknown; email?: unknown } | undefined
      const attempted = contractData.localSignatureAudit as { email?: unknown } | undefined
      const bytes = decodeStoredPdfBase64(saved?.[LOCAL_SIGNED_PDF_KEY], MAX_LOCAL_SIGNED_PDF_BYTES)
      if (!bytes || typeof proof?.documentHash !== "string" || sha256Hex(bytes) !== proof.documentHash ||
          (typeof attempted?.email === "string" && proof.email !== attempted.email)) {
        throw new LocalSignatureError("L’intégrité du PDF signé ne peut pas être confirmée. Contactez votre courtier.", 409)
      }
      archivedDocumentHash = proof.documentHash
    } else {
      await assertDecennaleCompanyCoverage(tx, { siren, start: signedDecennaleStart(contractData) })
    }
    const consumed = await tx.pendingSignature.deleteMany({ where: { userId, signatureRequestId, contractNumero: preferredNumero } })
    if (!consumed.count) throw new LocalSignatureError("Cette demande de signature n’est plus disponible.", 409)
    if (occupied) return { id: occupied.id, archivedDocumentHash }
    return tx.document.create({
      data: { userId, type: "contrat", numero: preferredNumero, data: JSON.stringify(data), status: "valide" },
      select: { id: true },
    })
  }).catch((error: unknown) => {
    // Historical links may share a number even across different SIRENs.
    if (typeof error === "object" && error !== null && "code" in error && error.code === "P2002") {
      throw new LocalSignatureError("Cette référence est déjà attribuée. Contactez votre courtier pour un nouveau lien de signature.", 409)
    }
    throw error
  })
}

/**
 * Crée contrat décennale (Document Prisma) ou contrat plateforme `rc_fabriquant` (InsuranceContract),
 * puis supprime le pending.
 */
export async function applyPendingFinalize(
  pending: PendingSignature,
  archive?: LocalSignatureArchive
): Promise<PendingFinalizeResult> {
  const raw = JSON.parse(pending.contractData) as Record<string, unknown>

  if (raw.customUploadedDevisFlow === true) {
    if (!archive || archive.signatureRequestId !== pending.signatureRequestId) {
      throw new Error("Preuve du PDF signé manquante — finalisation impossible.")
    }
    const user = await prisma.user.findUnique({ where: { id: pending.userId } })
    if (!user) {
      throw new Error("Utilisateur introuvable pour finaliser le devis PDF.")
    }

    const productType = normalizeInsurancePlatformProductType(raw.productType, "rc_fabriquant")
    const premiumRaw = Number(raw.primeTtc)
    const primeAnnuelleTtcRaw = Number(raw.primeAnnuelleTtc)
    const primeAnnuelleHtRaw = Number(raw.primeAnnuelleHt)
    let premium =
      Number.isFinite(premiumRaw) && premiumRaw > 0
        ? Math.round(premiumRaw * 100) / 100
        : Number.isFinite(primeAnnuelleTtcRaw) && primeAnnuelleTtcRaw > 0
          ? Math.round(primeAnnuelleTtcRaw * 100) / 100
          : Number.NaN
    if (!Number.isFinite(premium) || premium <= 0) {
      throw new Error("Montant TTC invalide dans le dossier de signature.")
    }

    const contractNumber = await allocateNextContractNumber(productType)
    const address =
      [user.adresse, user.codePostal, user.ville].filter(Boolean).join(" ").trim() || "—"
    let exclusionsJson = ""
    let logDetails: Record<string, unknown>

    if (productType === "assurance_titre") {
      const baseConfig =
        typeof raw.assuranceTitreContractConfigSerialized === "string" &&
        raw.assuranceTitreContractConfigSerialized.trim().length > 0
          ? readAssuranceTitreContractConfig(
              raw.assuranceTitreContractConfigSerialized,
              Number.isFinite(primeAnnuelleTtcRaw) && primeAnnuelleTtcRaw > 0
                ? primeAnnuelleTtcRaw
                : premium,
              contractNumber
            )
          : buildAssuranceTitreContractConfig({
              referenceContrat: contractNumber,
              primeAnnuelleTtc:
                Number.isFinite(primeAnnuelleTtcRaw) && primeAnnuelleTtcRaw > 0
                  ? primeAnnuelleTtcRaw
                  : premium,
              primeAnnuelleHt:
                Number.isFinite(primeAnnuelleHtRaw) && primeAnnuelleHtRaw > 0
                  ? primeAnnuelleHtRaw
                  : undefined,
              coverageDurationYears: Number(raw.coverageDurationYears),
              productLabel:
                typeof raw.produitLabel === "string" ? raw.produitLabel : "Assurance titre — proposition digitale",
            })
      const dossierConfig = buildAssuranceTitreContractConfig({
        referenceContrat: contractNumber,
        primeAnnuelleTtc: baseConfig.primeAnnuelleTtc,
        primeAnnuelleHt: baseConfig.primeAnnuelleHt,
        coverageDurationYears: baseConfig.coverageDurationYears,
        productLabel:
          typeof raw.produitLabel === "string" && raw.produitLabel.trim()
            ? raw.produitLabel
            : baseConfig.productLabel,
        dossier: baseConfig.dossier,
      })
      premium = dossierConfig.montantParEcheanceTtc
      exclusionsJson = serializeAssuranceTitreContractConfig(dossierConfig)
      logDetails = {
        devisReference: raw.devisReference,
        produitLabel: raw.produitLabel,
        primeAnnuelleTtc: dossierConfig.primeAnnuelleTtc,
        primeAnnuelleHt: dossierConfig.primeAnnuelleHt,
        coverageDurationYears: dossierConfig.coverageDurationYears,
      }
    } else {
      const periodiciteRaw =
        typeof raw.periodicitePaiement === "string"
          ? raw.periodicitePaiement
          : typeof raw.periodicite === "string"
            ? raw.periodicite
            : undefined
      const periodicite = normalizeRcFabPeriodicity(periodiciteRaw)
      const primeAnnuelleTtc =
        Number.isFinite(primeAnnuelleTtcRaw) && primeAnnuelleTtcRaw > 0
          ? Math.round(primeAnnuelleTtcRaw * 100) / 100
          : Math.round(premium * 4 * 100) / 100
      const primeAnnuelleHt =
        Number.isFinite(primeAnnuelleHtRaw) && primeAnnuelleHtRaw > 0
          ? Math.round(primeAnnuelleHtRaw * 100) / 100
          : Math.round((primeAnnuelleTtc / 1.2) * 100) / 100
      const storedConfig =
        typeof raw.rcFabriquantDossierConfigSerialized === "string"
          ? readRcFabDossierConfig(raw.rcFabriquantDossierConfigSerialized, primeAnnuelleTtc, contractNumber)
          : null
      const dossierConfig = buildRcFabDossierConfig({
        referenceContrat: contractNumber,
        periodicite: periodicite as RcFabPeriodicity,
        primeAnnuelleTtc,
        primeAnnuelleHt,
        activite: storedConfig?.activite,
        demandeLignes: storedConfig?.demandeLignes,
      })
      premium = dossierConfig.montantParEcheanceTtc
      exclusionsJson = serializeRcFabDossierConfig(dossierConfig)
      logDetails = {
        devisReference: raw.devisReference,
        produitLabel: raw.produitLabel,
        periodicitePaiement: dossierConfig.periodicite,
        primeAnnuelleTtc,
        primeAnnuelleHt,
      }
    }

    const context = {
      productType,
      ...logDetails,
      ...(typeof raw.sourceLeadType === "string" ? { sourceLeadType: raw.sourceLeadType } : {}),
      ...(typeof raw.sourceLeadId === "string" ? { sourceLeadId: raw.sourceLeadId } : {}),
    }
    const archiveNumero = await getNextNumero(LOCAL_SIGNED_DOCUMENT_TYPE)
    const { [LOCAL_SIGNED_PDF_KEY]: signedPdf, ...proof } = archive
    const archiveData = JSON.stringify({
      ...proof,
      context: { contractNumber, ...context },
      [LOCAL_SIGNED_PDF_KEY]: signedPdf,
    })
    const c = await prisma.$transaction(async (tx) => {
      const consumed = await tx.pendingSignature.deleteMany({
        where: { signatureRequestId: pending.signatureRequestId, userId: pending.userId },
      })
      if (!consumed.count) throw new LocalSignatureError("Cette demande de signature n’est plus disponible.", 409)

      const signedDocument = await tx.document.create({
        data: {
          userId: user.id,
          type: LOCAL_SIGNED_DOCUMENT_TYPE,
          numero: archiveNumero,
          data: archiveData,
          status: "valide",
        },
      })
      const contract = await tx.insuranceContract.create({
        data: {
          contractNumber,
          userId: user.id,
          productType,
          clientName: (user.raisonSociale || user.email).trim(),
          siret: user.siret ?? undefined,
          address,
          premium,
          status: CONTRACT_STATUS.approved,
          insurerValidatedAt: new Date(),
          signedQuoteStorageKey: `${LOCAL_DOCUMENT_KEY_PREFIX}${signedDocument.id}`,
          exclusionsJson,
        },
      })

      const baseUrl = `${SITE_URL}/api/contracts/${contract.id}/pdf`
      await tx.contractStoredDocument.createMany({
        data: [
          { contractId: contract.id, type: "quote", url: `${baseUrl}/quote` },
          { contractId: contract.id, type: "policy", url: `${baseUrl}/policy` },
        ],
      })
      return contract
    })

    try {
      await logContractAction(c.id, "created_from_custom_devis_pdf", {
        signatureRequestId: pending.signatureRequestId,
        ...context,
      })
    } catch (error) {
      console.warn("[pending-signature-finalize] journal du devis personnalisé non écrit:", error)
    }
    if (productType === "rc_fabriquant") {
      const periodiciteLabel =
        typeof logDetails.periodicitePaiement === "string" ? logDetails.periodicitePaiement : "trimestrielle"
      const primeAnnuelleTtcValue =
        typeof logDetails.primeAnnuelleTtc === "number" ? logDetails.primeAnnuelleTtc : premium
      await logAdminActivity({
        adminEmail: "dda@system",
        action: "dda_rc_fabriquant_contract_suitability_checked",
        targetType: "insurance_contract",
        targetId: c.id,
        details: {
          source: "pending_signature_finalize",
          signatureRequestId: pending.signatureRequestId,
          produit: "rc-fabriquant",
          sourcePage: "rc_fabriquant_result",
          sourcePath: "/devis/rcpro/result",
          recommendedProduct: "rc-fabriquant",
          needsSummary: [
            `Société: ${c.clientName}`,
            c.siret ? `SIRET: ${c.siret}` : null,
            `Périodicité: ${periodiciteLabel}`,
            `Prime annuelle TTC: ${primeAnnuelleTtcValue.toLocaleString("fr-FR")} €`,
          ]
            .filter(Boolean)
            .join(" | "),
          suitability:
            "Adéquation RC fabricant validée après signature du devis personnalisé et création du contrat plateforme.",
        },
      })
    }

    return { documentId: null }
  }

  const contractData = { ...raw }
  delete contractData.signatureProvider
  delete contractData[FALLBACK_PDF_KEY]

  const created = await createDecennaleContractDocument(
    pending.userId,
    pending.contractNumero,
    contractData,
    pending.signatureRequestId
  )
  if (created.archivedDocumentHash) {
    return { documentId: created.id, archivedDocumentHash: created.archivedDocumentHash }
  }

  const identitySubset: Record<string, unknown> = {}
  for (const key of IDENTITY_DOC_KEYS) {
    if (key in contractData) {
      identitySubset[key] = contractData[key]
    }
  }
  if (Object.keys(identitySubset).length > 0) {
    try {
      const sync = await syncUserFromDocumentMergedData(pending.userId, identitySubset)
      if (!sync.ok) {
        console.warn("[pending-signature-finalize] sync user identity skipped:", sync.error)
      }
    } catch (error) {
      console.warn("[pending-signature-finalize] sync user identity skipped:", error)
    }
  }

  try {
    const jamaisAssure = Boolean(contractData.jamaisAssure)
    const reprisePasse = Boolean(contractData.reprisePasse)
    const dateEffetIso = typeof contractData.dateEffetIso === "string" ? contractData.dateEffetIso : ""
    const dateCreationSociete =
      typeof contractData.dateCreationSociete === "string" ? contractData.dateCreationSociete : ""

    const doitCreerAttestation =
      Boolean(dateEffetIso) && ((jamaisAssure && Boolean(dateCreationSociete)) || reprisePasse)

    if (doitCreerAttestation) {
      const dateDebut = jamaisAssure && dateCreationSociete ? dateCreationSociete : dateMoins3Mois(dateEffetIso)
      if (dateDebut) {
        const motif = jamaisAssure && dateCreationSociete ? "jamais_assure" : "reprise_passe"
        const attestationData = {
          raisonSociale: contractData.raisonSociale,
          siret: contractData.siret || "",
          adresse: contractData.adresse,
          codePostal: contractData.codePostal,
          ville: contractData.ville,
          dateDebut,
          dateFin: dateEffetIso,
          motif,
        }
        const numeroAns = await getNextNumero("attestation_non_sinistralite")
        await prisma.document.create({
          data: {
            userId: pending.userId,
            type: "attestation_non_sinistralite",
            numero: numeroAns,
            data: JSON.stringify(attestationData),
            status: "valide",
          },
        })
      }
    }
  } catch (error) {
    console.warn("[pending-signature-finalize] attestation non sinistralité non créée:", error)
  }

  return { documentId: created.id }
}
