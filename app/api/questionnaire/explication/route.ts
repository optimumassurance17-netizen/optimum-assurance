import { NextRequest, NextResponse } from "next/server"
import { askAssistantModel } from "@/lib/assistant-model"
import { isQuestionnaireProduct, quoteQuestions } from "@/lib/quote-questionnaire"
import { rateLimitResponse } from "@/lib/rate-limit"

export async function POST(request: NextRequest) {
  const body: unknown = await request.json().catch(() => null)
  if (!body || typeof body !== "object" || Object.keys(body).length !== 2 ||
    !("product" in body) || !isQuestionnaireProduct(body.product) ||
    !("questionId" in body) || typeof body.questionId !== "string") {
    return NextResponse.json({ error: "Question inconnue." }, { status: 400 })
  }
  const questionId = body.questionId
  const question = quoteQuestions(body.product).find(({ id }) => id === questionId)
  if (!question) return NextResponse.json({ error: "Question inconnue." }, { status: 400 })

  const fallback = (degraded = false) => NextResponse.json({ explanation: question.help, source: "guide", ...(degraded ? { degraded } : {}) })
  if (!process.env.OPENAI_API_KEY?.trim()) return fallback()
  try {
    const limited = await rateLimitResponse(request, "chat")
    if (limited) return limited
  } catch {
    console.warn("[assistant-ia]", { area: "questionnaire", reason: "rate-limit-unavailable" })
    return fallback(true)
  }
  const explanation = await askAssistantModel(
    "questionnaire",
    "En français simple, reformule exclusivement l’aide du formulaire ci-dessous en deux phrases maximum. N’ajoute ni condition de garantie, ni tarif, ni recommandation personnelle. Ne propose aucune réponse pour le client.",
    `${question.label}\n${question.help}`,
    160,
  )
  return explanation ? NextResponse.json({ explanation, source: "ia" }) : fallback(true)
}
