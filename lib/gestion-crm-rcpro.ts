import "server-only"
import { getCoreSupabaseServiceClient } from "@/lib/core/supabase"
import { CRM_EXPORT_MAX, CRM_PAGE_SIZE, type CrmFilters } from "@/lib/gestion-crm-filters"
import type { CrmResults, CrmRow } from "@/lib/gestion-crm-db"

export async function listCrmRcPro(filters: CrmFilters, exportRows = false): Promise<CrmResults | null> {
  const supabase = getCoreSupabaseServiceClient()
  if (!supabase) return null
  const db = supabase
  function query() {
    let rows = db.from("rcpro_quotes").select("id,activity,price,status,created_at", { count: "exact" })
    if (filters.since) rows = rows.gte("created_at", `${filters.since}T00:00:00+00:00`)
    if (filters.until) {
      const next = new Date(`${filters.until}T00:00:00Z`)
      next.setUTCDate(next.getUTCDate() + 1)
      rows = rows.lt("created_at", next.toISOString())
    }
    if (filters.min != null) rows = rows.gte("price", filters.min)
    if (filters.max != null) rows = rows.lte("price", filters.max)
    if (/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(filters.q)) {
      rows = rows.eq("id", filters.q)
    } else if (filters.q) {
      rows = rows.ilike("activity", `%${filters.q.replaceAll(/[\\%_*]/g, "\\$&")}%`)
    }
    return rows
  }
  const isList = ["tous", "devis", "archives"].includes(filters.view)
  const offset = exportRows ? 0 : (filters.page - 1) * CRM_PAGE_SIZE
  const limit = exportRows ? CRM_EXPORT_MAX + 1 : CRM_PAGE_SIZE
  let page = query()
  if (filters.view === "archives") page = page.eq("status", "cancelled")
  if (filters.sort === "montant") page = page.order("price", { ascending: false })
  page = page.order("created_at", { ascending: false }).order("id", { ascending: false })
  // Supabase gateways may cap a single page at 1000 rows.
  const [first, archived] = await Promise.all([
    isList ? page.range(offset, offset + Math.min(limit, 500) - 1) : Promise.resolve(null),
    query().eq("status", "cancelled").limit(0),
  ])
  if (first?.error || archived.error) return null
  const total = filters.view === "archives" || !first ? await query().limit(0) : first
  if (total?.error) return null
  const count = total?.count ?? 0
  if (exportRows && (first?.count ?? 0) > CRM_EXPORT_MAX) {
    return { rows: [], counts: { tous: count, devis: count, archives: archived.count ?? 0 } }
  }
  const items = [...(first?.data ?? [])]
  while (exportRows && items.length < (first?.count ?? 0)) {
    const more = await page.range(items.length, items.length + 499)
    if (more.error || more.count !== first?.count || !more.data?.length) return null
    items.push(...more.data)
  }
  if (new Set(items.map(({ id }) => id)).size !== items.length) return null
  const rows: CrmRow[] = items.map((row) => ({
    id: row.id, source: "devis-rc-pro", userId: null, name: null, email: null, siret: null, siren: null, phone: null,
    projectAddress: null, worksAmount: null, activity: row.activity, quoteNumber: row.id, contractNumber: null,
    status: row.status === "cancelled" ? "Devis annulé" : row.status === "active" ? "Devis actif" : "Devis brouillon",
    signature: null, payment: null, amount: Number(row.price), createdAt: row.created_at, modifiedAt: row.created_at,
    startsAt: null, endsAt: null, priority: "normale", assigneeEmail: null, dueOn: null, revision: 0,
    views: row.status === "cancelled" ? ["tous", "devis", "archives"] : ["tous", "devis"],
  }))
  return { rows, counts: { tous: count, devis: count, archives: archived.count ?? 0 } }
}
