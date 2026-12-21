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
import { buildDoSouscriptionInsurancePayload, coutTotalFromDoData } from "@/lib/build-do-souscription-payload"
import {
  buildConversionTrackingLines,
  type ConversionTrackingContext,
} from "@/lib/conversion-tracking"
import { doDevisMatchKey, findFirstMatchingKey, normalizeIntakeEmail } from "@/lib/devis-intake"
import { libelleLotsCouverts, lotsEffectifs } from "@/lib/do-options-lots"
import { describeDoProject, doProjectHref, isDoSubmissionKey, isUniqueDoProjectConflict } from "@/lib/do-project"
import { readDoQuoteJourney } from "@/lib/do-quote-funnel"
import { recordDoQuoteReceived } from "@/lib/do-quote-funnel-server"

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
      submissionKey?: unknown
      quoteJourney?: unknown
    }>(await request.json())
    const { email, data, coutTotal, tracking } = body
    const submissionKey = body.submissionKey
    const session = await getServerSession(authOptions)

    if (!email || !data) {
      return NextResponse.json(
        { error: "Email et données du questionnaire requis" },
        { status: 400 }
      )
    }

    const emailTrim = normalizeIntakeEmail(String(email))
    const coutValue = coutTotal ? Number(coutTotal) : null
    const storedData = JSON.stringify(data)
    if (submissionKey !== undefined) {
      if (!session?.user?.id || !session.user.email) {
        return NextResponse.json({ error: "Authentification requise" }, { status: 401 })
      }
      if (!isDoSubmissionKey(submissionKey) || normalizeIntakeEmail(session.user.email) !== emailTrim ||
        typeof data !== "object" || Array.isArray(data)) {
        return NextResponse.json({ error: "Demande invalide" }, { status: 400 })
      }
      const parsed = data as Partial<DevisDommageOuvrageData>
      const chantier = describeDoProject(parsed)
      const required = [parsed.adresseConstruction, parsed.codePostalConstruction, parsed.villeConstruction,
        parsed.raisonSociale, parsed.adresse, parsed.codePostal, parsed.ville, parsed.telephone, parsed.email]
      const costs = [parsed.coutTravauxVrd, parsed.coutMateriauxMaitreOuvrage, parsed.coutControleTechnique,
        parsed.coutEtudeSol, parsed.coutMaitriseOeuvre]
      const costsValid = costs.every((value) => value === undefined || (typeof value === "number" && Number.isFinite(value) && value >= 0))
      const projectCost = costsValid ? coutTotalFromDoData(parsed) : 0
      if (!required.every((field) => typeof field === "string" && field.trim()) || !chantier.nature ||
          !Number.isFinite(projectCost) || projectCost <= 0 ||
          (parsed.siret !== undefined && typeof parsed.siret !== "string") ||
          (parsed.permisConstruireNumero !== undefined && typeof parsed.permisConstruireNumero !== "string") ||
          !Array.isArray(parsed.garanties) || !parsed.garanties.every((value) => typeof value === "string") ||
          normalizeIntakeEmail(typeof parsed.email === "string" ? parsed.email : "") !== emailTrim) {
        return NextResponse.json({ error: "Adresse, nature et montant du chantier requis" }, { status: 400 })
      }
      const userId = session.user.id
      try {
        const project = await prisma.devisDommageOuvrageLead.create({
          data: { userId, submissionKey, email: emailTrim, data: storedData, coutTotal: projectCost },
        })
        const estimationEmail = await notifyRequest(project, parsed, projectCost, emailTrim, tracking)
        return NextResponse.json({ ok: true, projectId: project.id, estimationEmail })
      } catch (error) {
        if (!isUniqueDoProjectConflict(error)) throw error
        const project = await prisma.devisDommageOuvrageLead.findUnique({
          where: { userId_submissionKey: { userId, submissionKey } },
          select: { id: true },
        })
        if (!project) throw error
        return NextResponse.json({ ok: true, projectId: project.id, duplicate: true })
      }
    }

    const incomingKey = doDevisMatchKey({ email: emailTrim, data, coutTotal: coutValue })
    const previousLeads = await prisma.devisDommageOuvrageLead.findMany({
      where: { email: { equals: emailTrim, mode: "insensitive" }, submissionKey: null },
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
    if (duplicateLead) {
      return NextResponse.json({ ok: true, duplicate: true })
    }

    await recordDoQuoteReceived(readDoQuoteJourney(body.quoteJourney))
    const estimationEmail = await notifyRequest(lead, parsed, cout, emailTrim, tracking)
    return NextResponse.json({ ok: true, estimationEmail })
  } catch (error) {
    console.error("Erreur enregistrement devis DO:", error)
    return NextResponse.json(
      { error: "Erreur lors de l'enregistrement" },
      { status: 500 }
    )
  }
}

async function notifyRequest(
  lead: { id: string; createdAt: Date; submissionKey: string | null },
  parsed: Partial<DevisDommageOuvrageData>,
  cout: number,
  email: string,
  tracking: ConversionTrackingContext | undefined
) {
  try {
    const lines: string[] = []
    if (parsed.raisonSociale?.trim()) lines.push(`Raison sociale : ${parsed.raisonSociale.trim()}`)
    if (parsed.typeOuvrage) lines.push(`Type d'ouvrage : ${parsed.typeOuvrage}`)
    if (parsed.destinationConstruction) lines.push(`Destination : ${parsed.destinationConstruction}`)
    if (cout > 0) lines.push(`Montant TTC chantier (déclaré) : ${cout.toLocaleString("fr-FR")} €`)
    const lots = lotsEffectifs(parsed)
    if (lots.length > 0) lines.push(`Lots couverts : ${libelleLotsCouverts(lots)}`)
    lines.push(...buildConversionTrackingLines(tracking))
    await sendNewDevisRequestAlert({
      type: "dommage_ouvrage",
      clientEmail: email,
      lines,
      gestionLeadId: lead.id,
    })
  } catch (e) {
    console.error("[devis-dommage-ouvrage] alerte interne:", e)
  }

  try {
    const basePdf = insuranceDataFromDoQuestionnaire(parsed, cout, lead.createdAt.toISOString())
    if (!basePdf) return undefined

    const contractNumber = await allocateNextContractNumber("do")
    const bytes = await generateDOQuote({ ...basePdf, contractNumber })
    if (lead.submissionKey) {
      await prisma.devisDommageOuvrageLead.update({
        where: { id: lead.id },
        data: { estimationNumber: contractNumber },
      })
    }
    await logPdfGeneration({
      contractNumber,
      productType: "do",
      documentType: "quote",
      metadata: { source: "devis_dommage_ouvrage_lead", leadId: lead.id },
    })
    const raison = (parsed.raisonSociale || "").trim() || "Madame, Monsieur"
    const canContinueOnline = Boolean(buildDoSouscriptionInsurancePayload(parsed, cout))
    const template = EMAIL_TEMPLATES.devisDoEstimationJointe(raison, contractNumber, {
      canContinueOnline,
      ...(lead.submissionKey ? {
        dossierPath: canContinueOnline
          ? doProjectHref("/souscription-dommage-ouvrage", lead.id)
          : "/espace-client#dossiers-do",
      } : {}),
    })
    const sent = await sendEmail({
      to: email,
      subject: template.subject,
      text: template.text,
      html: template.html,
      attachments: [{ filename: `devis-do-${contractNumber}.pdf`, content: Buffer.from(bytes) }],
    })
    if (!sent) console.warn("[devis-dommage-ouvrage] email PDF non envoyé (Resend indisponible ou refusé)")
    return sent ? "sent" : "unavailable"
  } catch (e) {
    console.error("[devis-dommage-ouvrage] email PDF:", e)
    return "unavailable"
  }
}
