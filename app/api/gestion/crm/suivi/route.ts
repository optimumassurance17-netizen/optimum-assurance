import { getServerSession } from "next-auth"
import { NextResponse } from "next/server"
import { isAdmin, isAdminEmail } from "@/lib/admin"
import { authOptions } from "@/lib/auth"
import { crmIsoDate, isCrmFollowupSource, isCrmPriority, type CrmFollowupSource } from "@/lib/gestion-crm-filters"
import { prisma } from "@/lib/prisma"
import type { Prisma } from "@/lib/prisma-client"

type Target = { source: CrmFollowupSource; id: string; revision: number }
const invalid = () => NextResponse.json({ error: "Paramètres de suivi invalides." }, { status: 400 })

function parseTarget(value: unknown): Target | null {
  if (!Array.isArray(value) || value.length !== 3) return null
  const [source, id, revision] = value
  return typeof source === "string" && isCrmFollowupSource(source) && typeof id === "string" &&
    /^[a-zA-Z0-9_-]{1,80}$/.test(id) && Number.isInteger(revision) && revision >= 0 && revision < 2_147_483_647
    ? { source, id, revision } : null
}

async function exists(tx: Prisma.TransactionClient, { source, id }: Target) {
  const select = { id: true }
  switch (source) {
    case "contrat": return tx.insuranceContract.findFirst({ where: { id, doProjectId: null }, select })
    case "chantier": return tx.devisDommageOuvrageLead.findUnique({ where: { id }, select })
    case "document": return tx.document.findFirst({ where: { id, type: { in: ["devis", "devis_do", "contrat"] } }, select })
    case "brouillon": return tx.devisDraft.findUnique({ where: { id }, select })
    case "invitation": return tx.pendingSignature.findUnique({ where: { id }, select })
    case "demande-decennale": return tx.devisLead.findUnique({ where: { id }, select })
    case "demande-etude": return tx.devisEtudeLead.findUnique({ where: { id }, select })
    case "demande-rc_fabriquant": return tx.devisRcFabriquantLead.findUnique({ where: { id }, select })
    case "demande-assurance_titre": return tx.devisAssuranceTitreLead.findUnique({ where: { id }, select })
  }
}

class FollowupConflict extends Error {}

export async function PATCH(request: Request) {
  const session = await getServerSession(authOptions)
  const adminEmail = session?.user?.email
  if (!session?.user?.id || !adminEmail || !isAdmin(session)) return NextResponse.json({ error: "Accès refusé." }, { status: 403 })
  const body: unknown = await request.json().catch(() => null)
  if (!body || typeof body !== "object" || Array.isArray(body)) return invalid()
  const { targets: input, priority, assignee, dueOn } = body as Record<string, unknown>
  if (!Array.isArray(input) || !input.length || input.length > 25) return invalid()
  const targets = input.map(parseTarget).filter((value): value is Target => value !== null)
  if (new Set(targets.map(({ source, id }) => `${source}:${id}`)).size !== input.length) return invalid()
  if (priority !== undefined && (typeof priority !== "string" || !isCrmPriority(priority))) return invalid()
  if (assignee !== undefined && assignee !== null &&
      (typeof assignee !== "string" || assignee.length > 254 || !isAdminEmail(assignee))) return invalid()
  if (dueOn !== undefined && dueOn !== null && (typeof dueOn !== "string" || !crmIsoDate(dueOn))) return invalid()
  const patch = {
    ...(typeof priority === "string" ? { priority } : {}),
    ...(assignee === null || typeof assignee === "string" ? { assigneeEmail: assignee?.trim().toLowerCase() || null } : {}),
    ...(dueOn === null || typeof dueOn === "string" ? { dueOn: dueOn === null ? null : new Date(`${dueOn}T00:00:00Z`) } : {}),
  }
  if (!Object.keys(patch).length) return invalid()

  try {
    const updated = await prisma.$transaction(async (tx) => {
      // Deterministic lock order for overlapping batches; stale views cannot overwrite changes.
      targets.sort((a, b) => `${a.source}:${a.id}`.localeCompare(`${b.source}:${b.id}`))
      let updated = 0
      for (const target of targets) {
        await tx.$queryRaw`SELECT 1::integer FROM pg_advisory_xact_lock(915219, hashtext(${`${target.source}:${target.id}`}))`
        if (!(await exists(tx, target))) throw new FollowupConflict("Un dossier n’est plus disponible.")
        const key = { source: target.source, dossierId: target.id }
        const where = { source_dossierId: key }
        const previous = await tx.crmDossierFollowup.findUnique({ where })
        if ((previous?.revision ?? 0) !== target.revision) {
          throw new FollowupConflict("Le suivi a changé depuis l’ouverture de la page. Actualisez le registre.")
        }
        const before = {
          priority: previous?.priority ?? "normale",
          assigneeEmail: previous?.assigneeEmail ?? null,
          dueOn: previous?.dueOn ?? null,
        }
        const after = { ...before, ...patch }
        if (JSON.stringify(before) === JSON.stringify(after)) continue
        await tx.crmDossierFollowup.upsert({
          where, create: { ...key, ...after }, update: { ...after, revision: { increment: 1 } },
        })
        await tx.adminActivityLog.create({ data: {
          adminEmail, action: "crm_suivi_updated", targetType: target.source, targetId: target.id,
          details: JSON.stringify({ before, after }),
        } })
        updated++
      }
      return updated
    }, { timeout: 15_000 })
    return NextResponse.json({ updated })
  } catch (error) {
    if (error instanceof FollowupConflict) return NextResponse.json({ error: error.message }, { status: 409 })
    console.error("[gestion/crm/suivi] écriture refusée")
    return NextResponse.json({ error: "Le suivi n’a pas été modifié." }, { status: 500 })
  }
}
