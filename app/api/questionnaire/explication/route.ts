import { NextRequest, NextResponse } from "next/server"
import OpenAI from "openai"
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
  const apiKey = process.env.OPENAI_API_KEY?.trim()
  if (!apiKey) return fallback()
  try {
    const limited = await rateLimitResponse(request, "chat")
    if (limited) return limited
    const client = new OpenAI({ apiKey, timeout: 5000, maxRetries: 0 })
    const result = await client.chat.completions.create({
      model: "gpt-4o-mini",
      messages: [
        { role: "system", content: "En français simple, reformule exclusivement l’aide du formulaire ci-dessous en deux phrases maximum. N’ajoute ni condition de garantie, ni tarif, ni recommandation personnelle. Ne propose aucune réponse pour le client." },
        { role: "user", content: `${question.label}\n${question.help}` },
      ],
      max_completion_tokens: 160,
    })
    const explanation = result.choices[0]?.message?.content?.trim()
    return explanation && explanation.length <= 640
      ? NextResponse.json({ explanation, source: "ia" })
      : fallback(true)
  } catch {
    return fallback(true)
  }
}
