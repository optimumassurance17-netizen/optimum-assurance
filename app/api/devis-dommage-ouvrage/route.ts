import { NextRequest, NextResponse } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { prisma } from "@/lib/prisma"
import type { DevisDommageOuvrageData } from "@/lib/dommage-ouvrage-types"
import { sendEmail, EMAIL_TEMPLATES } from "@/lib/email"
import { generateDOQuote } from "@/lib/pdf/do/generateQuote"
import { allocateNextContractNumber } from "@/lib/pdf/shared/contractNumber"
import { logPdfGeneration } from "@/lib/pdf/logPdfGeneration"
import { insuranceDataFromDoQuestionnaire } from "@/lib/pdf/quote-email-data"
import { asJsonObject } from "@/lib/json-object"
import { sendNewDevisRequestAlert } from "@/lib/devis-alert"
import { buildDoSouscriptionInsurancePayload } from "@/lib/build-do-souscription-payload"
import {
  buildConversionTrackingLines,
  type ConversionTrackingContext,
} from "@/lib/conversion-tracking"
import { doDevisMatchKey, findFirstMatchingKey, normalizeIntakeEmail } from "@/lib/devis-intake"
import { libelleLotsCouverts, lotsEffectifs } from "@/lib/do-options-lots"

/**
 * Enregistre une demande de devis dommage ouvrage et envoie une estimation PDF par email si possible.
 */
export async function POST(request: NextRequest) {
  try {
    const body = asJsonObject<{
      email?: string
      data?: unknown
      coutTotal?: number | string
      tracking?: ConversionTrackingContext
    }>(await request.json())
    const { email, data, coutTotal, tracking } = body

    if (!email || !data) {
      return NextResponse.json(
        { error: "Email et données du questionnaire requis" },
        { status: 400 }
      )
    }

    const emailTrim = normalizeIntakeEmail(String(email))
    const coutValue = coutTotal ? Number(coutTotal) : null
    const storedData = JSON.stringify(data)
    const incomingKey = doDevisMatchKey({ email: emailTrim, data, coutTotal: coutValue })
    const previousLeads = await prisma.devisDommageOuvrageLead.findMany({
      where: { email: { equals: emailTrim, mode: "insensitive" } },
      orderBy: { createdAt: "asc" },
      take: 30,
      select: { id: true, email: true, data: true, coutTotal: true },
    })
    const duplicateLead = findFirstMatchingKey(
      previousLeads,
      (lead) => doDevisMatchKey({ email: lead.email, data: lead.data, coutTotal: lead.coutTotal }),
      incomingKey
    )
    const lead = duplicateLead
      ? await prisma.devisDommageOuvrageLead.update({
          where: { id: duplicateLead.id },
          data: { email: emailTrim, data: storedData, coutTotal: coutValue },
        })
      : await prisma.devisDommageOuvrageLead.create({
          data: {
            email: emailTrim,
            data: storedData,
            coutTotal: coutValue,
          },
        })

    const session = await getServerSession(authOptions)
    if (session?.user?.id && session.user.email?.trim().toLowerCase() === emailTrim) {
      try {
        await prisma.user.update({
          where: { id: session.user.id },
          data: { doInitialQuestionnaireJson: JSON.stringify(data) },
          select: { id: true },
        })
      } catch (e) {
        console.error("[devis-dommage-ouvrage] save user initial JSON:", e)
      }
    }

    const cout = coutTotal ? Number(coutTotal) : 0
    const parsed = data as Partial<DevisDommageOuvrageData>
    const createdAt = new Date().toISOString()

    if (duplicateLead) {
      return NextResponse.json({ ok: true, duplicate: true })
    }

    try {
      const lines: string[] = []
      if (parsed.raisonSociale?.trim()) lines.push(`Raison sociale : ${String(parsed.raisonSociale).trim()}`)
      if (parsed.typeOuvrage) lines.push(`Type d'ouvrage : ${String(parsed.typeOuvrage)}`)
      if (parsed.destinationConstruction) lines.push(`Destination : ${String(parsed.destinationConstruction)}`)
      if (coutTotal != null && Number.isFinite(Number(coutTotal)))
        lines.push(`Montant TTC chantier (déclaré) : ${Number(coutTotal).toLocaleString("fr-FR")} €`)
      const lots = lotsEffectifs(parsed)
      if (lots.length > 0) lines.push(`Lots couverts : ${libelleLotsCouverts(lots)}`)
      lines.push(...buildConversionTrackingLines(tracking))
      await sendNewDevisRequestAlert({
        type: "dommage_ouvrage",
        clientEmail: String(email).trim(),
        lines,
        gestionLeadId: lead.id,
      })
    } catch (e) {
      console.error("[devis-dommage-ouvrage] alerte interne:", e)
    }

    let estimationEmail: "sent" | "unavailable" | undefined
    try {
      const basePdf = insuranceDataFromDoQuestionnaire(parsed, cout, createdAt)
      if (basePdf) {
        const contractNumber = await allocateNextContractNumber("do")
        const pdfData = { ...basePdf, contractNumber }
        const bytes = await generateDOQuote(pdfData)
        await logPdfGeneration({
          contractNumber,
          productType: "do",
          documentType: "quote",
          metadata: { source: "devis_dommage_ouvrage_lead" },
        })
        const raison = (parsed.raisonSociale || "").trim() || "Madame, Monsieur"
        const canContinueOnline = Boolean(buildDoSouscriptionInsurancePayload(parsed, cout))
        const template = EMAIL_TEMPLATES.devisDoEstimationJointe(raison, contractNumber, {
          canContinueOnline,
        })
        const sent = await sendEmail({
          to: String(email).trim(),
          subject: template.subject,
          text: template.text,
          html: template.html,
          attachments: [{ filename: `devis-do-${contractNumber}.pdf`, content: Buffer.from(bytes) }],
        })
        estimationEmail = sent ? "sent" : "unavailable"
        if (!sent) {
          console.warn("[devis-dommage-ouvrage] email PDF non envoyé (Resend indisponible ou refusé)")
        }
      }
    } catch (e) {
      estimationEmail = "unavailable"
      console.error("[devis-dommage-ouvrage] email PDF:", e)
    }

    return NextResponse.json({ ok: true, estimationEmail })
  } catch (error) {
    console.error("Erreur enregistrement devis DO:", error)
    return NextResponse.json(
      { error: "Erreur lors de l'enregistrement" },
      { status: 500 }
    )
  }
}
