import { NextResponse } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { prisma } from "@/lib/prisma"
import { describeDoProject, parseDoProjectJson, type DoProjectListItem } from "@/lib/do-project"
import { doProjectPayload } from "@/lib/do-project-server"
import type { DevisDommageOuvrageData } from "@/lib/dommage-ouvrage-types"

export async function GET() {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) return NextResponse.json({ error: "Non authentifié" }, { status: 401 })

  const rows = await prisma.devisDommageOuvrageLead.findMany({
    where: { userId: session.user.id },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: {
      id: true, data: true, coutTotal: true, etudeJson: true, estimationNumber: true,
      contract: { select: { id: true, projectName: true, projectAddress: true } },
    },
  })
  const projects: DoProjectListItem[] = rows.map((row) => {
    const data = parseDoProjectJson<DevisDommageOuvrageData>(row.data)
    const chantier = describeDoProject(data ?? {})
    return {
      id: row.id,
      title: row.contract?.projectName || chantier.title,
      address: row.contract?.projectAddress || chantier.address,
      contractId: row.contract?.id ?? null,
      estimationNumber: row.estimationNumber,
      canContinueOnline: !row.contract && Boolean(doProjectPayload(row)),
      hasEtudeSaved: Boolean(row.etudeJson),
    }
  })
  return NextResponse.json({ projects })
}
