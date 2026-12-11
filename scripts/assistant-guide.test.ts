import assert from "node:assert/strict"
import { test } from "node:test"
import { answerAssistant } from "../lib/assistant-guide"
import { assistantProductForPath, isAssistantLink } from "../lib/assistant-public"

const noModel = async () => assert.fail("Cette question doit rester traitée localement")

test("Les règlements DO et décennale ne sont pas confondus dans une relance", async () => {
  const first = await answerAssistant("Comment obtenir un devis dommage ouvrage ?", null, noModel)
  assert.equal(first.product, "do")
  assert.deepEqual(first.links, ["do", "client"])
  const second = await answerAssistant("Et le paiement ?", first.product, noModel)
  assert.match(second.reply, /virement unique/)
  assert.doesNotMatch(second.reply, /SEPA|carte/)
  const explicit = await answerAssistant("Comment payer en décennale ?", second.product, noModel)
  assert.equal(explicit.product, "decennale")
  assert.match(explicit.reply, /prélèvement SEPA/)
})

test("Un paiement possiblement effectué n’est ni confirmé ni relancé", async () => {
  const result = await answerAssistant("J’ai déjà payé, dois-je recommencer ?", "decennale", noModel)
  assert.match(result.reply, /ne recommencez pas avant vérification/i)
  assert.deepEqual(result.links, ["client"])
})

test("Une signature de mandat en erreur n’est pas assimilée à un encaissement", async () => {
  const result = await answerAssistant("Impossible de signer le mandat SEPA", "decennale", noModel)
  assert.match(result.reply, /code de suivi/)
  assert.doesNotMatch(result.reply, /encaissement/)
})

test("Les références, coordonnées et demandes personnelles ne partent pas vers le modèle", async () => {
  for (const message of [
    "Voici mon dossier",
    "Voici exemple@example.test",
    "Voici FR76 1234 5678 9012 3456 7890 123",
    "Voici le code de suivi de9fdc3c-889a-4550-9eaa-68e9bd7a200b",
    "On peut me joindre au 06 01 02 03 04",
    "Voici https://example.test/123",
  ]) {
    const result = await answerAssistant(message, null, noModel)
    assert.match(result.reply, /je ne peux pas consulter votre dossier/i)
    assert.ok(!result.reply.includes(message))
  }
})

test("L’IA classe une question, le site fournit le texte et les liens officiels", async () => {
  const reply = await answerAssistant("On acquiert un bien avec une servitude contestée", null, async (instructions, input) => {
    assert.match(instructions, /titre : Assurance titre immobilière/)
    assert.equal(JSON.parse(input).question, "On acquiert un bien avec une servitude contestée")
    return "titre"
  })
  assert.equal(reply.source, "ia")
  assert.deepEqual(reply.links, ["titre"])
  assert.match(reply.reply, /aucun tarif instantané/)
})

test("L’absence de réponse, une valeur inconnue ou un lien du modèle utilisent le guide", async () => {
  for (const output of [null, "inconnu", "constructor", "https://example.test", "titre\ntexte ajouté"]) {
    const result = await answerAssistant("Une question hors sujet", null, async () => output)
    assert.equal(result.source, "guide")
    assert.deepEqual(result.links, ["faq"])
  }
  assert.equal(isAssistantLink("constructor"), false)
  assert.equal(isAssistantLink("https://example.test"), false)
})

test("Le contexte de navigation ne confond pas deux pages de devis", () => {
  assert.equal(assistantProductForPath("/devis/resume/exemple"), "decennale")
  assert.equal(assistantProductForPath("/dommage-ouvrage/auto-construction"), "do")
  assert.equal(assistantProductForPath("/devis-rc-fabriquant"), null)
  assert.equal(assistantProductForPath("/espace-client"), null)
})
