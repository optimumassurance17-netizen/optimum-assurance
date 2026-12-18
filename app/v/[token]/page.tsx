import { notFound } from "next/navigation"
import { prisma } from "@/lib/prisma"
import { readDoDocumentAttestation } from "@/lib/do-attestation-facts"
import { afficherValiditeDecennale, validiteDecennaleEnCours } from "@/lib/decennale-validite"
import { ANNUAL_END, ANNUAL_START } from "@/lib/decennale-2027"
import { annualEditionIsActive } from "@/lib/decennale-2027-service"
import { calendarDateInParis, isoToFrenchDate } from "@/lib/decennale-reprise-passe"
import { parseJsonObject } from "@/lib/decennale-contract-data"
import { isManualDocumentCoverageInForce } from "@/lib/manual-contract-activation-policy"
import { manualCertificateSelect } from "@/lib/manual-contract-activation-presentation"
import { annualCertificateVersionSelect, annualRenewalVerificationStatus } from "@/lib/annual-certificate-service"

export const dynamic = "force-dynamic"
export const metadata = {
  robots: "noindex, nofollow",
}

function parseDate(dateStr: string): Date | null {
  if (!dateStr) return null
  const parts = dateStr.split("/")
  if (parts.length === 3) {
    const day = parseInt(parts[0], 10)
    const month = parseInt(parts[1], 10) - 1
    const year = parseInt(parts[2], 10)
    const d = new Date(year, month, day)
    return isNaN(d.getTime()) ? null : d
  }
  const d = new Date(dateStr)
  return isNaN(d.getTime()) ? null : d
}

export default async function VerificationPage({
  params,
}: {
  params: Promise<{ token: string }>
}) {
  const { token } = await params

  if (/^renew-[a-f0-9]{48}$/.test(token)) {
    const version = await prisma.decennaleAnnualVersion.findUnique({
      where: { verificationToken: token }, select: annualCertificateVersionSelect,
    })
    if (!version) notFound()
    const status = await annualRenewalVerificationStatus(version)
    const edition = version.edition
    return (
      <main className="mx-auto my-12 max-w-lg rounded-xl border bg-white p-8 text-slate-900">
        <h1 className="text-xl font-semibold">{status}</h1>
        <p className="mt-4">Attestation décennale — Référence {version.reference}</p>
        {edition?.contractNumber && <p className="mt-2">Police n° {edition.contractNumber}</p>}
        {edition?.periodStart && edition.periodEnd && (
          <p className="mt-2">Période : du {isoToFrenchDate(edition.periodStart)} au {isoToFrenchDate(edition.periodEnd)}.</p>
        )}
        <p className="mt-6 text-sm text-slate-600">Optimum Assurance — Vérification d’attestation</p>
      </main>
    )
  }

  if (/^ann-[a-f0-9]{40}$/.test(token)) {
    const annual = await prisma.decennaleAnnualEdition.findUnique({
      where: { verificationToken: token },
      include: { document: { select: { numero: true, userId: true, status: true } } },
    })
    if (!annual?.firstAttemptAt || !annual.snapshot) notFound()
    const data = parseJsonObject(annual.snapshot)
    const day = calendarDateInParis()
    const active = await annualEditionIsActive(annual)
    const status = !active ? "Attestation non valide"
      : day < ANNUAL_START ? "Attestation à effet au 1er janvier 2027"
      : day <= ANNUAL_END ? "Attestation valide" : "Attestation périmée"
    return (
      <main className="mx-auto my-12 max-w-lg rounded-xl border bg-white p-8 text-slate-900">
        <h1 className="text-xl font-semibold">{status}</h1>
        <p className="mt-4">Attestation décennale 2027 — N° {annual.document.numero}</p>
        {typeof data.raisonSociale === "string" && <p className="mt-2">{data.raisonSociale}</p>}
        <p className="mt-2">Période de l’édition : du 01/01/2027 au 31/12/2027.</p>
        <p className="mt-6 text-sm text-slate-600">Optimum Assurance — Vérification d’attestation</p>
      </main>
    )
  }

  const document = await prisma.document.findFirst({
    where: {
      verificationToken: token,
      type: { in: ["attestation", "attestation_nominative", "attestation_do"] },
    },
    include: { manualCertificate: manualCertificateSelect },
  })

  if (!document) {
    notFound()
  }

  const isDo = document.type === "attestation_do"
  const isNominative = document.type === "attestation_nominative"
  const rawData = JSON.parse(document.data) as Record<string, unknown>
  const data = rawData as {
    raisonSociale?: string
    dateEcheance?: string
    activites?: string[]
    closCouvert?: boolean
    dateSignature?: string
    beneficiaireNom?: string
    chantierAdresse?: string
    objetMission?: string
  }
  const doFacts = isDo ? readDoDocumentAttestation(rawData) : null
  const validite = isDo
    ? null
    : afficherValiditeDecennale({
        dateEffet: typeof rawData.dateEffet === "string" ? rawData.dateEffet : "",
        dateEcheance: typeof rawData.dateEcheance === "string" ? rawData.dateEcheance : "",
        reprisePasse: rawData.reprisePasse === true,
        dateReprisePasse: typeof rawData.dateReprisePasse === "string" ? rawData.dateReprisePasse : "",
      })
  const decennaleEnCours = validite
    ? validiteDecennaleEnCours({
        dateEffet: typeof rawData.dateEffet === "string" ? rawData.dateEffet : "",
        dateEcheance: typeof rawData.dateEcheance === "string" ? rawData.dateEcheance : "",
        reprisePasse: rawData.reprisePasse === true,
        dateReprisePasse: typeof rawData.dateReprisePasse === "string" ? rawData.dateReprisePasse : "",
      })
    : null

  const dateEcheance = parseDate(data.dateEcheance || "")
  const today = new Date()
  today.setHours(0, 0, 0, 0)

  let statut: "valide" | "perimee" | "suspendu"
  let message: string

  if (document.manualCertificate) {
    const now = new Date()
    if (isManualDocumentCoverageInForce(document.manualCertificate, document.status, now)) {
      statut = "valide"
      message = "Attestation valide"
    } else if (document.status === "suspendu") {
      statut = "suspendu"
      message = "Attestation suspendue"
    } else if (document.status === "valide" && document.manualCertificate.document?.status === "valide" &&
      now < document.manualCertificate.effectiveDate) {
      statut = "perimee"
      message = "Attestation pas encore en vigueur"
    } else {
      statut = "perimee"
      message = "Attestation non valide"
    }
  } else if (document.status === "suspendu") {
    statut = "suspendu"
    message = isDo
      ? "Attestation DO suspendue — hors impayé (le DO est payé avant délivrance). Contactez Optimum Assurance."
        : isNominative
          ? "Attestation décennale nominative suspendue"
      : "Attestation décennale suspendue pour défaut de paiement"
  } else if (decennaleEnCours === false || (isDo && dateEcheance && dateEcheance < today)) {
    statut = "perimee"
    message = isDo ? "Attestation DO périmée" : isNominative ? "Attestation nominative périmée" : "Attestation périmée"
  } else {
    statut = "valide"
    message = isDo ? "Attestation DO valide" : isNominative ? "Attestation nominative valide" : "Attestation valide"
  }

  const colors = {
    valide: { bg: "#E8F5E9", text: "#2E7D32", border: "#4CAF50" },
    perimee: { bg: "#FFF3E0", text: "#E65100", border: "#FF9800" },
    suspendu: { bg: "#FFEBEE", text: "#C62828", border: "#F44336" },
  }

  const c = colors[statut]
  const typeGarantieDo = data.closCouvert ? "Clos et couvert" : "DO complète"

  return (
    <html lang="fr">
      <head>
        <meta name="robots" content="noindex, nofollow" />
        <title>Vérification attestation - Optimum Assurance</title>
      </head>
      <body>
        <div
          style={{
            minHeight: "100vh",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: "20px",
            fontFamily: "system-ui, sans-serif",
            background: "#f8fafc",
          }}
        >
          <div
            style={{
              maxWidth: "400px",
              width: "100%",
              padding: "32px",
              borderRadius: "16px",
              border: `2px solid ${c.border}`,
              background: c.bg,
              textAlign: "center",
            }}
          >
            <h1
              style={{
                fontSize: "1.5rem",
                fontWeight: 600,
                color: c.text,
                marginBottom: "8px",
              }}
            >
              {message}
            </h1>
            <p style={{ color: "#404040", fontSize: "0.875rem", marginBottom: "16px" }}>
              N° {document.numero}
            </p>
            <p style={{ color: "#2D2A26", fontSize: "0.9rem" }}>
              {data.raisonSociale}
            </p>
            {isNominative && (
              <p style={{ color: "#404040", fontSize: "0.8rem", marginTop: "12px" }}>
                <strong>Bénéficiaire :</strong> {data.beneficiaireNom || "—"}
                {data.chantierAdresse ? (
                  <>
                    <br />
                    <strong>Chantier :</strong> {data.chantierAdresse}
                  </>
                ) : null}
                {data.objetMission ? (
                  <>
                    <br />
                    <strong>Objet :</strong> {data.objetMission}
                  </>
                ) : null}
              </p>
            )}
            {isDo && (
              <p style={{ color: "#404040", fontSize: "0.8rem", marginTop: "12px" }}>
                <strong>Type de garantie :</strong> {typeGarantieDo}<br />
                <strong>Adresse de construction :</strong> {doFacts?.constructionAddress || "Non renseignée"}
                <br />
                <span style={{ display: "block", marginTop: "8px", fontSize: "1.35rem", fontWeight: 700, color: "#0a0a0a" }}>
                  Montant des garanties :{" "}
                  {doFacts?.guaranteeAmount != null
                    ? `${doFacts.guaranteeAmount.toLocaleString("fr-FR")} €`
                    : "Non renseigné"}
                </span>
                <strong>Validité :</strong> unique de 10 ans, non résiliable
                {data.dateSignature && data.dateEcheance && (
                  <><br />({data.dateSignature} → {data.dateEcheance})</>
                )}
              </p>
            )}
            {validite && (
              <p style={{ color: "#404040", fontSize: "0.8rem", marginTop: "12px" }}>
                {validite.reprise ? (
                  <>
                    <strong>Reprise du passé :</strong> {validite.reprise}
                    <br />
                  </>
                ) : null}
                <strong>Validité :</strong> du {validite.dateEffet} au {validite.dateEcheance}
                <br />
                Renouvelable automatiquement du 01/01 au 31/12 des années suivantes.
              </p>
            )}
            {!isDo && data.activites && data.activites.length > 0 && (
              <p style={{ color: "#404040", fontSize: "0.8rem", marginTop: "12px" }}>
                <strong>Activité(s) assurée(s) :</strong><br />
                {data.activites.join(", ")}
              </p>
            )}
            <p style={{ color: "#404040", fontSize: "0.75rem", marginTop: "24px" }}>
              Optimum Assurance - Vérification{" "}
              {isDo
                ? "attestation dommage ouvrage"
                : isNominative
                  ? "attestation décennale nominative"
                  : "attestation décennale"}
            </p>
          </div>
        </div>
      </body>
    </html>
  )
}
