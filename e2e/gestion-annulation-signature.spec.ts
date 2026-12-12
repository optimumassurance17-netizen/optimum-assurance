import { randomUUID } from "node:crypto"
import { expect, test } from "@playwright/test"
import { PDFDocument } from "pdf-lib"
import { PrismaClient } from "../lib/prisma-client"

const route = (id: string) => `/api/gestion/pending-signatures/${id}`
const pdfRoute = (id: string) => `/api/sign/local-pdf/${id}`

test("L’annulation d’une signature est atomique, journalisée et protège les dossiers signés", async ({ request }) => {
  const prisma = new PrismaClient()
  const decennaleId = randomUUID()
  const doId = randomUUID()
  const signedId = randomUUID()
  const signedDecennaleId = randomUUID()
  const ids = [decennaleId, doId, signedId, signedDecennaleId]
  const email = process.env.E2E_ADMIN_EMAIL
  const password = process.env.E2E_ADMIN_PASSWORD
  expect(email).toBeTruthy()
  expect(password).toBeTruthy()
  const client = await prisma.user.create({
    data: { email: `recette-annulation-${decennaleId}@example.invalid`, passwordHash: "recette-inutilisable" },
  })
  const audit = { targetId: { in: ids }, action: "pending_signature_cancelled" }
  const signedQuoteStorageKey = `local-document:recette-${signedId}`

  try {
    const pdf = await PDFDocument.create()
    pdf.addPage()
    const fallbackPdfBase64 = await pdf.saveAsBase64()
    const fixtures = [
      { signatureRequestId: decennaleId, contractNumero: `REC-${decennaleId}`, contractData: "{}" },
      { signatureRequestId: signedDecennaleId, contractNumero: `REC-${signedDecennaleId}`, contractData: "{}" },
    ]
    const savedContract = await prisma.document.create({
      data: {
        userId: client.id, numero: `REC-${signedDecennaleId}`, status: "valide", type: "contrat",
        data: JSON.stringify({ decennaleSignatureRequestId: signedDecennaleId, localSignedPdfBase64: fallbackPdfBase64 }),
      },
    })
    for (const [signatureRequestId, key] of [[doId, null], [signedId, signedQuoteStorageKey]] as const) {
      const contract = await prisma.insuranceContract.create({
        data: {
          userId: client.id,
          contractNumber: `REC-${signatureRequestId}`, productType: "do", clientName: "Client fictif",
          address: "Rue de la recette", premium: 1200, status: "approved", signedQuoteStorageKey: key,
        },
      })
      fixtures.push({
        signatureRequestId, contractNumero: contract.contractNumber,
        contractData: JSON.stringify({
          doQuoteFlow: true, insuranceContractId: contract.id, signatureProvider: "local", fallbackPdfBase64,
        }),
      })
    }
    await prisma.pendingSignature.createMany({ data: fixtures.map((row) => ({ ...row, userId: client.id })) })

    expect((await request.delete(route(decennaleId))).status()).toBe(403)
    const csrf = await request.get("/api/auth/csrf")
    const { csrfToken } = await csrf.json()
    await request.post("/api/auth/callback/credentials", {
      form: { csrfToken, email: email!, password: password!, json: "true" },
    })
    expect((await (await request.get("/api/auth/session")).json()).user?.email).toBe(email)

    // Refuser seulement la trace de cette invitation, sur la base de recette isolée.
    await prisma.$executeRawUnsafe(`ALTER TABLE "AdminActivityLog" ADD CONSTRAINT "recette_annulation_audit_check"
      CHECK ("targetId" <> '${decennaleId}') NOT VALID`)
    const failed = await request.delete(route(decennaleId))
    expect.soft(failed.status(), "l’échec du journal ne peut pas renvoyer succès").toBe(500)
    expect.soft(await failed.json()).toEqual({ error: "Annulation impossible." })
    expect.soft(await prisma.pendingSignature.count({ where: { signatureRequestId: decennaleId } })).toBe(1)
    await prisma.$executeRaw`ALTER TABLE "AdminActivityLog" DROP CONSTRAINT "recette_annulation_audit_check"`
    expect.soft((await request.delete(route(decennaleId))).status(), "l’annulation peut être reprise").toBe(200)

    expect((await request.get(pdfRoute(doId))).status()).toBe(200)
    const replies = await Promise.all(Array.from({ length: 5 }, () => request.delete(route(doId))))
    expect.soft(replies.map((reply) => reply.status()).sort()).toEqual([200, 404, 404, 404, 404])
    expect.soft((await request.get(pdfRoute(doId))).status()).toBe(404)
    expect.soft(await prisma.adminActivityLog.findMany({
      where: audit, select: { adminEmail: true, targetId: true, details: true }, orderBy: { targetId: "asc" },
    })).toEqual([decennaleId, doId].sort().map((targetId) => ({
      adminEmail: email, targetId, details: JSON.stringify({ userId: client.id }),
    })))
    const fiche = await request.get(`/api/gestion/clients/${client.id}`)
    expect(fiche.status()).toBe(200)
    const { activity } = await fiche.json()
    expect(activity.filter((entry: { action: string }) => entry.action === audit.action)).toHaveLength(2)

    expect.soft((await request.delete(route(signedId))).status()).toBe(409)
    expect.soft(await prisma.pendingSignature.count({ where: { signatureRequestId: signedId } })).toBe(1)
    expect.soft((await request.delete(route(signedDecennaleId))).status()).toBe(409)
    expect.soft(await prisma.pendingSignature.count({ where: { signatureRequestId: signedDecennaleId } })).toBe(1)
    expect.soft(await prisma.document.findUnique({ where: { id: savedContract.id } })).toEqual(savedContract)
    expect(await prisma.insuranceContract.findUnique({
      where: { contractNumber: `REC-${signedId}` }, select: { signedQuoteStorageKey: true },
    })).toEqual({ signedQuoteStorageKey })
    expect(await prisma.adminActivityLog.count({ where: { ...audit, targetId: { in: [signedId, signedDecennaleId] } } })).toBe(0)
  } finally {
    await prisma.$executeRaw`ALTER TABLE "AdminActivityLog" DROP CONSTRAINT IF EXISTS "recette_annulation_audit_check"`
    await prisma.adminActivityLog.deleteMany({ where: audit })
    await prisma.pendingSignature.deleteMany({ where: { signatureRequestId: { in: ids } } })
    await prisma.document.deleteMany({ where: { userId: client.id } })
    await prisma.insuranceContract.deleteMany({ where: { userId: client.id } })
    await prisma.user.delete({ where: { id: client.id } })
    await prisma.$disconnect()
  }
})
