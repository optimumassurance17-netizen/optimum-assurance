import { randomBytes } from "node:crypto"
import { extractStructuredActivities } from "@/lib/activity-hierarchy-format"
import { inferDocumentProduct, parseJsonObject } from "@/lib/decennale-contract-data"
import { finValiditeDecennale, periodeDecennale } from "@/lib/decennale-validite"
import { manualActivationStart } from "@/lib/manual-contract-activation-policy"
import { nextSerialNumero } from "@/lib/document-numero"
import { calendarDateInParis, frenchOrIsoToIso, isoToFrenchDate } from "@/lib/decennale-reprise-passe"
import { periodiciteDecennale, primeEcheanceDecennale } from "@/lib/premium"
import { prisma } from "@/lib/prisma"
import { FRAIS_GESTION_PRELEVEMENT } from "@/lib/types"
import { loadSignedContratPaymentData } from "@/lib/client-dossier-excerpt"
import { prepareCheckedDecennaleCertificate } from "@/lib/pdf/decennale/renderCheckedCertificate"
import { accountHasOverlappingManualDecennale, hasManualDecennaleOpening } from "@/lib/manual-activation-sepa"

export function expectedDecennaleCardAmount(annual: number, periodicite: string | null | undefined): number {
  return primeEcheanceDecennale(annual, periodiciteDecennale(periodicite)) + FRAIS_GESTION_PRELEVEMENT
}

export function readSignedDecennalePaymentTerms(raw: string) {
  const data = parseJsonObject(raw)
  if (data.customUploadedDevisFlow === true || inferDocumentProduct(data) !== "decennale") return null
  const proof = data.localSignatureAudit as { documentHash?: unknown; signedAt?: unknown } | undefined
  const signedAt = typeof proof?.signedAt === "string" ? Date.parse(proof.signedAt) : NaN
  const annual = Number(data.primeAnnuelle)
  if (typeof proof?.documentHash !== "string" || !/^[a-f0-9]{64}$/i.test(proof.documentHash) ||
      !Number.isFinite(signedAt) || !Number.isFinite(annual) || annual <= 0) return null
  const periodicity = typeof data.periodicitePrelevement === "string" ? data.periodicitePrelevement : null
  return { data, signedAt, annual, periodicity }
}

/**
 * L'attestation prend ses garanties du contrat signé conservé côté serveur,
 * jamais des données soumises par le navigateur lors de la confirmation.
 */
export function buildPaidDecennaleAttestation(
  contract: { id: string; numero: string; data: string },
  payment: { id: string; paidAt: Date; amount: number; periodicite?: string }
): Record<string, unknown> | null {
  const terms = readSignedDecennalePaymentTerms(contract.data)
  if (!terms || !Number.isFinite(payment.paidAt.getTime()) || terms.signedAt > payment.paidAt.getTime() + 1000) return null
  const { data, annual } = terms
  const periodicite = periodiciteDecennale(terms.periodicity ?? payment.periodicite)
  if (
      Math.round(payment.amount * 100) !== Math.round(expectedDecennaleCardAmount(annual, periodicite) * 100)) return null
  const activites = extractStructuredActivities(data)
  if (!activites.length) return null

  const paidDay = calendarDateInParis(payment.paidAt)
  const scheduled = typeof data.dateEffetIso === "string" ? frenchOrIsoToIso(data.dateEffetIso) :
    typeof data.dateEffet === "string" ? frenchOrIsoToIso(data.dateEffet) : null
  const paidPeriod = periodeDecennale(payment.paidAt)
  const start = scheduled && scheduled > paidDay ? scheduled : paidPeriod.dateEffetIso
  return {
    raisonSociale: data.raisonSociale,
    siret: data.siret,
    adresse: data.adresse,
    codePostal: data.codePostal,
    ville: data.ville,
    email: data.email,
    representantLegal: data.representantLegal,
    civilite: data.civilite,
    activites,
    activitesNormalisees: data.activitesNormalisees,
    exclusionsOptimisees: data.exclusionsOptimisees,
    activityExclusions: data.activityExclusions,
    exclusions: data.exclusions,
    exclusionScore: data.exclusionScore,
    chiffreAffaires: data.chiffreAffaires,
    franchise: data.franchise,
    plafond: data.plafond,
    primeAnnuelle: annual,
    primeMensuelle: primeEcheanceDecennale(annual, "mensuel"),
    primeTrimestrielle: primeEcheanceDecennale(annual, "trimestriel"),
    modePaiement: "prelevement",
    periodicitePrelevement: periodicite,
    fraisGestionPrelevement: FRAIS_GESTION_PRELEVEMENT,
    ...(periodicite === "mensuel"
      ? { premierMoisPayeParCarte: true, prelevementsSuivantsSepaMensuel: true }
      : { premierTrimestrePayeParCarte: true, prelevementsSuivantsSepaTrimestriel: true }),
    dateEffet: isoToFrenchDate(start),
    dateEcheance: isoToFrenchDate(`${start.slice(0, 4)}-12-31`),
    insuranceProduct: "decennale",
    sourceContractId: contract.id,
    contractNumero: contract.numero,
    molliePaymentId: payment.id,
  }
}

export async function finalizeDecennaleCardAttestation(input: {
  userId: string
  contractNumero: string
  paymentId: string
  paidAt: Date
  amount: number
  periodicite?: string
}): Promise<"ready" | "review" | "manual_activation"> {
  const paymentMarker = `"molliePaymentId":${JSON.stringify(input.paymentId)}`
  for (let attempt = 0; ; attempt++) {
    try {
      return await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(402701, 2752)`
        if (await hasManualDecennaleOpening(input.userId, input.contractNumero, tx)) return "manual_activation"
        const byPayment = await tx.document.findFirst({
          where: { userId: input.userId, type: "attestation", data: { contains: paymentMarker } },
          select: { id: true },
        })
        if (byPayment) return "ready"
        if (!input.contractNumero) return "review"
        const contract = await loadSignedContratPaymentData(input.userId, input.contractNumero, tx)
        if (!contract) return "review"
        const data = buildPaidDecennaleAttestation(contract, {
          id: input.paymentId, paidAt: input.paidAt, amount: input.amount, periodicite: input.periodicite,
        })
        if (!data) return "review"
        // Les dossiers plateforme et historiques du même compte peuvent avoir des numéros distincts.
        const starts = frenchOrIsoToIso(String(data.dateEffet))
        const periodStart = starts ? manualActivationStart(starts) : null
        if (periodStart && await accountHasOverlappingManualDecennale(
          input.userId, periodStart, finValiditeDecennale(periodStart), tx,
        )) return "manual_activation"
        const byContract = await tx.document.findFirst({
          where: {
            userId: input.userId, type: "attestation",
            data: { contains: `"sourceContractId":${JSON.stringify(contract.id)}` },
          },
          select: { id: true },
        })
        if (byContract) return "ready"
        const prefix = `ATT-${calendarDateInParis(new Date()).slice(0, 4)}-`
        const docs = await tx.document.findMany({ where: { numero: { startsWith: prefix } }, select: { numero: true } })
        const numero = nextSerialNumero(prefix, docs.map((doc) => doc.numero))
        const verificationToken = randomBytes(16).toString("hex")
        await prepareCheckedDecennaleCertificate({ numero, data, verificationToken })
        await tx.document.create({
          data: {
            userId: input.userId,
            type: "attestation",
            numero,
            data: JSON.stringify(data),
            status: "valide",
            verificationToken,
          },
        })
        return "ready"
      }, { timeout: 15_000 })
    } catch (error) {
      if (attempt >= 2 || !(error && typeof error === "object" && "code" in error && error.code === "P2002")) throw error
    }
  }
}
