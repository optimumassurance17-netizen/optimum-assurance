import { prisma } from "@/lib/prisma"
import { Prisma } from "@/lib/prisma-client"
import { CONTRACT_STATUS } from "@/lib/insurance-contract-status"
import { listDecennaleCoverage, overlappingDecennaleCompanies } from "@/lib/decennale-company-contracts"
import {
  ANOMALY_DOCUMENT_EXCERPT_LIMIT,
  ANOMALY_SCAN_LIMITS as limits,
  REVIEWABLE_CONTRACT_STATUSES,
  buildGestionFinancialAnomalies,
  type AnomalyDocument,
  type AnomalyRow,
  type AnomalyScan,
} from "@/lib/gestion-financial-anomalies"

const userSelect = { select: { email: true, raisonSociale: true } } as const
const recent = [{ createdAt: "desc" }, { id: "desc" }] satisfies Prisma.PaymentOrderByWithRelationInput[]
const lifecycleEntry = {
  status: "paid", paidAt: { not: null }, molliePaymentId: { startsWith: "tr_", mode: "insensitive" },
} satisfies Prisma.ContractLifecyclePaymentWhereInput

type DocumentExcerpt = Omit<AnomalyDocument, "user"> & { email: string; raisonSociale: string | null }

function documentExcerpts([type, otherType]: readonly [string, string?], take: number) {
  return prisma.$queryRaw<DocumentExcerpt[]>`
    SELECT d.id, d.numero, d."userId", d.type, d.status, d."createdAt", u.email, u."raisonSociale",
      left(d.data, LEAST(
        ${ANOMALY_DOCUMENT_EXCERPT_LIMIT}::int,
        NULLIF(strpos(d.data, '"localSignedPdfBase64"'), 0) - 1,
        NULLIF(strpos(d.data, '"fallbackPdfBase64"'), 0) - 1
      )) AS data
    FROM "Document" d
    JOIN "User" u ON u.id = d."userId"
    WHERE d.type IN (${type}::text, ${otherType ?? null}::text) AND d.status = 'valide'
    ORDER BY d."createdAt" DESC, d.id DESC
    LIMIT ${take}
  `
}

/**
 * Même collecte bornée pour l'écran et le CSV. Un SELECT supplémentaire par source
 * (limit + 1) distingue un plafond atteint d'une collecte réellement tronquée.
 */
export async function loadGestionFinancialAnomalies() {
  const [invoices, signedContracts, platformContracts, payments, subscriptions] = await prisma.$transaction([
    documentExcerpts(["facture_do", "facture_decennale"], limits.factures + 1),
    documentExcerpts(["contrat"], limits.contratsSignes + 1),
    prisma.insuranceContract.findMany({
      where: {
        userId: { not: null },
        OR: [
          { productType: { in: ["decennale", "do"] }, status: { in: REVIEWABLE_CONTRACT_STATUSES } },
          {
            status: { in: [CONTRACT_STATUS.approved, CONTRACT_STATUS.paid, CONTRACT_STATUS.active] },
            lifecyclePayments: { some: lifecycleEntry },
          },
        ],
      },
      select: {
        id: true, contractNumber: true, userId: true, clientName: true, productType: true,
        projectAddress: true, createdAt: true, status: true, user: userSelect,
        lifecyclePayments: {
          where: lifecycleEntry,
          select: { id: true, molliePaymentId: true, amount: true, status: true, paidAt: true },
          orderBy: [{ paidAt: "desc" }, { id: "desc" }],
          take: limits.paiementsParContrat + 1,
        },
        storedDocuments: { where: { type: "certificate" }, select: { id: true }, take: 1 },
      },
      orderBy: recent,
      take: limits.contrats + 1,
    }),
    // Garder les paiements qui peuvent écarter un pointage ou un incident SEPA,
    // pas seulement les écritures à vérifier.
    prisma.payment.findMany({
      select: {
        id: true, userId: true, user: userSelect, molliePaymentId: true, amount: true,
        status: true, metadata: true, createdAt: true, paidAt: true,
      },
      orderBy: recent,
      take: limits.paiements + 1,
    }),
    prisma.sepaSubscription.findMany({
      where: { status: { in: ["active", "failed"] }, lastError: { not: null }, primeAnnuelle: { gt: 0 } },
      select: {
        id: true, userId: true, user: userSelect, status: true, primeAnnuelle: true, periodicite: true,
        firstTrimesterPaidAt: true, trimestresSepaPayes: true, updatedAt: true, lastError: true, sepaPendingPaymentId: true,
      },
      orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
      take: limits.sepa + 1,
    }),
  ], { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead })

  const scans: AnomalyScan[] = []
  function bounded<T>(label: string, rows: T[], limit: number): T[] {
    scans.push({ label, examined: Math.min(rows.length, limit), limit, limited: rows.length > limit })
    return rows.slice(0, limit)
  }
  const asDocument = ({ email, raisonSociale, ...doc }: DocumentExcerpt): AnomalyDocument => ({
    ...doc, user: { email, raisonSociale },
  })
  const invoiceRows = bounded("Factures DO et décennales valides", invoices, limits.factures).map(asDocument)
  const signedRows = bounded("Documents de contrat valides", signedContracts, limits.contratsSignes).map(asDocument)
  const platformRows = bounded("Contrats plateforme éligibles", platformContracts, limits.contrats)
  const paymentRows = bounded("Écritures client", payments, limits.paiements)
  const subscriptionRows = bounded("Mandats avec incident inscrit", subscriptions, limits.sepa)
  const maxEntries = platformRows.reduce((max, contract) => Math.max(max, contract.lifecyclePayments.length), 0)
  scans.push({
    label: "Écritures plateforme par contrat (maximum observé)", examined: Math.min(maxEntries, limits.paiementsParContrat),
    limit: limits.paiementsParContrat, limited: maxEntries > limits.paiementsParContrat,
  })
  const companyConflicts = overlappingDecennaleCompanies(await listDecennaleCoverage()).map((group): AnomalyRow => ({
    id: `decennale-siren:${group[0].siren}`,
    category: "contrats",
    client: `SIREN ${group[0].siren}`,
    item: "Périodes décennales qui se chevauchent",
    reason: "Plusieurs contrats rattachés au même SIREN sur une période commune. Aucun contrat n’a été modifié.",
    at: new Date(Math.max(...group.map(({ createdAt }) => createdAt.getTime()))).toISOString(),
    links: group.flatMap(({ id, userId, reference, source }) => source === "document"
      ? [{ label: reference, href: `/gestion/documents/${encodeURIComponent(id)}` }]
      : userId ? [{ label: reference, href: `/gestion/clients/${encodeURIComponent(userId)}#assurance-client-${encodeURIComponent(id)}` }] : []),
  }))
  return buildGestionFinancialAnomalies({
    invoices: invoiceRows,
    signedContracts: signedRows,
    contracts: platformRows.map(({ storedDocuments, lifecyclePayments, ...contract }) => ({
      ...contract, hasCertificate: storedDocuments.length > 0, lifecyclePayments: lifecyclePayments.slice(0, limits.paiementsParContrat),
    })),
    payments: paymentRows,
    subscriptions: subscriptionRows,
    scans,
    companyConflicts,
  })
}
