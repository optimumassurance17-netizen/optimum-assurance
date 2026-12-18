import assert from "node:assert/strict"
import Module, { createRequire } from "node:module"
import { after, beforeEach, test } from "node:test"
import { NextRequest } from "next/server"

const requireForTest = createRequire(import.meta.url)
const viewer = { id: "clientFixture", email: "client@example.test" }
const date = "2026-01-02T03:04:05.000Z"
const eur = { currency: "EUR", value: "122.45" }
const pii = { iban: "IBAN-SYNTHETIQUE", email: viewer.email, attestationId: "attFixture", userId: viewer.id }
type Remote = {
  id: string
  status: string
  amount: { currency: string; value: string }
  metadata?: unknown
  description?: string
  paidAt?: string
}
type Link = {
  id: string
  amount: typeof eur
  paidAt?: string
  archived?: boolean
  expiresAt?: string
  children?: Remote[]
}
type Row = { userId: string; molliePaymentId: string; metadata: string | null; status?: string }
type Write = { userId?: string; molliePaymentId?: string; amount: number; status: string; paidAt?: Date | null }

const remote = new Map<string, Remote>()
const links = new Map<string, Link>()
const local = new Map<string, Row>()
const lifecycle = new Map<string, string>()
const calls: string[] = []
const writes: Write[] = []
const checkouts: { amount: number; metadata: Record<string, string> }[] = []
const contracts = new Map<string, { data: string }>()
let session: { user: typeof viewer } | null
let failProvider: boolean

function installModule(id: string, exports: object) {
  const resolved = requireForTest.resolve(id)
  const original = requireForTest.cache[resolved]
  const replacement = new Module(resolved)
  replacement.exports = exports
  replacement.loaded = true
  requireForTest.cache[resolved] = replacement
  after(() => {
    if (original) requireForTest.cache[resolved] = original
    else delete requireForTest.cache[resolved]
  })
}

installModule("next-auth", { getServerSession: async () => session })
installModule("../lib/auth.ts", { authOptions: {} })
installModule("@mollie/api-client", {
  PaymentMethod: { creditcard: "creditcard", banktransfer: "banktransfer", directdebit: "directdebit" },
  createMollieClient: () => ({
    payments: {
      get: async (id: string) => {
        calls.push(id)
        if (failProvider) throw new Error("Incident fournisseur simulé")
        if (!remote.has(id)) throw Object.assign(new Error("Absent"), { statusCode: 404 })
        return remote.get(id)
      },
    },
    paymentLinks: {
      get: async (id: string) => {
        calls.push(id)
        if (failProvider) throw new Error("Incident fournisseur simulé")
        const link = links.get(id)
        if (!link) throw Object.assign(new Error("Absent"), { statusCode: 404 })
        return { ...link, getPayments: () => ({ find: async (match: (child: Remote) => boolean) => link.children?.find(match) }) }
      },
    },
  }),
})
installModule("../lib/gestion-card-link.ts", {
  createStoredCardPayment: async (input: (typeof checkouts)[number]) => {
    checkouts.push(input)
    return { kind: "ready", paymentId: "pl_PremierReglement", checkoutUrl: "https://checkout.example.test/" }
  },
})
installModule("../lib/open-card-link.ts", {
  attestationCardMatch: () => { throw new Error("Non attendu dans ce test") },
  resolveOpenCardLink: async () => ({ kind: "none" }),
})
installModule("../lib/mollie-sepa.ts", {})
installModule("../lib/manual-activation-sepa.ts", { hasManualDecennaleOpening: async () => false })
installModule("../lib/client-dossier-excerpt.ts", {
  loadSignedContratPaymentData: async (userId: string, numero: string) =>
    userId === viewer.id ? contracts.get(numero) ?? null : null,
})
installModule("../lib/insurance-contract-service.ts", {})
installModule("../lib/client-echeance-service.ts", {})
installModule("../lib/prisma.ts", {
  prisma: {
    adminActivityLog: { createMany: async () => ({ count: 1 }) },
    $transaction: async (fn: (tx: object) => unknown) => fn({
      $executeRaw: async () => {},
      payment: { findMany: async () => [] },
    }),
    user: { findUnique: async () => ({ email: viewer.email, raisonSociale: "Client fictif" }) },
    document: {
      findFirst: async ({ where }: { where: { userId: string; type: string; status: string; numero: string } }) =>
        where.userId === viewer.id && where.type === "contrat" && where.status === "valide"
          ? contracts.get(where.numero) ?? null : null,
    },
    payment: {
      findUnique: async ({ where }: { where: { molliePaymentId: string } }) => local.get(where.molliePaymentId) ?? null,
      findMany: async ({ where }: { where: { userId: string; molliePaymentId?: { startsWith: string }; metadata?: { contains: string }; status?: string } }) =>
        [...local.values()].filter((row) =>
          row.userId === where.userId &&
          (!where.molliePaymentId || row.molliePaymentId.startsWith(where.molliePaymentId.startsWith)) &&
          (!where.metadata || row.metadata?.includes(where.metadata.contains)) &&
          (!where.status || row.status === where.status)),
      createMany: async ({ data }: { data: Write }) => {
        if (!data.molliePaymentId || !data.userId || local.has(data.molliePaymentId)) return { count: 0 }
        writes.push(data)
        local.set(data.molliePaymentId, { molliePaymentId: data.molliePaymentId, userId: data.userId, metadata: null, status: data.status })
        return { count: 1 }
      },
      updateMany: async ({ where, data }: { where: { molliePaymentId: string; userId?: string; status?: { not: string } }; data: Write }) => {
        const row = local.get(where.molliePaymentId)
        if (!row || (where.userId && row.userId !== where.userId) || (where.status && row.status === where.status.not)) return { count: 0 }
        writes.push(data)
        return { count: 1 }
      },
    },
    contractLifecyclePayment: {
      findUnique: async ({ where }: { where: { molliePaymentId: string } }) =>
        lifecycle.has(where.molliePaymentId) ? { contract: { userId: lifecycle.get(where.molliePaymentId) } } : null,
    },
  },
})

const { GET } = requireForTest("../app/api/mollie/payment-status/route.ts") as typeof import("../app/api/mollie/payment-status/route")
const { POST } = requireForTest("../app/api/payments/record/route.ts") as typeof import("../app/api/payments/record/route")
const { POST: createPayment } = requireForTest("../app/api/mollie/create-payment/route.ts") as typeof import("../app/api/mollie/create-payment/route")
const { POST: webhook } = requireForTest("../app/api/mollie/webhook/route.ts") as typeof import("../app/api/mollie/webhook/route")

function read(id: string) {
  return GET(new NextRequest(`http://localhost/api/mollie/payment-status?id=${encodeURIComponent(id)}`))
}

function record(id: string, extra = {}) {
  return POST(new NextRequest("http://localhost/api/payments/record", {
    method: "POST",
    body: JSON.stringify({ molliePaymentId: id, ...extra }),
  }))
}

const priorApiKey = process.env.MOLLIE_API_KEY
beforeEach(() => {
  process.env.MOLLIE_API_KEY = "test_simule"
  session = { user: viewer }
  failProvider = false
  remote.clear()
  links.clear()
  local.clear()
  lifecycle.clear()
  contracts.clear()
  calls.length = writes.length = checkouts.length = 0
})
after(() => {
  if (priorApiKey === undefined) delete process.env.MOLLIE_API_KEY
  else process.env.MOLLIE_API_KEY = priorApiKey
})

test("le premier règlement correspond à la périodicité et à la prime du contrat signé", async () => {
  const numero = "CTR-TRIMESTRIEL"
  const terms = { insuranceProduct: "decennale", periodicitePrelevement: "trimestriel", primeAnnuelle: 1200 }
  const create = (amount: number, accepteMandat = true, iban = "de89\u202f3704-0044 0532 0130 00") => createPayment(new NextRequest("http://localhost/api/mollie/create-payment", {
    method: "POST",
    body: JSON.stringify({
      amount, method: "creditcard", redirectUrl: "https://example.test/confirmation",
      metadata: {
        type: "decennale_premier_trimestre", contractNumero: numero, periodicite: "trimestriel",
        iban, titulaireCompte: "Client fictif", accepteMandat,
      },
    }),
  }))

  contracts.set(numero, { data: JSON.stringify(terms) })
  assert.equal((await create(360)).status, 409)
  contracts.set(numero, { data: JSON.stringify({
    ...terms, localSignatureAudit: { documentHash: "a".repeat(64), signedAt: date },
  }) })
  assert.equal((await create(160)).status, 409)
  assert.equal((await create(360, false)).status, 400)
  assert.equal((await create(360, true, "TR330006100519786457841326")).status, 400)
  assert.equal(checkouts.length, 0)

  assert.equal((await create(360)).status, 200)
  assert.equal(checkouts.length, 1)
  assert.equal(checkouts[0].amount, 360)
  assert.equal(checkouts[0].metadata.periodicite, "trimestriel")
  assert.equal(checkouts[0].metadata.contractNumero, numero)
  assert.equal(checkouts[0].metadata.iban, "DE89370400440532013000")
  assert.match(checkouts[0].metadata.mandatSepaDate, /^\d{4}-\d{2}-\d{2}$/)
})

test("le webhook demande le rejeu après une indisponibilité Mollie, sans traiter les sondes comme des paiements", async () => {
  const notify = (id: string) => webhook(new NextRequest("http://localhost/api/mollie/webhook", {
    method: "POST", body: new URLSearchParams({ id }),
  }))
  assert.equal((await notify("sonde")).status, 200)
  assert.deepEqual(calls, [])
  assert.equal((await notify("tr_Inconnue")).status, 200)

  const id = "tr_Incident"
  remote.set(id, { id, status: "pending", amount: eur, metadata: { type: "decennale_premier_trimestre" } })
  failProvider = true
  assert.equal((await notify(id)).status, 503)
  failProvider = false
  assert.deepEqual(await (await notify(id)).json(), { received: true })

  const linkId = "pl_EnCours"
  links.set(linkId, { id: linkId, amount: eur, paidAt: date, children: [] })
  assert.equal((await notify(linkId)).status, 503)
  links.set(linkId, { id: linkId, amount: eur, children: [] })
  assert.deepEqual(await (await notify(linkId)).json(), { received: true, acknowledged: "link_not_paid" })
})

test("le webhook ne rétrograde pas un paiement confirmé et ne traite pas de référence ou devise incohérente", async () => {
  const notify = (id: string) => webhook(new NextRequest("http://localhost/api/mollie/webhook", {
    method: "POST", body: new URLSearchParams({ id }),
  }))
  const id = "tr_OrdreInverse"
  local.set(id, { userId: viewer.id, molliePaymentId: id, status: "paid", metadata: null })
  remote.set(id, { id, status: "failed", amount: eur, metadata: { type: "decennale_premier_trimestre" } })
  assert.equal((await notify(id)).status, 200)
  assert.equal(writes.length, 0)
  local.set(id, { userId: viewer.id, molliePaymentId: id, status: "pending", metadata: null })
  assert.equal((await notify(id)).status, 200)
  assert.deepEqual(writes, [{ status: "failed" }])

  remote.set(id, { id: "tr_AutreReference", status: "paid", amount: eur })
  assert.equal((await notify(id)).status, 503)
  remote.set(id, { id, status: "paid", amount: { ...eur, currency: "USD" }, metadata: { type: "devis_do" } })
  assert.deepEqual(await (await notify(id)).json(), { received: true, acknowledged: "invalid_amount" })
  assert.equal(writes.length, 1)
})

test("les deux routes exigent une session et valident la référence avant Mollie", async () => {
  session = null
  const slug = "tr_Fixture"
  assert.equal((await read(slug)).status, 401)
  assert.equal((await record(slug)).status, 401)
  session = { user: viewer }
  assert.equal((await read("ancien-id")).status, 400)
  assert.equal((await record("ancien-id")).status, 400)
  assert.deepEqual(calls, [])
  assert.deepEqual(writes, [])
})

test("le retour DO vérifie l'identité fournisseur et ne publie qu'un type connu", async () => {
  const id = "tr_Devis"
  remote.set(id, { id, status: "pending", amount: eur, metadata: { ...pii, type: "devis_do" } })
  const result = await read(id)
  assert.equal(result.headers.get("cache-control"), "private, no-store")
  assert.deepEqual(await result.json(), { id, status: "pending", amount: 122.45, metadata: { type: "devis_do" } })
  remote.set(id, { id, status: "paid", amount: eur, metadata: { ...pii, type: "devis_do" } })
  assert.equal((await record(id)).status, 200)
  assert.deepEqual(writes, [], "le client ne prend pas de vitesse le webhook DO")
  remote.set(id, { id, status: "pending", amount: eur, metadata: { ...pii, type: pii.iban } })
  assert.deepEqual(await (await read(id)).json(), { id, status: "pending", amount: 122.45, metadata: {} })
})

test("le retour RC attribue un ancien virement par la ligne de cycle de vie, sans recours à l'email seul", async () => {
  const id = "tr_RCFabriquant"
  remote.set(id, { id, status: "paid", amount: eur, metadata: { email: viewer.email } })
  assert.equal((await read(id)).status, 404)
  lifecycle.set(id, viewer.id)
  assert.deepEqual(await (await read(id)).json(), {
    id, status: "paid", amount: 122.45, metadata: { type: "insurance_contract" },
  })
  assert.equal((await record(id)).status, 200)
  assert.deepEqual(writes, [])
  lifecycle.set(id, "autreClient")
  assert.equal((await read(id)).status, 404)
  assert.equal((await record(id)).status, 404)
})

test("une ancienne ligne directe nécessite une identité Mollie concordante", async () => {
  const id = "tr_Ancien"
  local.set(id, { molliePaymentId: id, userId: viewer.id, metadata: null, status: "paid" })
  remote.set(id, { id, status: "failed", amount: eur, metadata: { email: " CLIENT@example.test " } })
  assert.equal((await read(id)).status, 200)
  assert.equal((await record(id)).status, 409)
  remote.set(id, { id, status: "paid", amount: eur, metadata: { email: viewer.email, userId: "autreClient" } })
  assert.equal((await read(id)).status, 404)
  assert.equal((await record(id)).status, 404)
  assert.deepEqual(writes, [])
})

test("un lien de régularisation payé expose uniquement son enfant payé, même après déplacement par le webhook", async () => {
  const id = "pl_Regularisation"
  const child = "tr_Regularisation"
  const linkMeta = { ...pii, type: "regularisation", paymentLinkId: id, linkRef: "a1b2c3d4" }
  const childPayment = { id: child, status: "paid", amount: eur, description: "ref a1b2c3d4 — règlement" }
  const children = [{ ...childPayment, id: "tr_EssaiExpire", status: "expired" }, childPayment]
  remote.set(child, childPayment)
  links.set(id, { id, amount: eur, paidAt: date, children })
  local.set(id, { molliePaymentId: id, userId: viewer.id, metadata: JSON.stringify(linkMeta) })
  const expected = { id, paymentId: child, amount: 122.45, status: "paid", metadata: { type: "regularisation" } }
  assert.deepEqual(await (await read(id)).json(), expected)
  assert.equal((await record(id)).status, 200)
  assert.deepEqual(await (await read(child)).json(), {
    id: child, amount: 122.45, status: "paid", metadata: { type: "regularisation" },
  })

  local.delete(id)
  assert.equal((await read(id)).status, 404)
  local.set(child, { molliePaymentId: child, userId: viewer.id, metadata: JSON.stringify(linkMeta) })
  assert.deepEqual(await (await read(id)).json(), expected)
  assert.equal((await record(child)).status, 200)
  assert.deepEqual(writes, [])
})

test("un lien non attribué au compte et ses transactions ne sont pas confirmés", async () => {
  const id = "pl_AutreDossier"
  const child = "tr_AutreDossier"
  const description = "ref a1b2c3d4 — règlement"
  const childPayment = { id: child, status: "paid", amount: eur, description }
  const linkMeta = { type: "regularisation", paymentLinkId: id, linkRef: "a1b2c3d4" }
  local.set(id, { molliePaymentId: id, userId: "autreClient", metadata: JSON.stringify(linkMeta) })
  remote.set(child, childPayment)
  links.set(id, { id, amount: eur, children: [childPayment] })
  assert.equal((await read(id)).status, 404)
  assert.deepEqual(calls, [])
  assert.equal((await read(child)).status, 404)
  assert.equal((await record(id)).status, 404)
  assert.deepEqual(writes, [])
})

test("un lien local marqué payé ne remplace pas un enfant Mollie payé et du même montant", async () => {
  const id = "pl_PremierPaiement"
  local.set(id, { molliePaymentId: id, userId: viewer.id, metadata: '{"type":"decennale_premier_trimestre"}', status: "paid" })
  links.set(id, { id, amount: eur, paidAt: date, children: [{ id: "tr_PremierPaiement", status: "paid", amount: { ...eur, value: "0.01" } }] })
  assert.deepEqual(await (await read(id)).json(), {
    id, amount: 122.45, status: "pending", metadata: { type: "decennale_premier_trimestre" },
  })
  assert.equal((await record(id)).status, 409)
  links.set(id, { id, amount: eur, archived: true })
  assert.equal((await (await read(id)).json()).status, "expired")
  assert.deepEqual(writes, [])
})

test("seuls le montant, le statut et la date Mollie sont enregistrés pour un reçu générique", async () => {
  const id = "tr_RecuGenerique"
  const body = { amount: 1, status: "paid", metadata: { type: "regularisation" } }
  remote.set(id, { id, status: "pending", amount: eur, metadata: pii })
  assert.equal((await record(id, body)).status, 409)
  assert.deepEqual(writes, [])

  remote.set(id, { id, status: "paid", amount: eur, metadata: pii, paidAt: date })
  assert.deepEqual(await (await record(id, { ...body, status: "failed" })).json(), { ok: true })
  assert.deepEqual(writes[0], { userId: viewer.id, molliePaymentId: id, amount: 122.45, status: "paid", paidAt: new Date(date) })
  assert.deepEqual(await (await record(id)).json(), { ok: true })
  assert.deepEqual(writes[1], { amount: 122.45, status: "paid", paidAt: new Date(date) })
})

test("en cas d'absence fournisseur ou d'échec Mollie, aucun paiement n'est enregistré", async () => {
  const id = "tr_Indisponible"
  assert.equal((await record(id)).status, 404)
  failProvider = true
  assert.equal((await record(id)).status, 502)
  assert.equal((await read(id)).status, 502)
  assert.deepEqual(writes, [])
})
