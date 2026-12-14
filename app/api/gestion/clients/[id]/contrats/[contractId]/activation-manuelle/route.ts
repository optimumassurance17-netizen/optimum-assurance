import { getServerSession } from "next-auth"
import { NextResponse } from "next/server"
import { isAdmin } from "@/lib/admin"
import { authOptions } from "@/lib/auth"
import { DecennaleCompanyConflict } from "@/lib/decennale-company-contracts"
import { activateContractWithoutSepa, ManualContractActivationError } from "@/lib/manual-contract-activation"
import { manualContractActivationInput } from "@/lib/manual-contract-activation-policy"

export const maxDuration = 30

const json = (body: object, status = 200) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } })

export async function POST(request: Request, { params }: { params: Promise<{ id: string; contractId: string }> }) {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id || !session.user.email || !isAdmin(session)) return json({ error: "Accès refusé." }, 403)
  if (request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase() !== "application/json") {
    return json({ error: "Le format JSON est requis." }, 415)
  }
  const input = manualContractActivationInput.safeParse(await request.json().catch(() => null))
  if (!input.success) return json({
    error: "Indiquez une date d’effet, un mode de règlement, le motif et la référence de l’accord de l’assureur, puis confirmez l’activation.",
  }, 400)
  try {
    const { id, contractId } = await params
    return json(await activateContractWithoutSepa(id, contractId, session.user.email, input.data))
  } catch (error) {
    if (error instanceof ManualContractActivationError) return json({ error: error.message }, error.status)
    if (error instanceof DecennaleCompanyConflict) return json({ error: error.message }, 409)
    console.error("[manual-contract-activation] opération indisponible")
    return json({ error: "L’activation n’a pas pu être confirmée. Rechargez la fiche avant de réessayer." }, 503)
  }
}
