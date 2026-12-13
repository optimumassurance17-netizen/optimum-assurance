import "next/dist/server/node-environment-baseline"
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import Module, { createRequire } from "node:module"
import { setImmediate } from "node:timers/promises"
import { after, before, test } from "node:test"
import type { MollieClient, Payment } from "@mollie/api-client"
import { encode } from "next-auth/jwt"
import { NextRequest } from "next/server"
import { workAsyncStorage } from "next/dist/server/app-render/work-async-storage.external"
import { workUnitAsyncStorage } from "next/dist/server/app-render/work-unit-async-storage.external"
import { createRequestStoreForAPI } from "next/dist/server/async-storage/request-store"
import { createWorkStore } from "next/dist/server/async-storage/work-store"
import { getImplicitTags } from "next/dist/server/lib/implicit-tags"
import { addCalendarDays, parisCalendarDay } from "../lib/echeance-reminder"
import { MANUAL_PAYMENT_TYPE, manualPaymentExpiry, manualPaymentExpiryDay } from "../lib/manual-payment-input"
import type { manualPaymentHistoryRow } from "../lib/manual-payment"
import { testDatabaseUrl } from "./test-environment.mjs"

// Après migration de la base dédiée : DATABASE_URL=postgresql://…/optimum_test_manual npx tsx scripts/verify-manual-payment-db.ts
testDatabaseUrl(process.env.DATABASE_URL)

const suffix = randomUUID().replaceAll("-", "")
const userId = `manual-${suffix}`
const otherId = `other-${suffix}`
const contractId = `contract-${suffix}`
const userEmail = `${userId}@example.test`
const otherEmail = `${otherId}@example.test`
const adminEmail = `admin-${suffix}@example.test`
const recipient = "initial@example.test"
const reminder = "comptabilite@example.test"
const origin = "http://localhost:3000"
const publicOrigin = "https://assurance.example.test"
const authSecret = `local-test-${suffix}`
const mollieKey = "test_manual_fixture"
const resendKey = "re_manual_fixture"
const date = new Date("2026-01-02T03:04:05.000Z")
const paidAt = "2026-01-03T11:22:33.456Z"
const env = {
  NEXTAUTH_URL: origin, NEXTAUTH_SECRET: authSecret, ADMIN_EMAILS: adminEmail,
  MOLLIE_API_KEY: mollieKey, MOLLIE_PUBLIC_BASE_URL: publicOrigin, RESEND_API_KEY: resendKey,
  CRON_SECRET: `cron-${suffix}`,
}
for (const [key, value] of Object.entries(env)) {
  const previous = process.env[key]
  process.env[key] = value
  after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous })
}

type LinkInput = Parameters<MollieClient["paymentLinks"]["create"]>[0]
type Child = Pick<Payment, "id" | "amount" | "status" | "method" | "createdAt" | "paidAt">
type RemoteLink = LinkInput & { id: string; url: string; archived: boolean; paidAt?: string; children: Child[] }
const links = new Map<string, RemoteLink>()
const linkKeys = new Map<string, RemoteLink>()
const creations: LinkInput[] = []
const methodQueries: unknown[] = []
const mails: { key: string | null; to: string; subject: string; html: string; text: string }[] = []
let enabled = ["creditcard", "paybybank", "banktransfer"]
let loseCreateResponse = false
let rejectCreate = false
let ignoreCreate = false
let loseArchiveConfirmation = false
let failReadId: string | undefined
let failReadAfterCreate = false
let failEmail = false
let reads = 0

function remote(id: string) {
  const link = links.get(id)
  assert.ok(link, `Lien Mollie inconnu : ${id}`)
  return link
}

function linkResponse(link: RemoteLink) {
  return {
    ...link, getPaymentUrl: () => link.url,
    async *getPayments() { yield* link.children },
  }
}

const mollie = {
  methods: {
    async list(query: unknown) {
      methodQueries.push(query)
      return enabled.map((id) => ({ id }))
    },
  },
  paymentLinks: {
    async create(input: LinkInput) {
      creations.push(input)
      assert.ok(input.idempotencyKey)
      if (rejectCreate) throw new sdk.MollieApiError("Refus explicite simulé", { statusCode: 422 })
      if (ignoreCreate) throw new Error("Échec réseau sans création distante")
      const prior = linkKeys.get(input.idempotencyKey)
      if (prior) return linkResponse(prior)
      const id = `pl_${suffix}${links.size}`
      const link = { ...input, id, url: `https://checkout.example.test/${id}`, archived: false, children: [] }
      links.set(id, link)
      linkKeys.set(input.idempotencyKey, link)
      if (failReadAfterCreate) failReadId = id
      if (loseCreateResponse) {
        loseCreateResponse = false
        throw new Error("Confirmation Mollie simulée perdue après création")
      }
      return linkResponse(link)
    },
    async *iterate() {
      for (const link of links.values()) yield linkResponse(link)
    },
    async get(id: string) {
      reads++
      await setImmediate()
      if (id === failReadId) {
        failReadId = undefined
        throw new Error("Relecture Mollie indisponible")
      }
      return linkResponse(remote(id))
    },
    async update(id: string, patch: { archived: boolean }) {
      assert.deepEqual(patch, { archived: true })
      remote(id).archived = true
      if (loseArchiveConfirmation) failReadId = id
      return linkResponse(remote(id))
    },
  },
}

const requireForTest = createRequire(import.meta.url)
// Le marqueur Next est neutralisé hors bundler ; le client Prisma et les routes restent réels.
requireForTest("./allow-server-only-in-tests.cjs")
const sdkPath = requireForTest.resolve("@mollie/api-client")
const sdk = requireForTest(sdkPath) as typeof import("@mollie/api-client")
const originalSdk = requireForTest.cache[sdkPath]
const mockedSdk = new Module(sdkPath)
mockedSdk.loaded = true
mockedSdk.exports = {
  ...sdk, createMollieClient: ({ apiKey }: { apiKey: string }) => {
    assert.equal(apiKey, mollieKey)
    return mollie
  },
}
requireForTest.cache[sdkPath] = mockedSdk
const originalFetch = globalThis.fetch
globalThis.fetch = async (input, init) => {
  assert.equal(input, "https://api.resend.com/emails", "Aucune autre requête réseau n'est autorisée.")
  assert.equal(init?.method, "POST")
  const headers = new Headers(init.headers)
  assert.equal(headers.get("authorization"), `Bearer ${resendKey}`)
  assert.equal(typeof init.body, "string")
  mails.push({ ...JSON.parse(String(init.body)), key: headers.get("idempotency-key") })
  return failEmail ? Response.json({ message: "Erreur simulée" }, { status: 503 }) : Response.json({ id: `email-${mails.length}` })
}
after(() => {
  globalThis.fetch = originalFetch
  requireForTest.cache[sdkPath] = originalSdk
})

const { prisma } = requireForTest("../lib/prisma.ts") as typeof import("../lib/prisma")
const gestion = requireForTest("../app/api/gestion/clients/[id]/demandes-paiement/route.ts") as
  typeof import("../app/api/gestion/clients/[id]/demandes-paiement/route")
const webhook = requireForTest("../app/api/mollie/demandes-paiement/[key]/route.ts") as
  typeof import("../app/api/mollie/demandes-paiement/[key]/route")
const ledger = requireForTest("../app/api/gestion/clients/[id]/ecritures/route.ts") as
  typeof import("../app/api/gestion/clients/[id]/ecritures/route")
const reconciliation = requireForTest("../app/api/cron/rapprochement-demandes-paiement/route.ts") as
  typeof import("../app/api/cron/rapprochement-demandes-paiement/route")

let adminCookie: string
let clientCookie: string
async function sessionCookie(id: string, email: string) {
  const token = await encode({ secret: authSecret, token: { id, email } })
  return `next-auth.session-token=${token}`
}

// Même contexte cookies/en-têtes que l'App Router, sans serveur ni mock d'authentification.
async function gestionRequest(id: string, body?: object, query = "", cookie = adminCookie, exportLedger = false) {
  const resource = exportLedger ? "ecritures" : "demandes-paiement"
  const page = `/api/gestion/clients/[id]/${resource}/route`
  const request = new NextRequest(`${origin}/api/gestion/clients/${id}/${resource}${query}`, {
    method: body ? "POST" : "GET",
    headers: { cookie, ...(body ? { "content-type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  const requestStore = createRequestStoreForAPI(
    request, request.nextUrl, await getImplicitTags(page, request.nextUrl.pathname, null), undefined, undefined, undefined,
  )
  const workStore = createWorkStore({
    page, buildId: "test", deploymentId: "", previouslyRevalidatedTags: [],
    renderOpts: {
      cacheLifeProfiles: { default: { stale: 0, revalidate: 1, expire: 2 } },
      staticPageGenerationTimeout: 30, cacheComponents: false, validationLevel: "warning",
      experimental: { authInterrupts: false, useCacheTimeout: 30, durableUseCacheEntries: false },
      waitUntil: undefined, onClose: () => {}, onAfterTaskError: undefined,
    },
  })
  const params = Promise.resolve({ id })
  return workAsyncStorage.run(workStore, () => workUnitAsyncStorage.run(requestStore,
    () => exportLedger ? ledger.GET(request, { params }) : body ? gestion.POST(request, { params }) : gestion.GET(request, { params })))
}

function notify(key: string, id = "tr_ignored") {
  return webhook.POST(new Request(`${publicOrigin}/api/mollie/demandes-paiement/${key}`, {
    method: "POST", body: new URLSearchParams({ id, status: "paid" }),
  }), { params: Promise.resolve({ key }) })
}

async function expectStatus(response: Response, status: number) {
  const text = await response.text()
  assert.equal(response.status, status, text)
  return text
}

async function okJson<T>(response: Response): Promise<T> {
  return JSON.parse(await expectStatus(response, 200)) as T
}

const expiry = addCalendarDays(parisCalendarDay(new Date()), 5)
const createInput = (overrides = {}) => ({
  action: "create", submissionKey: randomUUID(), amount: "123,47", reason: "Régularisation <hors contrat>",
  email: recipient, methods: ["creditcard", "paybybank"], expiresOn: expiry, ...overrides,
})
const action = (name: string, requestId: string, extra = {}) => ({ action: name, requestId, ...extra })
type Creation = { id: string; checkoutUrl: string; emailSent: boolean }
type History = {
  rows: (Omit<ReturnType<typeof manualPaymentHistoryRow>, "paidAt"> & { paidAt: string | null })[]
}

async function history(id = userId) {
  const response = await gestionRequest(id)
  assert.equal(response.headers.get("cache-control"), "private, no-store")
  return (await okJson<History>(response)).rows
}

async function create(body = createInput()) {
  const result = await okJson<Creation>(await gestionRequest(userId, body))
  const row = await prisma.manualPaymentRequest.findUniqueOrThrow({ where: { id: result.id } })
  assert.ok(row.mollieLinkId)
  return { result, row, link: remote(row.mollieLinkId) }
}

function child(link: RemoteLink, status: Child["status"], amount = link.amount!): Child {
  return {
    id: `tr_${link.id.slice(3)}`, status, method: sdk.PaymentMethod.paybybank, amount,
    createdAt: date.toISOString(), ...(status === "paid" ? { paidAt } : {}),
  }
}

async function audit(requestId: string) {
  const rows = await prisma.adminActivityLog.findMany({ where: { adminEmail, targetType: "user", targetId: userId } })
  return rows.flatMap(({ action, details }) => {
    const data = JSON.parse(details ?? "{}")
    return data.requestId === requestId ? [{ action, ...data }] : []
  }) as { action: string; status?: string; email?: string; sent?: boolean; replacesId?: string; processing?: boolean }[]
}

async function snapshot() {
  const where = { userId }
  return Promise.all([
    prisma.user.findUniqueOrThrow({ where: { id: userId } }),
    prisma.insuranceContract.findMany({ where, orderBy: { id: "asc" }, include: { lifecyclePayments: true, storedDocuments: true, actionLogs: true } }),
    prisma.document.findMany({ where, orderBy: { id: "asc" } }),
    prisma.sepaSubscription.findUnique({ where }),
    prisma.payment.findUniqueOrThrow({ where: { molliePaymentId: `tr_original${suffix}` } }),
  ])
}

let beforePayment: Awaited<ReturnType<typeof snapshot>>
before(async () => {
  adminCookie = await sessionCookie(`admin-${suffix}`, adminEmail)
  clientCookie = await sessionCookie(otherId, otherEmail)
  await prisma.$transaction([
    prisma.user.createMany({ data: [
      { id: userId, email: userEmail, passwordHash: "fixture", raisonSociale: "Entreprise fictive" },
      { id: otherId, email: otherEmail, passwordHash: "fixture" },
    ] }),
    prisma.insuranceContract.create({ data: {
      id: contractId, userId, contractNumber: `CTR-${suffix}`, clientName: "Entreprise fictive", address: "Adresse fictive",
      productType: "decennale", premium: 1200, status: "active", paidAt: date, validFrom: date,
      lifecyclePayments: { create: { molliePaymentId: `tr_contract${suffix}`, amount: 300, status: "paid", paidAt: date } },
    } }),
    prisma.document.create({ data: {
      userId, type: "attestation", numero: `ATT-${suffix}`, data: JSON.stringify({ contractId, primeAnnuelle: 1200 }),
    } }),
    prisma.sepaSubscription.create({ data: {
      userId, mollieCustomerId: `cst_${suffix}`, mollieMandateId: `mdt_${suffix}`, primeAnnuelle: 1200,
    } }),
    prisma.payment.create({ data: {
      userId, molliePaymentId: `tr_original${suffix}`, amount: 300, status: "paid", paidAt: date,
    } }),
  ])
  beforePayment = await snapshot()
})

after(async () => {
  try {
    await prisma.$transaction([
      prisma.adminActivityLog.deleteMany({ where: { adminEmail } }),
      prisma.insuranceContract.deleteMany({ where: { id: contractId } }),
      prisma.user.deleteMany({ where: { id: { in: [userId, otherId] } } }),
    ])
  } finally {
    await prisma.$disconnect()
  }
})

test("montant libre, moyens actifs, envoi initial et relance idempotents, scope Gestion", async () => {
  const input = createInput()
  const methods = () => gestionRequest(userId, undefined, "?methods=1")
  await expectStatus(await gestionRequest(userId, input, "", clientCookie), 403)
  await expectStatus(await gestionRequest(userId, undefined, "", ""), 403)
  enabled = ["creditcard", "banktransfer"]
  try {
    assert.deepEqual(await okJson(await methods()), { methods: ["creditcard"] })
    await expectStatus(await gestionRequest(userId, input), 422)
    assert.deepEqual(methodQueries.at(-1), { amount: { currency: "EUR", value: "123.47" } })
    assert.equal(await prisma.manualPaymentRequest.count({ where: { userId } }), 0)
    assert.equal(creations.length, 0)
    assert.equal(mails.length, 0)
  } finally {
    enabled = ["creditcard", "paybybank", "banktransfer"]
  }
  assert.deepEqual(await okJson(await methods()), { methods: ["creditcard", "paybybank"] })

  const [first, concurrent] = await Promise.all([gestionRequest(userId, input), gestionRequest(userId, input)])
  const responses = [first, concurrent]
  assert.ok(responses.some((response) => response.ok))
  const { row, result } = await create(input)
  for (const response of responses) {
    if (response.ok) assert.equal((await okJson<Creation>(response)).id, row.id)
    else await expectStatus(response, 409) // La réservation peut être en cours de préparation sur l'autre requête.
  }
  assert.equal(result.emailSent, true)
  assert.equal(row.amountCents, 12347)
  assert.equal(row.expiresAt.toISOString(), manualPaymentExpiry(expiry)?.toISOString())
  assert.equal(creations.length, 1)
  assert.deepEqual(creations[0], {
    description: `OA-REGLEMENT/${row.id}`, amount: { currency: "EUR", value: "123.47" },
    allowedMethods: ["creditcard", "paybybank"], expiresAt: row.expiresAt.toISOString(), reusable: false,
    webhookUrl: `${publicOrigin}/api/mollie/demandes-paiement/${row.webhookKey}`, idempotencyKey: `oa-manual-link-${row.id}`,
  })
  assert.equal(await prisma.manualPaymentRequest.count({ where: { userId } }), 1)
  assert.equal(mails.length, 1)
  assert.equal(mails[0].to, recipient)
  assert.equal(mails[0].key, `oa-manual-${row.id}-initial`)
  assert.match(mails[0].subject, /Demande de règlement/)
  assert.match(mails[0].html, /Régularisation &lt;hors contrat&gt;/)
  assert.ok(mails[0].text.includes(result.checkoutUrl))
  assert.ok(!mails[0].text.includes(row.webhookKey))
  await expectStatus(await gestionRequest(userId, { ...input, amount: "123.48" }), 409)

  const key = randomUUID()
  const resend = action("resend", row.id, { submissionKey: key, email: reminder })
  await expectStatus(await gestionRequest(otherId, resend), 404)
  await expectStatus(await gestionRequest(otherId, action("verify", row.id)), 404)
  await expectStatus(await gestionRequest(otherId, createInput({ replacesId: row.id })), 404)
  assert.deepEqual(await history(otherId), [])
  const results = await Promise.all([gestionRequest(userId, resend), gestionRequest(userId, resend)])
  for (const response of results) assert.deepEqual(await okJson(response), { emailSent: true, status: "pending" })
  await expectStatus(await gestionRequest(userId, { ...resend, email: otherEmail }), 409)
  assert.deepEqual((await create(input)).result, result)
  assert.equal(mails.length, 2)
  assert.equal(mails[1].to, reminder)
  assert.equal(mails[1].key, `oa-manual-${row.id}-${key}`)
  const current = (await history()).find((item) => item.id === row.id)
  assert.ok(current)
  assert.equal(current.email, reminder)
  assert.equal(current.expiresOn, expiry)
  assert.ok(!JSON.stringify(current).includes(row.webhookKey))
  assert.deepEqual(current.emails.map(({ kind, email, status }) => `${kind}:${email}:${status}`).sort(),
    [`initial:${recipient}:sent`, `reminder:${reminder}:sent`])
  assert.ok(current.emails.every(({ sentAt }) => sentAt))
  const entries = await audit(row.id)
  assert.deepEqual(entries.map(({ action }) => action).sort(),
    ["manual_payment_created", "manual_payment_email", "manual_payment_link_attempt", "manual_payment_link_created", "manual_payment_reminder"])
  assert.ok(entries.some((entry) => entry.action === "manual_payment_email" && entry.email === recipient && entry.sent))
  assert.ok(entries.some((entry) => entry.action === "manual_payment_reminder" && entry.email === reminder && entry.sent))
  assert.equal(await prisma.payment.count({ where: { userId } }), 1)
})

test("un lien non payé ou une preuve incohérente ne pointe rien ; webhook et verify concurrents pointent une seule fois", async () => {
  const { row, result, link } = await create()
  const existing = await prisma.payment.count({ where: { userId } })
  const beforeRead = reads
  await expectStatus(await notify("bad"), 404)
  await expectStatus(await notify("z".repeat(43)), 404)
  assert.equal(reads, beforeRead)

  // Simulation d'une arrivée au checkout : le lien existe, sans transaction Mollie.
  assert.deepEqual(await okJson(await gestionRequest(userId, action("copy", row.id))),
    { checkoutUrl: result.checkoutUrl, status: "pending" })
  await expectStatus(await notify(row.webhookKey), 200)
  link.children = [child(link, sdk.PaymentStatus.open)]
  await expectStatus(await notify(row.webhookKey, link.children[0].id), 200)
  assert.equal(await prisma.payment.count({ where: { userId } }), existing)

  // La date de clôture du lien n'est pas la date d'encaissement de la transaction.
  link.paidAt = "2026-01-03T11:25:00.000Z"
  for (const amount of [{ currency: "EUR", value: "123.46" }, { currency: "USD", value: "123.47" }]) {
    link.children = [child(link, sdk.PaymentStatus.paid, amount)]
    await expectStatus(await gestionRequest(userId, action("verify", row.id)), 503)
    await expectStatus(await notify(row.webhookKey, link.children[0].id), 503)
    assert.equal(await prisma.payment.count({ where: { userId } }), existing)
    assert.equal((await prisma.manualPaymentRequest.findUniqueOrThrow({ where: { id: row.id } })).paidAt, null)
  }

  const payment = child(link, sdk.PaymentStatus.paid)
  link.children = [payment]
  const [verification, ...notifications] = await Promise.all([
    gestionRequest(userId, action("verify", row.id)),
    notify(row.webhookKey, payment.id), notify(row.webhookKey, payment.id),
  ])
  assert.deepEqual(await okJson(verification), { status: "paid", processing: false })
  for (const response of notifications) await expectStatus(response, 200)
  await expectStatus(await notify(row.webhookKey, payment.id), 200)
  const recorded = await prisma.payment.findMany({ where: { userId, molliePaymentId: payment.id } })
  assert.equal(recorded.length, 1)
  assert.equal(await prisma.payment.count({ where: { userId } }), existing + 1)
  assert.equal(recorded[0].status, "paid")
  assert.equal(recorded[0].amount, 123.47)
  assert.equal(recorded[0].paidAt?.toISOString(), paidAt)
  const metadata = JSON.parse(recorded[0].metadata ?? "{}")
  assert.equal(metadata.type, MANUAL_PAYMENT_TYPE)
  const csv = await expectStatus(await gestionRequest(userId, undefined, "", adminCookie, true), 200)
  const exported = csv.split("\r\n").filter((line) => line.includes(`"${payment.id}"`))
  assert.equal(exported.length, 1)
  assert.match(exported[0], /^"Demande manuelle";/)
  assert.ok(exported[0].includes(`"${paidAt}"`))
  assert.equal(metadata.requestId, row.id)
  assert.equal(metadata.paymentLinkId, link.id)
  assert.equal(metadata.method, "paybybank")
  const current = (await history()).find((item) => item.id === row.id)
  assert.ok(current)
  assert.equal(current.status, "paid")
  assert.equal(current.paidAt, paidAt)
  assert.equal(current.molliePaymentId, payment.id)
  assert.equal(current.canShare || current.canCancel || current.canReplace, false)
  assert.ok((await audit(row.id)).some((entry) => entry.action === "manual_payment_verify" && entry.status === "paid"))
  assert.deepEqual(await snapshot(), beforePayment, "Aucun effet sur le client, le contrat, le SEPA, l'attestation ou son règlement d'origine.")
})

test("Pay by Bank en cours bloque l'annulation, le remplacement et le pointage jusqu'à son issue", async () => {
  const { row, link, result } = await create()
  const payments = await prisma.payment.count({ where: { userId } })
  const sent = mails.length
  const created = creations.length
  const replacement = createInput({ replacesId: row.id, amount: "45.67" })
  const pending = child(link, sdk.PaymentStatus.pending)
  link.children = [pending]
  await expectStatus(await notify(row.webhookKey, pending.id), 200)
  await expectStatus(await gestionRequest(userId, action("cancel", row.id)), 409)
  await expectStatus(await gestionRequest(userId, replacement), 409)
  const processing = await prisma.manualPaymentRequest.findUniqueOrThrow({ where: { id: row.id } })
  assert.equal(processing.status, "pending")
  assert.equal(processing.processing, true)
  assert.equal(processing.molliePaymentId, pending.id)
  assert.equal(await prisma.manualPaymentRequest.count({ where: { replacesId: row.id } }), 0)
  assert.equal(creations.length, created)
  assert.equal(mails.length, sent)
  assert.equal(await prisma.payment.count({ where: { userId } }), payments)

  link.children = [{ ...pending, status: sdk.PaymentStatus.failed }]
  assert.deepEqual(await okJson(await gestionRequest(userId, action("cancel", row.id))),
    { status: "canceled", processing: false })
  const canceled = await prisma.manualPaymentRequest.findUniqueOrThrow({ where: { id: row.id } })
  assert.ok(canceled.archivedAt)
  assert.equal(link.archived, true)
  await expectStatus(await gestionRequest(userId, action("copy", row.id)), 409)
  await expectStatus(await gestionRequest(userId, action("resend", row.id, { submissionKey: randomUUID() })), 409)
  const next = await create(replacement)
  assert.notEqual(next.result.checkoutUrl, result.checkoutUrl)
  assert.equal(next.row.replacesId, row.id)
  assert.equal(next.row.amountCents, 4567)
  assert.deepEqual((await create(replacement)).result, next.result)
  await expectStatus(await gestionRequest(userId, { ...replacement, submissionKey: randomUUID() }), 409)
  assert.equal(creations.length, created + 1)
  assert.equal(mails.length, sent + 1)
  await expectStatus(await notify(row.webhookKey, pending.id), 200)
  assert.equal(await prisma.payment.count({ where: { userId } }), payments)
  assert.ok((await audit(row.id)).some((entry) => entry.action === "manual_payment_cancel" && entry.status === "canceled"))
  assert.ok((await audit(row.id)).some((entry) => entry.action === "manual_payment_replacement_check" && entry.processing))
  assert.ok((await audit(next.row.id)).some((entry) => entry.action === "manual_payment_replaced" && entry.replacesId === row.id))
})

test("le remplacement direct archive le lien encore ouvert et le rend non partageable", async () => {
  const old = await create()
  assert.equal(old.link.archived, false)
  const next = await create(createInput({ replacesId: old.row.id }))
  assert.equal(old.link.archived, true)
  assert.equal(next.link.archived, false)
  assert.equal(next.result.emailSent, true)
  assert.notEqual(next.result.checkoutUrl, old.result.checkoutUrl)
  const oldHistory = (await history()).find(({ id }) => id === old.row.id)
  assert.equal(oldHistory?.status, "canceled")
  assert.equal(oldHistory?.canReplace, false)
  await expectStatus(await gestionRequest(userId, action("copy", old.row.id)), 409)
})

test("un remplacement réservé récupère après la perte de confirmation de fermeture puis de création", async () => {
  const old = await create()
  const input = createInput({ replacesId: old.row.id })
  const sent = mails.length
  const initialCreates = creations.length
  loseArchiveConfirmation = true
  const failed = await gestionRequest(userId, input).finally(() => { loseArchiveConfirmation = false })
  const { requestId } = JSON.parse(await expectStatus(failed, 503))
  const reserved = await prisma.manualPaymentRequest.findUniqueOrThrow({
    where: { userId_submissionKey: { userId, submissionKey: input.submissionKey } },
  })
  assert.equal(requestId, reserved.id)
  assert.equal(old.link.archived, true)
  assert.equal(creations.length, initialCreates)
  const before = (await history()).find(({ id }) => id === reserved.id)
  assert.equal(before?.preparation, "reserved")
  assert.equal(before?.canResume, true)
  assert.equal(before?.replacesId, old.row.id)
  assert.ok(!JSON.stringify(before).includes(reserved.submissionKey))
  assert.ok(!JSON.stringify(before).includes(reserved.webhookKey))
  const oldHistory = (await history()).find(({ id }) => id === old.row.id)
  assert.equal(oldHistory?.canShare || oldHistory?.canReplace, false)
  const resume = action("resume", reserved.id)
  await expectStatus(await gestionRequest(otherId, resume), 404)
  await expectStatus(await gestionRequest(userId, resume, "", clientCookie), 403)
  for (const denied of [action("cancel", reserved.id), action("copy", reserved.id), action("verify", reserved.id),
    action("resend", reserved.id, { submissionKey: randomUUID() }), createInput({ replacesId: reserved.id })]) {
    await expectStatus(await gestionRequest(userId, denied), 409)
  }
  await expectStatus(await gestionRequest(userId, { ...input, submissionKey: randomUUID() }), 409)

  loseCreateResponse = true
  await expectStatus(await gestionRequest(userId, resume), 503)
  assert.equal(reserved.checkoutUrl, null)
  assert.equal(mails.length, sent)
  assert.equal((await history()).find(({ id }) => id === reserved.id)?.preparation, "unconfirmed")

  // Mollie ne reconnaît plus la clé : rejouer le POST produirait un doublon.
  linkKeys.delete(`oa-manual-link-${reserved.id}`)
  await prisma.manualPaymentRequest.update({ where: { id: reserved.id }, data: { createdAt: new Date(Date.now() - 7_200_000) } })
  const remoteCount = links.size
  const ownLink = [...links.values()].find((link) => link.description === `OA-REGLEMENT/${reserved.id}`)
  assert.ok(ownLink)
  const duplicateId = `pl_duplicate${suffix}`
  links.set(duplicateId, { ...ownLink, id: duplicateId })
  try {
    await expectStatus(await gestionRequest(userId, resume), 503)
    assert.equal(mails.length, sent)
    assert.equal((await history()).find(({ id }) => id === reserved.id)?.preparation, "unconfirmed")
  } finally {
    links.delete(duplicateId)
  }
  const result = await okJson<Creation>(await gestionRequest(userId, resume))
  assert.equal(result.id, reserved.id)
  assert.equal(result.emailSent, true)
  assert.equal(links.size, remoteCount)
  assert.equal(creations.length, initialCreates + 1)
  assert.equal(creations.at(-1)?.idempotencyKey, `oa-manual-link-${reserved.id}`)
  assert.deepEqual((await create(input)).result, result)
  assert.equal(mails.length, sent + 1)
  assert.equal(mails.at(-1)?.to, recipient)
  assert.equal((await history()).find(({ id }) => id === old.row.id)?.status, "canceled")
  assert.ok((await audit(reserved.id)).some((entry) => entry.action === "manual_payment_link_recovered"))
})

test("l’absence de preuve distante ne réautorise jamais la création, même clé expirée", async () => {
  const input = createInput()
  ignoreCreate = true
  const failed = await gestionRequest(userId, input).finally(() => { ignoreCreate = false })
  const { requestId } = JSON.parse(await expectStatus(failed, 503))
  await prisma.manualPaymentRequest.update({ where: { id: requestId }, data: { createdAt: new Date(Date.now() - 7_200_000) } })
  const beforeCreates = creations.length
  const beforeMails = mails.length
  await expectStatus(await gestionRequest(userId, action("resume", requestId)), 409)
  await expectStatus(await gestionRequest(userId, input), 409)
  assert.equal(creations.length, beforeCreates)
  assert.equal(mails.length, beforeMails)
  const row = (await history()).find(({ id }) => id === requestId)
  assert.equal(row?.preparation, "unconfirmed")
  assert.equal(row?.canResume, true)
  assert.equal(row?.canCancel || row?.canReplace || row?.canShare || row?.canResend || row?.canVerify, false)
})

test("retrouver une ancienne réservation annulée n’ouvre pas son lien et n’envoie pas d’e-mail", async () => {
  loseCreateResponse = true
  const failed = await gestionRequest(userId, createInput())
  const { requestId } = JSON.parse(await expectStatus(failed, 503))
  const link = [...links.values()].find((candidate) => candidate.description === `OA-REGLEMENT/${requestId}`)
  assert.ok(link)
  const beforeMails = mails.length
  // Simule une annulation locale historique effectuée sans connaître le lien distant.
  await prisma.manualPaymentRequest.update({ where: { id: requestId }, data: { archivedAt: new Date(), status: "canceled" } })
  const result = await okJson<Creation & { status: string }>(await gestionRequest(userId, action("resume", requestId)))
  assert.deepEqual(result, { id: requestId, status: "canceled", emailSent: false })
  assert.equal(link.archived, true)
  assert.equal(mails.length, beforeMails)
})

test("après un refus Mollie explicite le remplacement reprend sur la même réservation et la même clé", async () => {
  const old = await create()
  const input = createInput({ replacesId: old.row.id })
  rejectCreate = true
  const failed = await gestionRequest(userId, input).finally(() => { rejectCreate = false })
  const { requestId } = JSON.parse(await expectStatus(failed, 409))
  assert.equal(old.link.archived, true)
  assert.equal((await history()).find(({ id }) => id === requestId)?.preparation, "reserved")
  const result = await okJson<Creation>(await gestionRequest(userId, action("resume", requestId)))
  assert.equal(result.id, requestId)
  assert.equal(result.emailSent, true)
  assert.deepEqual(creations.slice(-2).map(({ idempotencyKey }) => idempotencyKey),
    [`oa-manual-link-${requestId}`, `oa-manual-link-${requestId}`])
})

test("un lien déjà enregistré reprend seulement l’envoi initial, puis une relance explicite", async () => {
  failReadAfterCreate = true
  const failed = await gestionRequest(userId, createInput()).finally(() => { failReadAfterCreate = false })
  const { requestId } = JSON.parse(await expectStatus(failed, 503))
  const entry = (await history()).find(({ id }) => id === requestId)
  assert.equal(entry?.preparation, "email")
  assert.equal(entry?.canResume, true)
  assert.equal(entry?.canResend, false)
  const beforeCreates = creations.length
  const beforeMails = mails.length
  const resend = action("resend", requestId, { email: reminder, submissionKey: randomUUID() })
  await expectStatus(await gestionRequest(userId, resend), 409)
  failEmail = true
  const resumed = await gestionRequest(userId, action("resume", requestId)).finally(() => { failEmail = false })
  assert.equal((await okJson<Creation>(resumed)).emailSent, false)
  assert.equal((await okJson<Creation>(await gestionRequest(userId, action("resume", requestId)))).emailSent, false)
  assert.equal((await okJson<Creation>(await gestionRequest(userId, resend))).emailSent, true)
  assert.equal(creations.length, beforeCreates)
  assert.deepEqual(mails.slice(beforeMails).map(({ to }) => to), [recipient, reminder])
})

test("expiration inclusive à minuit à Paris, y compris les changements d'heure", async () => {
  for (const [day, expected] of [["2026-03-29", "2026-03-29T22:00:00.000Z"], ["2026-10-25", "2026-10-25T23:00:00.000Z"]]) {
    const end = manualPaymentExpiry(day)
    assert.ok(end)
    assert.equal(end.toISOString(), expected)
    assert.equal(manualPaymentExpiryDay(end), day)
  }
  assert.equal(manualPaymentExpiry("2026-02-30"), null)
  await expectStatus(await gestionRequest(userId, createInput({ expiresOn: "2020-01-01" })), 400)
  const { row, link } = await create()
  const sent = mails.length
  const past = addCalendarDays(parisCalendarDay(new Date()), -2)
  const expiresAt = manualPaymentExpiry(past)!
  link.expiresAt = expiresAt.toISOString()
  await prisma.manualPaymentRequest.update({ where: { id: row.id }, data: { expiresAt } })
  const expired = (await history()).find((item) => item.id === row.id)
  assert.equal(expired?.status, "expired")
  assert.equal(expired?.expiresOn, past)
  assert.equal(expired?.canShare, false)
  await expectStatus(await gestionRequest(userId, action("copy", row.id)), 409)
  await expectStatus(await gestionRequest(userId, action("resend", row.id, { submissionKey: randomUUID() })), 409)
  assert.equal(mails.length, sent)
  const replacement = await create(createInput({ replacesId: row.id }))
  assert.equal(replacement.row.replacesId, row.id)
  assert.equal((await history()).find((item) => item.id === row.id)?.status, "expired")
})

test("l’échec d’envoi initial conserve un lien copiable et une relance possible", async () => {
  failEmail = true
  const { row, result } = await create().finally(() => { failEmail = false })
  assert.equal(result.emailSent, false)
  assert.equal((await okJson<{ checkoutUrl: string }>(await gestionRequest(userId, action("copy", row.id)))).checkoutUrl, result.checkoutUrl)
  assert.deepEqual(await okJson(await gestionRequest(userId, action("resend", row.id, {
    submissionKey: randomUUID(),
  }))), { emailSent: true, status: "pending" })
  const latest = (await history()).find((item) => item.id === row.id)
  assert.deepEqual(latest?.emails.map(({ kind, status }) => `${kind}:${status}`).sort(), ["initial:failed", "reminder:sent"])
})

test("le cron protégé rattrape un webhook manquant et ne recrée ni lien, ni envoi, ni écriture", async () => {
  const now = new Date()
  await prisma.manualPaymentRequest.updateMany({
    where: { userId }, data: { lastMollieReconciliationAt: now },
  })
  const { row, link } = await create()
  const paidWithoutWebhook = child(link, sdk.PaymentStatus.paid)
  link.children.push(paidWithoutWebhook)
  link.paidAt = paidAt
  const unavailable = await create()
  const recentlyExpired = manualPaymentExpiry(addCalendarDays(parisCalendarDay(now), -1))!
  const longExpired = manualPaymentExpiry(addCalendarDays(parisCalendarDay(now), -60))!
  link.expiresAt = recentlyExpired.toISOString()
  await prisma.manualPaymentRequest.update({ where: { id: row.id }, data: { expiresAt: recentlyExpired } })
  const ended = await create()
  await prisma.manualPaymentRequest.update({ where: { id: ended.row.id }, data: { expiresAt: longExpired } })
  const makeRequest = (authorized = true) => new NextRequest(`${origin}/api/cron/rapprochement-demandes-paiement`, {
    headers: authorized ? { authorization: `Bearer ${env.CRON_SECRET}` } : {},
  })
  const before = { reads, emails: mails.length, links: creations.length }
  await expectStatus(await reconciliation.GET(makeRequest(false)), 401)
  assert.equal(reads, before.reads)
  failReadId = unavailable.link.id
  const reports = await Promise.all([reconciliation.GET(makeRequest()), reconciliation.GET(makeRequest())])
  assert.deepEqual(reports.map(({ status }) => status).sort(), [200, 503])
  const results = await Promise.all(reports.map((report) => report.json()))
  assert.equal(results.reduce((sum, result) => sum + result.checked, 0), 1)
  assert.equal(results.reduce((sum, result) => sum + result.paid, 0), 1)
  assert.equal(results.reduce((sum, result) => sum + result.errors, 0), 1)
  assert.equal((await history()).find(({ id }) => id === row.id)?.status, "paid")
  assert.equal(await prisma.payment.count({ where: { molliePaymentId: paidWithoutWebhook.id } }), 1)
  await expectStatus(await notify(row.webhookKey), 200)
  assert.equal(await prisma.payment.count({ where: { molliePaymentId: paidWithoutWebhook.id } }), 1)
  assert.deepEqual(await okJson(await reconciliation.GET(makeRequest())), { scanned: 0, checked: 0, paid: 0, errors: 0 })
  assert.equal(mails.length, before.emails)
  assert.equal(creations.length, before.links)
  const checkedAt = await prisma.manualPaymentRequest.findUniqueOrThrow({ where: { id: unavailable.row.id } })
  assert.ok(checkedAt.lastMollieReconciliationAt)
  await prisma.manualPaymentRequest.update({
    where: { id: unavailable.row.id }, data: { lastMollieReconciliationAt: new Date(+now - 3_600_000) },
  })
  assert.deepEqual(await okJson(await reconciliation.GET(makeRequest())), { scanned: 1, checked: 1, paid: 0, errors: 0 })
})
