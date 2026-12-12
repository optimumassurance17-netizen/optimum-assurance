import Link from "next/link"
import { getServerSession } from "next-auth"
import { notFound, redirect } from "next/navigation"
import { CrmFollowupForm } from "@/components/gestion/CrmFollowupForm"
import { CrmSavedViews } from "@/components/gestion/CrmSavedViews"
import { isAdmin } from "@/lib/admin"
import { authOptions } from "@/lib/auth"
import { listCrmDossiers, type CrmRow } from "@/lib/gestion-crm-db"
import { listCrmRcPro } from "@/lib/gestion-crm-rcpro"
import { CRM_PAGE_SIZE, CRM_PRIORITIES, CRM_PRODUCTS, CRM_SORTS, CRM_VIEWS, isCrmFollowupSource, isCrmPriority, isCrmProduct, readCrmFilters } from "@/lib/gestion-crm-filters"
import { frenchStatusLabel } from "@/lib/status-labels"

const fieldClass = "min-w-0 w-full rounded-md border border-slate-600 bg-slate-950 px-2 py-2 text-slate-100"
const linkClass = "text-sky-300 underline underline-offset-2"
const dates = new Intl.DateTimeFormat("fr-FR", { dateStyle: "short", timeZone: "Europe/Paris" })
const euros = new Intl.NumberFormat("fr-FR", { currency: "EUR", style: "currency" })
const statusNames: Record<string, string> = {
  a_traiter: "À traiter", en_cours: "En cours d’étude", refuse: "Refusé", clos: "Clos", cloture: "Clôturé",
  mise_envoyee: "Proposition envoyée", proposition_envoyee: "Proposition envoyée",
}

function showDate(date: string | null) {
  if (!date) return "—"
  const parsed = new Date(date.length === 10 || /(?:Z|[+-]\d{2}:\d{2})$/.test(date) ? date : `${date}Z`)
  return Number.isNaN(parsed.getTime()) ? "—" : dates.format(parsed)
}

function existingActions(row: CrmRow) {
  const client = row.userId ? `/gestion/clients/${encodeURIComponent(row.userId)}` : null
  const sourceLinks: Record<string, [string, string]> = {
    "demande-decennale": ["/gestion#leads-decennale", "Suivi décennale"],
    "demande-etude": ["/gestion#devis-decennale-manuel", "Études décennale"],
    "demande-rc_fabriquant": ["/gestion#rc-fabriquant-leads", "Demandes RC fabricant"],
    "demande-assurance_titre": ["/gestion#assurance-titre-leads", "Demandes Assurance titre"],
    brouillon: ["/gestion#brouillons-devis", "Reprises et relances existantes"],
    invitation: ["/gestion#signatures-attente", "Invitations de signature"],
    chantier: ["/gestion#etudes-do", "Suivi des chantiers DO"],
    contrat: ["/gestion#contrats", "Registre des contrats Gestion"],
  }
  const source = sourceLinks[row.source]
  return [
    ...(client ? [[client, "Ouvrir la fiche client"], [`${client}#signature-contrat`, "Suivi de signature"],
      [`${client}#echeances-client`, "Échéances et vérification Mollie"], [`${client}#demande-document`, "Demander un document"]] : []),
    ...(row.source === "document" ? [[`/gestion/documents/${encodeURIComponent(row.id)}`, "Ouvrir le document"]] : []),
    ...(source ? [source] : []),
  ]
}

export default async function CrmProductPage({
  params, searchParams,
}: {
  params: Promise<{ product: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  // Layouts do not provide authorization for sibling server rendering or route handlers.
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) redirect("/connexion?callbackUrl=%2Fgestion%2Fcrm")
  if (!isAdmin(session)) notFound()
  const { product } = await params
  if (!isCrmProduct(product)) notFound()
  const search = new URLSearchParams()
  for (const [key, val] of Object.entries(await searchParams)) {
    if (typeof val === "string") search.set(key, val)
  }
  const filters = readCrmFilters(search, product)
  const route = `/gestion/crm/${product}`
  const managers = [...new Set((process.env.ADMIN_EMAILS || "").split(",").map((email) => email.trim().toLowerCase()).filter(Boolean))]
  const followupForm = "crm-suivi-selection"
  const clean = new URLSearchParams({ vue: filters.view })
  for (const [key, value] of Object.entries({
    q: filters.q, siren: filters.siren, du: filters.since, au: filters.until, min: filters.min,
    max: filters.max, tri: filters.sort === "recent" ? "" : filters.sort,
    priorite: filters.priority, gestionnaire: filters.manager,
  })) {
    if (value !== "" && value != null) clean.set(key, String(value))
  }
  function query(changes: Record<string, string | number>) {
    const updated = new URLSearchParams(clean)
    for (const [key, value] of Object.entries(changes)) {
      if (value === "") updated.delete(key)
      else updated.set(key, String(value))
    }
    return `?${updated}`
  }
  let result
  try {
    result = product === "rc_pro" ? await listCrmRcPro(filters) : await listCrmDossiers(product, filters)
  } catch {
    console.error("[gestion/crm] source de dossiers indisponible", product)
    result = null
  }
  const total = result?.counts[filters.view] ?? 0
  const lastPage = Math.min(1000, Math.ceil(total / CRM_PAGE_SIZE))
  const counters = Object.entries(CRM_VIEWS).filter(([id]) => product !== "rc_pro" || ["tous","devis","archives"].includes(id))

  return (
    <>
      <header className="space-y-2">
        <p className="text-sm font-semibold text-sky-300">CRM · Produits</p>
        <h1 className="text-3xl font-semibold">{CRM_PRODUCTS[product]}</h1>
        <nav className="flex flex-wrap gap-2" aria-label="Produits CRM">
          {Object.entries(CRM_PRODUCTS).map(([id, label]) => (
            <Link key={id} href={`/gestion/crm/${id}`} aria-current={id === product ? "page" : undefined}
              className={`rounded-md border px-3 py-1 text-sm ${id === product ? "border-sky-400 bg-sky-950 text-sky-100" : "border-slate-700"}`}>
              {label}
            </Link>
          ))}
        </nav>
      </header>
      {product === "gfa" ? (
        <p className="rounded-lg border border-slate-700 p-4">Aucun registre GFA autonome n’est identifié dans l’application. Aucun chiffre n’est estimé.</p>
      ) : (
        <>
          {product === "trc" && <p className="text-sm text-slate-300">Options TRC demandées sur des chantiers DO : le dossier d’origine est conservé.</p>}
          {product === "rc_pro" && <p className="text-sm text-slate-300">Registre des devis Supabase. Aucun contrat actif ni rattachement à une fiche client n’est déduit du statut du devis.</p>}
          <form action={route} method="get" className="grid gap-3 rounded-xl border border-slate-700 bg-slate-900 p-4 sm:grid-cols-2 lg:grid-cols-4">
            <input type="hidden" name="vue" value={filters.view} />
            {filters.siren && <input type="hidden" name="siren" value={filters.siren} />}
            <label className="grid gap-1 text-sm sm:col-span-2">Recherche
              <input name="q" defaultValue={filters.q} maxLength={120} className={fieldClass}
                placeholder={product === "rc_pro" ? "Activité ou référence de devis" : "Client, société, SIREN, SIRET, référence, e-mail, téléphone ou activité"} />
            </label>
            <label className="grid gap-1 text-sm">Création depuis
              <input name="du" type="date" defaultValue={filters.since} className={fieldClass} />
            </label>
            <label className="grid gap-1 text-sm">Création jusqu’au
              <input name="au" type="date" defaultValue={filters.until} className={fieldClass} />
            </label>
            <label className="grid gap-1 text-sm">Montant min. (€)
              <input name="min" type="number" step="0.01" min="0" defaultValue={filters.min} className={fieldClass} />
            </label>
            <label className="grid gap-1 text-sm">Montant max. (€)
              <input name="max" type="number" step="0.01" min="0" defaultValue={filters.max} className={fieldClass} />
            </label>
            <label className="grid gap-1 text-sm">Tri
              <select name="tri" defaultValue={filters.sort} className={fieldClass}>
                {Object.entries(CRM_SORTS).filter(([id]) => product !== "rc_pro" || !["echeance", "priorite"].includes(id)).map(([id, label]) =>
                  <option key={id} value={id}>{label}</option>)}
              </select>
            </label>
            {product !== "rc_pro" && <label className="grid gap-1 text-sm">Priorité
              <select name="priorite" defaultValue={filters.priority} className={fieldClass}>
                <option value="">Toutes</option>
                {Object.entries(CRM_PRIORITIES).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
              </select>
            </label>}
            {product !== "rc_pro" && <label className="grid gap-1 text-sm">Gestionnaire
              <select name="gestionnaire" defaultValue={filters.manager} className={fieldClass}>
                <option value="">Tous</option>
                {managers.map((email) => <option key={email}>{email}</option>)}
              </select>
            </label>}
            <div className="flex flex-wrap items-end gap-3">
              <button type="submit" className="rounded-md bg-sky-300 px-3 py-2 font-semibold text-slate-950">Filtrer</button>
              <Link className={linkClass} href={route}>Réinitialiser</Link>
            </div>
          </form>

          {filters.siren && <p className="rounded-lg border border-sky-700 p-3">
            Entreprise · SIREN {filters.siren} · <Link className={linkClass} href={`${route}${query({ siren: "" })}`}>Toutes les entreprises</Link>
          </p>}
          {!result ? <p role="alert" className="rounded-lg border border-amber-500 p-4">
            {product === "rc_pro" ? "La source Supabase des devis RC professionnelle est indisponible." : "Impossible de charger le registre CRM."} Aucun résultat n’est présenté comme vérifié.
          </p> : (
            <>
              <details className="rounded-lg border border-slate-700 bg-slate-900 p-4" open>
                <summary className="cursor-pointer font-semibold">Vues et compteurs</summary>
                <nav aria-label="Vues dynamiques" className="mt-3 flex flex-wrap gap-2">
                  {counters.map(([id, label]) => (
                    <Link key={id} aria-current={id === filters.view ? "page" : undefined} href={`${route}${query({ vue: id })}`}
                      className={`rounded-md border px-3 py-2 text-sm ${id === filters.view ? "border-sky-400 bg-sky-950" : "border-slate-700"}`}>
                      {label} <span className="ml-1 font-semibold tabular-nums">{result.counts[id as keyof typeof CRM_VIEWS] ?? 0}</span>
                    </Link>
                  ))}
                </nav>
              </details>
              <CrmSavedViews route={route} storageKey={`gestion-crm-vues:${session.user.id}:${product}`}
                query={query({ q: "", siren: "", gestionnaire: "" })} />
              {result.rows.some((row) => isCrmFollowupSource(row.source)) && <CrmFollowupForm formId={followupForm} managers={managers} />}

              <section aria-labelledby="crm-results" className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-xl font-semibold" id="crm-results">{CRM_VIEWS[filters.view]}</h2>
                    <p className="text-sm text-slate-300">{total} résultat{total !== 1 ? "s" : ""} · Un dossier peut figurer dans plusieurs vues.</p>
                  </div>
                  {total > 0 && <a className={linkClass} href={`/api/gestion/crm/${product}${query({ format: "csv" })}`}>
                    Exporter les résultats (CSV)
                  </a>}
                </div>
                {result.rows.length === 0 && <p className="rounded-lg border border-slate-700 p-4">Aucun dossier sur cette page avec ces filtres.</p>}
                <ul className="divide-y divide-slate-700 rounded-xl border border-slate-700 bg-slate-900 empty:hidden">
                  {result.rows.map((row) => {
                    const actions = existingActions(row)
                    return <li key={`${row.source}:${row.id}`} className="grid min-w-0 gap-3 break-words p-4 md:grid-cols-[1.4fr_1.2fr_1fr_auto]">
                      <div className="min-w-0">
                        {isCrmFollowupSource(row.source) && <label className="mb-2 flex items-center gap-2 text-sm text-slate-300">
                          <input form={followupForm} name="dossier" type="checkbox" value={JSON.stringify([row.source, row.id, row.revision])}
                            aria-label={`Sélectionner ${row.projectAddress || row.quoteNumber || row.contractNumber || row.name || row.id}`} />
                          Sélectionner
                        </label>}
                        <h3 className="font-semibold">{row.name || row.projectAddress || row.email || row.quoteNumber || row.contractNumber || "Dossier sans libellé"}</h3>
                        {row.name && row.email && <p className="text-sm text-slate-300">{row.email}</p>}
                        {row.projectAddress && <p className="text-sm text-slate-300">{row.projectAddress}</p>}
                        {row.worksAmount != null && <p className="text-sm text-slate-300">Travaux : {euros.format(row.worksAmount)}</p>}
                        {product === "decennale" && row.siren && (
                          <Link className={linkClass} href={`${route}?siren=${row.siren}`}>Entreprise {row.siren}</Link>
                        )}
                      </div>
                      <div className="min-w-0 text-sm">
                        {row.quoteNumber && <p>Devis / estimation : {row.quoteNumber}</p>}
                        {row.contractNumber && <p>Référence contrat : {row.contractNumber}</p>}
                        {row.status && <p>État : {Object.hasOwn(statusNames, row.status) ? statusNames[row.status] : frenchStatusLabel(row.status)}</p>}
                        {row.signature && <p>Signature : {row.signature}</p>}
                        {row.payment && <p>Paiement (registre) : {row.payment}</p>}
                        {row.source === "devis-rc-pro" && row.activity && <p>Activité : {row.activity}</p>}
                      </div>
                      <div className="text-sm text-slate-300">
                        {row.amount != null && <p className="font-semibold text-slate-100">{euros.format(row.amount)}</p>}
                        <p>Création : {showDate(row.createdAt)}</p>
                        <p>Dernière activité connue : {showDate(row.modifiedAt)}</p>
                        {row.startsAt && <p>Prise d’effet : {showDate(row.startsAt)}</p>}
                        {row.endsAt && <p>Échéance : {showDate(row.endsAt)}</p>}
                        {isCrmFollowupSource(row.source) && <p>Priorité : {isCrmPriority(row.priority) ? CRM_PRIORITIES[row.priority] : "À vérifier"}</p>}
                        {row.assigneeEmail && <p>Gestionnaire : {row.assigneeEmail}</p>}
                        {row.dueOn && <p>Rappel interne : {showDate(row.dueOn)}</p>}
                      </div>
                      {actions.length > 0 && <details className="text-sm">
                        <summary className="cursor-pointer font-medium">Actions / accès</summary>
                        <ul className="mt-2 space-y-2">
                          {actions.map(([href, label]) => <li key={href}><Link className={linkClass} href={href}>{label}</Link></li>)}
                        </ul>
                      </details>}
                    </li>
                  })}
                </ul>
                {(filters.page > 1 || lastPage > 1) && <nav aria-label="Pagination CRM" className="flex flex-wrap gap-4">
                  {filters.page > 1 && <Link className={linkClass} href={`${route}${query({ page: filters.page - 1 })}`}>Précédente</Link>}
                  <span>Page {filters.page} · {lastPage || 1}</span>
                  {filters.page < lastPage && <Link className={linkClass} href={`${route}${query({ page: filters.page + 1 })}`}>Suivante</Link>}
                </nav>}
              </section>
            </>
          )}
        </>
      )}
    </>
  )
}
