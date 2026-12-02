"use client"

import { SITE_URL } from "@/lib/site-url"
import { DocumentBrandHeader } from "@/components/documents/DocumentBrandHeader"
import { ActivityDetailsBlock } from "@/components/documents/ActivityDetailsBlock"
import { ConditionsParticulieresNotes } from "@/components/documents/ConditionsParticulieresNotes"
import { decennaleCadreCompletLines } from "@/lib/conditions-particulieres"
import { PLAFOND_DECENNALE_MINIMUM_EUR, plafondDecennaleDepuisCa } from "@/lib/garanties-data"
import { COMPANY_BRAND } from "@/lib/legal-branding"

interface AvenantTemplateProps {
  numero: string
  data: {
    raisonSociale?: string
    siret?: string
    contractNumero?: string
    motifAvenant?: string
    dateAvenant?: string
    chiffreAffaires?: number
    primeAnnuelle?: number
    activites?: string[]
    activiteAjoutee?: string
    regularisation?: number
    fraisAvenant?: number
    [key: string]: unknown
  }
}

export function AvenantTemplate({ numero, data }: AvenantTemplateProps) {
  const activities = Array.isArray(data.activites)
    ? data.activites.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
    : typeof data.activiteAjoutee === "string" && data.activiteAjoutee.trim()
      ? [data.activiteAjoutee.trim()]
      : []
  const ajoutActivite = data.motifAvenant === "Ajout d'activité" || Boolean(data.activiteAjoutee)
  const frais =
    typeof data.fraisAvenant === "number"
      ? data.fraisAvenant
      : typeof data.regularisation === "number"
        ? data.regularisation
        : ajoutActivite
          ? 0
          : 60
  const modifications: string[] = []
  if (typeof data.activiteAjoutee === "string" && data.activiteAjoutee.trim()) {
    modifications.push(`Activité ajoutée : ${data.activiteAjoutee.trim()}`)
  }
  if (data.chiffreAffaires != null) {
    modifications.push(`Chiffre d'affaires : ${data.chiffreAffaires.toLocaleString("fr-FR")} €`)
    modifications.push(
      `Plafond de la responsabilité civile décennale : ${plafondDecennaleDepuisCa(data.chiffreAffaires).toLocaleString("fr-FR")} € par sinistre (au moins ${PLAFOND_DECENNALE_MINIMUM_EUR.toLocaleString("fr-FR")} €, ou deux fois le chiffre d'affaires déclaré s'il est plus élevé)`
    )
  }
  if (data.primeAnnuelle != null) modifications.push(`Prime annuelle : ${data.primeAnnuelle.toLocaleString("fr-FR")} €`)
  if (data.activites?.length) modifications.push(`Activités : ${data.activites.join(", ")}`)

  return (
    <div className="bg-white p-8 max-w-[210mm] mx-auto font-sans text-black print:p-0">
      <DocumentBrandHeader tagline="Assurance décennale professionnelle" className="border-b-2 border-[#2563eb] pb-4 mb-8" />

      <h2 className="text-xl font-semibold mb-2 text-center">AVENANT</h2>
      <p className="text-center font-semibold mb-8 text-[#2563eb]">Modification du contrat d&apos;assurance</p>

      <p className="text-center mb-8">N° {numero}</p>

      <div className="border-2 border-[#E5E0D8] p-6 rounded-xl mb-8">
        <p className="mb-4">
          Le présent avenant modifie le contrat N° <strong>{data.contractNumero || "—"}</strong>.
        </p>
        <p className="mb-2 font-semibold">{data.raisonSociale}</p>
        {data.siret && <p className="mb-4">SIRET : {data.siret}</p>}
        <p className="mb-4 text-sm text-[#171717]">Motif : {data.motifAvenant || "Modification contractuelle"}</p>
        <p className="mb-2 font-medium">Modifications apportées :</p>
        <ul className="list-disc list-inside space-y-1 mb-4">
          {modifications.length > 0 ? modifications.map((m, i) => <li key={i}>{m}</li>) : <li>Aucune modification détaillée</li>}
        </ul>
        <p className="text-sm">Date de l&apos;avenant : {data.dateAvenant || new Date().toLocaleDateString("fr-FR")}</p>
        <p className="text-sm mt-3">
          Les conditions particulières du contrat restent applicables. Seuls les points listés ci-dessus sont modifiés. En cas de divergence, les conditions particulières prévalent sur les conditions générales. Si le changement aggrave le risque, l&apos;article L.113-4 du Code des assurances s&apos;applique. L&apos;avenant ne peut pas ramener la garantie décennale obligatoire au-dessous de l&apos;annexe I de l&apos;article A.243-1.
        </p>
        <p className="text-sm font-medium mt-4 text-[#2563eb]">
          {ajoutActivite
            ? frais > 0
              ? `Régularisation : ${frais.toLocaleString("fr-FR")} €, reportée sur la prochaine échéance.`
              : "Aucune régularisation immédiate. Les prochaines échéances suivent la nouvelle cotisation."
            : `Frais d'avenant : ${frais.toLocaleString("fr-FR")} € (reportés automatiquement sur la prochaine échéance de prélèvement)`}
        </p>
      </div>

      <ActivityDetailsBlock
        activities={activities}
        title="Descriptif et exclusions des activités déclarées"
      />

      <p className="text-sm">
        Fait à Cholet, le {new Date().toLocaleDateString("fr-FR")}
      </p>
      <ConditionsParticulieresNotes lines={decennaleCadreCompletLines()} />
      <p className="text-sm mt-4">
        Pour {COMPANY_BRAND}
      </p>
      <p className="text-xs text-[#171717] mt-4">
        <a href={`${SITE_URL}/cgv`} className="text-[#2563eb] underline">
          CGV
        </a>
        {" — "}
        <a href={`${SITE_URL}/conditions-attestations`} className="text-[#2563eb] underline">
          Conditions d&apos;émission et de validité des attestations
        </a>
      </p>
      <p className="text-[10px] text-[#333333] mt-6 leading-tight">
        En application du 2° de l&apos;article 261 C du CGI, sont exonérées de la taxe sur la valeur ajoutée (TVA) les opérations d&apos;assurance, de réassurance ainsi que les prestations de services afférentes à ces opérations effectuées par les courtiers et intermédiaires d&apos;assurance.
      </p>
    </div>
  )
}
