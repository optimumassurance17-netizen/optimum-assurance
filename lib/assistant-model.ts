import "server-only"
import OpenAI from "openai"

export async function askAssistantModel(
  area: "chat" | "questionnaire",
  instructions: string,
  input: string,
  maxTokens: number,
): Promise<string | null> {
  const apiKey = process.env.OPENAI_API_KEY?.trim()
  if (!apiKey) return null

  try {
    const client = new OpenAI({ apiKey, timeout: 5000, maxRetries: 0 })
    const completion = await client.chat.completions.create({
      model: process.env.OPENAI_ASSISTANT_MODEL?.trim() || "gpt-4o-mini",
      messages: [
        { role: "system", content: instructions },
        { role: "user", content: input },
      ],
      max_completion_tokens: maxTokens,
    })
    const answer = completion.choices[0]?.message?.content?.trim()
    if (answer && answer.length <= 640) return answer
    console.warn("[assistant-ia]", { area, reason: "invalid-response" })
  } catch (error) {
    // Jamais de texte client, de prompt, de clé ni de corps de réponse fournisseur dans les journaux.
    console.warn("[assistant-ia]", {
      area,
      reason: error instanceof OpenAI.APIConnectionTimeoutError ? "timeout" : "provider",
      status: error instanceof OpenAI.APIError ? error.status : undefined,
    })
  }
  return null
}
