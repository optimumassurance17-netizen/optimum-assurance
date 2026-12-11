import { NextRequest, NextResponse } from "next/server"
import { answerAssistant } from "@/lib/assistant-guide"
import { askAssistantModel } from "@/lib/assistant-model"
import { isAssistantProduct } from "@/lib/assistant-public"
import { rateLimitResponse } from "@/lib/rate-limit"

export async function POST(req: NextRequest) {
  const body: unknown = await req.json().catch(() => null)
  if (!body || typeof body !== "object" || !("message" in body) ||
      typeof body.message !== "string" || !body.message.trim() || body.message.length > 500) {
    return NextResponse.json({ error: "Saisissez une question de 500 caractères maximum." }, { status: 400 })
  }
  const message = body.message.trim()
  const product = "product" in body && isAssistantProduct(body.product) ? body.product : null
  let canUseModel = Boolean(process.env.OPENAI_API_KEY?.trim())
  try {
    const limited = await rateLimitResponse(req, "chat")
    if (limited) return limited
  } catch {
    // Si la limitation distribuée échoue, l’aide locale reste disponible sans appel payant.
    canUseModel = false
    console.warn("[assistant-ia]", { area: "chat", reason: "rate-limit-unavailable" })
  }
  const result = await answerAssistant(message, product, canUseModel
    ? (instructions, input) => askAssistantModel("chat", instructions, input, 48)
    : undefined)
  return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } })
}
