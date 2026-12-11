import assert from "node:assert/strict"
import { createServer } from "node:http"
import { test } from "node:test"
import { askAssistantModel } from "../lib/assistant-model"

test("Le SDK parle à un fournisseur simulé et le mode guide prend le relais quand il refuse", async (t) => {
  const requests: { path?: string; body: Record<string, unknown> }[] = []
  let responseStatus = 200
  const server = createServer(async (req, res) => {
    let raw = ""
    for await (const chunk of req) raw += chunk
    requests.push({ path: req.url, body: JSON.parse(raw) })
    res.writeHead(responseStatus, { "content-type": "application/json" })
    res.end(JSON.stringify(responseStatus === 200
      ? { choices: [{ message: { content: "titre" } }] }
      : { error: { message: "FAUSSE_CLÉ_NE_PAS_JOURNALISER" } }))
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  t.after(() => new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())))
  const address = server.address()
  assert(address && typeof address !== "string")
  const warn = t.mock.method(console, "warn", () => {})

  const env = {
    OPENAI_BASE_URL: `http://127.0.0.1:${address.port}/v1`,
    OPENAI_API_KEY: "cle-factice-tests",
    OPENAI_ASSISTANT_MODEL: "modele-factice",
  }
  for (const [key, value] of Object.entries(env)) {
    const previous = process.env[key]
    process.env[key] = value
    t.after(() => {
      if (previous === undefined) delete process.env[key]
      else process.env[key] = previous
    })
  }

  assert.equal(await askAssistantModel("chat", "Classement", "Question générale", 48), "titre")
  assert.equal(requests[0]?.path, "/v1/chat/completions")
  assert.equal(requests[0]?.body.model, "modele-factice")
  assert.equal(requests[0]?.body.max_completion_tokens, 48)

  responseStatus = 401
  assert.equal(await askAssistantModel("questionnaire", "Reformulation", "Aide publique", 160), null)
  assert.equal(requests.length, 2)
  assert.deepEqual(warn.mock.calls[0]?.arguments, [
    "[assistant-ia]", { area: "questionnaire", reason: "provider", status: 401 },
  ])
})
