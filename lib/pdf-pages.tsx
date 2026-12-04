/**
 * Composants Page pour l'export PDF groupé.
 * Chaque composant retourne un <Page> (sans Document) pour être combiné.
 */
import React from "react"
import { Page, Text, View, Image } from "@react-pdf/renderer"
import { pdfLegalLinksLine } from "@/lib/pdf-legal-links"
import { pdfTheme, PdfBrandHeader } from "@/lib/pdf/react-pdf-brand"
import { extractStructuredActivities } from "@/lib/activity-hierarchy-format"
import { extractOptimizedExclusionLines } from "@/lib/optimized-exclusions"
import { decennaleGarantieRows } from "@/lib/decennale-garanties-affichage"
import { formatEurosGroupes } from "@/lib/garanties-data"
import { afficherValiditeDecennale } from "@/lib/decennale-validite"
import { ActivitesDescriptifPages } from "@/components/pdf/ActivitesDescriptifPdf"
import { DO_GARANTIES_LEGALES } from "@/lib/nomenclature-activites"
import { DECENNALE_SOUS_TRAITANCE_ATTESTATION, decennaleCadreCompletLines, doCadreCompletLines, doConditionsParticulieresLines } from "@/lib/conditions-particulieres"
import { readDoDocumentAttestation } from "@/lib/do-attestation-facts"
import { libelleLotsCouverts, normaliserLotsCouverts } from "@/lib/do-options-lots"
import { factureDoLignes, presenterFactureDecennale } from "@/lib/facture-montants"

const GARANTIE_COL = { nom: "42%", plafond: "36%", franchise: "22%" } as const
const keepWord = (word: string) => [word]

function DecennaleGarantiesPdf({ data }: { data: Record<string, unknown> }) {
  const rows = decennaleGarantieRows(data)
  return (
    <View style={{ marginTop: 10 }}>
      <Text style={[pdfTheme.h3, { fontSize: 14 }]}>Garanties, montants et franchise</Text>
      <View style={pdfTheme.tableCard}>
        <View style={[pdfTheme.tableHeader, { flexDirection: "row", alignItems: "flex-end" }]}>
          <View style={{ width: GARANTIE_COL.nom, paddingRight: 6 }}>
            <Text style={pdfTheme.tableHeaderText}>Garantie</Text>
          </View>
          <View style={{ width: GARANTIE_COL.plafond, paddingRight: 4 }}>
            <Text style={[pdfTheme.tableHeaderText, { width: "100%", textAlign: "right" }]} hyphenationCallback={keepWord}>
              Plafond
            </Text>
          </View>
          <View style={{ width: GARANTIE_COL.franchise }}>
            <Text style={[pdfTheme.tableHeaderText, { width: "100%", textAlign: "right" }]} hyphenationCallback={keepWord}>
              Franchise
            </Text>
          </View>
        </View>
        {rows.map((row, index) => (
          <View
            key={row.nom}
            style={[index === rows.length - 1 ? pdfTheme.rowLast : pdfTheme.row, { alignItems: "flex-start" }]}
          >
            <View style={{ width: GARANTIE_COL.nom, paddingRight: 6 }}>
              <Text style={{ fontSize: 11, fontFamily: "Helvetica-Bold", color: "#0f172a" }} hyphenationCallback={keepWord}>
                {row.nom}
              </Text>
              <Text style={{ fontSize: 8, color: "#475569", marginTop: 2 }} hyphenationCallback={keepWord}>
                {row.description}
              </Text>
              {row.ouvrages?.map((ouvrage) => (
                <Text key={ouvrage} style={{ fontSize: 8, color: "#0f172a", marginTop: 2 }}>
                  — {ouvrage}
                </Text>
              ))}
            </View>
          <View style={{ width: GARANTIE_COL.plafond, paddingRight: 4 }}>
            <Text
              style={{ width: "100%", fontSize: 8, textAlign: "right", fontFamily: "Helvetica-Bold", color: "#0f172a" }}
              hyphenationCallback={keepWord}
            >
              {row.plafond}
            </Text>
          </View>
          <View style={{ width: GARANTIE_COL.franchise }}>
            <Text
              style={{ width: "100%", fontSize: 8, textAlign: "right", fontFamily: "Helvetica-Bold", color: "#0f172a" }}
              hyphenationCallback={keepWord}
            >
              {row.franchise}
            </Text>
          </View>
          </View>
        ))}
      </View>
    </View>
  )
}

/** Regroupe les clauses pour qu'une page A4 react-pdf ne les coupe pas. */
function chunkLinesByLength(lines: readonly string[], maxChars: number): string[][] {
  const chunks: string[][] = []
  let current: string[] = []
  let size = 0
  for (const line of lines) {
    if (current.length > 0 && size + line.length > maxChars) {
      chunks.push(current)
      current = []
      size = 0
    }
    current.push(line)
    size += line.length
  }
  if (current.length > 0) chunks.push(current)
  return chunks
}

function AttestationQrBlock({ dataUri, url }: { dataUri?: string; url?: string }) {
  if (!dataUri) return null
  return (
    <View style={{ flexDirection: "row", marginTop: 2, marginBottom: 10, alignItems: "center" }}>
      {/* eslint-disable-next-line jsx-a11y/alt-text -- @react-pdf/Image sans alt ; QR décoratif, URL en texte */}
      <Image src={dataUri} style={{ width: 68, height: 68, marginRight: 10 }} />
      <View style={{ flex: 1 }}>
        <Text style={{ fontSize: 8, marginBottom: 4, fontFamily: "Helvetica-Bold", color: "#1e40af" }}>
          Vérification en ligne
        </Text>
        {url ? <Text style={{ fontSize: 7, lineHeight: 1.35, color: "#475569" }}>{url}</Text> : null}
      </View>
    </View>
  )
}

function CpLines({ lines }: { lines: readonly string[] }) {
  return (
    <View style={{ marginTop: 8 }}>
      {lines.map((line) => (
        <Text key={line} style={pdfTheme.p}>
          • {line}
        </Text>
      ))}
    </View>
  )
}

function DecennaleRegimePages({ title, numero }: { title: string; numero: string }) {
  const cpPages = chunkLinesByLength(decennaleCadreCompletLines(), 1400)
  return (
    <>
      {cpPages.map((chunk, index) => (
        <Page key={`${title}-${index}`} size="A4" style={pdfTheme.page}>
          <PdfBrandHeader tagline="Assurance décennale professionnelle" />
          <Text style={pdfTheme.h2}>
            {title} — page {index + 1}
          </Text>
          <Text style={pdfTheme.p}>Document n° {numero}</Text>
          <CpLines lines={chunk} />
        </Page>
      ))}
    </>
  )
}

function DoGarantiesPdf() {
  const rows = [DO_GARANTIES_LEGALES.I1, DO_GARANTIES_LEGALES.I2, DO_GARANTIES_LEGALES.I3]
  return (
    <View style={{ marginTop: 10 }}>
      <Text style={[pdfTheme.h3, { fontSize: 14 }]}>Garanties</Text>
      <Text style={[pdfTheme.p, { fontFamily: "Helvetica-Bold", fontSize: 12 }]}>Franchise : aucune (garantie obligatoire)</Text>
      <Text style={pdfTheme.p}>
        Protection juridique : défense/recours selon les conditions contractuelles applicables.
      </Text>
      {rows.map((row) => (
        <View key={row.code} style={{ marginBottom: 6 }}>
          <Text style={{ fontSize: 13, fontFamily: "Helvetica-Bold", color: "#0f172a" }}>{row.libelle}</Text>
          <Text style={{ fontSize: 12, fontFamily: "Helvetica-Bold", color: "#0f172a" }}>{row.duree}</Text>
          <Text style={{ fontSize: 9, color: "#475569" }}>{row.description}</Text>
        </View>
      ))}
    </View>
  )
}

export function ContratPDFPage({
  numero,
  data,
}: {
  numero: string
  data: Record<string, unknown>
}) {
  const d = data as {
    raisonSociale?: string
    siret?: string
    adresse?: string
    codePostal?: string
    ville?: string
    representantLegal?: string
    civilite?: string
    activites?: string[]
    primeAnnuelle?: number
    primeMensuelle?: number
    primeTrimestrielle?: number
    franchise?: number
    plafond?: number
    dateEffet?: string
    dateEcheance?: string
  }
  const activities = extractStructuredActivities(d)
  const validite = afficherValiditeDecennale(d)
  return (
    <>
    <Page size="A4" style={pdfTheme.page}>
      <PdfBrandHeader tagline="Assurance décennale professionnelle — extrait contrat" />
      <Text style={pdfTheme.h2}>CONTRAT D&apos;ASSURANCE DÉCENNALE</Text>
      <Text style={[pdfTheme.p, { fontFamily: "Helvetica-Bold", color: "#1e40af" }]}>N° {numero}</Text>
      <View style={pdfTheme.section}>
        <Text style={pdfTheme.h3}>Article 1 - Parties</Text>
        <Text style={pdfTheme.p}>L&apos;Assuré : {d.raisonSociale ?? "—"}</Text>
        <Text style={pdfTheme.p}>SIRET : {d.siret ?? "—"}</Text>
        {(d.adresse || d.codePostal || d.ville) && (
          <Text style={pdfTheme.p}>{[d.adresse, d.codePostal, d.ville].filter(Boolean).join(" ")}</Text>
        )}
      </View>
      <View style={pdfTheme.section}>
        <Text style={pdfTheme.h3}>Article 3 - Période</Text>
        <Text style={pdfTheme.p}>
          Du {validite.dateEffet} au {validite.dateEcheance}
        </Text>
      </View>
      <View style={pdfTheme.section}>
        <Text style={pdfTheme.h3}>Article 2 - Activités garanties</Text>
        <Text style={pdfTheme.p}>{activities.length ? activities.join("\n") : "—"}</Text>
      </View>
      <View style={pdfTheme.section}>
        <Text style={pdfTheme.h3}>Article 4 - Conditions</Text>
        <View style={pdfTheme.tableCard}>
          <View style={pdfTheme.tableHeader}>
            <Text style={pdfTheme.tableHeaderText}>Synthèse financière</Text>
          </View>
          <View style={pdfTheme.row}>
            <Text style={pdfTheme.cellLeft}>Prime annuelle</Text>
            <Text style={pdfTheme.cellRight}>{(d.primeAnnuelle ?? 0).toLocaleString("fr-FR")} € TTC</Text>
          </View>
          <View style={pdfTheme.row}>
            <Text style={pdfTheme.cellLeft}>Franchise</Text>
            <Text style={pdfTheme.cellRight}>{(d.franchise ?? 0).toLocaleString("fr-FR")} €</Text>
          </View>
          <View style={pdfTheme.rowLast}>
            <Text style={pdfTheme.cellLeft}>Plafond</Text>
            <Text style={pdfTheme.cellRight}>{(d.plafond ?? 0).toLocaleString("fr-FR")} €</Text>
          </View>
        </View>
        <DecennaleGarantiesPdf data={data} />
      </View>
    </Page>
    <ActivitesDescriptifPages numero={numero} activities={activities} />
    <DecennaleRegimePages title="Conditions particulières" numero={numero} />
    </>
  )
}

export function AttestationPDFPage({
  numero,
  data,
}: {
  numero: string
  data: Record<string, unknown>
}) {
  const d = data as {
    raisonSociale?: string
    siret?: string
    adresse?: string
    codePostal?: string
    ville?: string
    activites?: string[]
    primeAnnuelle?: number
    dateEffet?: string
    dateEcheance?: string
    reprisePasse?: boolean
    verificationUrl?: string
    verificationQrDataUri?: string
  }
  const activities = extractStructuredActivities(d)
  const optimizedExclusions = extractOptimizedExclusionLines(d)
  const activityLines = activities.length > 0 ? activities : ["Activité déclarée au contrat"]
  const validite = afficherValiditeDecennale(d)
  return (
    <>
    <Page size="A4" style={pdfTheme.page}>
      <PdfBrandHeader tagline="Assurance décennale professionnelle" />
      <Text style={pdfTheme.h2Center}>ATTESTATION D&apos;ASSURANCE</Text>
      <Text style={[pdfTheme.subtitleCenter, { color: "#2563eb", fontFamily: "Helvetica-Bold" }]}>N° {numero}</Text>
      <AttestationQrBlock dataUri={d.verificationQrDataUri} url={d.verificationUrl} />
      <View style={pdfTheme.attestCard}>
        <Text style={pdfTheme.p}>La société Optimum Assurance atteste que :</Text>
        <Text style={[pdfTheme.p, { fontFamily: "Helvetica-Bold", color: "#0f172a" }]}>{d.raisonSociale ?? "—"}</Text>
        <Text style={pdfTheme.p}>SIRET : {d.siret ?? "—"}</Text>
        {(d.adresse || d.codePostal || d.ville) && (
          <Text style={pdfTheme.p}>{[d.adresse, d.codePostal, d.ville].filter(Boolean).join(" ")}</Text>
        )}
        <Text style={pdfTheme.p}>
          est garantie au titre de l&apos;assurance responsabilité civile décennale pour les activités :
        </Text>
        {activityLines.map((line, index) => (
          <Text key={`attestation-activity-${index}`} style={pdfTheme.p}>
            • {line}
          </Text>
        ))}
        {optimizedExclusions.length > 0 && (
          <Text style={pdfTheme.p}>
            Ne sont pas couverts : {optimizedExclusions.join(" ; ")}
          </Text>
        )}
        <Text style={[pdfTheme.p, { fontFamily: "Helvetica-Bold" }]}>{DECENNALE_SOUS_TRAITANCE_ATTESTATION}</Text>
        {validite.reprise ? (
          <Text style={pdfTheme.p}>Date de reprise du passé : {validite.reprise}</Text>
        ) : null}
        <Text style={pdfTheme.p}>
          Période de validité : du {validite.dateEffet} au {validite.dateEcheance}
        </Text>
        <Text style={pdfTheme.p}>Renouvelable automatiquement du 01/01 au 31/12 des années suivantes.</Text>
        <Text style={pdfTheme.p}>Prime annuelle : {formatEurosGroupes(d.primeAnnuelle ?? 0)} TTC</Text>
        <DecennaleGarantiesPdf data={data} />
      </View>
      <View style={{ flexDirection: "row", marginTop: 14, alignItems: "flex-start" }}>
        <View
          style={{
            width: "46%",
            borderWidth: 1.3,
            borderColor: "#1e40af",
            borderRadius: 8,
            padding: 8,
            marginRight: "8%",
          }}
        >
          <Text style={{ fontSize: 8, fontFamily: "Helvetica-Bold", color: "#1e40af", marginBottom: 2 }}>
            TAMPON ASSUREUR
          </Text>
          <Text style={{ fontSize: 8, color: "#0f172a", lineHeight: 1.35 }}>
            OPTIMUM COURTAGE{"\n"}Par délégation{"\n"}ACCELERANT INSURANCE
          </Text>
        </View>
        <View style={{ width: "46%", paddingTop: 8 }}>
          <Text style={{ fontSize: 9, fontFamily: "Helvetica-Bold", color: "#0f172a", marginBottom: 8 }}>
            Émission autorisée
          </Text>
          <View style={{ borderTopWidth: 1, borderTopColor: "#64748b", paddingTop: 5 }}>
            <Text style={{ fontSize: 8, color: "#334155" }}>Service émission attestations</Text>
            <Text style={{ fontSize: 8, color: "#334155" }}>Optimum Courtage</Text>
            <Text style={{ fontSize: 8, color: "#334155" }}>Par délégation Accelerant Insurance</Text>
          </View>
        </View>
      </View>
      <Text style={[pdfTheme.legalText, { marginTop: 14 }]}>{pdfLegalLinksLine()}</Text>
      <Text style={[pdfTheme.legalText, { marginTop: 6 }]}>
        Optimum Courtage agit par délégation de Accelerant Insurance.
      </Text>
    </Page>
    <ActivitesDescriptifPages numero={numero} activities={activityLines} />
    <DecennaleRegimePages title="Conditions particulières" numero={numero} />
    </>
  )
}

export function AttestationNominativePDFPage({
  numero,
  data,
}: {
  numero: string
  data: Record<string, unknown>
}) {
  const d = data as {
    raisonSociale?: string
    siret?: string
    adresse?: string
    codePostal?: string
    ville?: string
    activites?: string[]
    primeAnnuelle?: number
    dateEffet?: string
    dateEcheance?: string
    verificationUrl?: string
    verificationQrDataUri?: string
    beneficiaireNom?: string
    chantierAdresse?: string
    objetMission?: string
  }
  const activities = extractStructuredActivities(d)
  const validite = afficherValiditeDecennale(d)
  return (
    <>
    <Page size="A4" style={pdfTheme.page}>
      <PdfBrandHeader tagline="Attestation décennale nominative" />
      <Text style={pdfTheme.h2Center}>ATTESTATION D&apos;ASSURANCE NOMINATIVE</Text>
      <Text style={[pdfTheme.subtitleCenter, { color: "#2563eb", fontFamily: "Helvetica-Bold" }]}>N° {numero}</Text>
      <AttestationQrBlock dataUri={d.verificationQrDataUri} url={d.verificationUrl} />
      <View style={pdfTheme.attestCard}>
        <Text style={pdfTheme.p}>La société Optimum Assurance atteste que :</Text>
        <Text style={[pdfTheme.p, { fontFamily: "Helvetica-Bold", color: "#0f172a" }]}>{d.raisonSociale ?? "—"}</Text>
        <Text style={pdfTheme.p}>SIRET : {d.siret ?? "—"}</Text>
        {(d.adresse || d.codePostal || d.ville) && (
          <Text style={pdfTheme.p}>{[d.adresse, d.codePostal, d.ville].filter(Boolean).join(" ")}</Text>
        )}
        <Text style={pdfTheme.p}>
          est garantie au titre de l&apos;assurance responsabilité civile décennale pour les activités :{" "}
          {activities.length ? activities.join(", ") : "—"}
        </Text>
        <Text style={[pdfTheme.p, { fontFamily: "Helvetica-Bold" }]}>{DECENNALE_SOUS_TRAITANCE_ATTESTATION}</Text>
        <Text style={pdfTheme.p}>
          Période de validité : du {validite.dateEffet} au {validite.dateEcheance}. Renouvelable automatiquement du 01/01 au 31/12 des années suivantes.
        </Text>
        <Text style={pdfTheme.p}>Prime annuelle : {formatEurosGroupes(d.primeAnnuelle ?? 0)} TTC</Text>
        <DecennaleGarantiesPdf data={data} />
      </View>

      <View style={pdfTheme.section}>
        <Text style={[pdfTheme.p, { fontFamily: "Helvetica-Bold", color: "#1e40af" }]}>
          Bénéficiaire nominatif
        </Text>
        <Text style={pdfTheme.p}>Bénéficiaire : {d.beneficiaireNom ?? "—"}</Text>
        {d.chantierAdresse ? <Text style={pdfTheme.p}>Adresse du chantier : {d.chantierAdresse}</Text> : null}
        {d.objetMission ? <Text style={pdfTheme.p}>Objet / lot : {d.objetMission}</Text> : null}
      </View>

      <Text style={[pdfTheme.legalText, { marginTop: 14 }]}>{pdfLegalLinksLine()}</Text>
      <Text style={[pdfTheme.legalText, { marginTop: 6 }]}>
        Optimum Courtage agit par délégation de Accelerant Insurance.
      </Text>
    </Page>
    <ActivitesDescriptifPages numero={numero} activities={activities} />
    <DecennaleRegimePages title="Conditions particulières" numero={numero} />
    </>
  )
}

export function AttestationDoPDFPage({
  numero,
  data,
}: {
  numero: string
  data: Record<string, unknown>
}) {
  const d = data as {
    raisonSociale?: string
    adresseOperation?: string
    codePostal?: string
    ville?: string
    closCouvert?: boolean
    lotsCouverts?: unknown
    primeAnnuelle?: number
    dateSignature?: string
    dateEcheance?: string
    verificationUrl?: string
    verificationQrDataUri?: string
  }
  const typeGarantie = d.closCouvert ? "Clos et couvert" : "DO complète"
  const lotsCouverts = normaliserLotsCouverts(d.lotsCouverts)
  const facts = readDoDocumentAttestation(data)
  const guaranteeLabel =
    facts.guaranteeAmount != null ? `${facts.guaranteeAmount.toLocaleString("fr-FR")} €` : "Non renseigné"
  const cpPages = chunkLinesByLength(doCadreCompletLines(), 1400)
  return (
    <>
    <Page size="A4" style={pdfTheme.page}>
      <PdfBrandHeader tagline="Assurance dommage ouvrage" />
      <Text style={pdfTheme.h2Center}>ATTESTATION D&apos;ASSURANCE</Text>
      <Text style={[pdfTheme.subtitleCenter, { color: "#2563eb", fontFamily: "Helvetica-Bold" }]}>
        Dommage Ouvrage — N° {numero}
      </Text>
      <AttestationQrBlock dataUri={d.verificationQrDataUri} url={d.verificationUrl} />
      <View style={pdfTheme.attestCard}>
        <Text style={pdfTheme.p}>La société Optimum Assurance atteste que :</Text>
        <Text style={[pdfTheme.p, { fontFamily: "Helvetica-Bold", color: "#0f172a" }]}>{d.raisonSociale ?? "—"}</Text>
        <Text style={pdfTheme.p}>Adresse de construction : {facts.constructionAddress || "Non renseignée"}</Text>
        <Text style={{ fontSize: 14, fontFamily: "Helvetica-Bold", color: "#0f172a", marginBottom: 8 }}>
          Montant des garanties : {guaranteeLabel}
        </Text>
        <Text style={pdfTheme.p}>Type de garantie : {typeGarantie}</Text>
        <Text style={pdfTheme.p}>
          Validité : du {d.dateSignature ?? "—"} au {d.dateEcheance ?? "—"}. La garantie obligatoire court dix ans à
          compter de la réception et n&apos;est pas résiliable.
        </Text>
        <Text style={pdfTheme.p}>
          Habitation : coût de réparation des dommages. Hors habitation : dans la limite du coût total de construction
          déclaré. Franchise : aucune sur la garantie obligatoire.
        </Text>
        {d.closCouvert ? (
          <Text style={pdfTheme.p}>
            Garantie limitée au clos et couvert. Cette limitation est indiquée aux acquéreurs et figure sur les actes.
          </Text>
        ) : null}
        {lotsCouverts.length > 0 ? (
          <Text style={pdfTheme.p}>Lots couverts : {libelleLotsCouverts(lotsCouverts)}</Text>
        ) : null}
        <Text style={pdfTheme.p}>Prime : {(d.primeAnnuelle ?? 0).toLocaleString("fr-FR")} € TTC</Text>
        <DoGarantiesPdf />
      </View>
      <Text style={[pdfTheme.legalText, { marginTop: 14 }]}>{pdfLegalLinksLine()}</Text>
      <Text style={[pdfTheme.legalText, { marginTop: 6 }]}>
        Optimum Courtage agit par délégation de Accelerant Insurance.
      </Text>
    </Page>
    {cpPages.map((chunk, index) => (
      <Page key={chunk[0]} size="A4" style={pdfTheme.page}>
        <PdfBrandHeader tagline="Assurance dommage ouvrage" />
        <Text style={pdfTheme.h2}>Conditions particulières — page {index + 1}</Text>
        <Text style={pdfTheme.p}>Attestation n° {numero}</Text>
        <CpLines lines={chunk} />
      </Page>
    ))}
    </>
  )
}

/** Facture acquittée — assurance décennale (première échéance CB + frais). Ne pas confondre avec facture DO. */
export function FactureDecennalePDFPage({
  numero,
  data,
}: {
  numero: string
  data: Record<string, unknown>
}) {
  const d = data as {
    raisonSociale?: string
    siret?: string
    adresse?: string
    codePostal?: string
    ville?: string
    email?: string
    primeAnnuelle?: number
    fraisGestion?: number
    montantPremierTrimestre?: number
    montantEcheance?: number
    montantTotalPaye?: number
    periodicite?: string | null
    datePaiement?: string
  }
  const lignes = presenterFactureDecennale(d)
  const cpPages = chunkLinesByLength(decennaleCadreCompletLines(), 1400)
  return (
    <>
    <Page size="A4" style={pdfTheme.page}>
      <PdfBrandHeader tagline="Assurance décennale — facturation" />
      <Text style={pdfTheme.h2Center}>FACTURE ACQUITTÉE</Text>
      <Text style={pdfTheme.subtitleCenter}>
        N° {numero} — {d.datePaiement ?? ""}
      </Text>
      <View style={pdfTheme.section}>
        <Text style={[pdfTheme.p, { fontFamily: "Helvetica-Bold" }]}>Client : {d.raisonSociale ?? "—"}</Text>
        {d.siret ? <Text style={pdfTheme.p}>SIRET : {d.siret}</Text> : null}
        {d.email ? <Text style={pdfTheme.p}>{d.email}</Text> : null}
        {(d.adresse || d.codePostal || d.ville) && (
          <Text style={pdfTheme.p}>{[d.adresse, d.codePostal, d.ville].filter(Boolean).join(", ")}</Text>
        )}
      </View>
      <View style={pdfTheme.tableCard}>
        <View style={pdfTheme.tableHeader}>
          <Text style={pdfTheme.tableHeaderText}>Désignation</Text>
        </View>
        <View style={pdfTheme.row}>
          <Text style={pdfTheme.cellLeft}>{lignes.libelleEcheance}</Text>
          <Text style={pdfTheme.cellRight}>{lignes.montantEcheance.toLocaleString("fr-FR")} €</Text>
        </View>
        <View style={pdfTheme.row}>
          <Text style={pdfTheme.cellLeft}>Frais de gestion prélèvement</Text>
          <Text style={pdfTheme.cellRight}>{lignes.fraisGestion.toLocaleString("fr-FR")} €</Text>
        </View>
        <View style={pdfTheme.rowLast}>
          <Text style={pdfTheme.cellLeft}>Total TTC réglé</Text>
          <Text style={pdfTheme.cellRight}>{lignes.montantTotalPaye.toLocaleString("fr-FR")} €</Text>
        </View>
      </View>
      <Text style={[pdfTheme.p, { marginTop: 10, fontSize: 8, color: "#64748b" }]}>
        {lignes.libelleSuite}. Prime annuelle de référence : {lignes.primeAnnuelle.toLocaleString("fr-FR")} €. Les
        garanties, la franchise et les plafonds sont ceux des conditions particulières du contrat.
      </Text>
      <Text style={[pdfTheme.legalText, { marginTop: 16 }]}>{pdfLegalLinksLine()}</Text>
      <Text style={[pdfTheme.legalText, { marginTop: 6 }]}>
        Optimum Courtage agit par délégation de Accelerant Insurance.
      </Text>
    </Page>
    {cpPages.map((chunk, index) => (
      <Page key={`facture-decennale-cp-${index}`} size="A4" style={pdfTheme.page}>
        <PdfBrandHeader tagline="Assurance décennale — facturation" />
        <Text style={pdfTheme.h2}>Conditions particulières — page {index + 1}</Text>
        <Text style={pdfTheme.p}>Facture n° {numero}</Text>
        <CpLines lines={chunk} />
      </Page>
    ))}
    </>
  )
}

export function FactureDoPDFPage({
  numero,
  data,
}: {
  numero: string
  data: Record<string, unknown>
}) {
  const d = data as {
    raisonSociale?: string
    adresse?: string
    codePostal?: string
    ville?: string
    closCouvert?: boolean
    primeAnnuelle?: number
    fraisGestion?: number
    fraisCourtage?: number
    totalTTC?: number
    datePaiement?: string
  }
  const typeGarantie = d.closCouvert ? "Clos et couvert" : "DO complète"
  const lignes = factureDoLignes({
    primeAnnuelle: d.primeAnnuelle ?? 0,
    fraisGestion: d.fraisGestion,
    fraisCourtage: d.fraisCourtage,
    montantPaye: d.totalTTC,
  })
  const cpPages = chunkLinesByLength(doConditionsParticulieresLines(), 1400)
  return (
    <>
    <Page size="A4" style={pdfTheme.page}>
      <PdfBrandHeader tagline="Assurance dommage ouvrage — facturation" />
      <Text style={pdfTheme.h2Center}>FACTURE ACQUITTÉE</Text>
      <Text style={pdfTheme.subtitleCenter}>
        N° {numero} — {d.datePaiement ?? ""}
      </Text>
      <View style={pdfTheme.section}>
        <Text style={[pdfTheme.p, { fontFamily: "Helvetica-Bold" }]}>Client : {d.raisonSociale ?? "—"}</Text>
        {(d.adresse || d.codePostal || d.ville) && (
          <Text style={pdfTheme.p}>{[d.adresse, d.codePostal, d.ville].filter(Boolean).join(", ")}</Text>
        )}
      </View>
      <View style={pdfTheme.tableCard}>
        <View style={pdfTheme.tableHeader}>
          <Text style={pdfTheme.tableHeaderText}>Détail</Text>
        </View>
        <View style={pdfTheme.row}>
          <Text style={pdfTheme.cellLeft}>Assurance DO — {typeGarantie}</Text>
          <Text style={pdfTheme.cellRight}>{lignes.prime.toLocaleString("fr-FR")} €</Text>
        </View>
        {lignes.fraisGestion > 0 ? (
          <View style={pdfTheme.row}>
            <Text style={pdfTheme.cellLeft}>Frais de gestion</Text>
            <Text style={pdfTheme.cellRight}>{lignes.fraisGestion.toLocaleString("fr-FR")} €</Text>
          </View>
        ) : null}
        {lignes.fraisCourtage > 0 ? (
          <View style={pdfTheme.row}>
            <Text style={pdfTheme.cellLeft}>Frais de courtage</Text>
            <Text style={pdfTheme.cellRight}>{lignes.fraisCourtage.toLocaleString("fr-FR")} €</Text>
          </View>
        ) : null}
        <View style={pdfTheme.rowLast}>
          <Text style={pdfTheme.cellLeft}>Total TTC</Text>
          <Text style={pdfTheme.cellRight}>{lignes.total.toLocaleString("fr-FR")} €</Text>
        </View>
      </View>
      <Text style={[pdfTheme.p, { marginTop: 10, fontSize: 8, color: "#64748b" }]}>
        Seule la garantie obligatoire est acquise, sauf mention contraire aux conditions particulières. Franchise :
        aucune sur cette garantie. Habitation : coût de réparation. Hors habitation : dans la limite du coût total de
        construction déclaré.
      </Text>
      <Text style={[pdfTheme.legalText, { marginTop: 16 }]}>{pdfLegalLinksLine()}</Text>
      <Text style={[pdfTheme.legalText, { marginTop: 6 }]}>
        Optimum Courtage agit par délégation de Accelerant Insurance.
      </Text>
    </Page>
    {cpPages.map((chunk, index) => (
      <Page key={chunk[0]} size="A4" style={pdfTheme.page}>
        <PdfBrandHeader tagline="Assurance dommage ouvrage — facturation" />
        <Text style={pdfTheme.h2}>Conditions de garantie — page {index + 1}</Text>
        <Text style={pdfTheme.p}>Facture n° {numero}</Text>
        <CpLines lines={chunk} />
      </Page>
    ))}
    </>
  )
}

export function AttestationNonSinistralitePDFPage({
  numero,
  data,
}: {
  numero: string
  data: Record<string, unknown>
}) {
  const d = data as {
    raisonSociale?: string
    siret?: string
    adresse?: string
    codePostal?: string
    ville?: string
    dateDebut?: string
    dateFin?: string
    motif?: string
  }
  const formatDate = (s: string) => {
    if (!s) return ""
    const [y, m, day] = s.split("-")
    return [day, m, y].filter(Boolean).join("/")
  }
  return (
    <Page size="A4" style={pdfTheme.page}>
      <PdfBrandHeader tagline="Assurance décennale professionnelle" />
      <Text style={pdfTheme.h2Center}>
        {d.motif === "reprise_passe"
          ? "ATTESTATION SUR L'HONNEUR DE NON-SINISTRALITÉ"
          : "ATTESTATION DE NON SINISTRALITÉ"}
      </Text>
      <Text style={pdfTheme.subtitleCenter}>N° {numero}</Text>
      <View style={pdfTheme.attestCard}>
        <Text style={pdfTheme.p}>
          {d.motif === "reprise_passe"
            ? `Je soussigné, représentant de ${d.raisonSociale ?? "—"} (SIRET : ${d.siret ?? "—"}), déclare sur l'honneur n'avoir déclaré aucun sinistre du ${formatDate(d.dateDebut ?? "")} au ${formatDate(d.dateFin ?? "")}. Date de reprise du passé : ${formatDate(d.dateDebut ?? "")}.`
            : `La société Optimum Assurance atteste que ${d.raisonSociale ?? "—"} (SIRET : ${d.siret ?? "—"}) n'a déclaré aucun sinistre sur la période du ${formatDate(d.dateDebut ?? "")} au ${formatDate(d.dateFin ?? "")}.`}
        </Text>
        <Text style={pdfTheme.p}>
          Cette attestation constate seulement les sinistres déclarés à Optimum Courtage. Elle ne prouve pas
          l&apos;absence de responsabilité, ni l&apos;absence de sinistre auprès d&apos;un autre assureur. Elle ne vaut
          pas attestation d&apos;assurance au sens de l&apos;article L.241-1. Une déclaration inexacte relève des
          articles L.113-8 et L.113-9.
        </Text>
      </View>
      <Text style={[pdfTheme.p, { marginTop: 12 }]}>Fait à Cholet.</Text>
    </Page>
  )
}

/** Page générique pour devis, avenant, devis_do sans template PDF dédié */
export function DocumentResumePDFPage({
  type,
  numero,
  data,
}: {
  type: string
  numero: string
  data: Record<string, unknown>
}) {
  const labels: Record<string, string> = {
    devis: "Devis décennale",
    devis_do: "Devis dommage ouvrage",
    avenant: "Avenant",
  }
  const d = data as { raisonSociale?: string; primeAnnuelle?: number; dateEffet?: string; activites?: string[] }
  const label = labels[type] || type
  const activities = type === "devis" || type === "avenant" ? extractStructuredActivities(d) : []
  const regime =
    type === "devis_do"
      ? doCadreCompletLines()
      : type === "devis" || type === "avenant"
        ? decennaleCadreCompletLines()
        : []
  const regimePages = chunkLinesByLength(regime, 1400)
  return (
    <>
    <Page size="A4" style={pdfTheme.page}>
      <PdfBrandHeader tagline={label} />
      <Text style={pdfTheme.h2}>{label}</Text>
      <Text style={[pdfTheme.p, { fontFamily: "Helvetica-Bold", color: "#1e40af" }]}>N° {numero}</Text>
      {d.raisonSociale && <Text style={pdfTheme.p}>Client : {d.raisonSociale}</Text>}
      {d.primeAnnuelle != null && (
        <Text style={pdfTheme.p}>Prime : {d.primeAnnuelle.toLocaleString("fr-FR")} € TTC</Text>
      )}
      {d.dateEffet && <Text style={pdfTheme.p}>Date d&apos;effet : {d.dateEffet}</Text>}
      {activities.length > 0 && (
        <View style={pdfTheme.section}>
          <Text style={pdfTheme.h3}>Activités déclarées</Text>
          {activities.map((activity, index) => (
            <Text key={`resume-activite-${index}`} style={pdfTheme.p}>
              • {activity}
            </Text>
          ))}
          <Text style={pdfTheme.p}>Les descriptifs et les exclusions figurent aux pages suivantes.</Text>
        </View>
      )}
      <Text style={[pdfTheme.legalText, { marginTop: 14 }]}>{pdfLegalLinksLine()}</Text>
      <Text style={[pdfTheme.legalText, { marginTop: 6 }]}>
        Optimum Courtage agit par délégation de Accelerant Insurance.
      </Text>
    </Page>
    {activities.length > 0 ? <ActivitesDescriptifPages numero={numero} activities={activities} /> : null}
    {regimePages.map((chunk, index) => (
      <Page key={`${type}-regime-${index}`} size="A4" style={pdfTheme.page}>
        <PdfBrandHeader tagline={label} />
        <Text style={pdfTheme.h2}>Régime juridique — page {index + 1}</Text>
        <Text style={pdfTheme.p}>Document n° {numero}</Text>
        <CpLines lines={chunk} />
      </Page>
    ))}
    </>
  )
}
