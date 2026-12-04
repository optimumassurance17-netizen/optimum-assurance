"use client"

import { QRCodeSVG } from "qrcode.react"
import { SITE_URL } from "@/lib/site-url"
import { extractStructuredActivities } from "@/lib/activity-hierarchy-format"
import { extractOptimizedExclusionLines } from "@/lib/optimized-exclusions"
import { DocumentBrandHeader } from "@/components/documents/DocumentBrandHeader"
import { ActivityDetailsBlock } from "@/components/documents/ActivityDetailsBlock"
import { DecennaleGarantiesTable } from "@/components/documents/DecennaleGarantiesTable"
import { ConditionsParticulieresNotes } from "@/components/documents/ConditionsParticulieresNotes"
import { DECENNALE_SOUS_TRAITANCE_ATTESTATION, decennaleCadreCompletLines } from "@/lib/conditions-particulieres"
import { COMPANY_BRAND } from "@/lib/legal-branding"
import { afficherValiditeDecennale } from "@/lib/decennale-validite"

interface AttestationTemplateProps {
  numero: string
  verificationUrl?: string
  data: {
    raisonSociale: string
    siret: string
    adresse?: string
    codePostal?: string
    ville?: string
    activites: string[]
    primeAnnuelle: number
    dateEffet: string
    dateEcheance: string
    reprisePasse?: boolean
    dateReprisePasse?: string
    franchise?: number
    plafond?: number
    chiffreAffaires?: number
  }
}

export function AttestationTemplate({ numero, verificationUrl, data }: AttestationTemplateProps) {
  const activities = extractStructuredActivities(data)
  const activityLines = activities.length > 0 ? activities : ["Activité déclarée au contrat"]
  const optimizedExclusions = extractOptimizedExclusionLines(data)
  const validite = afficherValiditeDecennale(data)
  return (
    <div className="bg-white p-8 max-w-[210mm] mx-auto font-sans text-black print:p-0">
      <DocumentBrandHeader
        tagline="Assurance décennale professionnelle"
        className="border-b-2 border-[#2563eb] pb-4 mb-8"
      />

      <h2 className="text-xl font-semibold mb-2 text-center">ATTESTATION D&apos;ASSURANCE</h2>
      <p className="text-center font-semibold mb-8 text-[#2563eb]">Responsabilité Civile Décennale</p>

      <p className="text-center mb-4">N° {numero}</p>

      {verificationUrl && (
        <div className="mb-8 flex items-center justify-center gap-4">
          <QRCodeSVG value={verificationUrl} size={80} level="M" />
          <div className="text-xs text-[#171717]">
            <p className="font-medium text-black">Vérification en ligne</p>
            <p>Scannez le QR code pour vérifier l&apos;authenticité de cette attestation</p>
          </div>
        </div>
      )}

      <div className="border-2 border-[#E5E0D8] p-6 rounded-xl mb-8">
        <p className="mb-4">
          La société <strong>{COMPANY_BRAND}</strong> atteste que :
        </p>
        <p className="mb-2 font-semibold">{data.raisonSociale}</p>
        <p className="mb-2">SIRET : {data.siret}</p>
        {data.adresse && <p className="mb-2">{data.adresse}</p>}
        {(data.codePostal || data.ville) && <p className="mb-4">{data.codePostal} {data.ville}</p>}
        <p className="mb-4">
          est garantie au titre de l&apos;<strong>assurance responsabilité civile décennale</strong> pour les activités de :
        </p>
        <ul className="mb-4 list-disc list-inside space-y-1">
          {activityLines.map((activity, index) => (
            <li key={`attestation-activity-${index}`} className="font-medium">
              {activity}
            </li>
          ))}
        </ul>
        {optimizedExclusions.length > 0 && (
          <>
            <p className="mb-2 font-medium">Ne sont pas couverts :</p>
            <ul className="list-disc list-inside text-sm text-[#171717] mb-3 space-y-1">
              {optimizedExclusions.map((line, index) => (
                <li key={`optimized-exclusion-${index}`}>{line}</li>
              ))}
            </ul>
          </>
        )}
        <p className="mb-2 font-semibold">{DECENNALE_SOUS_TRAITANCE_ATTESTATION}</p>
        {validite.reprise ? (
          <p className="mb-2">Date de reprise du passé : <strong>{validite.reprise}</strong></p>
        ) : null}
        <p className="mb-2">Période de validité : du <strong>{validite.dateEffet}</strong> au <strong>{validite.dateEcheance}</strong></p>
        <p className="mb-2 text-sm text-[#171717]">Renouvelable automatiquement du 01/01 au 31/12 des années suivantes.</p>
        <p>Prime annuelle : {data.primeAnnuelle.toLocaleString("fr-FR")} € TTC</p>
      </div>

      <div className="mb-8">
        <h3 className="mb-3 text-xl font-bold uppercase text-black">Objet des garanties, montants & franchises</h3>
        <p className="text-xs text-[#171717] mb-3">
          Garantie de la responsabilité décennale conformément aux articles L.241-1 et L.241-2 du Code des assurances.
        </p>
        <DecennaleGarantiesTable data={data} />
        <ConditionsParticulieresNotes lines={decennaleCadreCompletLines()} />
      </div>

      <ActivityDetailsBlock
        activities={activityLines}
        title="Descriptif et exclusions par activité assurée"
      />

      <p className="text-sm text-[#171717] mb-6">
        La présente attestation est délivrée pour justifier de l&apos;assurance obligatoire prévue à l&apos;article L. 241-1 du Code des assurances.
      </p>
      <p className="text-xs text-[#171717] mb-6">
        <a href={`${SITE_URL}/conditions-attestations`} className="text-[#2563eb] underline">
          Conditions d&apos;émission et de validité des attestations
        </a>
      </p>

      <div className="print-keep mb-8 grid grid-cols-1 items-start gap-4 sm:grid-cols-2">
        <div className="rounded-xl border-2 border-[#1e40af] p-4 text-center">
          <p className="text-[10px] font-bold tracking-wide text-[#1e40af]">
            TAMPON ASSUREUR
          </p>
          <p className="text-[10px] text-[#171717]">
            OPTIMUM COURTAGE
            <br />
            Par délégation
            <br />
            ACCELERANT INSURANCE
          </p>
        </div>
        <div>
          <p className="text-xs font-semibold text-[#171717]">Signature autorisée</p>
          <div className="mt-3 border-t border-[#171717] pt-2">
            <p className="text-xs text-[#171717]">Service émission attestations</p>
            <p className="text-xs text-[#171717]">Optimum Assurance</p>
          </div>
        </div>
      </div>

      <p className="text-sm">
        Fait à Paris, le {new Date().toLocaleDateString("fr-FR")}
      </p>
      <p className="text-sm mt-4">Pour {COMPANY_BRAND}</p>
    </div>
  )
}
