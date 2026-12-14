import assert from "node:assert/strict"
import type { MollieClient } from "@mollie/api-client"

async function main() {
  const signedAt = "2026-03-10T12:00:00Z"
  const terms = {
    insuranceProduct: "decennale",
    primeAnnuelle: 1200,
    periodicitePrelevement: "mensuel",
    activites: ["Plomberie sanitaire"],
    localSignatureAudit: { documentHash: "a".repeat(64), signedAt },
    localSignedPdfBase64: "ZXhlbXBsZQ==",
  }
  const contract = { id: "doc1", numero: "CTR-2026-1", data: JSON.stringify(terms) }
  let invalidLayout = false
  const created: Array<{ numero: string; data: string; verificationToken: string }> = []
  let serialized: Promise<unknown> = Promise.resolve()
  let settled: { molliePaymentId: string; metadata: string } | null = null
  let activatedManually = false
  let overlappingManualCoverage = false
  const tx = {
    $executeRaw: async (sql: TemplateStringsArray) => assert.match(sql.join("?"), /pg_advisory_xact_lock/),
    insuranceContractManualActivation: {
      findFirst: async ({ where }: { where: { effectiveDate?: unknown } }) =>
        activatedManually || (where.effectiveDate && overlappingManualCoverage) ? { id: "activation" } : null,
    },
    $queryRaw: async (sql: TemplateStringsArray, _pattern: string, _replacement: string, userId: string, numero: string) => {
      assert.match(sql.join("?"), /regexp_replace/)
      return userId === "owner" && numero === contract.numero
        ? [{ ...contract, data: JSON.stringify({ ...terms, localSignedPdfBase64: "",
          ...(invalidLayout ? { siret: "9".repeat(220) } : {}),
        }) }]
        : []
    },
    document: {
      findFirst: async ({ where }: { where: { userId: string; data?: { contains: string } } }) => {
        if (where.userId !== "owner") return null
        return created.find((item) => item.data.includes(where.data?.contains ?? "")) ?? null
      },
      findMany: async () => created,
      create: async ({ data }: { data: typeof created[number] }) => created.push(data),
    },
  }
  Object.assign(globalThis, {
    prisma: {
      $transaction(fn: (client: typeof tx) => Promise<unknown>) {
        const next = serialized.then(() => fn(tx))
        serialized = next.catch(() => {})
        return next
      },
      payment: {
        findUnique: async () => settled,
        findFirst: async () => null,
      },
    },
  })

  const { buildPaidDecennaleAttestation, finalizeDecennaleCardAttestation } =
    await import("@/lib/decennale-paid-attestation")
  const paidAt = new Date("2026-03-11T12:00:00Z")
  const payment = { id: "tr_first", amount: 160, paidAt, periodicite: "mensuel" }
  const payload = buildPaidDecennaleAttestation(contract, payment)
  assert.ok(payload)
  assert.equal(payload.molliePaymentId, payment.id)
  assert.equal(payload.dateEffet, "11/03/2026")
  assert.equal(payload.dateEcheance, "31/12/2026")
  assert.deepEqual(payload.activites, terms.activites)
  assert.equal(payload.localSignedPdfBase64, undefined)
  assert.equal(payload.localSignatureAudit, undefined)
  assert.equal(buildPaidDecennaleAttestation(contract, { ...payment, amount: 159.99 }), null)
  assert.equal(buildPaidDecennaleAttestation(
    { ...contract, data: JSON.stringify({ ...terms, localSignatureAudit: undefined }) }, payment
  ), null)

  const input = {
    userId: "owner", contractNumero: contract.numero, paymentId: payment.id,
    paidAt, amount: payment.amount, periodicite: payment.periodicite,
  }
  assert.equal(await finalizeDecennaleCardAttestation({ ...input, userId: "other" }), "review")
  activatedManually = true
  assert.equal(await finalizeDecennaleCardAttestation(input), "manual_activation")
  assert.equal(created.length, 0)
  activatedManually = false
  overlappingManualCoverage = true
  assert.equal(await finalizeDecennaleCardAttestation(input), "manual_activation")
  assert.equal(created.length, 0)
  overlappingManualCoverage = false
  invalidLayout = true
  await assert.rejects(() => finalizeDecennaleCardAttestation(input), /contrôle de mise en page/)
  assert.equal(created.length, 0)
  invalidLayout = false
  assert.deepEqual(await Promise.all([
    finalizeDecennaleCardAttestation(input),
    finalizeDecennaleCardAttestation(input),
    finalizeDecennaleCardAttestation({ ...input, paymentId: "tr_second" }),
  ]), ["ready", "ready", "ready"])
  assert.equal(created.length, 1)
  assert.match(created[0].verificationToken, /^[a-f0-9]{32}$/)

  const { findStoredCardLinkForPayment } = await import("@/lib/gestion-card-link")
  const { cardLinkDescription } = await import("@/lib/card-link-lifetime")
  const linkRef = "a".repeat(8)
  settled = {
    molliePaymentId: payment.id,
    metadata: JSON.stringify({ linkRef, paymentLinkId: "pl_first", type: "decennale_premier_trimestre" }),
  }
  let matching = true
  const amount = { value: "160.00", currency: "EUR" }
  const ref = { id: payment.id, description: cardLinkDescription("Premier mois", linkRef), amount }
  const mollie = {
    paymentLinks: {
      get: async () => ({
        id: "pl_first", amount,
        getPayments: () => ({ find: async (filter: (entry: { id: string }) => boolean) =>
          matching && filter({ id: payment.id }) ? { id: payment.id } : undefined }),
      }),
    },
  } as unknown as MollieClient
  assert.equal((await findStoredCardLinkForPayment(mollie, ref))?.molliePaymentId, "pl_first")
  matching = false
  await assert.rejects(() => findStoredCardLinkForPayment(mollie, ref), /pas encore rattachée/)
  console.log("Attestation décennale et rattachement après rejeu : OK")
}

main().catch((error) => { console.error(error); process.exitCode = 1 })
