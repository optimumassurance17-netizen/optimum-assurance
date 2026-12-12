import { getServerSession } from "next-auth"
import { NextResponse } from "next/server"
import { authOptions } from "@/lib/auth"
import { isAdmin } from "@/lib/admin"
import { doProjectContact, isDoSubmissionKey } from "@/lib/do-project"
import { TYPES_OUVRAGE } from "@/lib/dommage-ouvrage-types"
import { prisma } from "@/lib/prisma"

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getServerSession(authOptions)
  const adminEmail = session?.user?.email
  if (!session?.user?.id || !adminEmail || !isAdmin(session)) return NextResponse.json({ error: "Accès refusé." }, { status: 403 })
  if (request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase() !== "application/json") {
    return NextResponse.json({ error: "Le format JSON est requis." }, { status: 415 })
  }
  const { id: userId } = await params
  const body: unknown = await request.json().catch(() => null)
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "Informations du chantier requises." }, { status: 400 })
  }
  const input = body as Record<string, unknown>
  const str = (key: string) => typeof input[key] === "string" ? input[key].trim() : ""
  const address = str("address")
  const postcode = str("postcode")
  const city = str("city")
  const type = TYPES_OUVRAGE.find(({ value }) => value === str("type"))?.value
  const cost = typeof input.cost === "number" ? input.cost : NaN
  const submissionKey = input.submissionKey
  if (!isDoSubmissionKey(submissionKey) || !address || address.length > 200 || !/^\d{5}$/.test(postcode) ||
      !city || city.length > 100 || !type || !Number.isFinite(cost) || cost <= 0 || cost > 999_999_999 ||
      Math.abs(Math.round(cost * 100) - cost * 100) > 0.0001) {
    return NextResponse.json({ error: "Adresse, code postal, ville, nature et montant valides requis." }, { status: 400 })
  }
  const chantier = {
    adresseConstruction: address, codePostalConstruction: postcode, villeConstruction: city,
    typeOuvrage: type, coutTravauxVrd: cost, garanties: ["do"],
  }

  try {
    const outcome = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1::integer FROM pg_advisory_xact_lock(915220, hashtext(${`${userId}:${submissionKey}`}))`
      const user = await tx.user.findUnique({
        where: { id: userId },
        select: { email: true, raisonSociale: true, siret: true, adresse: true, codePostal: true, ville: true, telephone: true },
      })
      if (!user) return { kind: "missing" } as const
      const prior = await tx.devisDommageOuvrageLead.findUnique({
        where: { userId_submissionKey: { userId, submissionKey } },
        select: { id: true, data: true },
      })
      if (prior) {
        const recorded = JSON.parse(prior.data) as Record<string, unknown>
        if (Object.entries(chantier).some(([name, value]) => JSON.stringify(recorded[name]) !== JSON.stringify(value))) {
          return { kind: "conflict" } as const
        }
        return { kind: "replayed", id: prior.id } as const
      }
      const project = await tx.devisDommageOuvrageLead.create({
        data: { userId, submissionKey, email: user.email, coutTotal: cost, data: JSON.stringify({ ...doProjectContact(user), ...chantier }) },
        select: { id: true },
      })
      await tx.adminActivityLog.create({
        data: {
          adminEmail, action: "crm_do_request_created", targetType: "user", targetId: userId,
          details: JSON.stringify({ projectId: project.id }),
        },
      })
      return { kind: "created", id: project.id } as const
    })
    if (outcome.kind === "missing") return NextResponse.json({ error: "Client introuvable." }, { status: 404 })
    if (outcome.kind === "conflict") return NextResponse.json({ error: "Une demande différente a déjà été enregistrée pour cette opération. Rechargez la fiche." }, { status: 409 })
    return NextResponse.json({ projectId: outcome.id, created: outcome.kind === "created" }, { status: outcome.kind === "created" ? 201 : 200 })
  } catch {
    console.error("[gestion/do-projects] création refusée")
    return NextResponse.json({ error: "La demande n’a pas pu être enregistrée." }, { status: 500 })
  }
}
