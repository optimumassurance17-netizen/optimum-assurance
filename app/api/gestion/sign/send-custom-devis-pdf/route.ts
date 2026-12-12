import { NextRequest, NextResponse } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { isAdmin } from "@/lib/admin"
import { prisma } from "@/lib/prisma"
import { createSignRequestWithFallback } from "@/lib/esign/create-sign-request-with-fallback"
import {
  FALLBACK_PDF_KEY,
  MAX_LOCAL_SIGNATURE_PDF_BYTES,
  signaturePdfTooLargeMessage,
} from "@/lib/esign/local-signature-fallback"
import {
  deleteSignaturePdfUpload,
  saveSignaturePdfChunk,
  takeSignaturePdfUpload,
} from "@/lib/esign/signature-pdf-upload"
import { EMAIL_TEMPLATES, emailNotSentBody, sendEmail } from "@/lib/email"
import { logAdminActivity } from "@/lib/admin-activity"
import {
  buildRcFabDossierConfig,
  normalizeRcFabPeriodicity,
  serializeRcFabDossierConfig,
} from "@/lib/rc-fabriquant-dossier-config"
import { parseRcFabDemande, rcFabDemandeLines } from "@/lib/rc-fabriquant-contrat-demande"
import { runSignatureQualityGates, type SignatureQualityGatePayload } from "@/lib/signature-quality-gates"
import { sendRcFabriquantEmailCopy } from "@/lib/rc-fabriquant-email-copy"
import {
  buildAssuranceTitreContractConfig,
  buildAssuranceTitreDossierSnapshotFromUserData,
  serializeAssuranceTitreContractConfig,
} from "@/lib/assurance-titre-contract-config"
import {
  getInsuranceProductLabel,
  normalizeInsurancePlatformProductType,
  type InsurancePlatformProductType,
} from "@/lib/insurance-product"

export const runtime = "nodejs"

function textField(source: FormData | Record<string, unknown>, key: string): string {
  const value = source instanceof FormData ? source.get(key) : source[key]
  return typeof value === "string" ? value.trim() : ""
}

function normalizeNextPath(raw: string | null): string {
  const d = "/espace-client"
  if (!raw || typeof raw !== "string") return d
  const t = raw.trim()
  if (!t.startsWith("/") || t.startsWith("//")) return d
  return t.slice(0, 512)
}

function normalizeSourceLeadType(value: string | null): "rc_fabriquant" | "assurance_titre" | null {
  if (value === "rc_fabriquant" || value === "assurance_titre") return value
  return null
}

async function updateSourceLeadStatus(params: {
  sourceLeadType: "rc_fabriquant" | "assurance_titre"
  sourceLeadId: string
  adminEmail: string
  productType: InsurancePlatformProductType
  signRequestId: string
}) {
  if (params.sourceLeadType === "rc_fabriquant") {
    await prisma.devisRcFabriquantLead.updateMany({
      where: { id: params.sourceLeadId },
      data: { statut: "proposition_envoyee" },
    })
  } else {
    await prisma.devisAssuranceTitreLead.updateMany({
      where: { id: params.sourceLeadId },
      data: { statut: "proposition_envoyee" },
    })
  }

  await logAdminActivity({
    adminEmail: params.adminEmail,
    action: "lead_signature_invitation_sent",
    targetType:
      params.sourceLeadType === "rc_fabriquant"
        ? "DevisRcFabriquantLead"
        : "DevisAssuranceTitreLead",
    targetId: params.sourceLeadId,
    details: {
      productType: params.productType,
      signRequestId: params.signRequestId,
    },
  })
}

/**
 * Admin : envoie un PDF (devis / proposition) au client pour signature électronique.
 * Après signature, un InsuranceContract produit est créé (voir applyPendingFinalize).
 */
export async function POST(request: NextRequest) {
  let uploadToken: string | null = null
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user?.id || !isAdmin(session)) {
      return NextResponse.json({ error: "Accès refusé" }, { status: 403 })
    }

    const contentType = request.headers.get("content-type") || ""
    let source: FormData | Record<string, unknown>
    let preparedPdf: Buffer | null = null
    if (contentType.includes("application/json")) {
      let body: unknown
      try {
        body = await request.json()
      } catch {
        return NextResponse.json({ error: "JSON invalide" }, { status: 400 })
      }
      if (!body || typeof body !== "object") {
        return NextResponse.json({ error: "Corps invalide" }, { status: 400 })
      }
      const record = body as Record<string, unknown>
      const chunk = record.pdfChunk
      if (chunk && typeof chunk === "object") {
        const piece = chunk as Record<string, unknown>
        const saved = await saveSignaturePdfChunk({
          token: typeof piece.token === "string" ? piece.token : "",
          index: typeof piece.index === "number" ? piece.index : Number.NaN,
          total: typeof piece.total === "number" ? piece.total : Number.NaN,
          data: typeof piece.data === "string" ? piece.data : "",
          adminEmail: session.user.email || "admin",
        })
        if (!saved.ok) return NextResponse.json({ error: saved.error }, { status: saved.status })
        return NextResponse.json({ ok: true })
      }
      if (typeof record.pdfUploadToken !== "string") {
        return NextResponse.json({ error: "Fichier PDF requis" }, { status: 400 })
      }
      uploadToken = record.pdfUploadToken
      source = record
    } else {
      try {
        source = await request.formData()
      } catch {
        return NextResponse.json({ error: "Formulaire multipart invalide" }, { status: 400 })
      }
    }

    const userId = textField(source, "userId")
    const productType = normalizeInsurancePlatformProductType(textField(source, "productType"), "rc_fabriquant")
    if (productType !== "rc_fabriquant" && productType !== "assurance_titre") {
      return NextResponse.json(
        { error: "Produit non supporté pour ce flux PDF (RC Fabriquant ou Assurance titre)." },
        { status: 400 }
      )
    }
    const primeTtcRaw = textField(source, "primeTtc")
    const primeAnnuelleTtcRaw = textField(source, "primeAnnuelleTtc")
    const primeAnnuelleHtRaw = textField(source, "primeAnnuelleHt") || textField(source, "primeHtAnnuel")
    const periodiciteRaw = textField(source, "periodicite")
    const coverageDurationYearsRaw = textField(source, "coverageDurationYears")
    const sourceLeadType = normalizeSourceLeadType(textField(source, "sourceLeadType") || null)
    const sourceLeadId = textField(source, "sourceLeadId")
    const devisReference = textField(source, "devisReference").slice(0, 120)
    const produitLabel =
      textField(source, "produitLabel").slice(0, 120) ||
      (productType === "assurance_titre" ? "Assurance titre — proposition digitale" : "RC Fabriquant — proposition")
    const afterSignNextPath = normalizeNextPath(textField(source, "afterSignNextPath") || null)

    const file = source instanceof FormData ? source.get("pdf") : null
    if (!userId) {
      return NextResponse.json({ error: "Client (userId) requis" }, { status: 400 })
    }

    const periodicite =
      productType === "assurance_titre"
        ? "annuel"
        : normalizeRcFabPeriodicity(periodiciteRaw ? periodiciteRaw.toLowerCase() : null)
    const primeAnnuelleTtcParsed =
      typeof primeAnnuelleTtcRaw === "string"
        ? Number(primeAnnuelleTtcRaw.replace(",", "."))
        : typeof primeAnnuelleTtcRaw === "number"
          ? primeAnnuelleTtcRaw
          : NaN
    const legacyPrimePerInstallmentParsed =
      typeof primeTtcRaw === "string"
        ? Number(primeTtcRaw.replace(",", "."))
        : typeof primeTtcRaw === "number"
          ? primeTtcRaw
          : NaN
    const installmentsPerYear =
      periodicite === "mensuel"
        ? 12
        : periodicite === "semestriel"
          ? 2
          : periodicite === "annuel"
            ? 1
            : 4
    const primeAnnuelleTtc =
      Number.isFinite(primeAnnuelleTtcParsed) && primeAnnuelleTtcParsed > 0
        ? primeAnnuelleTtcParsed
        : Number.isFinite(legacyPrimePerInstallmentParsed) && legacyPrimePerInstallmentParsed > 0
          ? legacyPrimePerInstallmentParsed * installmentsPerYear
          : NaN
    const primeAnnuelleHt =
      typeof primeAnnuelleHtRaw === "string" && primeAnnuelleHtRaw.trim().length > 0
        ? Number(primeAnnuelleHtRaw.replace(",", "."))
        : NaN

    if (!Number.isFinite(primeAnnuelleTtc) || primeAnnuelleTtc <= 0) {
      return NextResponse.json({ error: "Prime annuelle TTC requise (nombre > 0)" }, { status: 400 })
    }
    if (
      typeof primeAnnuelleHtRaw === "string" &&
      primeAnnuelleHtRaw.trim().length > 0 &&
      (!Number.isFinite(primeAnnuelleHt) || primeAnnuelleHt <= 0)
    ) {
      return NextResponse.json({ error: "Prime annuelle HT invalide" }, { status: 400 })
    }

    if (!preparedPdf) {
      if (!file || !(file instanceof Blob) || file.size === 0) {
        return NextResponse.json({ error: "Fichier PDF requis" }, { status: 400 })
      }
      if (file.size > MAX_LOCAL_SIGNATURE_PDF_BYTES) {
        return NextResponse.json({ error: signaturePdfTooLargeMessage() }, { status: 400 })
      }
      const mime = (file as File).type || ""
      if (mime && mime !== "application/pdf") {
        return NextResponse.json({ error: "Le fichier doit être un PDF" }, { status: 400 })
      }
    }

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        raisonSociale: true,
        titleInitialQuestionnaireJson: true,
        titleEtudeQuestionnaireJson: true,
      },
    })
    if (!user?.email) {
      return NextResponse.json({ error: "Client introuvable ou sans e-mail" }, { status: 404 })
    }

    const existingPending = await prisma.pendingSignature.findFirst({
      where: { userId: user.id },
    })
    if (existingPending) {
      return NextResponse.json(
        {
          error:
            "Une demande de signature est déjà en attente pour ce client. Finalisez ou supprimez-la avant d’en envoyer une nouvelle.",
        },
        { status: 409 }
      )
    }

    if (uploadToken) {
      try {
        preparedPdf = await takeSignaturePdfUpload(uploadToken, session.user.email || "admin")
      } catch (error) {
        const message = error instanceof Error ? error.message : "Envoi de PDF invalide."
        return NextResponse.json({ error: message }, { status: 400 })
      }
    }

    const buf = preparedPdf ?? Buffer.from(await (file as Blob).arrayBuffer())
    if (buf.length < 5 || buf.subarray(0, 5).toString() !== "%PDF-") {
      return NextResponse.json({ error: "Le fichier n’est pas un PDF valide (en-tête manquant)" }, { status: 400 })
    }

    const created = await createSignRequestWithFallback(buf)
    const signRequestId = created.id

    const provisionalNumero = `${productType === "assurance_titre" ? "TITRE" : "PDF"}-PENDING-${Date.now()}`
    const coverageDurationYears =
      typeof coverageDurationYearsRaw === "string" && coverageDurationYearsRaw.trim().length > 0
        ? Number(coverageDurationYearsRaw.trim())
        : Number.NaN
    const titleSnapshot = buildAssuranceTitreDossierSnapshotFromUserData({
      initialQuestionnaireJson: user.titleInitialQuestionnaireJson,
      etudeQuestionnaireJson: user.titleEtudeQuestionnaireJson,
      fallbackName: user.raisonSociale || user.email,
      fallbackStructureName: user.raisonSociale || undefined,
    })

    let annualTtc = primeAnnuelleTtc
    let amountPerInstallment = primeAnnuelleTtc
    let periodicityForQuality: "mensuel" | "trimestriel" | "semestriel" | "annuel" = "annuel"
    let coverageDurationYearsForLog: number | undefined
    let contractData: Record<string, unknown>

    if (productType === "assurance_titre") {
      const titleConfig = buildAssuranceTitreContractConfig({
        referenceContrat: devisReference || provisionalNumero,
        primeAnnuelleTtc,
        primeAnnuelleHt: Number.isFinite(primeAnnuelleHt) ? primeAnnuelleHt : undefined,
        coverageDurationYears: Number.isFinite(coverageDurationYears) ? coverageDurationYears : undefined,
        productLabel: produitLabel,
        dossier: titleSnapshot,
      })
      annualTtc = titleConfig.primeAnnuelleTtc
      amountPerInstallment = titleConfig.montantParEcheanceTtc
      periodicityForQuality = titleConfig.periodicite
      coverageDurationYearsForLog = titleConfig.coverageDurationYears
      contractData = {
        customUploadedDevisFlow: true,
        productType,
        modeEtude: true,
        periodicite: titleConfig.periodicite,
        primeAnnuelleHt: titleConfig.primeAnnuelleHt,
        primeAnnuelleTtc: titleConfig.primeAnnuelleTtc,
        primeTtc: titleConfig.montantParEcheanceTtc,
        assuranceTitreContractConfig: titleConfig,
        assuranceTitreContractConfigSerialized: serializeAssuranceTitreContractConfig(titleConfig),
        coverageDurationYears: titleConfig.coverageDurationYears,
        ...(devisReference ? { devisReference } : {}),
        ...(sourceLeadType ? { sourceLeadType } : {}),
        ...(sourceLeadId ? { sourceLeadId } : {}),
        produitLabel,
        afterSignNextPath,
      }
    } else {
      let rcActivite: string | undefined
      let rcDemandeLignes: string[] | undefined
      if (sourceLeadType === "rc_fabriquant" && sourceLeadId) {
        const sourceLead = await prisma.devisRcFabriquantLead.findUnique({
          where: { id: sourceLeadId },
          select: { data: true, email: true },
        })
        if (sourceLead) {
          const demande = parseRcFabDemande(sourceLead.data, sourceLead.email)
          rcActivite = demande.activiteAssuree
          rcDemandeLignes = rcFabDemandeLines(demande)
        }
      }
      const rcConfig = buildRcFabDossierConfig({
        referenceContrat: devisReference || provisionalNumero,
        periodicite,
        primeAnnuelleTtc,
        primeAnnuelleHt: Number.isFinite(primeAnnuelleHt) ? primeAnnuelleHt : undefined,
        activite: rcActivite,
        demandeLignes: rcDemandeLignes,
      })
      annualTtc = rcConfig.primeAnnuelleTtc
      amountPerInstallment = rcConfig.montantParEcheanceTtc
      periodicityForQuality = rcConfig.periodicite
      contractData = {
        customUploadedDevisFlow: true,
        productType,
        modeEtude: true,
        activite: rcConfig.activite,
        periodicite: rcConfig.periodicite,
        primeAnnuelleHt: rcConfig.primeAnnuelleHt,
        primeAnnuelleTtc: rcConfig.primeAnnuelleTtc,
        primeTtc: rcConfig.montantParEcheanceTtc,
        rcFabriquantDossierConfig: rcConfig,
        rcFabriquantDossierConfigSerialized: serializeRcFabDossierConfig(rcConfig),
        ...(devisReference ? { devisReference } : {}),
        ...(sourceLeadType ? { sourceLeadType } : {}),
        ...(sourceLeadId ? { sourceLeadId } : {}),
        produitLabel,
        afterSignNextPath,
      }
    }
    contractData.signatureRecipientEmail = user.email
    contractData.signatureProvider = created.signatureProvider
    contractData[FALLBACK_PDF_KEY] = created.fallbackPdfBase64
    const qualityPayload: SignatureQualityGatePayload = {
      flow: "custom_pdf",
      clientLabel: user.raisonSociale || titleSnapshot.contactName || user.email,
      reference: devisReference || provisionalNumero,
      email: user.email,
      annualTtc,
      periodicity: periodicityForQuality,
      hasPdfFile: true,
    }
    const qualityIssues = runSignatureQualityGates(qualityPayload)
    if (qualityIssues.length > 0) {
      return NextResponse.json(
        {
          error: "Pré-contrôle qualité bloquant : corrigez le dossier avant envoi signature.",
          issues: qualityIssues,
        },
        { status: 400 }
      )
    }

    await prisma.pendingSignature.create({
      data: {
        signatureRequestId: signRequestId,
        userId: user.id,
        contractData: JSON.stringify(contractData),
        contractNumero: provisionalNumero,
      },
    })

    const baseUrl = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000"
    const nextQ = encodeURIComponent(afterSignNextPath)
    const signatureLink = `${baseUrl}/sign/${signRequestId}?next=${nextQ}`

    const raison = (user.raisonSociale || user.email).trim()
    const tpl = EMAIL_TEMPLATES.invitationSignatureDevisPersonnalise(raison, signatureLink, {
      produitLabel,
      montantTtc: annualTtc,
      reference: devisReference || undefined,
    })

    const replyTo = session.user.email?.trim()
    const sent = await sendEmail({
      to: user.email,
      subject: tpl.subject,
      text: tpl.text,
      html: tpl.html,
      ...(replyTo ? { replyTo } : {}),
    })

    if (!sent) {
      await prisma.pendingSignature.deleteMany({ where: { signatureRequestId: signRequestId } })
      return NextResponse.json(emailNotSentBody())
    }
    if (productType === "rc_fabriquant") {
      await sendRcFabriquantEmailCopy({
        originalTo: user.email,
        subject: tpl.subject,
        text: tpl.text,
        html: tpl.html,
        contextLabel: "invitation_signature_devis_pdf_personnalise_rc_fabriquant",
      })
    }

    await logAdminActivity({
      adminEmail: session.user.email || "admin",
      action: "custom_devis_pdf_signature_sent",
      targetType: "user",
      targetId: user.id,
      details: {
        signRequestId,
        productType,
        productLabel: getInsuranceProductLabel(productType),
        produitLabel,
        modeEtude: true,
        primeAnnuelleTtc: annualTtc,
        montantParEcheanceTtc: amountPerInstallment,
        periodicite: periodicityForQuality,
        ...(coverageDurationYearsForLog ? { coverageDurationYears: coverageDurationYearsForLog } : {}),
      },
    })

    if (sourceLeadType && sourceLeadId) {
      await updateSourceLeadStatus({
        sourceLeadType,
        sourceLeadId,
        adminEmail: session.user.email || "admin",
        productType,
        signRequestId,
      }).catch((error) => {
        console.error("[gestion/sign/send-custom-devis-pdf] maj lead source:", error)
      })
    }

    return NextResponse.json({
      ok: true,
      message: `Invitation envoyée à ${user.email}.`,
      signatureRequestId: signRequestId,
      signatureLink,
      clientEmail: user.email,
    })
  } catch (error) {
    console.error("[gestion/sign/send-custom-devis-pdf]", error)
    const message = error instanceof Error ? error.message : "Erreur lors de l’envoi"
    const tooLarge = message === signaturePdfTooLargeMessage()
    return NextResponse.json({ error: message }, { status: tooLarge ? 400 : 500 })
  } finally {
    if (uploadToken) {
      await deleteSignaturePdfUpload(uploadToken).catch((error) => {
        console.error("[gestion/sign/send-custom-devis-pdf] nettoyage morceaux", error)
      })
    }
  }
}
