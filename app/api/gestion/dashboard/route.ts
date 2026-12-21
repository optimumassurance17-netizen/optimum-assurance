import { NextResponse } from "next/server"
import { Prisma } from "@/lib/prisma-client"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { isAdmin } from "@/lib/admin"
import { prisma } from "@/lib/prisma"
import { normalizeRcFabriquantLeadStatut } from "@/lib/rc-fabriquant-lead-statuts"
import { CONTRACT_STATUS } from "@/lib/insurance-contract-status"
import { stripSignatureBinariesFromJsonString } from "@/lib/esign/local-signature-fallback"
import {
  loadDocumentExcerpts,
  loadRecentPendingSignatureExcerpts,
  type DocumentListExcerpt,
} from "@/lib/client-dossier-excerpt"
import { loadEcheancesASuivre } from "@/lib/client-echeance-service"
import { collapseSettledCardLinkPayments } from "@/lib/client-echeances"
import { buildGestionPaymentReview } from "@/lib/gestion-payment-review"
import { isDecennaleContractData } from "@/lib/decennale-contract-data"
import { adminActivityClientHref, adminActivityLabel } from "@/lib/admin-activity-label"
import { DDA_AUDIT_ACTIONS } from "@/lib/dda-labels"
import { latestSignatureReminderByRequest } from "@/lib/signature-reminder"
import {
  leadHasIssuedDoQuote,
  readDoLeadCompanyName,
  selectDoDevisDashboardActions,
  sortRequestsByArrival,
} from "@/lib/devis-do-lead"
import { isDisplayedQuoteExpired } from "@/lib/quote-validity"
import { sortBySubscriptionOrder } from "@/lib/subscription-order"
import { indicesParcoursDecennale } from "@/lib/parcours-decennale-lookup"
import {
  emailParcours,
  PARCOURS_DECENNALE_VIDE,
  statutParcoursDecennale,
} from "@/lib/parcours-decennale"

/** Message utilisateur + code Prisma pour le support (logs Vercel). */
function errorPayloadForDashboard(error: unknown): { error: string; prismaCode?: string; debugMessage?: string } {
  let prismaCode: string | undefined
  let message =
    "Impossible de charger le tableau de bord. Consultez les logs Vercel (fonction /api/gestion/dashboard)."

  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    prismaCode = error.code
    if (error.code === "P1001" || error.code === "P1002") {
      message =
        "Connexion à la base de données refusée ou serveur injoignable. Vérifiez DATABASE_URL sur Vercel et que Postgres (Supabase) autorise les connexions depuis Vercel."
    } else if (error.code === "P1017") {
      message =
        "La connexion à la base a été fermée (souvent timeout). Réessayez dans un instant."
    } else if (error.code === "P2021") {
      message =
        "Table absente : appliquez les migrations Prisma sur cette base (npx prisma migrate deploy sur l’URL de prod)."
    } else if (error.code === "P2022") {
      message =
        "Colonne absente : le schéma Prisma ne correspond pas à la base — migrations à jour ?"
    }
  } else if (error instanceof Prisma.PrismaClientInitializationError) {
    prismaCode = error.errorCode
    message =
      "Client base de données non initialisé : DATABASE_URL manquant, invalide ou base inaccessible."
  } else if (error instanceof Prisma.PrismaClientRustPanicError) {
    message = "Erreur interne du moteur Prisma. Relancez le déploiement ou vérifiez les logs Vercel."
  }

  const out: { error: string; prismaCode?: string; debugMessage?: string } = { error: message }
  if (prismaCode) out.prismaCode = prismaCode
  if (process.env.NODE_ENV === "development" && error instanceof Error && error.message) {
    out.debugMessage = error.message
  }
  return out
}

/** Vercel Pro : jusqu’à 60 s ; Hobby plafonne souvent à 10 s. */
export const maxDuration = 60

/** Limite les listes CRM pour éviter timeouts Vercel / réponses JSON énormes. */
const DASH_LIST_LIMIT = 3000
const DASH_SEPA_LIMIT = 200
const DASH_CONTRACT_LIMIT = 150
const DASH_CONTRACT_PAYMENT_LIMIT = 8

/**
 * Signature et contrats s'ouvrent sur la section de la fiche qui contient l'action.
 * Sans fiche, on reste sur la liste du tableau de bord.
 */
function ficheSectionHref(
  userId: string | null | undefined,
  ficheHash: string,
  listHash: string
): string {
  const id = typeof userId === "string" ? userId.trim() : ""
  if (!id) return listHash
  const hash = ficheHash.startsWith("#") ? ficheHash : `#${ficheHash}`
  return `/gestion/clients/${id}${hash}`
}
/** Pour le calcul des stats DO (sommes JSON) — plafond pour ne pas charger 100k lignes. */
const DO_STATS_ATTESTATIONS_CAP = 10_000
const CONVERSION_EVENTS = [
  "devis_started",
  "devis_completed",
  "do_devis_started",
  "do_devis_completed",
  "souscription_started",
  "souscription_completed",
  "account_created",
  "signature_started",
  "signature_completed",
  "mandat_sepa_started",
  "mandat_sepa_completed",
  "payment_started",
  "payment_redirected",
] as const

function startOfUtcDay(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()))
}

function parseAdminLogDetails(raw: string | null | undefined): Record<string, unknown> {
  if (!raw?.trim()) return {}
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {}
    return parsed as Record<string, unknown>
  } catch {
    return {}
  }
}

function ratio(numerator: number, denominator: number): number | null {
  if (denominator <= 0) return null
  return Math.round((numerator / denominator) * 1000) / 10
}

function conversionProductFromDetails(details: Record<string, unknown>): "decennale" | "do" | "rc_fabriquant" | "unknown" {
  const product = details.product
  if (product === "decennale" || product === "do" || product === "rc_fabriquant") return product
  return "unknown"
}

function buildConversionFunnel(logs: { action: string; details: string | null; createdAt: Date }[]) {
  const counts = Object.fromEntries(CONVERSION_EVENTS.map((event) => [event, 0])) as Record<
    (typeof CONVERSION_EVENTS)[number],
    number
  >
  const byProduct = {
    decennale: 0,
    do: 0,
    rc_fabriquant: 0,
    unknown: 0,
  }
  let lastEventAt: Date | null = null

  for (const log of logs) {
    const event = log.action.replace(/^conversion_/, "") as (typeof CONVERSION_EVENTS)[number]
    if (event in counts) counts[event] += 1
    const product = conversionProductFromDetails(parseAdminLogDetails(log.details))
    byProduct[product] += 1
    if (!lastEventAt || log.createdAt > lastEventAt) lastEventAt = log.createdAt
  }

  return {
    windowDays: 30,
    total: logs.length,
    lastEventAt: lastEventAt?.toISOString() ?? null,
    counts,
    byProduct,
    rates: {
      devisCompletion: ratio(counts.devis_completed, counts.devis_started),
      doDevisCompletion: ratio(counts.do_devis_completed, counts.do_devis_started),
      souscriptionCompletion: ratio(counts.souscription_completed, counts.souscription_started),
      accountFromSouscription: ratio(counts.account_created, counts.souscription_completed),
      signatureCompletion: ratio(counts.signature_completed, counts.signature_started),
      mandatCompletion: ratio(counts.mandat_sepa_completed, counts.mandat_sepa_started),
      paymentRedirect: ratio(counts.payment_redirected, counts.payment_started),
    },
  }
}

function normalizeInternalPath(path: string): string {
  const trimmed = path.trim()
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return "/espace-client"
  return trimmed.slice(0, 512)
}

function buildClientLoginPath(productType: string): string {
  const normalized = productType.trim().toLowerCase()
  const destination =
    normalized === "decennale"
      ? "/signature"
      : normalized === "rc_fabriquant" || normalized === "rc-fabriquant"
        ? "/espace-client/rcpro"
        : normalized === "assurance_titre" || normalized === "assurance-titre"
          ? "/espace-client/assurance-titre"
          : "/espace-client"
  return `/connexion?callbackUrl=${encodeURIComponent(destination)}`
}

const DDA_TRACKED_CONTRACT_PRODUCTS = new Set([
  "decennale",
  "do",
  "dommage-ouvrage",
  "dommage_ouvrage",
  "rc_fabriquant",
  "rc-fabriquant",
  "assurance_titre",
  "assurance-titre",
])

function formatDdaProductLabel(productType: string): string {
  const normalized = productType.trim().toLowerCase()
  if (normalized === "do" || normalized === "dommage-ouvrage" || normalized === "dommage_ouvrage") {
    return "Dommage-ouvrage"
  }
  if (normalized === "rc_fabriquant" || normalized === "rc-fabriquant") return "RC Fabriquant"
  if (normalized === "assurance_titre" || normalized === "assurance-titre") return "Assurance titre"
  if (normalized === "decennale") return "Décennale"
  return "Assurance"
}

function parseJsonObject(raw: string | null | undefined): Record<string, unknown> {
  if (!raw?.trim()) return {}
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {}
    return parsed as Record<string, unknown>
  } catch {
    return {}
  }
}

function isSchemaDriftError(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    (error.code === "P2021" || error.code === "P2022")
  )
}

async function withSchemaDriftFallback<T>(fn: () => Promise<T>, fallbackValue: T): Promise<T> {
  try {
    return await fn()
  } catch (error) {
    if (isSchemaDriftError(error)) {
      return fallbackValue
    }
    throw error
  }
}

async function fetchSepaSubscriptions() {
  const query = { orderBy: { updatedAt: "desc" }, take: DASH_SEPA_LIMIT } as const
  const select = {
    id: true,
    userId: true,
    status: true,
    mollieCustomerId: true,
    mollieMandateId: true,
    primeAnnuelle: true,
    trimestresSepaPayes: true,
    firstTrimesterPaidAt: true,
    nextSepaDue: true,
    lastError: true,
    sepaPendingPaymentId: true,
    updatedAt: true,
  } as const
  try {
    return await prisma.sepaSubscription.findMany({ ...query, select: { ...select, periodicite: true } })
  } catch (error) {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2022") throw error
    // Avant l’ajout de la colonne, tous les échéanciers stockés étaient trimestriels.
    const subscriptions = await prisma.sepaSubscription.findMany({ ...query, select })
    return subscriptions.map((sub) => ({ ...sub, periodicite: "trimestriel" }))
  }
}

async function findDecennalePaymentsWithoutMandate(
  payments: {
    userId: string
    molliePaymentId: string
    status: string
    paidAt: Date | null
    metadata: string | null
    user: { email: string; raisonSociale: string | null }
  }[],
  documents: DocumentListExcerpt[]
) {
  const currentContracts = new Map<string, DocumentListExcerpt>()
  for (const doc of documents) {
    if (doc.type !== "contrat" || !isDecennaleContractData(doc.data)) continue
    const current = currentContracts.get(doc.userId)
    if (!current || doc.createdAt > current.createdAt) currentContracts.set(doc.userId, doc)
  }

  const candidates = new Map<string, { contract: DocumentListExcerpt; paidAt: Date; label: string }>()
  for (const payment of payments) {
    const contract = currentContracts.get(payment.userId)
    if (contract?.status !== "valide" || payment.status !== "paid" || !payment.paidAt ||
        payment.paidAt < contract.createdAt || !/^(?:tr|pl)_[A-Za-z0-9]+$/.test(payment.molliePaymentId)) continue
    const metadata = parseJsonObject(payment.metadata)
    // Même intention d'ouverture que le webhook ; sans référence ou trace SEPA explicite,
    // ne pas assimiler un ancien règlement ou une saisie manuelle au parcours carte + SEPA.
    if (metadata.type !== "decennale_premier_trimestre" ||
        (metadata.premierPaiementCarte !== "true" && metadata.premierPaiementCarte !== true) ||
        typeof metadata.iban !== "string" || !metadata.iban.trim() ||
        typeof metadata.contractNumero !== "string" || metadata.contractNumero.trim() !== contract.numero) continue
    const candidate = candidates.get(payment.userId)
    if (!candidate || payment.paidAt > candidate.paidAt) {
      candidates.set(payment.userId, {
        contract,
        paidAt: payment.paidAt,
        label: payment.user.raisonSociale || payment.user.email,
      })
    }
  }
  if (candidates.size === 0) return []

  // Ne pas déduire l’absence de mandat de la liste des 200 échéanciers visibles.
  return withSchemaDriftFallback(async () => {
    const subscriptions = await prisma.sepaSubscription.findMany({
      where: { userId: { in: [...candidates.keys()] } },
      select: { userId: true, mollieMandateId: true, status: true },
    })
    for (const sub of subscriptions) {
      if (sub.mollieMandateId?.trim() || sub.status === "cancelled") candidates.delete(sub.userId)
    }
    return [...candidates.values()]
  }, [])
}

function inferProductTypeFromDocumentData(
  rawData: string | null | undefined
): "decennale" | "do" | "rc_fabriquant" | "assurance_titre" {
  const data = parseJsonObject(rawData)
  const normalized = typeof data.insuranceProduct === "string"
    ? data.insuranceProduct.trim().toLowerCase()
    : typeof data.productType === "string"
      ? data.productType.trim().toLowerCase()
      : ""
  if (normalized === "do" || normalized === "dommage-ouvrage" || normalized === "dommage_ouvrage") return "do"
  if (normalized === "rc_fabriquant" || normalized === "rc-fabriquant") return "rc_fabriquant"
  if (normalized === "assurance_titre" || normalized === "assurance-titre") return "assurance_titre"
  return "decennale"
}

function parseLeadCompanyName(rawData: string | null | undefined): string | null {
  const data = parseJsonObject(rawData)
  if (typeof data.raisonSociale === "string" && data.raisonSociale.trim()) {
    return data.raisonSociale.trim().slice(0, 160)
  }
  return null
}

async function fetchDevisRcFabriquantLeadsSafe() {
  return withSchemaDriftFallback(async () => {
    // Sélection minimale compatible avec les schémas plus anciens (sans colonnes WhatsApp).
    const rows = await prisma.devisRcFabriquantLead.findMany({
      select: {
        id: true,
        email: true,
        data: true,
        statut: true,
        notesInternes: true,
        primeProposee: true,
        propositionEnvoyeeAt: true,
        createdAt: true,
        updatedAt: true,
      },
      orderBy: { createdAt: "desc" },
      take: 50,
    })
    return rows.map((row) => ({
      ...row,
      lastWhatsappClickAt: null,
      lastWhatsappSource: null,
      lastWhatsappRef: null,
    }))
  }, [] as Array<{
    id: string
    email: string
    data: string
    statut: string
    notesInternes: string | null
    primeProposee: number | null
    propositionEnvoyeeAt: Date | null
    createdAt: Date
    updatedAt: Date
    lastWhatsappClickAt: null
    lastWhatsappSource: null
    lastWhatsappRef: null
  }>)
}

async function fetchUsersDoQuestionnaireRowsSafe() {
  try {
    return await prisma.user.findMany({
      where: {
        OR: [{ doInitialQuestionnaireJson: { not: null } }, { doEtudeQuestionnaireJson: { not: null } }],
      },
      select: {
        id: true,
        doInitialQuestionnaireJson: true,
        doEtudeQuestionnaireJson: true,
      },
      take: DASH_LIST_LIMIT,
    })
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      (error.code === "P2022" || error.code === "P2021")
    ) {
      // Compatibilité temporaire si ces colonnes ne sont pas encore présentes en prod.
      return []
    }
    throw error
  }
}

/** E-mails pour lesquels un devis dommage ouvrage est déjà émis (document ou contrat). */
async function fetchDoQuotedEmails(): Promise<Set<string>> {
  try {
    const [documents, contracts] = await Promise.all([
      prisma.document.findMany({
        where: { type: "devis_do" },
        select: { user: { select: { email: true } } },
        take: DASH_LIST_LIMIT,
      }),
      prisma.insuranceContract.findMany({
        where: { productType: "do", doProjectId: null },
        select: { user: { select: { email: true } } },
        take: DASH_LIST_LIMIT,
      }),
    ])
    const emails = new Set<string>()
    for (const row of documents) {
      const email = row.user?.email?.trim().toLowerCase()
      if (email) emails.add(email)
    }
    for (const row of contracts) {
      const email = row.user?.email?.trim().toLowerCase()
      if (email) emails.add(email)
    }
    return emails
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      (error.code === "P2021" || error.code === "P2022")
    ) {
      return new Set()
    }
    throw error
  }
}

export async function GET() {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user?.id || !isAdmin(session)) {
      return NextResponse.json({ error: "Accès refusé" }, { status: 403 })
    }
    const now = new Date()
    const ddaConsentWindowStart = new Date(now.getTime() - 72 * 60 * 60 * 1000)
    const ddaEventWindowStart = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000)
    const conversionWindowStart = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000)

    const [
      users,
      documents,
      payments,
      avenantFees,
      devisDoLeads,
      devisRcFabriquantLeads,
      devisAssuranceTitreLeads,
      devisEtudeLeads,
      resiliationLogs,
      adminActivityLogs,
      resiliationRequests,
      doStats,
      devisLeads,
      devisDrafts,
      pendingSignaturesRaw,
      sepaSubscriptionsData,
      insuranceContractsCount,
      insuranceContractsData,
      usersDoQuestionnaireRows,
      recentDdaConsents,
      recentDdaEvents,
      conversionLogs,
    ] = await Promise.all([
      prisma.user.findMany({
        select: {
          id: true,
          email: true,
          raisonSociale: true,
          siret: true,
          createdAt: true,
        },
        orderBy: { createdAt: "desc" },
        take: DASH_LIST_LIMIT,
      }),
      loadDocumentExcerpts({ limit: DASH_LIST_LIMIT }),
      prisma.payment.findMany({
        include: { user: { select: { email: true, raisonSociale: true } } },
        orderBy: { createdAt: "desc" },
        take: DASH_LIST_LIMIT,
      }),
      prisma.avenantFee.findMany({
        where: { status: "pending" },
        include: { user: { select: { email: true, raisonSociale: true } } },
      }),
      prisma.devisDommageOuvrageLead.findMany({
        orderBy: { createdAt: "desc" },
        take: DASH_LIST_LIMIT,
        select: {
          id: true, email: true, data: true, coutTotal: true, createdAt: true, userId: true, submissionKey: true,
          contract: { select: { id: true } },
        },
      }),
      fetchDevisRcFabriquantLeadsSafe(),
      withSchemaDriftFallback(
        () =>
          prisma.devisAssuranceTitreLead.findMany({
            orderBy: { createdAt: "desc" },
            take: 50,
          }),
        []
      ),
      withSchemaDriftFallback(
        () =>
          prisma.devisEtudeLead.findMany({
            where: { statut: "pending" },
            orderBy: { createdAt: "desc" },
            take: 50,
          }),
        []
      ),
      withSchemaDriftFallback(
        () =>
          prisma.resiliationLog.findMany({
            select: {
              id: true,
              adminEmail: true,
              motif: true,
              createdAt: true,
              document: {
                select: {
                  type: true,
                  numero: true,
                  user: { select: { email: true, raisonSociale: true } },
                },
              },
            },
            orderBy: { createdAt: "desc" },
            take: 50,
          }),
        []
      ),
      withSchemaDriftFallback(
        () =>
          prisma.adminActivityLog.findMany({
            where: { action: { not: { startsWith: "conversion_" } } },
            orderBy: { createdAt: "desc" },
            take: 100,
          }),
        []
      ),
      withSchemaDriftFallback(
        () =>
          prisma.resiliationRequest.findMany({
            where: { status: "pending" },
            select: {
              id: true,
              motif: true,
              createdAt: true,
              document: {
                select: {
                  id: true,
                  type: true,
                  numero: true,
                  user: { select: { email: true, raisonSociale: true } },
                },
              },
            },
            orderBy: { createdAt: "asc" },
          }),
        []
      ),
      (async () => {
        const [attestationsTotal, facturesCount, attestationsDo] = await Promise.all([
          prisma.document.count({ where: { type: "attestation_do" } }),
          prisma.document.count({ where: { type: { in: ["facture_do", "facture_decennale"] } } }),
          prisma.document.findMany({
            where: { type: "attestation_do" },
            select: { data: true },
            orderBy: { createdAt: "desc" },
            take: DO_STATS_ATTESTATIONS_CAP,
          }),
        ])
        let primesTotal = 0
        let closCouvertCount = 0
        for (const d of attestationsDo) {
          try {
            const data = JSON.parse(d.data) as { primeAnnuelle?: number; closCouvert?: boolean }
            primesTotal += data.primeAnnuelle ?? 0
            if (data.closCouvert === true) closCouvertCount++
          } catch {
            /* ignore */
          }
        }
        return {
          attestationsCount: attestationsTotal,
          facturesCount,
          primesTotal,
          closCouvertCount,
          /** Sur l’échantillon chargé (plafonné), cohérent avec primes / clos. */
          doCompletCount: attestationsDo.length - closCouvertCount,
        }
      })(),
      prisma.devisLead.findMany({
        orderBy: { createdAt: "desc" },
        take: 100,
      }),
      withSchemaDriftFallback(
        () =>
          prisma.devisDraft.findMany({
            orderBy: { createdAt: "desc" },
            take: 40,
            select: {
              id: true,
              token: true,
              email: true,
              produit: true,
              expiresAt: true,
              createdAt: true,
            },
          }),
        []
      ),
      withSchemaDriftFallback(
        () =>
          loadRecentPendingSignatureExcerpts({ limit: 25 }),
        []
      ),
      withSchemaDriftFallback(fetchSepaSubscriptions, null),
      withSchemaDriftFallback(() => prisma.insuranceContract.count(), 0),
      withSchemaDriftFallback(
        () =>
          prisma.insuranceContract.findMany({
            orderBy: { createdAt: "desc" },
            take: DASH_CONTRACT_LIMIT,
            select: {
              id: true,
              contractNumber: true,
              productType: true,
              exclusionsJson: true,
              clientName: true,
              siret: true,
              address: true,
              activitiesJson: true,
              projectName: true,
              projectAddress: true,
              constructionNature: true,
              userId: true,
              premium: true,
              status: true,
              paidAt: true,
              rejectedReason: true,
              validUntil: true,
              createdAt: true,
              user: { select: { id: true, email: true, raisonSociale: true } },
              lifecyclePayments: {
                orderBy: { createdAt: "desc" },
                take: DASH_CONTRACT_PAYMENT_LIMIT,
                select: {
                  id: true,
                  molliePaymentId: true,
                  amount: true,
                  status: true,
                  paidAt: true,
                  createdAt: true,
                },
              },
              storedDocuments: {
                where: { type: "certificate" },
                take: 1,
                select: { id: true },
              },
            },
          }),
        null
      ),
      fetchUsersDoQuestionnaireRowsSafe(),
      withSchemaDriftFallback(
        () =>
          prisma.devoirConseilLog.findMany({
            where: {
              acceptedAt: { gte: ddaConsentWindowStart },
            },
            select: {
              id: true,
              userId: true,
              email: true,
              produit: true,
              page: true,
              acceptedAt: true,
            },
            orderBy: { acceptedAt: "desc" },
            take: DASH_LIST_LIMIT,
          }),
        []
      ),
      withSchemaDriftFallback(
        () =>
          prisma.adminActivityLog.findMany({
            where: {
              createdAt: { gte: ddaEventWindowStart },
              action: { in: [...DDA_AUDIT_ACTIONS] },
            },
            select: {
              id: true,
              action: true,
              targetType: true,
              targetId: true,
              details: true,
              createdAt: true,
            },
            orderBy: { createdAt: "desc" },
            take: DASH_LIST_LIMIT,
          }),
        []
      ),
      withSchemaDriftFallback(
        () =>
          prisma.adminActivityLog.findMany({
            where: {
              createdAt: { gte: conversionWindowStart },
              action: { startsWith: "conversion_" },
              NOT: { action: { startsWith: "conversion_do_quote_" } },
            },
            select: { action: true, details: true, createdAt: true },
            orderBy: { createdAt: "desc" },
            take: DASH_LIST_LIMIT,
          }),
        []
      ),
    ])

    const doQuestionnaireByUserId = new Map<
      string,
      { doQuestionnaireInitial: boolean; doQuestionnaireEtude: boolean }
    >()
    for (const row of usersDoQuestionnaireRows) {
      doQuestionnaireByUserId.set(row.id, {
        doQuestionnaireInitial: Boolean(row.doInitialQuestionnaireJson?.trim()),
        doQuestionnaireEtude: Boolean(row.doEtudeQuestionnaireJson?.trim()),
      })
    }
    const usersWithDoFlags = users.map((u) => {
      const flags = doQuestionnaireByUserId.get(u.id)
      return {
        ...u,
        doQuestionnaireInitial: flags?.doQuestionnaireInitial ?? false,
        doQuestionnaireEtude: flags?.doQuestionnaireEtude ?? false,
      }
    })

    const sepaSubscriptions = sepaSubscriptionsData ?? []
    const insuranceContractsList = insuranceContractsData ?? []
    const pendingUserIds = [...new Set(pendingSignaturesRaw.map((p) => p.userId))]
    const sepaUserIds = [...new Set(sepaSubscriptions.map((s) => s.userId))]
    const pendingUsers =
      pendingUserIds.length > 0
        ? await prisma.user.findMany({
            where: { id: { in: pendingUserIds } },
            select: { id: true, email: true, raisonSociale: true },
          })
        : []
    const sepaUsers =
      sepaUserIds.length > 0
        ? await prisma.user.findMany({
            where: { id: { in: sepaUserIds } },
            select: { id: true, email: true, raisonSociale: true },
          })
        : []
    const pendingUserById = Object.fromEntries(pendingUsers.map((u) => [u.id, u]))
    const sepaUserById = Object.fromEntries(sepaUsers.map((u) => [u.id, u]))
    const signatureReminderLogs =
      pendingSignaturesRaw.length === 0
        ? []
        : await withSchemaDriftFallback(
            () =>
              prisma.adminActivityLog.findMany({
                where: {
                  OR: [
                    {
                      action: "signature_relance_manuelle",
                      targetType: "user",
                      targetId: { in: pendingUserIds },
                    },
                    {
                      action: "cron_signature_reminder_client_sent",
                      targetType: "pending_signature",
                      targetId: { in: pendingSignaturesRaw.map((row) => row.signatureRequestId) },
                    },
                  ],
                },
                select: { action: true, targetType: true, targetId: true, details: true, createdAt: true },
                orderBy: { createdAt: "desc" },
                take: 300,
              }),
            []
          )
    const remindedAtByRequest = latestSignatureReminderByRequest(signatureReminderLogs)
    const pendingSignatures = pendingSignaturesRaw.map((p) => {
      let signatureFlow: "custom_pdf" | "decennale" | "do_quote" = "decennale"
      let signatureFlowLabel: string | undefined
      const ageHours = Math.max(0, Math.floor((now.getTime() - p.createdAt.getTime()) / (60 * 60 * 1000)))
      const expired = isDisplayedQuoteExpired(p.createdAt, now)
      try {
        const j = JSON.parse(p.contractData || "{}") as Record<string, unknown>
        if (j.doQuoteFlow === true) {
          signatureFlow = "do_quote"
          signatureFlowLabel = "Devis dommage ouvrage"
        } else if (j.customUploadedDevisFlow === true) {
          signatureFlow = "custom_pdf"
          const pl = typeof j.produitLabel === "string" ? j.produitLabel.trim() : ""
          signatureFlowLabel = pl ? pl.slice(0, 120) : undefined
        }
      } catch {
        /* ignore */
      }
      return {
        id: p.id,
        signatureRequestId: p.signatureRequestId,
        contractNumero: p.contractNumero,
        createdAt: p.createdAt,
        userId: p.userId,
        user: pendingUserById[p.userId] ?? null,
        signatureFlow,
        signatureFlowLabel,
        ageHours,
        remindedAt: remindedAtByRequest.get(p.signatureRequestId) ?? null,
        expired,
        repairEligible: ageHours >= 24 && !expired,
      }
    })
    const sepaSubscriptionsRows = sepaSubscriptions.map((s) => ({
      id: s.id,
      userId: s.userId,
      user: sepaUserById[s.userId] ?? null,
      status: s.status,
      mollieCustomerId: s.mollieCustomerId,
      mollieMandateId: s.mollieMandateId,
      primeAnnuelle: s.primeAnnuelle,
      periodicite: s.periodicite ?? "trimestriel",
      trimestresSepaPayes: s.trimestresSepaPayes,
      firstTrimesterPaidAt: s.firstTrimesterPaidAt,
      nextSepaDue: s.nextSepaDue,
      lastError: s.lastError,
      sepaPendingPaymentId: s.sepaPendingPaymentId,
      updatedAt: s.updatedAt,
    }))
    const insuranceContracts = insuranceContractsList.map(({ storedDocuments, ...contract }) => ({
      ...contract,
      hasCertificate: storedDocuments.length > 0,
    }))
    const paymentReview = buildGestionPaymentReview({
      payments,
      subscriptions: sepaSubscriptionsRows,
      contracts: insuranceContracts,
      scanLimited: !sepaSubscriptionsData || !insuranceContractsData ||
        payments.length >= DASH_LIST_LIMIT || sepaSubscriptions.length >= DASH_SEPA_LIMIT ||
        insuranceContractsCount > insuranceContracts.length ||
        insuranceContracts.length >= DASH_CONTRACT_LIMIT ||
        insuranceContracts.some((contract) => contract.lifecyclePayments.length >= DASH_CONTRACT_PAYMENT_LIMIT),
    })

    const rcLeadEmails = [
      ...new Set(
        devisRcFabriquantLeads
          .map((lead) => lead.email.trim().toLowerCase())
          .filter((email) => email.length > 0)
      ),
    ]
    const rcLeadUsers =
      rcLeadEmails.length > 0
        ? await prisma.user.findMany({
            where: { email: { in: rcLeadEmails } },
            select: { id: true, email: true, raisonSociale: true },
          })
        : []
    const rcLeadUserByEmail = new Map(
      rcLeadUsers.map((u) => [u.email.trim().toLowerCase(), u] as const)
    )
    const rcLeadIds = devisRcFabriquantLeads.map((lead) => lead.id)
    const rcFabLeadActivityLogs =
      rcLeadIds.length > 0
        ? await withSchemaDriftFallback(
            () =>
              prisma.adminActivityLog.findMany({
                where: {
                  targetType: "DevisRcFabriquantLead",
                  targetId: { in: rcLeadIds },
                  action: { in: ["rc_fabriquant_proposition_email", "rc_fabriquant_etude_signature_sent"] },
                },
                orderBy: { createdAt: "desc" },
                select: { action: true, targetId: true, details: true, createdAt: true },
                take: 400,
              }),
            []
          )
        : []
    const rcFabTraceByLeadId = new Map<
      string,
      {
        proposition?: { copySent: boolean; at: Date }
        signature?: { copySent: boolean; at: Date }
      }
    >()
    for (const log of rcFabLeadActivityLogs) {
      const leadId = typeof log.targetId === "string" ? log.targetId : ""
      if (!leadId) continue
      const current = rcFabTraceByLeadId.get(leadId) ?? {}
      const details = parseAdminLogDetails(log.details)
      const copySent = details.copySent === true
      if (log.action === "rc_fabriquant_proposition_email" && !current.proposition) {
        current.proposition = { copySent, at: log.createdAt }
      }
      if (log.action === "rc_fabriquant_etude_signature_sent" && !current.signature) {
        current.signature = { copySent, at: log.createdAt }
      }
      rcFabTraceByLeadId.set(leadId, current)
    }
    const devisRcFabriquantLeadsWithUser = devisRcFabriquantLeads.map((lead) => {
      const trace = rcFabTraceByLeadId.get(lead.id)
      const ageHours = Math.max(0, Math.floor((Date.now() - lead.createdAt.getTime()) / (60 * 60 * 1000)))
      return {
        ...lead,
        slaHours: ageHours,
        slaLevel: ageHours >= 72 ? "critical" : ageHours >= 24 ? "warning" : "ok",
        matchedUser: rcLeadUserByEmail.get(lead.email.trim().toLowerCase()) ?? null,
        copyTrace: trace
          ? {
              proposition: trace.proposition
                ? {
                    copySent: trace.proposition.copySent,
                    sentAt: trace.proposition.at.toISOString(),
                  }
                : null,
              signature: trace.signature
                ? {
                    copySent: trace.signature.copySent,
                    sentAt: trace.signature.at.toISOString(),
                  }
                : null,
            }
          : null,
      }
    })
    const titleLeadEmails = [
      ...new Set(
        devisAssuranceTitreLeads
          .map((lead) => lead.email.trim().toLowerCase())
          .filter((email) => email.length > 0)
      ),
    ]
    const titleLeadUsers =
      titleLeadEmails.length > 0
        ? await prisma.user.findMany({
            where: { email: { in: titleLeadEmails } },
            select: { id: true, email: true, raisonSociale: true },
          })
        : []
    const titleLeadUserByEmail = new Map(
      titleLeadUsers.map((u) => [u.email.trim().toLowerCase(), u] as const)
    )
    const devisAssuranceTitreLeadsWithUser = devisAssuranceTitreLeads.map((lead) => ({
      ...lead,
      matchedUser: titleLeadUserByEmail.get(lead.email.trim().toLowerCase()) ?? null,
    }))

    const todayStart = startOfUtcDay(now)
    const reminder24hMs = 24 * 60 * 60 * 1000
    const overdue72hMs = 72 * 60 * 60 * 1000
    const recentDdaConsentUserIds = new Set(
      recentDdaConsents.map((row) => (typeof row.userId === "string" ? row.userId : "")).filter(Boolean)
    )
    const recentDdaConsentEmails = new Set(
      recentDdaConsents
        .map((row) => (typeof row.email === "string" ? row.email.trim().toLowerCase() : ""))
        .filter(Boolean)
    )
    const ddaEventContractIds = new Set(
      recentDdaEvents
        .filter((row) => row.targetType === "insurance_contract" && typeof row.targetId === "string")
        .map((row) => row.targetId as string)
    )
    const ddaEventDocumentIds = new Set(
      recentDdaEvents
        .filter((row) => row.targetType === "document" && typeof row.targetId === "string")
        .map((row) => row.targetId as string)
    )
    const ddaEventLeadIds = new Set(
      recentDdaEvents
        .filter((row) => row.targetType === "DevisRcFabriquantLead" && typeof row.targetId === "string")
        .map((row) => row.targetId as string)
    )
    const recentDdaEventUserIds = new Set<string>()
    const recentDdaEventEmails = new Set<string>()
    for (const row of recentDdaEvents) {
      const details = parseAdminLogDetails(row.details)
      const uid = typeof details.userId === "string" ? details.userId.trim() : ""
      if (uid) recentDdaEventUserIds.add(uid)
      const emailCandidates = [
        typeof details.userEmail === "string" ? details.userEmail : "",
        typeof details.email === "string" ? details.email : "",
        typeof details.to === "string" ? details.to : "",
      ]
      for (const candidate of emailCandidates) {
        const normalized = candidate.trim().toLowerCase()
        if (normalized) recentDdaEventEmails.add(normalized)
      }
    }
    type DashboardAction = {
      id: string
      kind:
        | "signature_pending"
        | "approved_unpaid_contract"
        | "decennale_sepa_mandate_missing"
        | "decennale_lead_followup"
        | "do_etude_pending"
        | "rc_fabriquant_pending"
        | "dda_proof_missing"
        | "dda_avenant_missing"
        | "dda_rc_fabriquant_missing"
        | "assurance_titre_pending"
        | "do_devis_pending"
      priority: "high" | "medium"
      title: string
      description: string
      href: string
      ageHours: number
      leadId?: string
      focusQuery?: string
      remediation?: {
        kind: "dda"
        toEmail: string
        clientLabel: string
        produitLabel: string
        ctaPath: string
        reference?: string
        missing?: string
      }
    }
    const dismissedLogs = await withSchemaDriftFallback(
      () =>
        prisma.adminActivityLog.findMany({
          where: {
            action: "dashboard_action_dismissed",
            targetType: "dashboard_action",
            createdAt: { gte: todayStart },
          },
          select: { targetId: true },
        }),
      []
    )
    const dismissedActionIds = new Set(
      dismissedLogs.map((l) => (typeof l.targetId === "string" ? l.targetId : "")).filter(Boolean)
    )

    const dashboardActions: DashboardAction[] = []

    for (const { contract, paidAt, label } of await findDecennalePaymentsWithoutMandate(payments, documents)) {
      const ageMs = Math.max(0, now.getTime() - paidAt.getTime())
      dashboardActions.push({
        id: `dec-sepa-${contract.id}`,
        kind: "decennale_sepa_mandate_missing",
        priority: ageMs >= overdue72hMs ? "high" : "medium",
        title: "Mandat SEPA décennale non enregistré",
        description: `${label} — ${contract.numero} : premier paiement confirmé.`,
        href: ficheSectionHref(contract.userId, "#echeances-client", "#comptabilite-v2"),
        ageHours: Math.floor(ageMs / (60 * 60 * 1000)),
      })
    }

    for (const p of pendingSignaturesRaw) {
      if (isDisplayedQuoteExpired(p.createdAt, now)) continue
      const ageMs = now.getTime() - p.createdAt.getTime()
      if (ageMs < reminder24hMs) continue
      const ageHours = Math.floor(ageMs / (60 * 60 * 1000))
      dashboardActions.push({
        id: `sig-${p.signatureRequestId}`,
        kind: "signature_pending",
        priority: ageMs >= overdue72hMs ? "high" : "medium",
        title: "Signature en attente",
        description: `Référence ${p.contractNumero} — ${ageHours}h`,
        href: ficheSectionHref(p.userId, "#signature-contrat", "#signatures-attente"),
        ageHours,
      })
    }

    for (const c of insuranceContractsList) {
      if (c.status !== "approved" || c.paidAt) continue
      const ageMs = now.getTime() - c.createdAt.getTime()
      if (ageMs < reminder24hMs) continue
      const ageHours = Math.floor(ageMs / (60 * 60 * 1000))
      dashboardActions.push({
        id: `ctr-${c.id}`,
        kind: "approved_unpaid_contract",
        priority: ageMs >= overdue72hMs ? "high" : "medium",
        title: "Activation en attente",
        description: `${c.contractNumber} (${c.productType}) — le premier paiement n'est pas fait — ${ageHours}h`,
        href: ficheSectionHref(c.user?.id ?? c.userId, "#assurances-client", "#contrats-plateforme"),
        ageHours,
      })
    }

    const parcoursParEmail = await indicesParcoursDecennale(devisLeads.map((lead) => lead.email))
    const devisLeadsAvecParcours = devisLeads.map((lead) => ({
      ...lead,
      parcours: statutParcoursDecennale(parcoursParEmail.get(emailParcours(lead.email)) ?? PARCOURS_DECENNALE_VIDE),
    }))

    for (const d of devisLeadsAvecParcours) {
      if (d.parcours !== "abandonne") continue
      if (d.rappelSentAt) continue
      if (isDisplayedQuoteExpired(d.createdAt, now)) continue
      const ageMs = now.getTime() - d.createdAt.getTime()
      if (ageMs < reminder24hMs) continue
      const ageHours = Math.floor(ageMs / (60 * 60 * 1000))
      dashboardActions.push({
        id: `lead-dec-${d.id}`,
        kind: "decennale_lead_followup",
        priority: ageMs >= overdue72hMs ? "high" : "medium",
        title: "Parcours décennale abandonné",
        description: `${d.email} — ${ageHours}h`,
        href: `#lead-decennale-${d.id}`,
        focusQuery: d.email.trim(),
        ageHours,
      })
    }

    for (const e of devisEtudeLeads) {
      if (e.statut !== "pending") continue
      const ageMs = now.getTime() - e.createdAt.getTime()
      if (ageMs < reminder24hMs) continue
      const ageHours = Math.floor(ageMs / (60 * 60 * 1000))
      dashboardActions.push({
        id: `lead-etude-${e.id}`,
        kind: "do_etude_pending",
        priority: ageMs >= overdue72hMs ? "high" : "medium",
        title: "Demande étude à traiter",
        description: `${e.email} — ${ageHours}h`,
        href: `#lead-etude-${e.id}`,
        focusQuery: e.email.trim(),
        ageHours,
      })
    }

    for (const l of devisRcFabriquantLeadsWithUser) {
      if (normalizeRcFabriquantLeadStatut(l.statut) !== "a_traiter") continue
      const ageMs = now.getTime() - l.createdAt.getTime()
      if (ageMs < reminder24hMs) continue
      const ageHours = Math.floor(ageMs / (60 * 60 * 1000))
      dashboardActions.push({
        id: `lead-rcfab-${l.id}`,
        kind: "rc_fabriquant_pending",
        priority: ageMs >= overdue72hMs ? "high" : "medium",
        title: "Lead RC Fabriquant à traiter",
        description: `${l.email} — ${ageHours}h`,
        href: `#lead-rc-${l.id}`,
        focusQuery: l.email.trim(),
        ageHours,
      })
    }

    for (const c of insuranceContractsList) {
      if (!DDA_TRACKED_CONTRACT_PRODUCTS.has(c.productType)) continue
      if (c.status !== CONTRACT_STATUS.approved && c.status !== CONTRACT_STATUS.active) continue
      const ageMs = now.getTime() - c.createdAt.getTime()
      if (ageMs < reminder24hMs) continue
      const ageHours = Math.floor(ageMs / (60 * 60 * 1000))
      const userId = c.user?.id ?? c.userId ?? ""
      const email = c.user?.email?.trim().toLowerCase() ?? ""
      const hasConsent =
        (userId && recentDdaConsentUserIds.has(userId)) || (email && recentDdaConsentEmails.has(email))
      const hasEvent =
        ddaEventContractIds.has(c.id) ||
        (userId && recentDdaEventUserIds.has(userId)) ||
        (email && recentDdaEventEmails.has(email))
      if (hasConsent && hasEvent) continue
      const missing = [
        hasConsent ? null : "consentement récent",
        hasEvent ? null : "trace d’adéquation",
      ]
        .filter(Boolean)
        .join(" + ")
      const produitLabel = formatDdaProductLabel(c.productType)
      const remediation =
        email && email.includes("@")
          ? {
              kind: "dda" as const,
              toEmail: email,
              clientLabel: (c.user?.raisonSociale || c.clientName || c.user?.email || email).trim(),
              produitLabel,
              ctaPath: normalizeInternalPath(buildClientLoginPath(c.productType)),
              reference: c.contractNumber,
              missing,
            }
          : undefined
      dashboardActions.push({
        id: `dda-contract-${c.id}`,
        kind: "dda_proof_missing",
        priority: ageMs >= overdue72hMs ? "high" : "medium",
        title: "DDA incomplète (contrat)",
        description: `${c.contractNumber} (${produitLabel}) — manque: ${missing || "preuve"} — ${ageHours}h`,
        href: ficheSectionHref(userId, "#assurances-client", "#contrats-plateforme"),
        ageHours,
        remediation,
      })
    }

    for (const d of documents) {
      if (d.type !== "avenant") continue
      const ageMs = now.getTime() - d.createdAt.getTime()
      if (ageMs < reminder24hMs) continue
      if (ddaEventDocumentIds.has(d.id)) continue
      const ageHours = Math.floor(ageMs / (60 * 60 * 1000))
      const productType = inferProductTypeFromDocumentData(d.data)
      const customerEmail = d.user?.email?.trim().toLowerCase()
      const customerLabel = (d.user?.raisonSociale || d.user?.email || "client").trim()
      const remediation =
        customerEmail && customerEmail.includes("@")
          ? {
              kind: "dda" as const,
              toEmail: customerEmail,
              clientLabel: customerLabel,
              produitLabel: formatDdaProductLabel(productType),
              ctaPath: normalizeInternalPath(buildClientLoginPath(productType)),
              reference: d.numero,
              missing: "trace d’adéquation DDA sur l’avenant",
            }
          : undefined
      dashboardActions.push({
        id: `dda-avenant-${d.id}`,
        kind: "dda_avenant_missing",
        priority: ageMs >= overdue72hMs ? "high" : "medium",
        title: "Avenant sans preuve DDA",
        description: `${d.numero} — ${(d.user?.raisonSociale || d.user?.email || "client")} — ${ageHours}h`,
        href: `/gestion/documents/${d.id}`,
        ageHours,
        remediation,
      })
    }

    for (const l of devisRcFabriquantLeadsWithUser) {
      const statut = normalizeRcFabriquantLeadStatut(l.statut)
      if (!["a_traiter", "en_cours", "proposition_envoyee"].includes(statut)) continue
      if (ddaEventLeadIds.has(l.id)) continue
      const ageMs = now.getTime() - l.createdAt.getTime()
      if (ageMs < reminder24hMs) continue
      const ageHours = Math.floor(ageMs / (60 * 60 * 1000))
      const rcFabEmail = l.matchedUser?.email?.trim().toLowerCase() || l.email.trim().toLowerCase()
      const remediation =
        rcFabEmail && rcFabEmail.includes("@")
          ? {
              kind: "dda" as const,
              toEmail: rcFabEmail,
              clientLabel: (
                l.matchedUser?.raisonSociale ||
                parseLeadCompanyName(l.data) ||
                l.matchedUser?.email ||
                l.email
              ).trim(),
              produitLabel: "RC Fabriquant",
              ctaPath: normalizeInternalPath(buildClientLoginPath("rc_fabriquant")),
              missing: "consentement / traçabilité DDA du parcours RC Fabriquant",
            }
          : undefined
      dashboardActions.push({
        id: `dda-rcfab-${l.id}`,
        kind: "dda_rc_fabriquant_missing",
        priority: ageMs >= overdue72hMs ? "high" : "medium",
        title: "RC Fabriquant sans preuve DDA",
        description: `${l.email} — statut ${statut} — ${ageHours}h`,
        href: `#lead-rc-${l.id}`,
        focusQuery: l.email.trim(),
        ageHours,
        remediation,
      })
    }

    for (const l of devisAssuranceTitreLeadsWithUser) {
      if ((l.statut || "").trim().toLowerCase() !== "a_traiter") continue
      const ageMs = now.getTime() - l.createdAt.getTime()
      if (ageMs < reminder24hMs) continue
      const ageHours = Math.floor(ageMs / (60 * 60 * 1000))
      dashboardActions.push({
        id: `lead-titre-${l.id}`,
        kind: "assurance_titre_pending",
        priority: ageMs >= overdue72hMs ? "high" : "medium",
        title: "Lead Assurance titre à traiter",
        description: `${l.email} — ${ageHours}h`,
        href: `#lead-titre-${l.id}`,
        focusQuery: l.email.trim(),
        ageHours,
      })
    }

    const doDevisActions = selectDoDevisDashboardActions(
      devisDoLeads.map((lead) => ({ ...lead, scoped: Boolean(lead.submissionKey), hasDevis: Boolean(lead.contract) })),
      new Set(users.map((user) => user.email.trim().toLowerCase()).filter(Boolean)),
      now
    )
    const dashboardActionsVisible = dashboardActions.filter((a) => !dismissedActionIds.has(a.id))
    dashboardActionsVisible.sort((a, b) => b.ageHours - a.ageHours)
    const doDevisActionsVisible = doDevisActions.filter((action) => !dismissedActionIds.has(action.id))
    const dashboardActionsLimited = [...doDevisActionsVisible, ...dashboardActionsVisible].slice(0, 20)
    const dashboardActionsSummary = {
      total: dashboardActionsLimited.length,
      high: dashboardActionsLimited.filter((a) => a.priority === "high").length,
      medium: dashboardActionsLimited.filter((a) => a.priority === "medium").length,
      overdue72h: dashboardActionsLimited.filter((a) => a.ageHours >= 72).length,
      dismissedToday: dismissedActionIds.size,
    }
    const conversionFunnel = buildConversionFunnel(conversionLogs)

    const echeancesASuivre = await loadEcheancesASuivre()
    const quotedEmails = await fetchDoQuotedEmails()

    const devisLeadsWithSla = devisLeadsAvecParcours.map((lead) => {
      const slaHours = Math.max(0, Math.floor((Date.now() - lead.createdAt.getTime()) / (60 * 60 * 1000)))
      return {
        ...lead,
        slaHours,
        slaLevel: slaHours >= 72 ? "critical" : slaHours >= 24 ? "warning" : "ok",
      }
    })

    return NextResponse.json({
      users: usersWithDoFlags,
      documents: sortBySubscriptionOrder(
        documents.map((doc) => ({
          ...doc,
          data: stripSignatureBinariesFromJsonString(doc.data),
        }))
      ),
      payments: sortBySubscriptionOrder(collapseSettledCardLinkPayments(payments)),
      avenantFees,
      devisDoLeads: sortRequestsByArrival(
        devisDoLeads.map(({ submissionKey, contract, ...lead }) => ({
          ...lead,
          raisonSociale: readDoLeadCompanyName(lead.data),
          scoped: Boolean(submissionKey),
          hasDevis: submissionKey ? Boolean(contract) : leadHasIssuedDoQuote(lead.email, quotedEmails),
        }))
      ),
      devisRcFabriquantLeads: sortRequestsByArrival(devisRcFabriquantLeadsWithUser),
      devisAssuranceTitreLeads: sortRequestsByArrival(devisAssuranceTitreLeadsWithUser),
      devisEtudeLeads: sortRequestsByArrival(devisEtudeLeads),
      resiliationLogs,
      resiliationRequests,
      adminActivityLogs: adminActivityLogs.map((log) => ({
        id: log.id,
        adminEmail: log.adminEmail,
        action: log.action,
        actionLabel: adminActivityLabel(log.action, log.details),
        targetType: log.targetType,
        targetId: log.targetId,
        createdAt: log.createdAt,
        href: adminActivityClientHref(log),
      })),
      doStats,
      devisLeads: sortRequestsByArrival(devisLeadsWithSla),
      devisDrafts: sortBySubscriptionOrder(devisDrafts),
      pendingSignatures: sortBySubscriptionOrder(pendingSignatures),
      sepaSubscriptions: sepaSubscriptionsRows,
      echeancesASuivre,
      paymentReview,
      insuranceContractsCount,
      insuranceContracts: sortBySubscriptionOrder(
        insuranceContracts.map((contract) => ({
          ...contract,
          lifecyclePayments: contract.lifecyclePayments.map(({ id, amount, status, paidAt, createdAt }) => ({
            id, amount, status, paidAt, createdAt,
          })),
        }))
      ),
      dashboardActions: dashboardActionsLimited,
      dashboardActionsSummary,
      conversionFunnel,
    })
  } catch (error) {
    console.error("Erreur dashboard gestion:", error)
    const body = errorPayloadForDashboard(error)
    return NextResponse.json(body, { status: 500 })
  }
}
