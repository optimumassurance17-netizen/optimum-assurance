import assert from "node:assert/strict"
import { createRequire, Module } from "node:module"
import type { NextRequest } from "next/server"
import type { PendingSignature } from "@/lib/prisma-client"
import { QUOTE_VALIDITY_MS } from "../lib/quote-validity"

const require = createRequire(import.meta.url)

/** Isole Prisma, le rendu et le courriel ; la route et le parcours client sont réels. */
function stub(specifier: string, exports: object) {
  const filename = require.resolve(specifier)
  require.cache[filename] = Object.assign(new Module(filename), { filename, loaded: true, exports })
}

async function main() {
  const user = { id: "client", email: "client@example.test", raisonSociale: "Client DO" }
  const makeContract = (id: string, projectAddress: string) => ({
    id, projectAddress, contractNumber: `DO-${id}`, productType: "do",
    userId: user.id, user, clientName: user.raisonSociale, premium: 3000,
    status: "approved", signedQuoteStorageKey: null as string | null, riskScore: 0, rejectedReason: null,
  })
  const a = makeContract("a", "1 rue du test")
  const b = makeContract("b", "2 rue du test")
  const c = makeContract("c", "3 rue du test")
  const contracts = new Map([a, b, c].map((contract) => [contract.id, contract]))

  const old = new Date(Date.now() - QUOTE_VALIDITY_MS - 1000)
  const recent = new Date(Date.now() - 1000)
  const pending = new Map<string, Omit<PendingSignature, "id">>()
  for (const [id, number, date, data] of [
    ["expired-do", a.contractNumber, old, { doQuoteFlow: true, insuranceContractId: a.id }],
    ["active-do", b.contractNumber, recent, { doQuoteFlow: true, insuranceContractId: b.id }],
    ["expired-decennale", "DEC-1", old, {}],
    ["active-custom", a.contractNumber, recent, { customUploadedDevisFlow: true }],
  ] as const) {
    pending.set(id, {
      signatureRequestId: id, contractNumero: number, userId: user.id, createdAt: date,
      contractData: JSON.stringify({ ...data, signatureProvider: "local", fallbackPdfBase64: "a".repeat(90) }),
    })
  }
  const selectPending = async (sql: TemplateStringsArray, userId: string, number: string, cutoff: Date) => {
    assert.match(sql.join("?"), /"userId" = \? AND "contractNumero" = \?\s+AND "createdAt" > \?/)
    assert.match(sql.join("?"), /left\("contractData", strpos\("contractData", '"fallbackPdfBase64"'\) - 1\)/)
    return [...pending.values()]
      .filter((row) => row.userId === userId && row.contractNumero === number && row.createdAt > cutoff)
      .sort((left, right) => right.createdAt.getTime() - left.createdAt.getTime())
      .map(({ signatureRequestId, contractData }) => ({
        signatureRequestId, excerpt: contractData.split('"fallbackPdfBase64"')[0],
      }))
  }
  let queue = Promise.resolve()
  let writeCount = 0
  let readFails = false
  stub("../lib/prisma", {
    prisma: {
      insuranceContract: { findUnique: async ({ where }: { where: { id: string } }) => {
        if (readFails) throw new Error("Échec de lecture simulé")
        return contracts.get(where.id)
      } },
      $queryRaw: selectPending,
      $transaction(fn: (tx: object) => Promise<unknown>) {
        const work = queue.then(() => {
          let locked = false
          return fn({
            $queryRaw: async (sql: TemplateStringsArray, ...args: [string, string, Date]) => {
              if (!locked) {
                assert.match(sql.join("?"), /FOR UPDATE/)
                locked = true
                return [contracts.get(args[0])]
              }
              return selectPending(sql, ...args)
            },
            pendingSignature: {
              create: async ({ data }: { data: Omit<PendingSignature, "id" | "createdAt"> }) => {
                assert.ok(locked)
                pending.set(data.signatureRequestId, { ...data, createdAt: new Date() })
                writeCount++
              },
            },
          })
        })
        queue = work.then(() => undefined, () => undefined)
        return work
      },
    },
  })
  let invalidPdf = false
  stub("../lib/do-attestation-source", {
    prepareDoContractForPdf: async (contract: unknown) => contract,
    coverageLinesForDoUser: async () => [],
  })
  stub("../lib/insurance-contract-pdf", {
    renderContractPdf: async () => Buffer.from(`${invalidPdf ? "INVALIDE" : "%PDF-"}${" ".repeat(100)}`),
  })
  let creations = 0
  stub("../lib/insurance-contract-service", {
    logContractAction: async () => {},
    findReusableDoContract: async (userId: string, address: string) =>
      [...contracts.values()].find((contract) => contract.userId === userId && contract.projectAddress === address),
    createInsuranceContract: async ({ projectAddress }: { projectAddress: string }) => {
      const contract = makeContract(`new-${++creations}`, projectAddress)
      contracts.set(contract.id, contract)
      return { contract, risk: { score: 0, reasons: [] } }
    },
  })
  stub("next-auth", { getServerSession: async () => ({ user }) })
  stub("../lib/auth", { authOptions: {} })
  stub("../lib/activity-hierarchy", {})
  stub("../lib/optimized-exclusions", {})
  stub("../lib/dda-compliance", {
    assertRecentDdaConsent: async () => ({ ok: true, log: {} }),
    normalizeDdaProduct: () => "dommage-ouvrage",
    buildDdaNeedSummary: () => "",
    buildDdaSuitabilityStatement: () => "",
  })
  stub("../lib/admin-activity", { logAdminActivity: async () => {} })
  let emails = 0
  stub("../lib/email", {
    EMAIL_TEMPLATES: { devisDoAjoute: () => ({ subject: "Devis" }) },
    sendEmail: async () => {
      emails++
      throw new Error("Échec d'envoi simulé")
    },
  })

  const { openDoQuoteSignature } = await import("../lib/do-quote-signature")
  const reopened = await openDoQuoteSignature(a.id)
  assert.ok(reopened.ok && reopened.created)
  assert.notEqual(reopened.signatureRequestId, "expired-do")
  assert.deepEqual(await openDoQuoteSignature(a.id), { ...reopened, created: false })
  const other = await openDoQuoteSignature(b.id)
  assert.ok(other.ok && other.signatureRequestId === "active-do" && !other.created)
  const concurrent = await Promise.all([openDoQuoteSignature(c.id), openDoQuoteSignature(c.id)])
  assert.ok(concurrent[0].ok && concurrent[1].ok)
  assert.equal(concurrent[0].signatureRequestId, concurrent[1].signatureRequestId)
  assert.equal(concurrent.filter((result) => result.ok && result.created).length, 1)
  assert.equal(writeCount, 2)
  for (const row of ["active-do", "active-custom"]) assert.ok(pending.has(row))

  const { POST } = await import("../app/api/contracts/create/route")
  const { runInsuranceContractStepAfterSouscription } = await import("../lib/souscription-insurance-contract")
  const post = (projectAddress: string) => POST(new Request("http://localhost/api/contracts/create", {
    method: "POST",
    body: JSON.stringify({
      productType: "do", clientName: user.raisonSociale, address: "Adresse client",
      projectName: "Chantier test", projectAddress, premium: 3000,
    }),
  }) as NextRequest)
  invalidPdf = true
  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await post("4 rue du test")
    assert.equal(response.status, 422)
    assert.deepEqual(await response.json(), { error: "Le contrat PDF est illisible." })
  }
  assert.equal(creations, 1, "une reprise conserve le contrat même après un échec d'ouverture")
  assert.equal(emails, 0)
  const originalFetch = globalThis.fetch
  globalThis.fetch = async (input, init) => {
    assert.equal(input, "/api/contracts/create")
    return POST(new Request("http://localhost/api/contracts/create", init) as NextRequest)
  }
  try {
    assert.deepEqual(await runInsuranceContractStepAfterSouscription({
      productType: "do", raisonSociale: user.raisonSociale, adresse: "Adresse client",
      codePostal: "17000", ville: "La Rochelle", email: user.email, telephone: "", premium: 3000,
      projectName: "Chantier test", projectAddress: "4 rue du test",
    }), { outcome: "continue_flow", error: "Le contrat PDF est illisible." })
  } finally {
    globalThis.fetch = originalFetch
  }

  invalidPdf = false
  const recovered = await post("4 rue du test")
  assert.equal(recovered.status, 200)
  assert.match((await recovered.json()).signatureLink, /\/sign\/.+\?next=/)
  assert.equal(creations, 1)
  readFails = true
  const failed = await post("4 rue du test")
  assert.equal(failed.status, 500)
  assert.match((await failed.json()).error, /signature du devis/)
  readFails = false
  const emailFailed = await post("5 rue du test")
  assert.equal(emailFailed.status, 200)
  assert.match((await emailFailed.json()).signatureLink, /\/sign\/.+\?next=/)
  assert.equal(emails, 1)
  b.signedQuoteStorageKey = "local-document:devis-signe"
  const signed = await post(b.projectAddress)
  assert.equal(signed.status, 200)
  assert.equal((await signed.json()).signatureLink, null)
  console.log("Ouverture de signature DO : expiration, coexistence, idempotence et erreurs API vérifiées.")
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
