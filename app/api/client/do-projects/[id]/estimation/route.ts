import { getServerSession } from "next-auth"
import { NextResponse } from "next/server"
import { authOptions } from "@/lib/auth"
import { findOwnedDoProject } from "@/lib/do-project-server"
import { parseDoProjectJson } from "@/lib/do-project"
import type { DevisDommageOuvrageData } from "@/lib/dommage-ouvrage-types"
import { insuranceDataFromDoQuestionnaire } from "@/lib/pdf/quote-email-data"
import { generateDOQuote } from "@/lib/pdf/do/generateQuote"
import { pdfBufferResponse } from "@/lib/pdf/api-helpers"

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) return NextResponse.json({ error: "Non authentifié" }, { status: 401 })
  const project = await findOwnedDoProject(session.user.id, (await params).id)
  const data = parseDoProjectJson<DevisDommageOuvrageData>(project?.data)
  if (!project?.estimationNumber || !data) {
    return NextResponse.json({ error: "Estimation introuvable" }, { status: 404 })
  }
  const pdfData = insuranceDataFromDoQuestionnaire(data, project.coutTotal ?? 0, project.createdAt.toISOString())
  if (!pdfData) return NextResponse.json({ error: "Estimation introuvable" }, { status: 404 })
  const contractNumber = project.estimationNumber
  const bytes = await generateDOQuote({ ...pdfData, contractNumber })
  return pdfBufferResponse(bytes, `devis-do-${contractNumber}.pdf`)
}
