import { loadContratExcerpts, loadContratExcerptsForUsers } from "@/lib/client-dossier-excerpt"
import { prisma } from "@/lib/prisma"
import type { Prisma } from "@/lib/prisma-client"
import { currentSepaCalendar, onSepaTrimestrePaid } from "@/lib/mollie-sepa"
import { sepaCalendarNeedsReview } from "@/lib/manual-activation-sepa"
import { isDecennaleContractData, parseJsonObject } from "@/lib/decennale-contract-data"
import { primeEcheanceDecennale } from "@/lib/premium"
import {
  attachOpenCardLinks,
  buildClientEcheances,
  installmentFromPaymentMetadata,
  legacyCardPointageId,
  manualPointageTarget,
  matchesPointageScope,
  paymentPointageTarget,
  paymentMethodLabel,
  paidAttestationMoments,
  readOpenCardTarget,
  sepaDebitIsInFlight,
  selectEcheancesASuivre,
  stringRecordFromMetadata,
  validatedMolliePointageTarget,
  type ClientEcheance,
  type EcheanceASuivre,
} from "@/lib/client-echeances"

function positiveNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) return value
  if (typeof value === "string") {
    const parsed = Number(value.replace(",", ".").trim())
    if (Number.isFinite(parsed) && parsed > 0) return parsed
  }
  return null
}

function attestationAmount(data: string): number {
  const parsed = parseJsonObject(data)
  const periodicity = parsed.periodicitePrelevement === "mensuel" ? "mensuel" : "trimestriel"
  const stored = positiveNumber(periodicity === "mensuel" ? parsed.primeMensuelle : parsed.primeTrimestrielle)
  if (stored) return stored
  const annual = positiveNumber(parsed.primeAnnuelle)
  return annual ? primeEcheanceDecennale(annual, periodicity) : 0
}

function annualPremiumFromDocument(data: string): number | null {
  if (!isDecennaleContractData(data)) return null
  return positiveNumber(parseJsonObject(data).primeAnnuelle)
}

type EcheanceSubscription = {
  id: string
  status?: string
  primeAnnuelle: number
  firstTrimesterPaidAt: Date | null
  nextSepaDue?: Date | null
  trimestresSepaPayes: number
  lastError: string | null
  periodicite?: string | null
  sepaPendingPaymentId?: string | null
} | null

type EcheancePayment = {
  id: string
  status: string
  paidAt: Date | null
  metadata: string | null
  createdAt: Date
  molliePaymentId: string
}

type EcheanceFee = { id: string; amount: number; status: string; paidAt: Date | null; createdAt: Date }

type EcheanceDocument = {
  id: string
  type: string
  numero: string
  status: string
  data: string
  createdAt: Date
}

function echeancesFromLoadedRecords(input: {
  subscription: EcheanceSubscription
  payments: EcheancePayment[]
  fees: EcheanceFee[]
  documents: EcheanceDocument[]
  contractPremium: number | null
  contractCreatedAt: Date | null
}): ClientEcheance[] {
  const { subscription, payments, fees, documents, contractPremium, contractCreatedAt } = input
  const document = documents.find((row) => annualPremiumFromDocument(row.data) != null)
  const documentData = document ? parseJsonObject(document.data) : {}
  const documentPremium = positiveNumber(documentData.primeAnnuelle)
  const documentPeriodicite = typeof documentData.periodicitePrelevement === "string" ? documentData.periodicitePrelevement : null
  const pointagesToVerify = new Set<string>()
  const recheckedAttestations = new Set<string>()
  const settlements = new Map<string, EcheancePayment[]>()
  const corrections = new Map<string, EcheancePayment[]>()
  const confirmedPayments = payments.filter((payment) => {
    const target = legacyCardPointageId(payment)
    if (target) pointagesToVerify.add(target)
    const metadata = stringRecordFromMetadata(payment.metadata)
    if ((metadata.molliePointageVerifieAt || payment.status === "pointage_annule") && metadata.attestationId) {
      recheckedAttestations.add(metadata.attestationId)
    }
    const id = paymentPointageTarget(payment.metadata)
    const index = payment.status === "pointage_annule" ? corrections : payment.status === "paid" || payment.status === "valide" ? settlements : null
    if (id && index) {
      const entries = index.get(id) ?? []
      entries.push(payment)
      index.set(id, entries)
    }
    return !target
  })
  const attestationPaidAt = paidAttestationMoments(confirmedPayments)
  const otherSettlements = new Map<string, { paidAt: Date; method: string | null }>()
  const explicitPaidInstallments = confirmedPayments.flatMap((payment) => {
    if (payment.status !== "paid") return []
    const paidAt = payment.paidAt ?? payment.createdAt
    const method = paymentMethodLabel(payment.metadata, payment.molliePaymentId)
    const adoptedId = readOpenCardTarget(payment.metadata)?.echeanceId
    const match = /^decennale:(\d{1,2})$/.exec(adoptedId ?? "")
    const installment = installmentFromPaymentMetadata(payment.metadata) ?? (match ? Number(match[1]) : null)
    if (installment) return [{ installment, paidAt, method }]
    const metadata = stringRecordFromMetadata(payment.metadata)
    const id = metadata.echeanceId || adoptedId ||
      (metadata.avenantFeeId ? `avenant:${metadata.avenantFeeId}` : metadata.attestationId ? `attestation:${metadata.attestationId}` : null)
    const previous = id && otherSettlements.get(id)
    if (id && (!previous || previous.paidAt <= paidAt)) otherSettlements.set(id, { paidAt, method })
    return []
  })
  const pendingId = subscription?.sepaPendingPaymentId?.trim()

  return attachOpenCardLinks(buildClientEcheances({
    primeAnnuelle: subscription && subscription.primeAnnuelle > 0
      ? subscription.primeAnnuelle
      : documentPremium ?? contractPremium,
    anchorDate: subscription?.firstTrimesterPaidAt ?? document?.createdAt ?? contractCreatedAt,
    firstTrimesterPaidAt: subscription?.firstTrimesterPaidAt ?? null,
    nextSepaDue: subscription?.status === "cancelled" ? null : subscription?.nextSepaDue,
    trimestresSepaPayes: subscription?.trimestresSepaPayes ?? 0,
    sepaSubscriptionId: subscription?.id ?? null,
    sepaLastError: subscription?.lastError ?? null,
    periodicite: subscription ? subscription.periodicite : documentPeriodicite,
    sepaInProgress: subscription?.status !== "cancelled" && sepaDebitIsInFlight({
      sepaPendingPaymentId: pendingId,
      localPayment: pendingId ? payments.find((payment) => payment.molliePaymentId === pendingId) : null,
    }),
    explicitPaidInstallments,
    avenantFees: fees,
    suspendedAttestations: documents.flatMap((document) => {
      const isAttestation = document.type === "attestation" || document.type === "attestation_nominative"
      if (!isAttestation) return []
      const paidAt = attestationPaidAt.get(document.id) ?? null
      const paid = paidAt != null
      if (document.status !== "suspendu" && !paid && !pointagesToVerify.has(`attestation:${document.id}`) && !recheckedAttestations.has(document.id)) return []
      return [{
        id: document.id,
        numero: document.numero,
        amount: attestationAmount(document.data),
        createdAt: document.createdAt,
        paid,
        paidAt,
      }]
    }),
  }).map((row) => {
    const entries = settlements.get(row.id) ?? []
    const wasCorrected = corrections.get(row.id)?.some((payment) => matchesPointageScope(payment.metadata, row))
    // Un ancien compteur SEPA peut encore inclure le pointage annulé. Ne rouvrir
    // que cette ligne, sans décaler les échéances suivantes ni leurs encaissements.
    if (!entries.length && wasCorrected) {
      return { ...row, paid: false, paidAt: null, paidMethod: null, pointageAnnule: true }
    }
    if (!row.paid && !otherSettlements.has(row.id) && pointagesToVerify.has(row.id)) {
      // Tant que Gestion n'a pas vérifié ce pointage, aucun autre parcours ne doit redemander le règlement.
      return { ...row, paid: true, unverifiedCardPointage: true }
    }
    const settlement = (row.paid || pointagesToVerify.has(row.id)) && otherSettlements.get(row.id)
    const pointage = settlement ? { ...row, paid: true, paidAt: settlement.paidAt.toISOString(), paidMethod: settlement.method } : row
    const payment = entries.length === 1 ? entries[0] : null
    if (!pointage.paid || payment?.status !== "paid" || !matchesPointageScope(payment.metadata, row)) return pointage
    if (manualPointageTarget(payment) === row.id) return { ...pointage, manualPointageId: payment.id }
    return validatedMolliePointageTarget(payment) === row.id ? { ...pointage, canRecheckValidatedPointage: true } : pointage
  }), payments)
}

export async function loadClientEcheances(userId: string, db: Prisma.TransactionClient = prisma): Promise<ClientEcheance[]> {
  const [subscription, payments, fees, contrats, attestations] = await Promise.all([
    db.sepaSubscription.findUnique({ where: { userId } }),
    db.payment.findMany({
      where: { userId },
      select: { id: true, status: true, paidAt: true, metadata: true, createdAt: true, molliePaymentId: true },
      orderBy: { createdAt: "asc" },
    }),
    db.avenantFee.findMany({
      where: { userId },
      select: { id: true, amount: true, status: true, paidAt: true, createdAt: true },
      orderBy: { createdAt: "desc" },
    }),
    loadContratExcerpts(userId, 20, db),
    db.document.findMany({
      where: { userId, type: { in: ["attestation", "attestation_nominative"] } },
      select: { id: true, type: true, numero: true, status: true, data: true, createdAt: true },
      orderBy: { createdAt: "desc" },
    }),
  ])
  const documents = [
    ...contrats.map((contrat) => ({
      id: contrat.id,
      type: "contrat",
      numero: contrat.numero,
      status: contrat.status,
      data: contrat.data,
      createdAt: contrat.createdAt,
    })),
    ...attestations,
  ]

  let contractPremium: number | null = null
  let contractCreatedAt: Date | null = null
  try {
    const contract = await db.insuranceContract.findFirst({
      where: { userId, productType: "decennale" },
      select: { premium: true, createdAt: true },
      orderBy: { createdAt: "desc" },
    })
    if (contract && contract.premium > 0) {
      contractPremium = contract.premium
      contractCreatedAt = contract.createdAt
    }
  } catch {
    contractPremium = null
  }

  return echeancesFromLoadedRecords({
    subscription,
    payments,
    fees,
    documents,
    contractPremium,
    contractCreatedAt,
  })
}

const FOLLOW_UP_USER_CAP = 60
const FOLLOW_UP_ROW_CAP = 40

/** Liste bornée, sans appel Mollie : échéances dues à relancer. */
export async function loadEcheancesASuivre(now = new Date()): Promise<EcheanceASuivre[]> {
  try {
    const [dueSubscriptions, unpaidFees, suspendedDocs] = await Promise.all([
      prisma.sepaSubscription.findMany({
        where: {
          status: { not: "cancelled" },
          OR: [
            { nextSepaDue: { lte: now } },
            { lastError: { not: null } },
            { firstTrimesterPaidAt: null, status: { in: ["active", "pending_mandate", "failed"] } },
          ],
        },
        select: { userId: true },
        orderBy: { nextSepaDue: { sort: "asc", nulls: "last" } },
        take: 40,
      }),
      prisma.avenantFee.findMany({
        where: { status: { not: "paid" } },
        select: { userId: true },
        orderBy: { createdAt: "asc" },
        take: 30,
      }),
      prisma.document.findMany({
        where: { status: "suspendu", type: { in: ["attestation", "attestation_nominative"] } },
        select: { userId: true },
        orderBy: { createdAt: "asc" },
        take: 30,
      }),
    ])

    const userIds: string[] = []
    const seen = new Set<string>()
    const pushUser = (userId: string) => {
      if (seen.has(userId) || userIds.length >= FOLLOW_UP_USER_CAP) return
      seen.add(userId)
      userIds.push(userId)
    }
    for (const row of dueSubscriptions) pushUser(row.userId)
    for (const row of unpaidFees) pushUser(row.userId)
    for (const row of suspendedDocs) pushUser(row.userId)
    if (userIds.length === 0) return []

    const [users, subscriptions, payments, fees, contrats, attestations] = await Promise.all([
      prisma.user.findMany({
        where: { id: { in: userIds } },
        select: { id: true, email: true, raisonSociale: true },
      }),
      prisma.sepaSubscription.findMany({
        where: { userId: { in: userIds } },
        select: {
          id: true,
          userId: true,
          status: true,
          primeAnnuelle: true,
          periodicite: true,
          firstTrimesterPaidAt: true,
          nextSepaDue: true,
          trimestresSepaPayes: true,
          lastError: true,
          sepaPendingPaymentId: true,
        },
      }),
      prisma.payment.findMany({
        where: { userId: { in: userIds } },
        select: { userId: true, id: true, status: true, paidAt: true, metadata: true, createdAt: true, molliePaymentId: true },
      }),
      prisma.avenantFee.findMany({
        where: { userId: { in: userIds } },
        select: { userId: true, id: true, amount: true, status: true, paidAt: true, createdAt: true },
      }),
      loadContratExcerptsForUsers(userIds),
      prisma.document.findMany({
        where: { userId: { in: userIds }, type: { in: ["attestation", "attestation_nominative"] } },
        select: { userId: true, id: true, type: true, numero: true, status: true, data: true, createdAt: true },
      }),
    ])
    const documents = [
      ...contrats.map((contrat) => ({
        userId: contrat.userId,
        id: contrat.id,
        type: "contrat",
        numero: contrat.numero,
        status: contrat.status,
        data: contrat.data,
        createdAt: contrat.createdAt,
      })),
      ...attestations,
    ]

    let contracts: { userId: string | null; premium: number; createdAt: Date }[] = []
    try {
      contracts = await prisma.insuranceContract.findMany({
        where: { userId: { in: userIds }, productType: "decennale" },
        select: { userId: true, premium: true, createdAt: true },
        orderBy: { createdAt: "desc" },
      })
    } catch {
      contracts = []
    }

    const userById = new Map(users.map((user) => [user.id, user]))
    const subscriptionByUser = new Map(subscriptions.map((row) => [row.userId, row]))
    const paymentsByUser = new Map<string, EcheancePayment[]>()
    for (const payment of payments) {
      const list = paymentsByUser.get(payment.userId) ?? []
      list.push(payment)
      paymentsByUser.set(payment.userId, list)
    }
    const feesByUser = new Map<string, EcheanceFee[]>()
    for (const fee of fees) {
      const list = feesByUser.get(fee.userId) ?? []
      list.push(fee)
      feesByUser.set(fee.userId, list)
    }
    const documentsByUser = new Map<string, EcheanceDocument[]>()
    for (const document of documents) {
      const list = documentsByUser.get(document.userId) ?? []
      list.push(document)
      documentsByUser.set(document.userId, list)
    }
    const contractByUser = new Map<string, { premium: number; createdAt: Date }>()
    for (const contract of contracts) {
      if (!contract.userId || contract.premium <= 0 || contractByUser.has(contract.userId)) continue
      contractByUser.set(contract.userId, { premium: contract.premium, createdAt: contract.createdAt })
    }

    const inputs = userIds.flatMap((userId) => {
      const user = userById.get(userId)
      if (!user) return []
      const subscription = subscriptionByUser.get(userId) ?? null
      const userPayments = paymentsByUser.get(userId) ?? []
      const contract = contractByUser.get(userId)
      const rows = echeancesFromLoadedRecords({
        subscription,
        payments: userPayments,
        fees: (feesByUser.get(userId) ?? []).slice().sort((left, right) => right.createdAt.getTime() - left.createdAt.getTime()),
        documents: (documentsByUser.get(userId) ?? []).slice().sort((left, right) => right.createdAt.getTime() - left.createdAt.getTime()),
        contractPremium: contract?.premium ?? null,
        contractCreatedAt: contract?.createdAt ?? null,
      })
      const pendingId = subscription?.sepaPendingPaymentId?.trim() || ""
      return [{
        userId,
        clientLabel: user.raisonSociale?.trim() || user.email,
        rows,
        sepaPendingPaymentId: pendingId || null,
        pendingLocalPayment: pendingId ? userPayments.find((payment) => payment.molliePaymentId === pendingId) ?? null : null,
      }]
    })

    return selectEcheancesASuivre(inputs, now).slice(0, FOLLOW_UP_ROW_CAP)
  } catch (error) {
    console.error("[echeances-a-suivre]", error)
    return []
  }
}

export async function applyEcheancePaidEffects(metadata: Record<string, string>, db: Prisma.TransactionClient = prisma): Promise<void> {
  if (metadata.avenantFeeId) {
    await db.avenantFee.updateMany({
      where: { id: metadata.avenantFeeId, status: { not: "paid" } },
      data: { status: "paid", paidAt: new Date() },
    })
  }

  if (metadata.attestationId) {
    await db.document.updateMany({
      where: { id: metadata.attestationId, status: "suspendu", manualCertificate: { is: null } },
      data: { status: "valide" },
    })
  }

  const installment = Number(metadata.installmentNumber)
  if (!metadata.sepaSubscriptionId || !Number.isInteger(installment) || installment < 1) return

  const subscription = await db.sepaSubscription.findUnique({
    where: { id: metadata.sepaSubscriptionId },
  })
  if (!subscription || subscription.status === "cancelled") return
  if (await sepaCalendarNeedsReview(subscription, db)) return

  const sequentialPaid = (subscription.firstTrimesterPaidAt ? 1 : 0) + Math.max(0, subscription.trimestresSepaPayes)
  if (installment !== sequentialPaid + 1) return

  if (installment === 1) {
    await db.sepaSubscription.updateMany({
      where: currentSepaCalendar(subscription),
      data: { firstTrimesterPaidAt: new Date(), lastError: null },
    })
    return
  }

  await onSepaTrimestrePaid(subscription, db)
}
