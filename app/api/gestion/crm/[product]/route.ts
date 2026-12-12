import { getServerSession } from "next-auth"
import { NextResponse } from "next/server"
import { authOptions } from "@/lib/auth"
import { isAdmin } from "@/lib/admin"
import { listCrmDossiers } from "@/lib/gestion-crm-db"
import { listCrmRcPro } from "@/lib/gestion-crm-rcpro"
import { CRM_EXPORT_MAX, crmCsvCell, isCrmProduct, readCrmFilters } from "@/lib/gestion-crm-filters"

export async function GET(request: Request, { params }: { params: Promise<{ product: string }> }) {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id || !isAdmin(session)) return NextResponse.json({ error: "Accès refusé." }, { status: 403 })
  const { product } = await params
  if (!isCrmProduct(product)) return NextResponse.json({ error: "Produit introuvable." }, { status: 404 })
  const search = new URL(request.url).searchParams
  const csv = search.get("format") === "csv"
  const filters = readCrmFilters(search, product)
  const headers = { "Cache-Control": "private, no-store" }

  try {
    const result = product === "rc_pro" ? await listCrmRcPro(filters, csv) : await listCrmDossiers(product, filters, csv)
    if (!result) return NextResponse.json({ error: "La source RC professionnelle est indisponible." }, { status: 503, headers })
    if (!csv) return NextResponse.json(result, { headers })
    if ((result.counts[filters.view] ?? 0) > CRM_EXPORT_MAX) {
      return NextResponse.json({ error: `Affinez les filtres : l’export est limité à ${CRM_EXPORT_MAX} lignes.` }, { status: 422, headers })
    }

    const columns = ["Source", "Identifiant dossier", "Client", "E-mail", "Téléphone", "SIRET", "SIREN",
      "Chantier", "Travaux (€)", "Activité", "Devis", "Contrat", "État source", "Signature",
      "Paiement (registre interne)", "Montant (€)", "Créé le", "Dernière activité connue", "Priorité", "Gestionnaire", "Rappel"]
    const lines = result.rows.map((row) => [row.source, row.id, row.name, row.email, row.phone, row.siret,
      row.siren, row.projectAddress, row.worksAmount, row.activity, row.quoteNumber, row.contractNumber, row.status,
      row.signature, row.payment, row.amount, row.createdAt, row.modifiedAt, row.priority, row.assigneeEmail, row.dueOn])
    return new Response(`\ufeff${[columns, ...lines].map((line) => line.map(crmCsvCell).join(";")).join("\r\n")}`, {
      headers: {
        ...headers,
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="crm-${product}.csv"`,
        "X-Content-Type-Options": "nosniff",
      },
    })
  } catch {
    console.error("[gestion/crm] source de dossiers indisponible", product)
    return NextResponse.json({ error: "Impossible de charger le registre CRM." }, { status: 503, headers })
  }
}
