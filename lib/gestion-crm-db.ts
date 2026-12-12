import "server-only"
import { prisma } from "@/lib/prisma"
import { Prisma } from "@/lib/prisma-client"
import { QUOTE_VALIDITY_MS } from "@/lib/quote-validity"
import { CRM_EXPORT_MAX, CRM_PAGE_SIZE, type CrmFilters, type CrmProduct, type CrmView } from "@/lib/gestion-crm-filters"

export type CrmRow = {
  id: string
  source: string
  userId: string | null
  name: string | null
  email: string | null
  siret: string | null
  siren: string | null
  phone: string | null
  projectAddress: string | null
  worksAmount: number | null
  activity: string | null
  quoteNumber: string | null
  contractNumber: string | null
  status: string | null
  signature: string | null
  payment: string | null
  amount: number | null
  createdAt: string
  modifiedAt: string
  startsAt: string | null
  endsAt: string | null
  priority: string
  assigneeEmail: string | null
  dueOn: string | null
  revision: number
  views: CrmView[]
}

export type CrmResults = {
  rows: CrmRow[]
  counts: Partial<Record<CrmView, number>>
}

const noJson = Prisma.sql`NULL::jsonb`
const empty = Prisma.sql`NULL::text`
const json = (sql: Prisma.Sql) => Prisma.sql`public.gestion_crm_json(${sql})`

/** Strip stored PDFs before parsing historical metadata. */
const excerpt = (data: Prisma.Sql) => Prisma.sql`
  public.gestion_crm_json(
    CASE WHEN strpos(${data}, '"localSignedPdfBase64"') > 0 OR strpos(${data}, '"fallbackPdfBase64"') > 0
      THEN regexp_replace(left(${data}, LEAST(NULLIF(strpos(${data}, '"localSignedPdfBase64"'), 0) - 1,
        NULLIF(strpos(${data}, '"fallbackPdfBase64"'), 0) - 1)), ',[[:space:]]*$', '') || '}'
      ELSE ${data}
    END
  )`

const productCode = (code: Prisma.Sql) => Prisma.sql`CASE lower(trim(${code}))
  WHEN 'decennale' THEN 'decennale' WHEN 'décennale' THEN 'decennale'
  WHEN 'do' THEN 'do' WHEN 'dommage-ouvrage' THEN 'do' WHEN 'dommage_ouvrage' THEN 'do'
  WHEN 'rc_fabriquant' THEN 'rc_fabriquant' WHEN 'rc-fabriquant' THEN 'rc_fabriquant'
  WHEN 'assurance_titre' THEN 'assurance_titre' WHEN 'assurance-titre' THEN 'assurance_titre'
  ELSE 'autres' END`

const metadataProduct = Prisma.sql`CASE
  WHEN attrs.data IS NULL THEN 'autres'
  WHEN nullif(trim(attrs.data->>'insuranceProduct'), '') IS NOT NULL OR nullif(trim(attrs.data->>'productType'), '') IS NOT NULL
    THEN ${productCode(Prisma.sql`coalesce(nullif(trim(attrs.data->>'insuranceProduct'), ''), attrs.data->>'productType')`)}
  WHEN coalesce(attrs.data->>'projectAddress', attrs.data->>'projectName', attrs.data->>'doProjectName') IS NOT NULL THEN 'do'
  ELSE 'decennale' END`

// Each arm returns exactly the same columns. Related DO rows are associated by project FK, never e-mail.
const doAddress = Prisma.sql`nullif(concat_ws(', ', nullif(trim(attrs.data->>'adresseConstruction'), ''),
  nullif(concat_ws(' ', nullif(trim(attrs.data->>'codePostalConstruction'), ''),
  nullif(trim(attrs.data->>'villeConstruction'), '')), '')), '')`

const trcRequested = Prisma.sql`(coalesce((attrs.data->'garanties') @> '["trc"]'::jsonb, false)
  OR coalesce(assessment.data #>> '{garanties,trc}' = 'true', false))`

function platformSource(product: CrmProduct, validSince: Date, due: Date) {
  const owningProduct = product === "trc" ? "do" : product
  return Prisma.sql`
    SELECT coalesce(lead.id, c.id) id, CASE WHEN lead.id IS NULL THEN 'contrat' ELSE 'chantier' END source,
      c."userId", coalesce(nullif(c."clientName", ''), attrs.data->>'raisonSociale') name,
      lead.email, c.siret, attrs.data->>'telephone' phone,
      coalesce(nullif(c."projectAddress", ''), ${doAddress}) "projectAddress", lead."coutTotal" "worksAmount",
      coalesce(attrs.data->>'typeOuvrage', c."activitiesJson") activity,
      CASE WHEN c.status IN ('approved','paid','active','suspended','cancelled','resilie','suspendu') THEN c."contractNumber" END "quoteNumber",
      c."contractNumber", c.status,
      CASE WHEN nullif(trim(c."signedQuoteStorageKey"), '') IS NOT NULL THEN 'signée'
        WHEN pending.active THEN 'en attente' END signature,
      CASE WHEN payments.paid AND payments.pending THEN 'encaissement et attente (interne)'
        WHEN payments.paid AND payments.failed THEN 'encaissement et échec (interne)'
        WHEN payments.pending AND payments.failed THEN 'en attente / échec'
        WHEN payments.pending THEN 'en attente' WHEN payments.failed THEN 'échec'
        WHEN payments.paid THEN 'encaissé (interne)' END payment,
      c.premium amount, coalesce(lead."createdAt", c."createdAt") "createdAt",
      greatest(c."updatedAt", pending.latest, payments.latest) "modifiedAt",
      c."validFrom"::date "startsAt", c."validUntil"::date "endsAt",
      ARRAY[
        CASE WHEN lead.id IS NOT NULL THEN 'demandes' END,
        CASE WHEN c.status IN ('draft','pending_validation') THEN 'etude' END,
        CASE WHEN c.status IN ('approved','paid','active','suspended','cancelled','resilie','suspendu') THEN 'devis' END,
        CASE WHEN c.status = 'rejected' THEN 'refuses' END,
        CASE WHEN c.status = 'approved' AND pending.active IS NOT TRUE AND nullif(trim(c."signedQuoteStorageKey"), '') IS NULL THEN 'a_relancer' END,
        CASE WHEN pending.active AND nullif(trim(c."signedQuoteStorageKey"), '') IS NULL THEN 'signatures' END,
        CASE WHEN nullif(trim(c."signedQuoteStorageKey"), '') IS NOT NULL THEN 'signes' END,
        CASE WHEN c.status IN ('paid','active') AND c."validFrom"::date > ${due}::date THEN 'futur' END,
        CASE WHEN c.status = 'active' AND (c."validFrom" IS NULL OR c."validFrom"::date <= ${due}::date)
          AND (c."validUntil" IS NULL OR c."validUntil"::date >= ${due}::date) THEN 'actifs' END,
        CASE WHEN c.status IN ('suspendu','suspended') THEN 'suspendus' END,
        CASE WHEN c.status IN ('resilie','cancelled') THEN 'resilies' END,
        CASE WHEN c.status = 'active' AND c."validUntil"::date BETWEEN ${due}::date AND ${due}::date + 30 THEN 'echeance' END,
        CASE WHEN payments.pending THEN 'paiements' END,
        CASE WHEN payments.failed THEN 'echecs' END
      ] views
    FROM "InsuranceContract" c
    LEFT JOIN "DevisDommageOuvrageLead" lead ON c."productType" = 'do' AND lead.id = c."doProjectId"
    CROSS JOIN LATERAL (SELECT ${json(Prisma.sql`lead.data`)} AS data) attrs
    CROSS JOIN LATERAL (SELECT ${json(Prisma.sql`lead."etudeJson"`)} AS data) assessment
    LEFT JOIN LATERAL (
      SELECT max(p."createdAt") AS latest, bool_or(p."createdAt" > ${validSince}) AS active
      FROM "PendingSignature" p WHERE p."userId" = c."userId" AND p."contractNumero" = c."contractNumber"
    ) pending ON true
    LEFT JOIN LATERAL (
      SELECT max(greatest(p."createdAt", p."paidAt")) AS latest, bool_or(p.status = 'pending') AS pending,
        bool_or(p.status IN ('failed','canceled','expired')) AS failed,
        bool_or(p.status = 'paid' AND p."paidAt" IS NOT NULL) AS paid
      FROM "ContractLifecyclePayment" p WHERE p."contractId" = c.id
    ) payments ON true
    WHERE ${owningProduct === "autres"
      ? Prisma.sql`c."productType" NOT IN ('decennale','do','rc_fabriquant','assurance_titre')`
      : Prisma.sql`c."productType" = ${owningProduct}`}
    ${product === "trc" ? Prisma.sql`AND ${trcRequested}` : Prisma.empty}
  `
}

function doLeadSource(product: CrmProduct) {
  return Prisma.sql`
    SELECT lead.id, 'chantier' source, lead."userId", attrs.data->>'raisonSociale' name,
      lead.email, attrs.data->>'siret' siret, attrs.data->>'telephone' phone,
      ${doAddress} "projectAddress", lead."coutTotal" "worksAmount",
      attrs.data->>'typeOuvrage' activity,
      lead."estimationNumber" "quoteNumber", ${empty} "contractNumber",
      CASE WHEN assessment.data IS NULL THEN 'Questionnaire d’étude à compléter' ELSE 'Questionnaire transmis' END status,
      ${empty} signature, ${empty} payment, NULL::float8 amount, lead."createdAt", lead."createdAt" "modifiedAt",
      NULL::date "startsAt", NULL::date "endsAt",
      ARRAY['demandes', CASE WHEN assessment.data IS NULL THEN 'nouvelles' END,
        CASE WHEN assessment.data IS NULL AND (lead."userId" IS NOT NULL OR lead."estimationNumber" IS NOT NULL)
          THEN 'incomplets' END,
        CASE WHEN assessment.data IS NOT NULL THEN 'etude' END] views
    FROM "DevisDommageOuvrageLead" lead
    CROSS JOIN LATERAL (SELECT ${json(Prisma.sql`lead.data`)} AS data) attrs
    CROSS JOIN LATERAL (SELECT ${json(Prisma.sql`lead."etudeJson"`)} AS data) assessment
    WHERE NOT EXISTS (SELECT 1 FROM "InsuranceContract" c WHERE c."doProjectId" = lead.id AND c."productType" = 'do')
      ${product === "trc" ? Prisma.sql`AND ${trcRequested}` : Prisma.empty}
  `
}

function leadSource(kind: "decennale" | "etude" | "rc_fabriquant" | "assurance_titre", validSince: Date) {
  const table = {
    decennale: Prisma.sql`"DevisLead"`, etude: Prisma.sql`"DevisEtudeLead"`,
    rc_fabriquant: Prisma.sql`"DevisRcFabriquantLead"`, assurance_titre: Prisma.sql`"DevisAssuranceTitreLead"`,
  }[kind]
  const companyFields = kind === "decennale" || kind === "etude"
  const issued = kind === "etude" ? Prisma.sql`l."miseEnvoyeeAt"` : kind === "rc_fabriquant" ? Prisma.sql`l."propositionEnvoyeeAt"` : Prisma.sql`NULL::timestamp`
  const status = kind === "decennale" ? Prisma.sql`'Demande reçue'` : Prisma.sql`l.statut`
  return Prisma.sql`
    SELECT l.id, ${`demande-${kind}`} source, ${empty} "userId",
      ${companyFields ? Prisma.sql`l."raisonSociale"` : Prisma.sql`attrs.data->>'raisonSociale'`} name,
      l.email, ${companyFields ? Prisma.sql`l.siret` : Prisma.sql`attrs.data->>'siret'`} siret,
      attrs.data->>'telephone' phone, ${empty} "projectAddress", NULL::float8 "worksAmount",
      coalesce(attrs.data->>'activiteFabrication', attrs.data->>'activite') activity,
      ${empty} "quoteNumber", ${empty} "contractNumber", ${status} status, ${empty} signature, ${empty} payment,
      ${kind === "decennale" ? Prisma.sql`l."primeAnnuelle"` : kind === "assurance_titre" ? Prisma.sql`NULL::float8` : Prisma.sql`l."primeProposee"`} amount,
      l."createdAt", greatest(l."createdAt", ${issued}
        ${companyFields ? Prisma.empty : Prisma.sql`, l."updatedAt"`}) "modifiedAt",
      NULL::date "startsAt", NULL::date "endsAt",
      ARRAY['demandes', CASE WHEN ${status} IN ('Demande reçue','a_traiter','pending') THEN 'nouvelles' END,
        CASE WHEN ${status} = 'en_cours' THEN 'etude' END,
        CASE WHEN ${status} IN ('clos','cloture') THEN 'archives' END,
        CASE WHEN ${status} = 'refuse' THEN 'refuses' END,
        CASE WHEN ${issued} IS NOT NULL THEN 'devis' END,
        CASE WHEN ${issued} <= ${validSince} AND ${status} IN ('mise_envoyee','proposition_envoyee') THEN 'expires' END
      ] views
    FROM ${table} l
    CROSS JOIN LATERAL (SELECT ${kind === "decennale" ? noJson : json(Prisma.sql`l.data`)} AS data) attrs
  `
}

function documentSource(product: CrmProduct, validSince: Date, due: Date) {
  const numericAmount = Prisma.sql`coalesce(attrs.data->>'montantTTC', attrs.data->>'primeAnnuelleTtc', attrs.data->>'primeAnnuelle')`
  return Prisma.sql`
    SELECT d.id, 'document' source, d."userId", attrs.data->>'raisonSociale' name, ${empty} email,
      coalesce(nullif(attrs.data->>'siren', ''), attrs.data->>'siret') siret,
      attrs.data->>'telephone' phone, attrs.data->>'projectAddress' "projectAddress", NULL::float8 "worksAmount",
      coalesce(attrs.data->>'activitesDeclarees', attrs.data->>'activites') activity,
      CASE WHEN d.type IN ('devis','devis_do') THEN d.numero END "quoteNumber",
      CASE WHEN d.type = 'contrat' THEN d.numero END "contractNumber", d.status,
      CASE WHEN nullif(attrs.data->>'decennaleSignatureRequestId', '') IS NOT NULL OR signed.found THEN 'signée'
        WHEN pending.active AND d.status <> 'remplace' THEN 'en attente' END signature,
      CASE WHEN payments.paid AND payments.pending THEN 'encaissement et attente (interne)'
        WHEN payments.paid AND payments.failed THEN 'encaissement et échec (interne)'
        WHEN payments.pending AND payments.failed THEN 'en attente / échec'
        WHEN payments.pending THEN 'en attente' WHEN payments.failed THEN 'échec'
        WHEN payments.paid THEN 'encaissé (interne)' END payment,
      CASE WHEN ${numericAmount} ~ '^[0-9]{1,9}([.,][0-9]{1,4})?$' THEN replace(${numericAmount}, ',', '.')::float8 END amount,
      d."createdAt", greatest(d."createdAt", pending.latest, payments.latest) "modifiedAt", period.start "startsAt", period.finish "endsAt",
      ARRAY[
        CASE WHEN d.type IN ('devis','devis_do') THEN 'devis' END,
        CASE WHEN d.type IN ('devis','devis_do') AND d.status NOT IN ('remplace','refuse','resilie')
          AND d."createdAt" <= ${validSince} AND signed.found IS NOT TRUE THEN 'expires' END,
        CASE WHEN d.status = 'refuse' THEN 'refuses' END,
        CASE WHEN d.type IN ('devis','devis_do') AND d.status = 'valide' AND d."createdAt" > ${validSince}
          AND pending.active IS NOT TRUE AND signed.found IS NOT TRUE THEN 'a_relancer' END,
        CASE WHEN pending.active AND d.status <> 'remplace' AND signed.found IS NOT TRUE THEN 'signatures' END,
        CASE WHEN nullif(attrs.data->>'decennaleSignatureRequestId', '') IS NOT NULL THEN 'signes' END,
        CASE WHEN d.type = 'contrat' AND d.status = 'valide' AND payments.paid
          AND nullif(attrs.data->>'decennaleSignatureRequestId', '') IS NOT NULL AND period.start > ${due}::date THEN 'futur' END,
        CASE WHEN d.type = 'contrat' AND d.status = 'valide' AND payments.paid
          AND nullif(attrs.data->>'decennaleSignatureRequestId', '') IS NOT NULL
          AND ${due}::date BETWEEN period.start AND period.finish THEN 'actifs' END,
        CASE WHEN d.type = 'contrat' AND d.status = 'suspendu' THEN 'suspendus' END,
        CASE WHEN d.type = 'contrat' AND d.status = 'resilie' THEN 'resilies' END,
        CASE WHEN d.type = 'contrat' AND d.status = 'valide' AND payments.paid
          AND nullif(attrs.data->>'decennaleSignatureRequestId', '') IS NOT NULL AND period.start <= ${due}::date
          AND period.finish BETWEEN ${due}::date AND ${due}::date + 30 THEN 'echeance' END,
        CASE WHEN payments.pending THEN 'paiements' END,
        CASE WHEN payments.failed THEN 'echecs' END,
        CASE WHEN d.status = 'remplace' THEN 'archives' END
      ] views
    FROM "Document" d
    CROSS JOIN LATERAL (SELECT ${excerpt(Prisma.sql`d.data`)} AS data) attrs
    CROSS JOIN LATERAL (SELECT
      coalesce(CASE WHEN attrs.data->>'reprisePasse' = 'true' THEN public.gestion_crm_date(attrs.data->>'dateReprisePasse') END,
        public.gestion_crm_date(attrs.data->>'dateEffetIso'), public.gestion_crm_date(attrs.data->>'dateEffet')) start,
      coalesce(public.gestion_crm_date(attrs.data->>'dateEcheanceIso'),
        public.gestion_crm_date(attrs.data->>'dateEcheance')) finish
    ) period
    LEFT JOIN LATERAL (
      SELECT max(p."createdAt") latest, bool_or(p."createdAt" > ${validSince}) active
      FROM "PendingSignature" p WHERE p."userId" = d."userId"
        AND (p."contractNumero" = d.numero OR (d.type = 'devis'
          AND ${excerpt(Prisma.sql`p."contractData"`)}->>'sourceDevisId' = d.id))
    ) pending ON true
    LEFT JOIN LATERAL (
      SELECT true found FROM "Document" other
      CROSS JOIN LATERAL (SELECT ${excerpt(Prisma.sql`other.data`)} AS data) proof
      WHERE d.type = 'devis' AND other."userId" = d."userId" AND other.type = 'contrat'
        AND (proof.data->>'sourceDevisId' = d.id OR
          (nullif(proof.data->>'sourceDevisId', '') IS NULL AND proof.data->>'sourceDevisNumero' = d.numero))
        AND nullif(proof.data->>'decennaleSignatureRequestId','') IS NOT NULL
      LIMIT 1
    ) signed ON true
    LEFT JOIN LATERAL (
      SELECT max(greatest(p."createdAt", p."paidAt")) latest, bool_or(p.status = 'pending') pending,
        bool_or(p.status IN ('failed','canceled','expired')) failed,
        bool_or(p.status = 'paid' AND p."paidAt" IS NOT NULL) paid
      FROM "Payment" p CROSS JOIN LATERAL (SELECT ${json(Prisma.sql`p.metadata`)} AS data) detail
      WHERE ${product} = 'decennale' AND d.type = 'contrat' AND p."userId" = d."userId"
        AND detail.data->>'type' = 'decennale_premier_trimestre' AND detail.data->>'contractNumero' = d.numero
    ) payments ON true
    WHERE d.type IN ('devis','devis_do','contrat') AND
      (CASE WHEN d.type = 'devis_do' THEN 'do' ELSE ${metadataProduct} END) = ${product}
  `
}

function draftSource(product: CrmProduct, now: Date) {
  return Prisma.sql`
    SELECT d.id, 'brouillon' source, ${empty} "userId",
      attrs.data->>'raisonSociale' name, d.email, attrs.data->>'siret' siret,
      attrs.data->>'telephone' phone, ${empty} "projectAddress", NULL::float8 "worksAmount",
      attrs.data->>'activites' activity, ${empty} "quoteNumber", ${empty} "contractNumber", 'Brouillon' status,
      ${empty} signature, ${empty} payment, NULL::float8 amount, d."createdAt", d."createdAt" "modifiedAt",
      NULL::date "startsAt", NULL::date "endsAt", ARRAY[CASE WHEN d."expiresAt" > ${now} THEN 'abandonnes' ELSE 'archives' END] views
    FROM "DevisDraft" d CROSS JOIN LATERAL (SELECT ${json(Prisma.sql`d.data`)} AS data) attrs
    WHERE ${productCode(Prisma.sql`d.produit`)} = ${product}
  `
}

function pendingSource(product: CrmProduct, validSince: Date) {
  return Prisma.sql`
    SELECT p.id, 'invitation' source, p."userId", attrs.data->>'raisonSociale' name,
      ${empty} email, coalesce(attrs.data->>'siren', attrs.data->>'siret') siret,
      ${empty} phone, ${empty} "projectAddress", NULL::float8 "worksAmount",
      attrs.data->>'activites' activity, ${empty} "quoteNumber", p."contractNumero" "contractNumber",
      ${empty} status, 'en attente' signature, ${empty} payment, NULL::float8 amount,
      p."createdAt", p."createdAt" "modifiedAt", NULL::date "startsAt", NULL::date "endsAt",
      ARRAY['signatures'] views
    FROM "PendingSignature" p
    CROSS JOIN LATERAL (SELECT ${excerpt(Prisma.sql`p."contractData"`)} AS data) attrs
    WHERE p."createdAt" > ${validSince}
      AND (CASE WHEN attrs.data->>'doQuoteFlow' = 'true' THEN 'do' ELSE ${metadataProduct} END) = ${product}
      AND NOT EXISTS (SELECT 1 FROM "InsuranceContract" c WHERE c."userId" = p."userId" AND c."contractNumber" = p."contractNumero")
      AND NOT EXISTS (SELECT 1 FROM "Document" d WHERE d."userId" = p."userId"
        AND d.type IN ('devis','devis_do','contrat') AND (d.numero = p."contractNumero" OR d.id = attrs.data->>'sourceDevisId'))
  `
}

const CRM_ORDERS = {
  priorite: Prisma.sql`"priorityRank" ASC, "dueOn" ASC NULLS LAST, "modifiedAt" DESC, id DESC, source`,
  recent: Prisma.sql`"modifiedAt" DESC, id DESC, source`,
  creation: Prisma.sql`"createdAt" DESC, id DESC, source`,
  echeance: Prisma.sql`"endsAt" ASC NULLS LAST, "modifiedAt" DESC, id DESC, source`,
  montant: Prisma.sql`amount DESC NULLS LAST, "modifiedAt" DESC, id DESC, source`,
}

const toParis = (date: Date) => new Date(`${new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Paris" }).format(date)}T00:00:00Z`)

export async function listCrmDossiers(product: CrmProduct, filters: CrmFilters, exportRows = false, now = new Date()): Promise<CrmResults> {
  if (product === "gfa" || product === "rc_pro") return { rows: [], counts: {} }
  const validSince = new Date(now.getTime() - QUOTE_VALIDITY_MS)
  const sources = [platformSource(product, validSince, toParis(now))]
  if (product === "do" || product === "trc") sources.push(doLeadSource(product))
  if (product === "decennale") sources.push(leadSource("decennale", validSince), leadSource("etude", validSince))
  if (product === "rc_fabriquant" || product === "assurance_titre") sources.push(leadSource(product, validSince))
  if (product !== "trc") sources.push(documentSource(product, validSince, toParis(now)), pendingSource(product, validSince))
  if (product === "decennale" || product === "do" || product === "autres") sources.push(draftSource(product, now))
  const search = filters.q.toLowerCase()
  const digits = search.replace(/[\s.-]/g, "")
  const clauses = [
    filters.siren ? Prisma.sql`siren = ${filters.siren}` : Prisma.empty,
    search ? Prisma.sql`(strpos(lower(concat_ws(' ', name, email, phone, siret, siren, "quoteNumber",
      "contractNumber", "projectAddress", activity, id)), ${search}) > 0
      ${/^\d{6,14}$/.test(digits) ? Prisma.sql`OR strpos(regexp_replace(coalesce(siret, ''), '[[:space:].-]', '', 'g'), ${digits}) > 0
        OR strpos(regexp_replace(coalesce(phone, ''), '[[:space:].-]', '', 'g'), ${digits}) > 0` : Prisma.empty})` : Prisma.empty,
    filters.since ? Prisma.sql`"createdAt" >= ((${filters.since}::date::timestamp AT TIME ZONE 'Europe/Paris') AT TIME ZONE 'UTC')` : Prisma.empty,
    filters.until ? Prisma.sql`"createdAt" < (((${filters.until}::date + 1)::timestamp AT TIME ZONE 'Europe/Paris') AT TIME ZONE 'UTC')` : Prisma.empty,
    filters.min != null ? Prisma.sql`amount >= ${filters.min}` : Prisma.empty,
    filters.max != null ? Prisma.sql`amount <= ${filters.max}` : Prisma.empty,
    filters.priority ? Prisma.sql`priority = ${filters.priority}` : Prisma.empty,
    filters.manager ? Prisma.sql`"assigneeEmail" = ${filters.manager}` : Prisma.empty,
  ].filter((clause) => clause !== Prisma.empty)
  const order = CRM_ORDERS[filters.sort]
  const [results] = await prisma.$queryRaw<CrmResults[]>`
    WITH source_rows AS (${Prisma.join(sources, " UNION ALL ")}),
    contacts AS (
      SELECT r.id, r.source, r."userId", coalesce(nullif(trim(r.name), ''), u."raisonSociale") name,
        coalesce(r.email, u.email) email, coalesce(nullif(trim(r.siret), ''), u.siret) siret,
        coalesce(r.phone, u.telephone) phone, r."projectAddress", r."worksAmount", r.activity,
        r."quoteNumber", r."contractNumber", r.status, r.signature, r.payment, r.amount, r."createdAt",
        greatest(r."modifiedAt", f."updatedAt") "modifiedAt", r."startsAt", r."endsAt", coalesce(f.priority, 'normale') priority,
        f."assigneeEmail", f."dueOn", coalesce(f.revision, 0) revision,
        CASE f.priority WHEN 'urgente' THEN 0 WHEN 'haute' THEN 1 WHEN 'faible' THEN 3 ELSE 2 END "priorityRank",
        array_remove(r.views, NULL) || ARRAY['tous'] || CASE WHEN r.views && ARRAY[
          'nouvelles','incomplets','a_relancer','signatures','paiements','echecs','echeance'
        ] OR f."dueOn" <= ${toParis(now)}::date OR f.priority = 'urgente'
          THEN ARRAY['aujourd_hui'] ELSE ARRAY[]::text[] END views
      FROM source_rows r LEFT JOIN "User" u ON r."userId" = u.id
      LEFT JOIN "CrmDossierFollowup" f ON f.source = r.source AND f."dossierId" = r.id
    ),
    dossiers AS (
      SELECT contacts.*, CASE WHEN identity.digits ~ '^([0-9]{9}|[0-9]{14})$' AND identity.digits !~ '^0+$'
        THEN left(identity.digits, 9) END siren
      FROM contacts CROSS JOIN LATERAL (SELECT regexp_replace(siret, '[[:space:].-]', '', 'g') digits) identity
      ${product === "decennale" ? Prisma.sql`
        WHERE source <> 'contrat' OR NOT EXISTS (
          SELECT 1 FROM contacts d WHERE d.source = 'document' AND d."userId" = contacts."userId"
            AND d."contractNumber" = contacts."contractNumber"
        )` : Prisma.empty}
    ),
    filtered AS (SELECT * FROM dossiers ${clauses.length ? Prisma.sql`WHERE ${Prisma.join(clauses, " AND ")}` : Prisma.empty}),
    page AS (
      SELECT * FROM filtered WHERE ${filters.view} = ANY(views) ORDER BY ${order}
      LIMIT ${exportRows ? CRM_EXPORT_MAX + 1 : CRM_PAGE_SIZE}
      OFFSET ${exportRows ? 0 : (filters.page - 1) * CRM_PAGE_SIZE}
    ),
    totals AS (
      SELECT state, count(*)::integer n FROM filtered, unnest(views) state GROUP BY state
    )
    SELECT coalesce((SELECT jsonb_agg(to_jsonb(page) ORDER BY ${order}) FROM page), '[]'::jsonb) rows,
      coalesce((SELECT jsonb_object_agg(state, n) FROM totals), '{}'::jsonb) counts
  `
  return results
}
