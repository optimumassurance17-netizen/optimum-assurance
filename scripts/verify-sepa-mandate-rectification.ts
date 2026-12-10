import assert from "node:assert/strict"
import Module, { createRequire } from "node:module"
import { beforeEach, test } from "node:test"
import type { MollieClient } from "@mollie/api-client"
import { getIbanValidationMessage, normalizeIban } from "../lib/iban"

const requireForTest = createRequire(import.meta.url)
function mock(file: string, exports: object) {
  const resolved = requireForTest.resolve(file)
  const mod = new Module(resolved)
  mod.exports = exports
  mod.loaded = true
  requireForTest.cache[resolved] = mod
}

const originalIban = "FR1420041010050500013M02606"
const iban = "BE68539007547034"
const holder = "Entreprise Test"
const mollieId = "pl_Carte"
const row = { id: "payment-1", molliePaymentId: mollieId, amount: 160, metadata: "" }
const checkoutUrl = "https://checkout.example.test/"
const open = { kind: "card-open", checkoutUrl } as const
let responses: Array<typeof open | { kind: "paid" | "closed" | "blocked" }>
let calls: string[]
let updates: unknown[]
let retireFails: boolean

mock("../lib/gestion-card-link.ts", {
  readRemoteCardLink: async () => {
    calls.push("read")
    return responses.shift()
  },
  retireRemoteCardLink: async (_mollie: unknown, id: string) => {
    calls.push(`retire:${id}`)
    if (retireFails) throw new Error("Échec simulé")
  },
})
mock("../lib/client-echeance-service.ts", {})
mock("../lib/echeance-receipt.ts", {})
mock("../lib/prisma.ts", {
  prisma: {
    payment: {
      findMany: async () => [row],
      updateMany: async (args: object) => { updates.push(args); return { count: 1 } },
    },
  },
})
const { resolveOpenCardLink } =
  requireForTest("../lib/open-card-link.ts") as typeof import("../lib/open-card-link")

beforeEach(() => {
  row.metadata = JSON.stringify({ iban: originalIban, titulaireCompte: holder, checkoutUrl })
  responses = [open]
  calls = []
  updates = []
  retireFails = false
})

const resolve = (account: string) => resolveOpenCardLink({
  userId: "client-test", match: () => true, raisonSociale: holder, onPaid: "mark-only",
  mollie: {} as MollieClient, sepaMandate: { iban: account, holder },
})

test("IBAN de plusieurs pays SEPA, séparateurs de collage et validation de la clé", () => {
  for (const account of [
    originalIban, "be68\u00a05390-0754\u202f7034", "DE89370400440532013000", "ES9121000418450200051332",
    "IT60X0542811101000000123456", "LU280019400644750000", "NL91ABNA0417164300",
    "GB29NWBK60161331926819", "CH9300762011623852957", "GI75NWBK000000007099453",
    "AL47212110090000000235698741", "MD24AG000225100013104168", "ME25505000012345678951",
    "MK07250120000058984", "RS35260005601001611379",
  ]) {
    assert.equal(getIbanValidationMessage(account), null, account)
  }
  assert.equal(normalizeIban("de89\u200f3704\u20110044 0532 0130 00"), "DE89370400440532013000")
  assert.match(getIbanValidationMessage("DE89370400440532013001") ?? "", /Clé IBAN incorrecte/)
  assert.match(getIbanValidationMessage("BE68539007547034AA") ?? "", /16 caractères/)
  assert.match(getIbanValidationMessage("TR330006100519786457841326") ?? "", /ne fait pas partie de la zone SEPA/)
})

test("même mandat : le lien reste utilisable sans recréation", async () => {
  assert.deepEqual(await resolve(originalIban), { kind: "open", checkoutUrl, paymentId: mollieId })
  assert.deepEqual(calls, ["read"])
  assert.equal(updates.length, 0)
})

test("IBAN rectifié : le lien ancien est clôturé avant d'en autoriser un nouveau", async () => {
  responses.push({ kind: "closed" })
  assert.deepEqual(await resolve(iban), { kind: "cleared" })
  assert.deepEqual(calls, ["read", `retire:${mollieId}`, "read"])
  assert.deepEqual(updates, [{ where: { id: row.id, status: "pending" }, data: { status: "failed" } }])
})

test("pas de deuxième lien si l’ancien paiement aboutit, reste ouvert ou ne peut pas être fermé", async () => {
  responses.push({ kind: "paid" })
  assert.deepEqual(await resolve(iban), { kind: "paid" })
  responses = [open, open]
  assert.equal((await resolve(iban)).kind, "blocked")
  responses = [open]
  retireFails = true
  assert.equal((await resolve(iban)).kind, "blocked")
  assert.deepEqual(updates, [])
})
