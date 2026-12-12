import { NextRequest, NextResponse } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { isAdmin } from "@/lib/admin"
import { prisma } from "@/lib/prisma"
import { createInsuranceContract, findReusableDoContract } from "@/lib/insurance-contract-service"
import { logAdminActivity } from "@/lib/admin-activity"
import { sendEmail, EMAIL_TEMPLATES } from "@/lib/email"
import { deleteDoQuoteSignatureRequest, openDoQuoteSignature } from "@/lib/do-quote-signature"
import { formatDoConstructionCostActivity } from "@/lib/do-attestation-facts"
import { buildDoDocumentLinesFromStoredJson } from "@/lib/do-operation-lines"
import { isUniqueDoProjectConflict } from "@/lib/do-project"
import {
  estClosEtCouvert,
  libelleLotsCouverts,
  lotsParDefaut,
  normaliserLotsCouverts,
} from "@/lib/do-options-lots"

function asTrimmedString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined
  const normalized = value.trim()
  return normalized.length > 0 ? normalized : undefined
}

function asPositiveNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) return value
  if (typeof value === "string") {
    const parsed = Number(value.replace(",", ".").trim())
    if (Number.isFinite(parsed) && parsed > 0) return parsed
  }
  return null
}

function uniqueDoLines(lines: Array<string | undefined>): string[] {
  const seen = new Set<string>()
  const unique: string[] = []
  for (const line of lines) {
    const normalized = line?.trim()
    if (!normalized || seen.has(normalized)) continue
    seen.add(normalized)
    unique.push(normalized)
  }
  return unique
}

function asOptionalNonNegativeNumber(value: unknown): number | undefined {
  if (value == null || value === "") return undefined
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) return value
  if (typeof value === "string") {
    const parsed = Number(value.replace(",", ".").trim())
    if (Number.isFinite(parsed) && parsed >= 0) return parsed
  }
  return undefined
}

export async function POST(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user?.id || !isAdmin(session)) {
      return NextResponse.json({ error: "Accès refusé" }, { status: 403 })
    }

    let body: unknown
    try {
      body = await request.json()
    } catch {
      return NextResponse.json({ error: "Corps JSON invalide" }, { status: 400 })
    }
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "Objet JSON attendu" }, { status: 400 })
    }

    const raw = body as Record<string, unknown>
    const userId = asTrimmedString(raw.userId)
    const leadId = asTrimmedString(raw.leadId)
    const premium = asPositiveNumber(raw.primeAnnuelle)
    const coutConstruction = asOptionalNonNegativeNumber(raw.coutConstruction)
    const projectAddress = asTrimmedString(raw.adresseOperation)
    const constructionNature = asTrimmedString(raw.typeConstruction)
    const destination = asTrimmedString(raw.destination)
    const telephone = asTrimmedString(raw.telephone)
    const fraisGestion = asOptionalNonNegativeNumber(raw.fraisGestion)
    const fraisCourtage = asOptionalNonNegativeNumber(raw.fraisCourtage)
    const operationLines = Array.isArray(raw.operationLines)
      ? raw.operationLines
          .filter((line): line is string => typeof line === "string" && line.trim().length > 0)
          .map((line) => line.trim())
      : []
    const lotsChoisis = normaliserLotsCouverts(raw.lotsCouverts)
    const closCouvertRaw = raw.closCouvert
    const closCouvert =
      lotsChoisis.length > 0
        ? estClosEtCouvert(lotsChoisis)
        : closCouvertRaw === true || closCouvertRaw === "oui"
          ? true
          : closCouvertRaw === false || closCouvertRaw === "non"
            ? false
            : undefined
    const lotsCouverts = lotsChoisis.length > 0 ? lotsChoisis : closCouvert == null ? [] : lotsParDefaut(closCouvert)

    if (!userId) return NextResponse.json({ error: "Client requis" }, { status: 400 })
    if (premium == null) return NextResponse.json({ error: "Prime annuelle invalide" }, { status: 400 })
    if (!projectAddress) {
      return NextResponse.json({ error: "Adresse de l'opération requise" }, { status: 400 })
    }

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        raisonSociale: true,
        siret: true,
        adresse: true,
        codePostal: true,
        ville: true,
        doEtudeQuestionnaireJson: true,
        doInitialQuestionnaireJson: true,
      },
    })
    if (!user) return NextResponse.json({ error: "Utilisateur introuvable" }, { status: 404 })

    const lead = leadId ? await prisma.devisDommageOuvrageLead.findUnique({
      where: { id: leadId },
      include: { contract: true },
    }) : null
    if (leadId && (!lead || (lead.submissionKey ? lead.userId !== userId : lead.email.toLowerCase() !== user.email.toLowerCase()))) {
      return NextResponse.json({ error: "Demande introuvable pour ce client" }, { status: 404 })
    }
    const project = lead?.submissionKey ? lead : null
    const clientName = user.raisonSociale?.trim() || user.email
    const clientAddress =
      [user.adresse, user.codePostal, user.ville].filter(Boolean).join(" ").trim() || projectAddress
    const projectName = constructionNature || "Projet dommage ouvrage"
    const activities = uniqueDoLines([
      constructionNature,
      destination ? `Destination : ${destination}` : undefined,
      closCouvert != null ? (closCouvert ? "Garantie clos et couvert" : "Dommage ouvrage complète") : undefined,
      lotsCouverts.length > 0 ? `Lots couverts : ${libelleLotsCouverts(lotsCouverts)}` : undefined,
      coutConstruction != null ? formatDoConstructionCostActivity(coutConstruction) : undefined,
      telephone ? `Téléphone : ${telephone}` : undefined,
      fraisGestion != null && fraisGestion > 0 ? `Frais de gestion : ${fraisGestion.toLocaleString("fr-FR")} EUR` : undefined,
      fraisCourtage != null && fraisCourtage > 0
        ? `Frais de courtage : ${fraisCourtage.toLocaleString("fr-FR")} EUR`
        : undefined,
      ...operationLines,
      ...buildDoDocumentLinesFromStoredJson(project ? project.etudeJson : user.doEtudeQuestionnaireJson),
      ...buildDoDocumentLinesFromStoredJson(project ? project.data : user.doInitialQuestionnaireJson),
    ])

    const existing = project ? project.contract : await findReusableDoContract(userId, projectAddress)
    function reused(existing: NonNullable<NonNullable<typeof lead>["contract"]>) {
      return NextResponse.json({
        reused: true,
        contract: {
          id: existing.id,
          contractNumber: existing.contractNumber,
          status: existing.status,
          riskScore: existing.riskScore ?? 0,
          riskReasons: [] as string[],
        },
        emailSent: null,
      })
    }
    if (existing) return reused(existing)

    const { contract, risk } = await createInsuranceContract({
      productType: "do",
      clientName,
      siret: user.siret ?? undefined,
      address: clientAddress,
      activities,
      projectName,
      projectAddress,
      constructionNature,
      doProjectId: project?.id,
      premium,
      userId,
      missingDocuments: false,
      companyAgeMonths: null,
    }).catch(async (error: unknown) => {
      if (!project || !isUniqueDoProjectConflict(error)) throw error
      const contract = await prisma.insuranceContract.findUnique({ where: { doProjectId: project.id } })
      if (!contract) throw error
      return { contract, risk: null }
    })
    if (!risk) return reused(contract)

    await logAdminActivity({
      adminEmail: session.user.email || "admin",
      action: "do_contract_create_from_gestion",
      targetType: "insurance_contract",
      targetId: contract.id,
      details: {
        userId,
        contractNumber: contract.contractNumber,
        status: contract.status,
        premium,
        coutConstruction,
        projectAddress,
        riskScore: risk.score,
        riskReasons: risk.reasons,
      },
    })

    let emailSent: boolean | null = null
    let signatureLink: string | null = null
    if (user.email) {
      const signature = await openDoQuoteSignature(contract.id)
      if (signature.ok) signatureLink = signature.signatureLink
      const template = EMAIL_TEMPLATES.devisDoAjoute(clientName, contract.contractNumber, premium, {
        signatureLink,
      })
      emailSent = await sendEmail({
        to: user.email,
        subject: template.subject,
        text: template.text,
        html: template.html,
      })
      if (!emailSent && signature.ok && signature.created && signature.signatureRequestId) {
        await deleteDoQuoteSignatureRequest(signature.signatureRequestId)
        signatureLink = null
      }
    }

    return NextResponse.json({
      contract: {
        id: contract.id,
        contractNumber: contract.contractNumber,
        status: contract.status,
        riskScore: risk.score,
        riskReasons: risk.reasons,
      },
      emailSent,
    })
  } catch (error) {
    console.error("Erreur création contrat DO gestion:", error)
    return NextResponse.json({ error: "Erreur lors de la création du contrat DO" }, { status: 500 })
  }
}
