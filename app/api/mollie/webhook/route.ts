import { NextRequest, NextResponse } from "next/server"
import { createMollieClient, PaymentMethod } from "@mollie/api-client"
import React from "react"
import { Document } from "@react-pdf/renderer"
import { renderToBuffer } from "@react-pdf/renderer"
import { FactureDecennalePDFPage, FactureDoPDFPage } from "@/lib/pdf-pages"
import { prisma } from "@/lib/prisma"
import { persistMolliePaidDocuments } from "@/lib/mollie-paid-documents"
import { sendEmail, EMAIL_TEMPLATES } from "@/lib/email"
import {
  onSepaTrimestreFailed,
  recordCollectedSepaDebit,
  setupSepaSubscriptionAfterT1Card,
} from "@/lib/mollie-sepa"
import { processInsuranceContractPaymentSuccess } from "@/lib/insurance-contract-service"
import { isPaymentLinkId, stringMapFromUnknown } from "@/lib/card-link-lifetime"
import { stringRecordFromMetadata } from "@/lib/client-echeances"
import { applyEcheancePaidEffects } from "@/lib/client-echeance-service"
import { sendEcheancePaidReceipt } from "@/lib/echeance-receipt"
import { findStoredCardLinkForPayment, settleStoredCardLink } from "@/lib/gestion-card-link"
import { loadDocumentExcerptById } from "@/lib/client-dossier-excerpt"
import { readDoDocumentAttestation } from "@/lib/do-attestation-facts"
import { normaliserLotsCouverts } from "@/lib/do-options-lots"
import { factureDecennaleLignes, factureDoLignes } from "@/lib/facture-montants"
import { finalizeDecennaleCardAttestation } from "@/lib/decennale-paid-attestation"
import { CertificateLayoutError } from "@/lib/pdf/decennale/checkCertificateLayout"
import { recordCertificateLayoutIncident } from "@/lib/pdf/decennale/certificateLayoutIncidents"
import { recordMollieWebhookIncident } from "@/lib/operational-control"
import { MANUAL_PAYMENT_DESCRIPTION } from "@/lib/manual-payment-input"

function mollieLookupFailure(error: unknown) {
  if (error && typeof error === "object" && "statusCode" in error && error.statusCode === 404) {
    return NextResponse.json({ received: true, acknowledged: "payment_unavailable" })
  }
  return NextResponse.json({ error: "Vérification Mollie indisponible, notification à rejouer." }, { status: 503 })
}

/** Sondes (validation d’URL côté Mollie / CDN). */
export function GET() {
  return NextResponse.json({ ok: true, path: "mollie-webhook" })
}

export function HEAD() {
  return new NextResponse(null, { status: 200 })
}

export async function POST(request: NextRequest) {
  let incidentReference: string | null = null
  try {
    const { searchParams } = new URL(request.url)
    let paymentId = searchParams.get("id")?.trim() || null

    /** Classique Mollie : corps `id=tr_…` (form-urlencoded) ; next-gen : JSON event ou `{"testmode":…}`. */
    if (!paymentId) {
      const raw = (await request.text()).replace(/^\uFEFF/, "")
      const trimmed = raw.trim()
      if (!trimmed) {
        return NextResponse.json({ received: true, ping: true })
      }
      if (trimmed.startsWith("{")) {
        try {
          const body = JSON.parse(trimmed) as Record<string, unknown>
          if (body?.resource === "event" || typeof body?.type === "string") {
            return NextResponse.json({ received: true, acknowledged: "event_payload" })
          }
          const jsonId = typeof body.id === "string" ? body.id.trim() : ""
          if (/^(?:tr|pl)_[A-Za-z0-9]+$/.test(jsonId)) {
            paymentId = jsonId
          } else {
            return NextResponse.json({ received: true, acknowledged: "json_body" })
          }
        } catch {
          return NextResponse.json({ received: true, acknowledged: "json_unparsed" })
        }
      } else {
        paymentId = new URLSearchParams(trimmed).get("id")?.trim() || null
      }
    }

    /** Les sondes et références mal formées ne nécessitent pas de rejeu. */
    if (!paymentId || paymentId.length > 128 || !/^(?:tr|pl)_[A-Za-z0-9]+$/.test(paymentId)) {
      return NextResponse.json({ received: true, acknowledged: "no_payment_id" })
    }
    incidentReference = paymentId

    const apiKey = process.env.MOLLIE_API_KEY
    if (!apiKey) {
      console.error("[webhook] MOLLIE_API_KEY manquant — configurez Vercel pour les vrais webhooks")
      await recordMollieWebhookIncident("lookup", null)
      return NextResponse.json({ error: "Vérification Mollie indisponible, notification à rejouer." }, { status: 503 })
    }

    const mollieClient = createMollieClient({ apiKey })
    if (isPaymentLinkId(paymentId)) {
      try {
        const link = await mollieClient.paymentLinks.get(paymentId)
        if (MANUAL_PAYMENT_DESCRIPTION.test(link.description)) {
          return NextResponse.json({ received: true, acknowledged: "manual_payment_uses_dedicated_webhook" })
        }
        const paidChild = await link.getPayments().find((item) => item.status === "paid")
        if (!paidChild) {
          if (link.paidAt) {
            return NextResponse.json({ error: "Transaction Mollie en cours de synchronisation." }, { status: 503 })
          }
          return NextResponse.json({ received: true, acknowledged: "link_not_paid" })
        }
        paymentId = paidChild.id
      } catch (e) {
        console.warn("[webhook] lien carte illisible:", paymentId)
        const reply = mollieLookupFailure(e)
        if (reply.status === 503) await recordMollieWebhookIncident("lookup", null)
        return reply
      }
    }

    let payment
    try {
      payment = await mollieClient.payments.get(paymentId)
    } catch (e) {
      console.warn("[webhook] payments.get impossible:", paymentId)
      const reply = mollieLookupFailure(e)
      if (reply.status === 503) await recordMollieWebhookIncident("lookup", null)
      return reply
    }
    if (payment.id !== paymentId) {
      await recordMollieWebhookIncident("reference", null)
      return NextResponse.json({ error: "Référence Mollie incohérente" }, { status: 503 })
    }
    if (MANUAL_PAYMENT_DESCRIPTION.test(payment.description)) {
      return NextResponse.json({ received: true, acknowledged: "manual_payment_uses_dedicated_webhook" })
    }
    const remoteMetadata = stringMapFromUnknown(payment.metadata)
    let metadata = remoteMetadata
    let cardLinkId: string | null = null
    if (!remoteMetadata.type) {
      const linked = await findStoredCardLinkForPayment(mollieClient, {
        id: payment.id,
        description: payment.description,
        amount: payment.amount,
      })
      if (linked) {
        metadata = { ...linked.metadata, ...remoteMetadata }
        cardLinkId = linked.molliePaymentId
      }
    }
    const email = metadata.email || (payment as { consumerEmail?: string }).consumerEmail

    if (metadata.type === "sepa_trimestre" || (!metadata.type && payment.method === PaymentMethod.directdebit)) {
      if (payment.status === "paid") {
        await recordCollectedSepaDebit(payment)
      } else if (
        payment.method === PaymentMethod.directdebit &&
        (payment.status === "failed" || payment.status === "canceled" || payment.status === "expired") &&
        metadata.sepaSubscriptionId
      ) {
        const reason = (payment as { details?: { failureReason?: string } }).details?.failureReason ||
          "Échec du prélèvement SEPA"
        await onSepaTrimestreFailed(metadata.sepaSubscriptionId, payment.id, reason)
      }
      return NextResponse.json({ received: true })
    }

    if (payment.status === "paid") {
      if (payment.amount?.currency !== "EUR" || !/^\d+\.\d{2}$/.test(payment.amount.value) || Number(payment.amount.value) <= 0) {
        console.warn("[webhook] montant Mollie à vérifier", paymentId)
        await recordMollieWebhookIncident("amount", paymentId)
        return NextResponse.json({ received: true, acknowledged: "invalid_amount" })
      }
      if (metadata.type === "insurance_contract" && metadata.insuranceContractId) {
        const amount = payment.amount?.value ? parseFloat(payment.amount.value) : 0
        const result = await processInsuranceContractPaymentSuccess(
          metadata.insuranceContractId as string,
          paymentId,
          amount,
          payment.paidAt ? new Date(payment.paidAt) : null,
        )
        if (!result.ok) {
          await recordMollieWebhookIncident("contract", paymentId)
          const noRetry =
            result.error === "NOT_FOUND" ||
            result.error === "INVALID_STATE_FOR_PAYMENT" ||
            result.error === "DECENNALE_COMPANY_CONFLICT" ||
            result.error === "AMOUNT_MISMATCH"
          if (noRetry) {
            console.warn("[webhook] insurance_contract (ack, pas de retry utile):", result.error)
            return NextResponse.json({
              received: true,
              acknowledged: true,
              insuranceContract: { error: result.error },
            })
          }
          console.error("[webhook] insurance_contract (retry possible):", result.error)
          return NextResponse.json({ error: result.error }, { status: 500 })
        }
        return NextResponse.json({ received: true })
      }

      let user: { id: string; email: string; raisonSociale: string | null; adresse?: string | null; codePostal?: string | null; ville?: string | null; siret?: string | null } | null = null
      let facturePdfAttachment: { filename: string; content: Buffer } | undefined
      let factureDecennalePdfAttachment: { filename: string; content: Buffer } | undefined
      let decennaleFactureNumero = ""
      let doFactureCreee = false
      const amount = payment.amount?.value ? parseFloat(payment.amount.value) : 0
      const paidAt = new Date(payment.paidAt || payment.createdAt)

      // Idempotence : si le paiement est déjà enregistré comme payé, ne pas recréer attestation/facture
      const existingPayment = await prisma.payment.findUnique({
        where: { molliePaymentId: paymentId },
        select: { status: true },
      })
      let alreadyProcessed = existingPayment?.status === "paid"
      if (!alreadyProcessed && cardLinkId) {
        const linkRow = await prisma.payment.findUnique({
          where: { molliePaymentId: cardLinkId },
          select: { metadata: true },
        })
        alreadyProcessed = stringRecordFromMetadata(linkRow?.metadata).effectsApplied === "true"
      }

      if (metadata.type === "devis_do" && metadata.documentId) {
        const doc = await loadDocumentExcerptById(metadata.documentId)
        if (doc) {
          user = await prisma.user.findUnique({
            where: { id: doc.userId },
            select: { id: true, email: true, raisonSociale: true, adresse: true, codePostal: true, ville: true },
          })
          if (user && !alreadyProcessed) {
            const devisData = JSON.parse(doc.data || "{}") as {
              raisonSociale?: string
              adresseOperation?: string
              codePostal?: string
              ville?: string
              closCouvert?: boolean
              lotsCouverts?: unknown
              primeAnnuelle?: number
              fraisGestion?: number
              fraisCourtage?: number
              typeConstruction?: string
              destination?: string
            }
            const now = new Date()
            const dateSignature = now.toLocaleDateString("fr-FR")
            const dateEcheance = new Date(now)
            dateEcheance.setFullYear(dateEcheance.getFullYear() + 10)
            const dateEcheanceStr = dateEcheance.toLocaleDateString("fr-FR")

            const primeAnnuelle = devisData.primeAnnuelle ?? 0
            const lotsCouverts = normaliserLotsCouverts(devisData.lotsCouverts)
            const fraisGestion = devisData.fraisGestion ?? 0
            const fraisCourtage = devisData.fraisCourtage ?? 0
            const montantPaye = payment.amount?.value ? parseFloat(payment.amount.value) : 0
            const lignesDo = factureDoLignes({
              primeAnnuelle,
              fraisGestion,
              fraisCourtage,
              montantPaye,
            })
            const attestationFacts = readDoDocumentAttestation(devisData as unknown as Record<string, unknown>)

            const attestationData = {
              raisonSociale: devisData.raisonSociale || user.raisonSociale || user.email,
              adresseOperation: attestationFacts.constructionAddress || devisData.adresseOperation,
              codePostal: devisData.codePostal,
              ville: devisData.ville,
              coutConstruction: attestationFacts.guaranteeAmount ?? undefined,
              closCouvert: devisData.closCouvert ?? false,
              ...(lotsCouverts.length > 0 ? { lotsCouverts } : {}),
              primeAnnuelle,
              dateSignature,
              dateEcheance: dateEcheanceStr,
            }

            const factureData = {
              raisonSociale: devisData.raisonSociale || user.raisonSociale || user.email,
              adresse: user.adresse,
              codePostal: user.codePostal,
              ville: user.ville,
              email: user.email,
              adresseOperation: devisData.adresseOperation,
              typeConstruction: devisData.typeConstruction,
              destination: devisData.destination,
              closCouvert: devisData.closCouvert ?? false,
              primeAnnuelle: lignesDo.prime,
              fraisGestion: lignesDo.fraisGestion,
              fraisCourtage: lignesDo.fraisCourtage,
              totalTTC: lignesDo.total,
              datePaiement: dateSignature,
              numeroDevis: doc.numero,
            }

            const created = await persistMolliePaidDocuments({
              userId: user.id, paymentId, cardLinkId, amount, paidAt, metadata,
              documents: [
                { type: "attestation_do", data: attestationData },
                { type: "facture_do", data: factureData },
              ],
            })
            const numeroFacture = created?.facture_do
            if (!numeroFacture) return NextResponse.json({ received: true })
            doFactureCreee = true

            // Pièce jointe : facture acquittée en PDF (envoyée plus bas avec l'email)
            try {
              const pdfEl = React.createElement(Document, {}, React.createElement(FactureDoPDFPage, { numero: numeroFacture, data: factureData }))
              // eslint-disable-next-line @typescript-eslint/no-explicit-any -- renderToBuffer attend un Document react-pdf
              const pdfBuffer = await renderToBuffer(pdfEl as any)
              facturePdfAttachment = { filename: `facture-${numeroFacture}.pdf`, content: Buffer.from(pdfBuffer) }
            } catch (e) {
              console.warn("Impossible de générer la facture PDF pour pièce jointe:", e)
            }
          }
        }
      } else if (metadata.type === "regularisation" && metadata.attestationId) {
        const doc = await prisma.document.findUnique({
          where: { id: metadata.attestationId },
          include: {
            user: {
              select: {
                id: true,
                email: true,
                raisonSociale: true,
                adresse: true,
                codePostal: true,
                ville: true,
                siret: true,
              },
            },
          },
        })
        if (doc) {
          user = doc.user
          if (
            !alreadyProcessed &&
            (doc.type === "attestation" || doc.type === "attestation_nominative") &&
            doc.status === "suspendu"
          ) {
            const restored = await prisma.document.updateMany({
              where: { id: doc.id, status: "suspendu", manualCertificate: { is: null } },
              data: { status: "valide" },
            })
            if (restored.count) await prisma.adminActivityLog.create({
              data: {
                adminEmail: "mollie@webhook",
                action: "regularisation_attestation_restored",
                targetType: "document",
                targetId: doc.id,
                details: JSON.stringify({
                  molliePaymentId: paymentId,
                  attestationNumero: doc.numero,
                }),
              },
            })
          }
        }
      } else if (metadata.type === "decennale_premier_trimestre") {
        const decennaleUserSelect = {
          id: true,
          email: true,
          raisonSociale: true,
          adresse: true,
          codePostal: true,
          ville: true,
          siret: true,
        } as const
        if (metadata.userId) {
          user = await prisma.user.findUnique({
            where: { id: metadata.userId },
            select: decennaleUserSelect,
          })
        }
        if (!user && metadata.email) {
          const em = String(metadata.email).trim().toLowerCase()
          if (em) {
            user = await prisma.user.findUnique({
              where: { email: em },
              select: decennaleUserSelect,
            })
          }
        }
        if (user && !alreadyProcessed) {
          const primeAnnuelle = parseFloat(metadata.primeAnnuelle || "0") || 0
          const fraisGestion = parseFloat(metadata.fraisGestion || "60") || 0
          const lignesDec = factureDecennaleLignes({
            primeAnnuelle,
            fraisGestion,
            montantPaye: amount,
            periodicite: metadata.periodicite,
          })
          const datePaiement = paidAt.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" })
          const factureDataDec = {
            raisonSociale: metadata.raisonSociale || user.raisonSociale || user.email,
            siret: (metadata.siret || user.siret || "").replace(/\s/g, ""),
            email: user.email,
            adresse: user.adresse ?? undefined,
            codePostal: user.codePostal ?? undefined,
            ville: user.ville ?? undefined,
            primeAnnuelle: lignesDec.primeAnnuelle,
            fraisGestion: lignesDec.fraisGestion,
            montantPremierTrimestre: lignesDec.montantEcheance,
            montantEcheance: lignesDec.montantEcheance,
            montantTotalPaye: lignesDec.montantTotalPaye,
            periodicite: lignesDec.periodicite,
            libelleEcheance: lignesDec.libelleEcheance,
            libelleSuite: lignesDec.libelleSuite,
            libelleSousTitre: lignesDec.libelleSousTitre,
            datePaiement,
          }
          const created = await persistMolliePaidDocuments({
            userId: user.id, paymentId, cardLinkId, amount, paidAt, metadata,
            documents: [{ type: "facture_decennale", data: factureDataDec }],
          })
          decennaleFactureNumero = created?.facture_decennale ?? ""
          if (decennaleFactureNumero) try {
            const pdfElDec = React.createElement(
              Document,
              {},
              React.createElement(FactureDecennalePDFPage, {
                numero: decennaleFactureNumero,
                data: factureDataDec,
              })
            )
            // eslint-disable-next-line @typescript-eslint/no-explicit-any -- renderToBuffer attend un Document react-pdf
            const pdfBufferDec = await renderToBuffer(pdfElDec as any)
            factureDecennalePdfAttachment = {
              filename: `facture-decennale-${decennaleFactureNumero}.pdf`,
              content: Buffer.from(pdfBufferDec),
            }
          } catch (e) {
            console.warn("Impossible de générer la facture décennale PDF pour pièce jointe:", e)
          }
        }
      } else if (metadata.userId) {
        user = await prisma.user.findUnique({
          where: { id: metadata.userId },
          select: { id: true, email: true, raisonSociale: true },
        })
      } else if (email) {
        user = await prisma.user.findUnique({
          where: { email },
          select: { id: true, email: true, raisonSociale: true },
        })
      }

      // L'enregistrement de la carte et la mise en place du mandat peuvent réussir indépendamment.
      // Une nouvelle notification peut reprendre le mandat sans recréer la facture.
      let retryDecennaleFinalization = false
      if (
        user &&
        metadata.type === "decennale_premier_trimestre" &&
        metadata.premierPaiementCarte === "true" &&
        metadata.iban
      ) {
        const setup = await setupSepaSubscriptionAfterT1Card(mollieClient, {
          userId: user.id,
          paymentId: payment.id,
          paidAt: new Date(payment.paidAt || payment.createdAt),
          email: metadata.email || user.email,
          raisonSociale: metadata.raisonSociale || user.raisonSociale || "",
          iban: metadata.iban,
          titulaireCompte: metadata.titulaireCompte || metadata.raisonSociale || "",
          contractNumber: metadata.contractNumero?.trim() || "",
          primeAnnuelle: parseFloat(metadata.primeAnnuelle || "0") || 0,
          periodicite: metadata.periodicite,
          signatureDate: /^\d{4}-\d{2}-\d{2}$/.test(metadata.mandatSepaDate || "") ? metadata.mandatSepaDate : undefined,
        })
        if (!setup.ok) {
          console.error("[webhook] SEPA setup:", setup.error)
          retryDecennaleFinalization = setup.retryable
        }
      }

      if (metadata.type === "echeance_carte" && !alreadyProcessed) {
        await applyEcheancePaidEffects(metadata)
      }

      if (user) {
        if (metadata.type !== "devis_do" && metadata.type !== "decennale_premier_trimestre") {
          const settled = cardLinkId && cardLinkId !== paymentId
            ? await settleStoredCardLink({
                cardLinkId,
                paymentId,
                amount,
                metadata,
              })
            : "missing"
          if (settled !== "moved") await prisma.payment.upsert({
            where: { molliePaymentId: paymentId },
            create: {
              userId: user.id,
              molliePaymentId: paymentId,
              amount,
              status: "paid",
              paidAt,
              metadata: JSON.stringify({
                ...metadata,
                ...(cardLinkId && cardLinkId !== paymentId ? { paymentLinkId: cardLinkId } : {}),
              }),
            },
            update: {
              status: "paid",
              paidAt,
              ...(cardLinkId && {
                amount,
                metadata: JSON.stringify({ ...metadata, paymentLinkId: cardLinkId, effectsApplied: "true" }),
              }),
            },
          })
        }

        if (metadata.type === "decennale_premier_trimestre" &&
            payment.method === PaymentMethod.creditcard && payment.amount.currency === "EUR") {
          try {
            const result = await finalizeDecennaleCardAttestation({
              userId: user.id,
              contractNumero: metadata.contractNumero?.trim() || "",
              paymentId: payment.id,
              paidAt,
              amount,
              periodicite: metadata.periodicite,
            })
            if (result === "review") {
              console.warn("[webhook] décennale : encaissement confirmé, attestation à vérifier en gestion", payment.id)
            }
          } catch (error) {
            if (error instanceof CertificateLayoutError) {
              await recordCertificateLayoutIncident(error, "création après encaissement")
            } else {
              console.error("[webhook] attestation décennale à reprendre", error instanceof Error ? error.name : "")
            }
            retryDecennaleFinalization = true
          }
        }

        if (!alreadyProcessed && metadata.type === "echeance_carte") {
          await sendEcheancePaidReceipt({
            email: user.email,
            raisonSociale: metadata.raisonSociale || user.raisonSociale || user.email,
            metadata,
            amount,
          })
        }

        if (metadata.type === "devis_do" && doFactureCreee) {
          const template = EMAIL_TEMPLATES.confirmationPaiementDo(
            metadata.raisonSociale || user.raisonSociale || user.email,
            metadata.documentNumero || "",
            amount
          )
          const sent = await sendEmail({
            to: user.email,
            subject: template.subject,
            text: template.text,
            html: (template as { html?: string }).html,
            attachments: facturePdfAttachment ? [facturePdfAttachment] : undefined,
          })
          if (!sent) {
            console.warn("[webhook] email confirmation DO non envoyé", {
              userId: user.id,
              paymentId,
              type: metadata.type,
            })
          }
        } else if (metadata.type === "decennale_premier_trimestre" && decennaleFactureNumero) {
          const template = EMAIL_TEMPLATES.confirmationPaiementDecennalePremierTrimestre(
            metadata.raisonSociale || user.raisonSociale || user.email,
            decennaleFactureNumero,
            amount
          )
          const sent = await sendEmail({
            to: user.email,
            subject: template.subject,
            text: template.text,
            html: (template as { html?: string }).html,
            attachments: factureDecennalePdfAttachment ? [factureDecennalePdfAttachment] : undefined,
          })
          if (!sent) {
            console.warn("[webhook] email confirmation décennale T1 non envoyé", {
              userId: user.id,
              paymentId,
              type: metadata.type,
            })
          }
        } else if (
          metadata.type !== "devis_do" &&
          metadata.type !== "decennale_premier_trimestre" &&
          metadata.type !== "regularisation" &&
          metadata.type !== "echeance_carte" &&
          metadata.type !== "echeance_manuelle" &&
          metadata.type !== "virement_externe"
        ) {
          const template = EMAIL_TEMPLATES.confirmationSouscription(
            metadata.raisonSociale || user.raisonSociale || user.email
          )
          const sent = await sendEmail({
            to: user.email,
            subject: template.subject,
            text: template.text,
            html: (template as { html?: string }).html,
          })
          if (!sent) {
            console.warn("[webhook] email confirmation souscription non envoyé", {
              userId: user.id,
              paymentId,
              type: metadata.type,
            })
          }
        }
      }
      if (retryDecennaleFinalization) {
        await recordMollieWebhookIncident("finalization", paymentId)
        return NextResponse.json({ error: "Finalisation décennale à réessayer" }, { status: 503 })
      }
    } else if (payment.status === "failed") {
      await prisma.payment.updateMany({
        where: { molliePaymentId: paymentId, status: { not: "paid" } },
        data: { status: "failed" },
      })
    } else if (
      (payment.status === "expired" || payment.status === "canceled") &&
      metadata.type === "echeance_carte"
    ) {
      await prisma.payment.updateMany({
        where: { molliePaymentId: paymentId, status: { not: "paid" } },
        data: { status: "failed" },
      })
    }

    return NextResponse.json({ received: true })
  } catch (error) {
    console.error("[webhook] opération à rejouer", {
      errorName: error instanceof Error ? error.name : "UnknownError",
    })
    await recordMollieWebhookIncident("error", incidentReference)
    return NextResponse.json({ error: "Erreur webhook" }, { status: 500 })
  }
}
