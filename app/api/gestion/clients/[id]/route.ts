import { NextRequest, NextResponse } from "next/server"
import { getServerSession } from "next-auth"
import { createMollieClient, PaymentMethod } from "@mollie/api-client"
import { authOptions } from "@/lib/auth"
import { isAdmin, isAdminEmail } from "@/lib/admin"
import { Prisma } from "@/lib/prisma-client"
import { prisma } from "@/lib/prisma"
import { logAdminActivity } from "@/lib/admin-activity"
import { asJsonObject } from "@/lib/json-object"
import { fetchUserDocumentReviews } from "@/lib/user-document-review"
import { loadContratExcerpts, loadPendingSignatureExcerpts } from "@/lib/client-dossier-excerpt"
import { isDecennaleContractData, parseJsonObject } from "@/lib/decennale-contract-data"
import { signedDecennaleStart } from "@/lib/decennale-company-contracts"
import { manualActivationStart } from "@/lib/manual-contract-activation-policy"
import { calendarDateInParis } from "@/lib/decennale-reprise-passe"
import { LOCAL_SIGNED_DOCUMENT_TYPE } from "@/lib/esign/local-signature-fallback"
import { extractStructuredActivities } from "@/lib/activity-hierarchy-format"
import {
  CLIENT_DEVIS_AUTONOMY_ACTION,
  getClientDevisAutonomyConfig,
  normalizeForcedActivitiesInput,
} from "@/lib/client-devis-autonomy"
import { loadClientEcheances } from "@/lib/client-echeance-service"
import { reconcilePaidMolliePayments } from "@/lib/mollie-paid-reconciliation"
import { ClientAccountProtectedError, clientDeleteErrorMessage, deleteClientAccount } from "@/lib/client-account"
import { purgeClientExternalResidue } from "@/lib/purge-client-residue"
import { describeSepaReadiness } from "@/lib/sepa-readiness"
import { STANDALONE_SEPA_MANDATE_ACTION } from "@/lib/manual-activation-sepa"
import { attachSepaNotices, molliePaymentIsOpen, paymentEcheanceLabel, stringRecordFromMetadata } from "@/lib/client-echeances"
import { buildGestionPaymentHistory, otherPendingCardPayments, platformPaymentLabel, type GestionPaymentLink } from "@/lib/gestion-payment-history"
import { readRemoteCardLink } from "@/lib/gestion-card-link"
import { CONTRACT_STATUS } from "@/lib/insurance-contract-status"
import { isInsurancePlatformProductType } from "@/lib/insurance-product"
import { mollieExpectedAmountForInsuranceContract, premiumMatchesMollieAmount } from "@/lib/insurance-contract-service"
import { stringMapFromUnknown } from "@/lib/card-link-lifetime"
import { describeClientActivity } from "@/lib/admin-activity-label"
import { DDA_AUDIT_ACTIONS } from "@/lib/dda-labels"
import { DOCUMENT_REQUEST_ACTION, readStoredDocumentRequest } from "@/lib/document-request"
import { sortRequestsByArrival } from "@/lib/devis-do-lead"
import { sortBySubscriptionOrder } from "@/lib/subscription-order"
import { describeClientSignature } from "@/lib/signature-reminder"
import {
  DOCUMENT_DEVIS_EDITION_ACTION,
  collectDocumentDevisEditionDecisions,
  describeDocumentDevisEdition,
  isPerDocumentDevisEditionType,
} from "@/lib/devis-edition"
import { SITE_URL } from "@/lib/site-url"
import { sendEmail, EMAIL_TEMPLATES } from "@/lib/email"

function parseLogDetails(raw: string | null | undefined): Record<string, unknown> | null {
  if (!raw?.trim()) return null
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null
    return parsed as Record<string, unknown>
  } catch {
    return null
  }
}

function isSchemaDriftError(error: unknown, identifiers: string[] = []): boolean {
  if (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    (error.code === "P2021" || error.code === "P2022")
  ) {
    if (identifiers.length === 0) return true
    const message = error.message.toLowerCase()
    return identifiers.some((identifier) => message.includes(identifier.toLowerCase()))
  }
  return false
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

async function fetchClientInsuranceContracts(userId: string) {
  const query = {
    where: { userId },
    select: {
      id: true,
      contractNumber: true,
      productType: true,
      doProjectId: true,
      createdAt: true,
      status: true,
      premium: true,
      paidAt: true,
      validFrom: true,
      insurerValidatedAt: true,
      signedQuoteStorageKey: true,
      clientName: true,
      siret: true,
      address: true,
      activitiesJson: true,
      projectName: true,
      projectAddress: true,
      constructionNature: true,
      actionLogs: {
        where: { action: "signature_contrat_existant_terminee" },
        orderBy: { createdAt: "desc" },
        take: 1,
        select: { createdAt: true },
      },
      storedDocuments: {
        where: { type: "certificate" },
        take: 1,
        select: { id: true },
      },
    },
    orderBy: { createdAt: "asc" },
  } satisfies Prisma.InsuranceContractFindManyArgs

  try {
    return await prisma.insuranceContract.findMany({
      ...query,
      select: {
        ...query.select,
        manualActivation: {
          select: {
            id: true,
            effectiveDate: true,
            coverageUntil: true,
            paymentMode: true,
            retroactiveApprovalDate: true,
            reason: true,
            createdAt: true,
            insurerApprovalReference: true,
          },
        },
      },
    })
  } catch (error) {
    if (!isSchemaDriftError(error, ["InsuranceContractManualActivation"])) throw error
    // Tant que la migration n’est pas appliquée, les contrats restent visibles et l’action est indisponible.
    const contracts = await prisma.insuranceContract.findMany(query)
    return contracts.map((contract) => ({ ...contract, manualActivation: undefined }))
  }
}

async function fetchClientUserWithOptionalTitleQuestionnaires(id: string) {
  try {
    return await prisma.user.findUnique({
      where: { id },
      select: {
        id: true,
        email: true,
        raisonSociale: true,
        siret: true,
        adresse: true,
        codePostal: true,
        ville: true,
        telephone: true,
        createdAt: true,
        doInitialQuestionnaireJson: true,
        doEtudeQuestionnaireJson: true,
        titleInitialQuestionnaireJson: true,
        titleEtudeQuestionnaireJson: true,
      },
    })
  } catch (error) {
    if (
      isSchemaDriftError(error, ["titleinitialquestionnairejson", "titleetudequestionnairejson"])
    ) {
      const user = await prisma.user.findUnique({
        where: { id },
        select: {
          id: true,
          email: true,
          raisonSociale: true,
          siret: true,
          adresse: true,
          codePostal: true,
          ville: true,
          telephone: true,
          createdAt: true,
          doInitialQuestionnaireJson: true,
          doEtudeQuestionnaireJson: true,
        },
      })
      return user
        ? {
            ...user,
            titleInitialQuestionnaireJson: null,
            titleEtudeQuestionnaireJson: null,
          }
        : null
    }
    throw error
  }
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user?.id || !isAdmin(session)) {
      return NextResponse.json({ error: "Accès refusé" }, { status: 403 })
    }

    const { id } = await params

    const user = await fetchClientUserWithOptionalTitleQuestionnaires(id)

    if (!user) {
      return NextResponse.json({ error: "Client introuvable" }, { status: 404 })
    }

    try {
      await reconcilePaidMolliePayments(id)
    } catch (error) {
      console.warn("[gestion/clients] vérification Mollie", error)
    }

    const [documentRows, contratExcerpts, payments, avenantFees, notes, sinistres, userDocuments, insuranceContracts, devoirConseilLogs, devisAutonomy, rcFabriquantLeads, contractPayments, contractWireLogs] =
      await Promise.all([
      prisma.document.findMany({
        where: { userId: id, type: { not: LOCAL_SIGNED_DOCUMENT_TYPE } },
        select: { id: true, type: true, numero: true, status: true, createdAt: true },
        orderBy: { createdAt: "asc" },
      }),
      loadContratExcerpts(id, 50),
      prisma.payment.findMany({
        where: { userId: id },
        select: { id: true, amount: true, status: true, paidAt: true, createdAt: true, metadata: true, molliePaymentId: true },
        orderBy: { createdAt: "asc" },
      }),
      prisma.avenantFee.findMany({
        where: { userId: id },
        select: { id: true, amount: true, status: true, createdAt: true },
        orderBy: { createdAt: "desc" },
      }),
      prisma.clientNote.findMany({
        where: { userId: id },
        orderBy: { createdAt: "desc" },
      }),
      prisma.sinistre.findMany({
        where: { userId: id },
        include: { userDocument: { select: { id: true, filename: true, type: true } } },
        orderBy: { dateSinistre: "desc" },
      }),
      prisma.userDocument.findMany({
        where: { userId: id },
        select: { id: true, type: true, filename: true, size: true, createdAt: true, doProjectScope: true },
        orderBy: { type: "asc" },
      }),
      withSchemaDriftFallback(() => fetchClientInsuranceContracts(id), []),
      withSchemaDriftFallback(
        () =>
          prisma.devoirConseilLog.findMany({
            where: {
              OR: [{ userId: id }, { email: user.email.trim().toLowerCase() }],
            },
            select: { id: true, email: true, userId: true, page: true, produit: true, acceptedAt: true },
            orderBy: { acceptedAt: "desc" },
            take: 60,
          }),
        []
      ),
      withSchemaDriftFallback(() => getClientDevisAutonomyConfig(id), {
        allowDevisEdition: false,
        allowForcedActivities: false,
        forcedActivities: [],
        clientAutonome: false,
        note: null,
        updatedAt: null,
        updatedBy: null,
      }),
      withSchemaDriftFallback(async () => {
        const email = user.email.trim()
        if (!email) return []
        return prisma.devisRcFabriquantLead.findMany({
          where: { email: { equals: email, mode: "insensitive" } },
          select: { id: true },
        })
      }, []),
      withSchemaDriftFallback(
        () => prisma.contractLifecyclePayment.findMany({
          where: { contract: { userId: id } },
          select: {
            id: true, amount: true, status: true, paidAt: true, createdAt: true, molliePaymentId: true,
            contract: { select: { id: true, productType: true, contractNumber: true, status: true } },
          },
          orderBy: { createdAt: "desc" },
        }),
        [],
      ),
      withSchemaDriftFallback(
        () => prisma.contractActionLog.findMany({
          where: { action: "payment_validated_manually", contract: { userId: id, productType: "rc_fabriquant" } },
          select: { contractId: true, details: true },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        }),
        [],
      ),
    ])

    const contractById = new Map(insuranceContracts.map((c) => [c.id, c] as const))
    const contratDataById = new Map(contratExcerpts.map((row) => [row.id, row.data]))
    const documents = documentRows.map((row) => ({
      ...row,
      data: contratDataById.get(row.id) ?? "",
    }))
    const documentById = new Map(documents.map((d) => [d.id, d] as const))
    const devoirConseilIds = devoirConseilLogs.map((row) => row.id)
    const insuranceContractIds = insuranceContracts.map((row) => row.id)
    const documentIds = documents.map((row) => row.id)

    const manualDocumentActivations = await withSchemaDriftFallback(
      () => prisma.insuranceContractManualActivation.findMany({
        where: { document: { is: { userId: id } } },
        select: {
          id: true, documentId: true, effectiveDate: true, coverageUntil: true, createdAt: true,
          paymentMode: true, reason: true, insurerApprovalReference: true,
          certificateDocument: { select: { id: true, status: true } },
        },
      }), [],
    )
    const manualSepaIds = [
      ...insuranceContracts.flatMap((row) => row.manualActivation ? [row.manualActivation.id] : []),
      ...manualDocumentActivations.map(({ id: activationId }) => activationId),
    ]
    const standaloneMandates = manualSepaIds.length ? await withSchemaDriftFallback(
      () => prisma.adminActivityLog.findMany({
        where: {
          action: STANDALONE_SEPA_MANDATE_ACTION,
          targetType: "insurance_contract_manual_activation",
          targetId: { in: manualSepaIds },
        },
        select: { targetId: true, createdAt: true },
        orderBy: { createdAt: "asc" },
      }),
      [],
    ) : []
    const standaloneMandateByActivation = new Map(standaloneMandates.map((row) => [row.targetId, row.createdAt]))

    const ddaScopes: { targetType: string; targetId: { in: string[] } }[] = []
    if (devoirConseilIds.length > 0) {
      ddaScopes.push({ targetType: "devoir_conseil_log", targetId: { in: devoirConseilIds } })
    }
    if (insuranceContractIds.length > 0) {
      ddaScopes.push({ targetType: "insurance_contract", targetId: { in: insuranceContractIds } })
    }
    if (documentIds.length > 0) {
      ddaScopes.push({ targetType: "document", targetId: { in: documentIds } })
    }
    const rcFabriquantLeadIds = rcFabriquantLeads.map((row) => row.id)
    if (rcFabriquantLeadIds.length > 0) {
      ddaScopes.push({ targetType: "DevisRcFabriquantLead", targetId: { in: rcFabriquantLeadIds } })
    }

    const ddaAuditLogs =
      ddaScopes.length > 0
        ? await withSchemaDriftFallback(
            () =>
              prisma.adminActivityLog.findMany({
                where: {
                  action: { in: [...DDA_AUDIT_ACTIONS] },
                  OR: ddaScopes,
                },
                select: {
                  id: true,
                  adminEmail: true,
                  action: true,
                  targetType: true,
                  targetId: true,
                  details: true,
                  createdAt: true,
                },
                orderBy: { createdAt: "desc" },
                take: 120,
              }),
            []
          )
        : []

    const userDocumentReviews = await withSchemaDriftFallback(
      () => fetchUserDocumentReviews(userDocuments.map((d) => d.id)),
      {}
    )
    const echeances = await withSchemaDriftFallback(async () => {
      const [rows, notices] = await Promise.all([
        loadClientEcheances(id),
        prisma.adminActivityLog.findMany({
          where: { targetType: "user", targetId: id, action: "echeance_refus_sepa_prevenu" },
          select: { action: true, details: true, createdAt: true },
          orderBy: { createdAt: "desc" },
          take: 40,
        }),
      ])
      return attachSepaNotices(rows, notices)
    }, [])
    const sepa = await withSchemaDriftFallback(async () => {
      const subscription = await prisma.sepaSubscription.findUnique({
        where: { userId: id },
        select: {
          status: true,
          mollieMandateId: true,
          nextSepaDue: true,
          lastError: true,
          sepaPendingPaymentId: true,
          trimestresSepaPayes: true,
          primeAnnuelle: true,
          periodicite: true,
        },
      })
      if (!subscription) return describeSepaReadiness(null)
      const pendingId = subscription.sepaPendingPaymentId?.trim() || ""
      const local = pendingId ? payments.find((payment) => payment.molliePaymentId === pendingId) : undefined
      return describeSepaReadiness({
        ...subscription,
        pendingLocalMetadata: local?.metadata ?? null,
      })
    }, describeSepaReadiness(null))
    const canGenerateDecennaleAttestation =
      insuranceContracts.some((contract) => contract.productType === "decennale") ||
      documents.some((document) => {
        if (document.type !== "contrat" || !isDecennaleContractData(document.data)) return false
        return extractStructuredActivities(parseJsonObject(document.data)).length > 0
      })
    const paymentsForClient = buildGestionPaymentHistory(payments, contractPayments, contractWireLogs)
    const apiKey = process.env.MOLLIE_API_KEY
    let otherPaymentLinks: GestionPaymentLink[] = []
    if (apiKey) {
      const mollie = createMollieClient({ apiKey })
      const echeanceIds = new Set(echeances.map((row) => row.id))
      const [cards, contracts] = await Promise.all([
        Promise.all(otherPendingCardPayments(payments, echeanceIds).slice(-8).reverse().map(async (row) => {
          const remote = await readRemoteCardLink(mollie, row.molliePaymentId, stringRecordFromMetadata(row.metadata).checkoutUrl)
          return remote.kind === "card-open"
            ? { id: row.id, label: paymentEcheanceLabel(row.metadata) ?? "Paiement carte", amount: row.amount, checkoutUrl: remote.checkoutUrl }
            : null
        })),
        Promise.all(contractPayments.filter(({ contract, status, molliePaymentId }) =>
          molliePaymentIsOpen(status) && /^tr_[A-Za-z0-9]+$/.test(molliePaymentId) &&
          (contract.status === CONTRACT_STATUS.approved ||
            (contract.status === CONTRACT_STATUS.active && contract.productType === "rc_fabriquant"))
        ).slice(0, 8).map(async (row) => {
          try {
            const contract = contractById.get(row.contract.id)
            if (!contract) return null
            const expected = mollieExpectedAmountForInsuranceContract(contract.productType, contract.premium)
            if (expected <= 0 || !premiumMatchesMollieAmount(expected, row.amount)) return null
            const remote = await mollie.payments.get(row.molliePaymentId)
            const checkoutUrl = remote._links?.checkout?.href
            if (remote.id !== row.molliePaymentId || remote.method !== PaymentMethod.banktransfer ||
                stringMapFromUnknown(remote.metadata).insuranceContractId !== row.contract.id ||
                remote.amount.currency !== "EUR" || !premiumMatchesMollieAmount(expected, Number(remote.amount.value)) ||
                !molliePaymentIsOpen(remote.status) || !checkoutUrl?.startsWith("https://")) return null
            return { id: `contract:${row.id}`, label: platformPaymentLabel(row.contract), amount: row.amount, checkoutUrl }
          } catch {
            return null
          }
        })),
      ])
      otherPaymentLinks = [...cards, ...contracts].filter((link): link is GestionPaymentLink => link !== null)
    }
    const editionLogs =
      documentIds.length === 0
        ? []
        : await withSchemaDriftFallback(
            () =>
              prisma.adminActivityLog.findMany({
                where: {
                  action: DOCUMENT_DEVIS_EDITION_ACTION,
                  targetType: "document",
                  targetId: { in: documentIds },
                },
                select: { targetId: true, details: true, createdAt: true },
                orderBy: { createdAt: "desc" },
              }),
            []
          )
    const editionDecisions = collectDocumentDevisEditionDecisions(editionLogs)
    const documentsForClient = sortBySubscriptionOrder(documents.map((document) => {
      const edition = isPerDocumentDevisEditionType(document.type)
        ? describeDocumentDevisEdition({
            documentDecision: editionDecisions.get(document.id) ?? null,
            clientWide: devisAutonomy.allowDevisEdition,
          })
        : { allowed: false, source: "aucune" as const }
      return {
        id: document.id,
        type: document.type,
        numero: document.numero,
        status: document.status,
        createdAt: document.createdAt,
        allowDevisEdition: edition.allowed,
        devisEditionSource: edition.source,
        scheduleDownload:
          document.type === "contrat" &&
          document.status !== "resilie" &&
          isDecennaleContractData(document.data),
      }
    }))
    const doLead = await withSchemaDriftFallback(
      () =>
        prisma.devisDommageOuvrageLead.findFirst({
          where: { email: { equals: user.email.trim(), mode: "insensitive" }, submissionKey: null },
          orderBy: { createdAt: "desc" },
          select: { id: true },
        }),
      null
    )
    const pendingSignatures = await withSchemaDriftFallback(
      () =>
        loadPendingSignatureExcerpts(id, { limit: 10 }),
      []
    )
    const pendingIds = pendingSignatures.map((row) => row.signatureRequestId)
    const activityDocumentIds = documentIds.slice(0, 40)
    const activityWhere: Prisma.AdminActivityLogWhereInput[] = [
      { targetType: "user", targetId: id },
      // Une invitation supprimée n'est plus dans pendingIds. Conserver les annulations historiques.
      { targetType: "pending_signature", action: "pending_signature_cancelled", details: { contains: `"userId":${JSON.stringify(id)}` } },
    ]
    if (insuranceContractIds.length > 0) {
      activityWhere.push({
        action: { in: ["manual_activation_without_sepa", "retroactive_decennale_activation"] },
        targetType: "insurance_contract",
        targetId: { in: insuranceContractIds },
      })
    }
    if (manualSepaIds.length > 0) {
      activityWhere.push({ action: STANDALONE_SEPA_MANDATE_ACTION, targetType: "insurance_contract_manual_activation", targetId: { in: manualSepaIds } })
    }
    if (pendingIds.length > 0) {
      activityWhere.push({ targetType: "pending_signature", targetId: { in: pendingIds } })
    }
    if (activityDocumentIds.length > 0) {
      activityWhere.push({ targetType: "document", targetId: { in: activityDocumentIds } })
    }
    const [signatureReminderLogs, activityLogs] = await Promise.all([
      pendingIds.length === 0
        ? Promise.resolve([])
        : withSchemaDriftFallback(
            () =>
              prisma.adminActivityLog.findMany({
                where: {
                  OR: [
                    { action: "signature_relance_manuelle", targetType: "user", targetId: id },
                    {
                      action: "cron_signature_reminder_client_sent",
                      targetType: "pending_signature",
                      targetId: { in: pendingIds },
                    },
                  ],
                },
                select: { action: true, targetType: true, targetId: true, details: true, createdAt: true },
                orderBy: { createdAt: "desc" },
                take: 40,
              }),
            []
          ),
      withSchemaDriftFallback(
        () =>
          prisma.adminActivityLog.findMany({
            where: { OR: activityWhere },
            select: { id: true, action: true, adminEmail: true, details: true, createdAt: true },
            orderBy: { createdAt: "desc" },
            take: 12,
          }),
        []
      ),
    ])
    const signature = describeClientSignature({
      documents,
      insuranceContracts: insuranceContracts
        .filter((contract) => contract.productType !== "decennale" || contract.signedQuoteStorageKey?.trim())
        .map((contract) => ({ ...contract, createdAt: contract.actionLogs[0]?.createdAt ?? contract.createdAt })),
      pending: pendingSignatures,
      siteUrl: SITE_URL,
      reminderLogs: signatureReminderLogs,
    })
    const activity = describeClientActivity(activityLogs)
    const documentRequestLogs = await withSchemaDriftFallback(
      () =>
        prisma.adminActivityLog.findMany({
          where: { action: DOCUMENT_REQUEST_ACTION, targetType: "user", targetId: id },
          select: { id: true, adminEmail: true, details: true, createdAt: true },
          orderBy: { createdAt: "desc" },
          take: 20,
        }),
      []
    )
    const documentRequests = sortRequestsByArrival(
      documentRequestLogs.flatMap((log) => {
        const request = readStoredDocumentRequest(log)
        return request ? [request] : []
      })
    )

    const today = calendarDateInParis()
    const activationByDocument = new Map(manualDocumentActivations.map(({ documentId, certificateDocument, ...activation }) =>
      [documentId, { activation, certificateDocument }] as const))
    const platformNumbers = new Set(insuranceContracts.map((contract) => contract.contractNumber))
    const legacyDecennaleContracts = contratExcerpts.flatMap((row) => {
      const manual = activationByDocument.get(row.id)
      if ((!manual && (!row.hasLocalSignature || !isDecennaleContractData(row.data))) || platformNumbers.has(row.numero)) return []
      const signedDate = signedDecennaleStart(parseJsonObject(row.data), row.createdAt)
      const paidAt = payments.findLast((payment) => {
        const metadata = parseLogDetails(payment.metadata)
        return payment.status === "paid" && payment.paidAt && metadata?.contractNumero === row.numero
      })?.paidAt
      return [{
        id: row.id, contractNumber: row.numero,
        status: manual && row.status === "valide" && manual.certificateDocument?.status === "valide" ? CONTRACT_STATUS.active : row.status,
        certificateId: manual?.certificateDocument?.id ?? null,
        validFrom: signedDate > today ? manualActivationStart(signedDate) : null,
        paidAt: paidAt ?? null,
        manualActivation: manual ? {
          ...manual.activation,
          standaloneMandateRecordedAt: standaloneMandateByActivation.get(manual.activation.id)?.toISOString() ?? null,
        } : null,
        manualActivationAvailability: !manual && row.status === "valide" ? "eligible" as const : undefined,
      }]
    })
    return NextResponse.json({
      user,
      devisAutonomy,
      doLeadId: doLead?.id ?? null,
      documents: documentsForClient,
      canGenerateDecennaleAttestation,
      signature,
      activity,
      documentRequests,
      legacyDecennaleContracts,
      insuranceContracts: insuranceContracts.map(({
        storedDocuments, paidAt, validFrom, insurerValidatedAt, signedQuoteStorageKey, manualActivation, actionLogs, ...contract
      }) => {
        const activationStatus = isInsurancePlatformProductType(contract.productType) &&
          (contract.status === CONTRACT_STATUS.approved || contract.status === CONTRACT_STATUS.paid)
        const manualActivationAvailability = manualActivation === null && activationStatus
          ? !insurerValidatedAt ? "approval_required"
            : !signedQuoteStorageKey?.trim() ? "signature_required"
            : validFrom && calendarDateInParis(validFrom) < today ? "date_not_eligible"
            : "eligible"
          : undefined
        return {
          ...contract,
          paidAt: paidAt ? paidAt.toISOString() : null,
          signedAt: actionLogs[0]?.createdAt.toISOString() ?? null,
          validFrom: validFrom ? validFrom.toISOString() : null,
          hasCertificate: storedDocuments.length > 0,
          manualActivationAvailability,
          manualActivation: manualActivation ? {
            id: manualActivation.id,
            effectiveDate: manualActivation.effectiveDate.toISOString(),
            coverageUntil: manualActivation.coverageUntil.toISOString(),
            paymentMode: manualActivation.paymentMode,
            reason: manualActivation.reason,
            createdAt: manualActivation.createdAt.toISOString(),
            insurerApprovalReference: manualActivation.insurerApprovalReference,
            retroactiveApprovalDate: manualActivation.retroactiveApprovalDate?.toISOString() ?? null,
            standaloneMandateRecordedAt: standaloneMandateByActivation.get(manualActivation.id)?.toISOString() ?? null,
          } : manualActivation,
        }
      }),
      payments: paymentsForClient,
      otherPaymentLinks,
      avenantFees,
      echeances,
      sepa,
      notes,
      sinistres,
      userDocuments,
      userDocumentReviews,
      dda: {
        consents: devoirConseilLogs.map((row) => ({
          id: row.id,
          email: row.email,
          userId: row.userId,
          page: row.page,
          produit: row.produit,
          acceptedAt: row.acceptedAt,
        })),
        events: ddaAuditLogs.map((row) => {
          let targetLabel: string | null = null
          if (row.targetType === "insurance_contract" && row.targetId) {
            const contract = contractById.get(row.targetId)
            targetLabel = contract ? `${contract.contractNumber} (${contract.productType})` : row.targetId
          } else if (row.targetType === "document" && row.targetId) {
            const document = documentById.get(row.targetId)
            targetLabel = document ? `${document.numero} (${document.type})` : row.targetId
          } else if (row.targetType === "devoir_conseil_log" && row.targetId) {
            targetLabel = `Log #${row.targetId.slice(-8)}`
          } else if (row.targetType === "DevisRcFabriquantLead" && row.targetId) {
            targetLabel = "Demande RC fabricant"
          }
          return {
            id: row.id,
            adminEmail: row.adminEmail,
            action: row.action,
            targetType: row.targetType,
            targetId: row.targetId,
            targetLabel,
            details: parseLogDetails(row.details),
            createdAt: row.createdAt,
          }
        }),
      },
    })
  } catch (error) {
    console.error("Erreur détail client:", error)
    return NextResponse.json(
      { error: "Erreur lors de la récupération" },
      { status: 500 }
    )
  }
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/**
 * PATCH — Mise à jour des coordonnées compte client (admin uniquement)
 * Body partiel :
 * - coordonnées: { raisonSociale?, email?, siret?, adresse?, codePostal?, ville?, telephone? }
 * - autonomie devis: { devisAutonomy?: { allowDevisEdition?, allowForcedActivities?, forcedActivities?, note? } }
 */
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user?.id || !isAdmin(session)) {
      return NextResponse.json({ error: "Accès refusé" }, { status: 403 })
    }

    const { id } = await params
    let body: unknown
    try {
      body = await request.json()
    } catch {
      return NextResponse.json({ error: "Corps JSON invalide" }, { status: 400 })
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json({ error: "Objet JSON attendu" }, { status: 400 })
    }
    const payload = body as Record<string, unknown>

    const identitySelect = {
      id: true,
      email: true,
      raisonSociale: true,
      siret: true,
      adresse: true,
      codePostal: true,
      ville: true,
      telephone: true,
      createdAt: true,
    } as const
    const current = await prisma.user.findUnique({ where: { id }, select: identitySelect })
    if (!current) {
      return NextResponse.json({ error: "Client introuvable" }, { status: 404 })
    }

    const data: {
      raisonSociale?: string | null
      siret?: string | null
      adresse?: string | null
      codePostal?: string | null
      ville?: string | null
      telephone?: string | null
      email?: string
    } = {}

    const opt = (v: unknown): string | null => {
      const s = String(v ?? "").trim()
      return s === "" ? null : s
    }

    if ("raisonSociale" in payload) data.raisonSociale = opt(payload.raisonSociale)
    if ("siret" in payload) data.siret = opt(payload.siret)
    if ("adresse" in payload) data.adresse = opt(payload.adresse)
    if ("codePostal" in payload) data.codePostal = opt(payload.codePostal)
    if ("ville" in payload) data.ville = opt(payload.ville)
    if ("telephone" in payload) data.telephone = opt(payload.telephone)

    if ("email" in payload) {
      const raw = String(payload.email ?? "").trim().toLowerCase()
      if (!raw) {
        return NextResponse.json({ error: "L'email ne peut pas être vide" }, { status: 400 })
      }
      if (!EMAIL_RE.test(raw)) {
        return NextResponse.json({ error: "Format d'email invalide" }, { status: 400 })
      }
      if (raw !== current.email) {
        const taken = await prisma.user.findUnique({ where: { email: raw }, select: { id: true } })
        if (taken) {
          return NextResponse.json({ error: "Cet email est déjà utilisé par un autre compte" }, { status: 409 })
        }
      }
      data.email = raw
    }

    const autonomyRaw =
      "devisAutonomy" in payload &&
      payload.devisAutonomy &&
      typeof payload.devisAutonomy === "object" &&
      !Array.isArray(payload.devisAutonomy)
        ? (payload.devisAutonomy as Record<string, unknown>)
        : null

    const hasAutonomyUpdate = autonomyRaw !== null

    if (Object.keys(data).length === 0 && !hasAutonomyUpdate) {
      return NextResponse.json({ error: "Aucun champ à mettre à jour" }, { status: 400 })
    }

    if (Object.keys(data).length > 0) {
      const saved = await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${id} FOR UPDATE`
        const before = await tx.user.findUniqueOrThrow({ where: { id }, select: identitySelect })
        const keys = Object.keys(data) as (keyof typeof data)[]
        if ("expectedProfile" in payload) {
          const expected = asJsonObject<Record<string, unknown>>(payload.expectedProfile)
          if (keys.some((key) => data[key] !== before[key] &&
            (typeof expected[key] !== "string" || expected[key] !== (before[key] ?? "")))) return false
        }
        const changes = Object.fromEntries(
          keys
            .filter((key) => data[key] !== before[key])
            .map((key) => [key, { before: before[key], after: data[key] }]),
        )
        if (Object.keys(changes).length === 0) return true
        await tx.user.update({ where: { id }, data, select: { id: true } })
        // Une correction de la fiche ne constitue ni un avenant ni une modification du contrat.
        await tx.adminActivityLog.create({
          data: {
            adminEmail: session.user.email || "admin",
            action: "user_update",
            targetType: "user",
            targetId: id,
            details: JSON.stringify({ changes }),
          },
        })
        return true
      })
      if (!saved) {
        return NextResponse.json({ error: "Ces coordonnées ont changé depuis l’ouverture de la fiche. Rechargez-la avant d’enregistrer." }, { status: 409 })
      }
    }
    const updated = await fetchClientUserWithOptionalTitleQuestionnaires(id)
    if (!updated) {
      return NextResponse.json({ error: "Client introuvable" }, { status: 404 })
    }

    if (hasAutonomyUpdate && autonomyRaw) {
      const currentAutonomy = await getClientDevisAutonomyConfig(id)
      const allowDevisEdition = Boolean(autonomyRaw.allowDevisEdition)
      const forcedActivities = normalizeForcedActivitiesInput(autonomyRaw.forcedActivities)
      const allowForcedActivities = Boolean(autonomyRaw.allowForcedActivities) && forcedActivities.length > 0
      const clientAutonome =
        "clientAutonome" in autonomyRaw ? Boolean(autonomyRaw.clientAutonome) : currentAutonomy.clientAutonome
      const noteValue =
        typeof autonomyRaw.note === "string" && autonomyRaw.note.trim().length > 0
          ? autonomyRaw.note.trim()
          : null

      await logAdminActivity({
        adminEmail: session.user.email || "admin",
        action: CLIENT_DEVIS_AUTONOMY_ACTION,
        targetType: "user",
        targetId: id,
        details: {
          allowDevisEdition,
          allowForcedActivities,
          forcedActivities: allowForcedActivities ? forcedActivities : [],
          clientAutonome,
          clientAutonomeChange:
            clientAutonome === currentAutonomy.clientAutonome
              ? "unchanged"
              : clientAutonome
                ? "granted"
                : "revoked",
          note: noteValue,
        },
      })

      if (clientAutonome && !currentAutonomy.clientAutonome && updated.email) {
        const template = EMAIL_TEMPLATES.clientAutonomeAutorise(
          updated.raisonSociale || updated.email,
          `${SITE_URL}/espace-client`
        )
        await sendEmail({
          to: updated.email,
          subject: template.subject,
          text: template.text,
          html: template.html,
        })
      }
    }

    const devisAutonomy = await withSchemaDriftFallback(() => getClientDevisAutonomyConfig(id), {
      allowDevisEdition: false,
      allowForcedActivities: false,
      forcedActivities: [],
      clientAutonome: false,
      note: null,
      updatedAt: null,
      updatedBy: null,
    })

    return NextResponse.json({ user: updated, devisAutonomy })
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === "P2002") return NextResponse.json({ error: "Cet email est déjà utilisé par un autre compte" }, { status: 409 })
      if (error.code === "P2025") return NextResponse.json({ error: "Client introuvable" }, { status: 404 })
    }
    console.error("Erreur PATCH client:", error)
    return NextResponse.json({ error: "Erreur lors de la mise à jour" }, { status: 500 })
  }
}

/**
 * DELETE — Supprime seulement une fiche sans dossier contractuel ni historique financier.
 * Body : { confirmEmail: string } doit correspondre à l’email du client (insensible à la casse).
 */
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user?.id || !isAdmin(session)) {
      return NextResponse.json({ error: "Accès refusé" }, { status: 403 })
    }

    const { id } = await params
    if (session.user.id === id) {
      return NextResponse.json(
        { error: "Vous ne pouvez pas supprimer votre propre compte administrateur." },
        { status: 400 }
      )
    }

    let body: Partial<{ confirmEmail?: string }> = {}
    try {
      body = asJsonObject<{ confirmEmail?: string }>(await request.json())
    } catch {
      /* empty body */
    }
    const confirmEmail = typeof body.confirmEmail === "string" ? body.confirmEmail.trim().toLowerCase() : ""

    const target = await prisma.user.findUnique({
      where: { id },
      select: { email: true },
    })
    if (!target) {
      return NextResponse.json({ error: "Client introuvable" }, { status: 404 })
    }
    if (isAdminEmail(target.email)) {
      return NextResponse.json({ error: "Un compte administrateur ne peut pas être supprimé depuis une fiche client." }, { status: 409 })
    }
    if (confirmEmail !== target.email.toLowerCase()) {
      return NextResponse.json(
        { error: "Saisissez l'email exact du client pour confirmer la suppression." },
        { status: 400 }
      )
    }

    const gedFilepaths = await deleteClientAccount(id, confirmEmail, session.user.email || "admin")
    await purgeClientExternalResidue({ gedFilepaths })

    return NextResponse.json({ ok: true })
  } catch (error) {
    if (error instanceof ClientAccountProtectedError) {
      return NextResponse.json({ error: error.message }, { status: 409 })
    }
    console.error("Erreur DELETE client:", error)
    const message = clientDeleteErrorMessage(error)
    const status = message === "Client introuvable" ? 404 : 500
    return NextResponse.json({ error: message }, { status })
  }
}
