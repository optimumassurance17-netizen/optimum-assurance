import { prisma } from "@/lib/prisma"
import { parseDoProjectJson } from "@/lib/do-project"
import { buildDoSouscriptionInsurancePayload, coutTotalFromDoData } from "@/lib/build-do-souscription-payload"
import type { DevisDommageOuvrageData } from "@/lib/dommage-ouvrage-types"

export function findOwnedDoProject(userId: string, projectId: string) {
  return prisma.devisDommageOuvrageLead.findFirst({
    where: { userId, id: projectId },
    include: { contract: true },
  })
}

export function doProjectPayload(project: { id: string; data: string; coutTotal: number | null }) {
  const data = parseDoProjectJson<DevisDommageOuvrageData>(project.data)
  const payload = data && buildDoSouscriptionInsurancePayload(data, project.coutTotal ?? coutTotalFromDoData(data))
  return payload ? { ...payload, doProjectId: project.id } : null
}
