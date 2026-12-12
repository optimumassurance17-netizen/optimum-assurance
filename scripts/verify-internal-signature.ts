import assert from "node:assert/strict"
import { createHash, randomUUID } from "node:crypto"
import { createRequire, Module } from "node:module"
import { PDFDocument } from "pdf-lib"
import type { NextRequest } from "next/server"
import type { PendingSignature } from "@/lib/prisma-client"
import { applySignatureToPdf } from "../lib/esign/apply-signature-to-pdf"

const require = createRequire(import.meta.url)
const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
const digest = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex")

function stub(specifier: string, exports: object) {
  const filename = require.resolve(specifier)
  require.cache[filename] = Object.assign(new Module(filename), { filename, loaded: true, exports })
}

async function main() {
  const owner = { id: "client-fictif", email: "compte@example.test" }
  const recipient = "invitation@example.test"
  const other = "autre@example.test"
  const source = await PDFDocument.create()
  source.addPage().drawText("Devis fictif")
  const original = Buffer.from(await source.save())
  const binary = { signatureProvider: "local", fallbackPdfBase64: original.toString("base64") }

  const pending = new Map<string, PendingSignature>()
  function invitation(contractData: Record<string, unknown>, userId = owner.id) {
    const id = randomUUID()
    pending.set(id, { id, signatureRequestId: id, contractNumero: id, userId, createdAt: new Date(), contractData: JSON.stringify(contractData) })
    return id
  }

  const archives: { id: string; type: string; userId: string; data: string }[] = []
  const historicalContracts = new Map<string, (typeof archives)[number]>()
  const createdContracts: { id: string; signedQuoteStorageKey: string }[] = []
  const logs: { action: string; details: Record<string, unknown> }[] = []
  const stamps: { email: string; signedAt: string }[] = []
  let doKey: string | null = null
  let failStoredDocs = false
  let rebuilt = 0
  let transactions = 0
  const db = {
    $executeRaw: async () => 1,
    $queryRaw: async (sql: TemplateStringsArray, contractId: string) => {
      if (!sql.join("?").includes(`AND "productType" = 'do'`)) return []
      assert.match(sql.join("?"), /FOR UPDATE/)
      return contractId === "contrat-do" ? [{ userId: owner.id, status: "approved", signedQuoteStorageKey: doKey }] : []
    },
    pendingSignature: {
      findUnique: async ({ where }: { where: { signatureRequestId: string } }) => pending.get(where.signatureRequestId) ?? null,
      findFirst: async ({ where }: { where: { signatureRequestId: string; userId: string } }) => {
        const row = pending.get(where.signatureRequestId)
        return row?.userId === where.userId ? row : null
      },
      deleteMany: async ({ where }: { where: { signatureRequestId: string; userId?: string } }) => {
        const row = pending.get(where.signatureRequestId)
        const deleted = row && (!where.userId || row.userId === where.userId) && pending.delete(row.signatureRequestId)
        return { count: deleted ? 1 : 0 }
      },
    },
    user: { findUnique: async ({ where }: { where: { id: string } }) => where.id === owner.id ? owner : null },
    document: {
      findUnique: async ({ where }: { where: { numero: string } }) => historicalContracts.get(where.numero) ?? null,
      create: async ({ data }: { data: Omit<(typeof archives)[number], "id"> }) => {
        const doc = { ...data, id: randomUUID() }
        archives.push(doc)
        return doc
      },
    },
    insuranceContract: {
      updateMany: async ({ where, data }: { where: { signedQuoteStorageKey: string | null }; data: { signedQuoteStorageKey: string } }) => {
        if (where.signedQuoteStorageKey !== doKey) return { count: 0 }
        doKey = data.signedQuoteStorageKey
        return { count: 1 }
      },
      create: async ({ data }: { data: Omit<(typeof createdContracts)[number], "id"> }) => {
        const contract = { ...data, id: randomUUID() }
        createdContracts.push(contract)
        return contract
      },
    },
    contractStoredDocument: {
      createMany: async () => { if (failStoredDocs) throw new Error("Échec simulé de l’enregistrement des documents") },
    },
  }
  stub("../lib/prisma", {
    prisma: {
      ...db,
      async $transaction(run: (tx: typeof db) => Promise<unknown>) {
        transactions++
        const before = { pending: new Map(pending), archives: archives.length, contracts: createdContracts.length, doKey }
        try {
          return await run(db)
        } catch (error) {
          pending.clear()
          for (const [id, row] of before.pending) pending.set(id, row)
          archives.length = before.archives
          createdContracts.length = before.contracts
          doKey = before.doKey
          throw error
        }
      },
    },
  })
  stub("server-only", {})
  stub("../lib/documents", { getNextNumero: async () => "SIG-TEST" })
  stub("../lib/pdf/shared/contractNumber", { allocateNextContractNumber: async () => "RC-TEST" })
  stub("../lib/sync-user-document-identity", { IDENTITY_DOC_KEYS: [], syncUserFromDocumentMergedData: async () => ({ ok: true }) })
  stub("../lib/admin-activity", { logAdminActivity: async () => {} })
  stub("../lib/insurance-contract-service", {
    logContractAction: async (_id: string, action: string, details: Record<string, unknown>) => logs.push({ action, details }),
  })
  stub("../lib/esign/sign-failure-log", { recordSignatureFailure: async () => {} })
  stub("../lib/esign/apply-signature-to-pdf", {
    applySignatureToPdf: async (...args: Parameters<typeof applySignatureToPdf>) => {
      stamps.push({ email: args[2], signedAt: args[3] })
      return applySignatureToPdf(...args)
    },
  })
  stub("../lib/esign/render-pending-decennale-pdf", {
    renderPendingDecennalePdf: async () => { rebuilt++; return original },
  })
  const { POST } = await import("../app/api/sign/route")
  const { resolveSignPreview } = await import("../lib/esign/resolve-sign-preview")
  const post = (documentId: string, email: string) => POST(new Request("http://localhost/api/sign", {
    method: "POST",
    headers: { "content-type": "application/json", "user-agent": "Test local", "x-real-ip": "192.0.2.1" },
    body: JSON.stringify({ documentId, email, signature: png, agreed: true }),
  }) as NextRequest)

  const doData = { ...binary, doQuoteFlow: true, insuranceContractId: "contrat-do", email: recipient }
  const customData = {
    ...binary, customUploadedDevisFlow: true, primeTtc: 1200, produitLabel: "Produit fictif",
    devisReference: "DEV-FICTIF", sourceLeadType: "rc_fabriquant", sourceLeadId: "lead-fictif", leadEmail: other,
  }
  const custom = invitation({ ...customData, signatureRecipientEmail: recipient, email: other })
  const legacyCustom = invitation(customData)
  const legacyDo = invitation(doData)
  const genericDecennale = invitation({ ...binary, siret: "12345678900019" })
  const invitedDecennale = invitation({ ...binary, email: recipient, siret: "12345679000019" })
  const rebuiltDecennale = invitation({
    raisonSociale: "Entreprise test", siret: "12345679100019", activites: ["Maçonnerie"], dateEffet: "01/01/2026", dateEcheance: "31/12/2026", primeAnnuelle: 1200,
  })
  for (const id of [custom, legacyCustom, legacyDo, genericDecennale, invitedDecennale, rebuiltDecennale]) {
    assert.deepEqual(await resolveSignPreview(id), { kind: "local", documentId: id }, "ouverture sans contrôle de l’e-mail")
    const refused = await post(id, other)
    assert.equal(refused.status, 403)
    assert.ok(!(await refused.text()).includes(recipient), "l’adresse attendue reste privée")
    assert.ok(pending.has(id))
  }
  assert.equal((await post(custom, owner.email)).status, 403, "le compte ne remplace pas l’adresse invitée")
  assert.equal((await post(invitation(binary, "client-absent"), other)).status, 409)
  assert.equal((await post(invitation({ ...binary, signatureRecipientEmail: "invalide" }), owner.email)).status, 409)
  assert.equal(archives.length, 0)
  assert.equal(transactions, 0)
  assert.equal(rebuilt, 0)
  assert.equal(stamps.length, 0)

  const previous = await post(custom, ` ${recipient.toUpperCase()} `)
  assert.equal(previous.status, 200)
  const result = await previous.json()
  assert.equal(result.signedDocumentUrl, "/espace-client")
  const [stored] = archives
  const originalArchiveData = stored.data
  const proof = JSON.parse(originalArchiveData)
  const signed = Buffer.from(proof.localSignedPdfBase64, "base64")
  assert.equal(proof.sourceDocumentHash, digest(original))
  assert.equal(proof.documentHash, digest(signed))
  assert.equal(result.documentHash, proof.documentHash)
  assert.equal((await PDFDocument.load(signed)).getPageCount(), 2)
  assert.equal(proof.signedAt, new Date(proof.signedAt).toISOString())
  assert.deepEqual(stamps[0], { email: recipient, signedAt: proof.signedAt })
  assert.equal(proof.signatureRequestId, custom)
  assert.equal(proof.signerEmail, recipient)
  assert.equal(proof.provider, "local")
  assert.equal(proof.ip, "192.0.2.1")
  assert.equal(proof.userAgent, "Test local")
  assert.ok(!("otpVerified" in proof))
  assert.equal(proof.context.contractNumber, "RC-TEST")
  assert.equal(proof.context.sourceLeadId, "lead-fictif")
  assert.equal(proof.context.devisReference, "DEV-FICTIF")
  assert.equal(stored.type, "signature_locale")
  assert.equal(stored.userId, owner.id)
  assert.equal(createdContracts[0].signedQuoteStorageKey, `local-document:${stored.id}`)
  assert.equal(logs[0].details.sourceLeadId, "lead-fictif")
  assert.equal(logs[0].details.produitLabel, "Produit fictif")
  assert.equal(logs[0].details.devisReference, "DEV-FICTIF")
  assert.equal((await post(custom, recipient)).status, 404)

  failStoredDocs = true
  assert.equal((await post(legacyCustom, owner.email)).status, 500)
  assert.ok(pending.has(legacyCustom))
  assert.equal(archives.length, 1)
  assert.equal(createdContracts.length, 1)
  failStoredDocs = false
  assert.equal((await post(legacyCustom, owner.email)).status, 200)

  assert.equal((await post(legacyDo, recipient)).status, 200, "l’ancienne invitation DO conserve son adresse")
  assert.ok(doKey)
  const doProof = JSON.parse(archives.find((item) => `local-document:${item.id}` === doKey)!.data)
  assert.equal(doProof.sourceDocumentHash, digest(original))
  assert.equal(doProof.documentHash, digest(Buffer.from(doProof.localSignedPdfBase64, "base64")))
  const firstDoKey = doKey
  assert.equal((await post(invitation(doData), recipient)).status, 409, "un devis déjà signé reste intact")
  assert.equal(doKey, firstDoKey)
  assert.equal((await post(invitation(doData, "autre-dossier"), recipient)).status, 404)
  const decennale = await post(genericDecennale, owner.email)
  assert.equal(decennale.status, 200)
  const storedDecennale = JSON.parse(archives.find((item) => item.type === "contrat")!.data)
  assert.equal(storedDecennale.localSignatureAudit.sourceDocumentHash, digest(original))
  assert.equal(storedDecennale.localSignatureAudit.documentHash, digest(Buffer.from(storedDecennale.localSignedPdfBase64, "base64")))
  assert.equal((await decennale.json()).documentHash, storedDecennale.localSignatureAudit.documentHash)
  assert.equal((await post(invitedDecennale, recipient)).status, 200)
  assert.equal((await post(rebuiltDecennale, owner.email)).status, 200)
  assert.equal(rebuilt, 1)
  assert.equal(archives[0].data, originalArchiveData)

  const interrupted = invitation({ ...binary, siret: "12345679200019" })
  historicalContracts.set(interrupted, {
    id: "archive-deja-signee", userId: owner.id, type: "contrat",
    data: JSON.stringify({
      decennaleSignatureRequestId: interrupted,
      localSignedPdfBase64: proof.localSignedPdfBase64,
      localSignatureAudit: { documentHash: proof.documentHash, email: owner.email },
    }),
  })
  const archiveCount = archives.length
  const resumed = await post(interrupted, owner.email)
  assert.equal(resumed.status, 200)
  assert.equal((await resumed.json()).documentHash, proof.documentHash)
  assert.equal(archives.length, archiveCount, "la reprise n’enregistre pas un deuxième document")
  assert.equal((await post(interrupted, owner.email)).status, 404)
  console.log("Signature interne : concordance, parcours historiques et preuve PDF vérifiés.")
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
