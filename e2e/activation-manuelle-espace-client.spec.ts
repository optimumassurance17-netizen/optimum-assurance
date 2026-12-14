import { randomBytes, randomUUID } from "node:crypto"
import { expect, test, type APIRequestContext } from "@playwright/test"
import { hash } from "bcryptjs"
import { PrismaClient } from "../lib/prisma-client"

async function signIn(request: APIRequestContext, email: string, password: string) {
  const { csrfToken } = await (await request.get("/api/auth/csrf")).json()
  await request.post("/api/auth/callback/credentials", {
    form: { csrfToken, email, password, json: "true" },
  })
  expect((await (await request.get("/api/auth/session")).json()).user?.email).toBe(email)
}

test("prise d’effet manuelle : même couverture pour les deux routes PDF, le QR et l’espace client", async ({ request, playwright, baseURL }) => {
  test.setTimeout(60_000)
  const db = new PrismaClient()
  const password = randomUUID()
  const passwordHash = await hash(password, 4)
  const user = await db.user.create({ data: { email: `${randomUUID()}@example.invalid`, passwordHash } })
  const outsider = await db.user.create({ data: { email: `${randomUUID()}@example.invalid`, passwordHash } })
  const thirdParty = await playwright.request.newContext({ baseURL })
  try {
    await signIn(request, user.email, password)
    await signIn(thirdParty, outsider.email, password)
    const now = Date.now()
    const from = new Date(now - 86_400_000)
    const until = new Date(now + 3 * 86_400_000)
    const contract = await db.insuranceContract.create({
      data: {
        userId: user.id, contractNumber: `DO-RECETTE-${randomUUID()}`, productType: "do",
        status: "active", clientName: "Assuré de recette", address: "Rue de test", premium: 1800,
        projectName: "Chantier de recette", projectAddress: "1 rue du chantier",
        validFrom: from, validUntil: until,
        manualActivation: { create: {
          effectiveDate: from, coverageUntil: until, paymentMode: "pending",
          reason: "Note interne non publique", insurerApprovalReference: "ACC-INTERNE",
          actorEmail: "gestion@example.invalid",
        } },
      },
    })
    const pdf = `/api/contracts/${contract.id}/pdf`
    const qr = `/verify/${contract.contractNumber}`
    const generate = (docType: string) => request.post("/api/pdf/generate", { data: { contractId: contract.id, docType } })
    const list = async () => (await (await request.get("/api/documents/list")).json()) as { href: string }[]
    const shown = async () => (await list()).some((row) => row.href === `${pdf}/certificate`)
    const readQr = async () => (await request.get(`/api${qr}?detail=1`)).json()
    const summary = async () => (await (await request.get("/api/client/summary")).json())

    expect(await readQr()).toMatchObject({ valid: true, displayStatus: "active" })
    expect(await (await request.get(qr)).text()).toContain("Contrat valide")
    expect(JSON.stringify(await readQr())).not.toMatch(/ACC-INTERNE|Note interne|paymentMode/)
    expect(await request.get(`${pdf}/certificate`)).toBeOK()
    expect(await generate("certificate")).toBeOK()
    expect((await request.post("/api/pdf/do/certificate", { data: {
      data: { contractNumber: contract.contractNumber, paymentConfirmed: true, insurerValidated: true },
    } })).status()).toBe(403)
    expect((await request.get(`${pdf}/invoice`)).ok()).toBe(false)
    expect(await shown()).toBe(true)
    expect(await summary()).toMatchObject({ attestationsCount: 1, paidTotal: 0, paymentsCount: 0 })
    const { contracts } = await (await request.get("/api/client/insurance-contracts")).json()
    expect(contracts[0]).toMatchObject({ id: contract.id, paidAt: null, manualCoverage: { inForce: true } })
    expect(JSON.stringify(contracts)).not.toMatch(/ACC-INTERNE|Note interne|paymentMode/)
    expect((await thirdParty.get(`${pdf}/certificate`)).status()).toBe(403)
    expect(await (await thirdParty.get("/api/documents/list")).json()).toEqual([])

    const future = new Date(now + 86_400_000)
    const expired = new Date(now - 1_000)
    for (const state of [
      { status: "active", validFrom: future, validUntil: until },
      { status: "suspended", validFrom: from, validUntil: until },
      { status: "active", validFrom: from, validUntil: expired },
    ]) {
      await db.insuranceContract.update({ where: { id: contract.id }, data: {
        ...state, manualActivation: { update: { effectiveDate: state.validFrom, coverageUntil: state.validUntil } },
      } })
      expect(await readQr()).toMatchObject({ valid: false, displayStatus: "inactive" })
      expect(await (await request.get(qr)).text()).toContain("Contrat invalide")
      expect((await request.get(`${pdf}/certificate`)).status()).toBe(403)
      expect((await generate("certificate")).status()).toBe(403)
      expect(await request.get(`${pdf}/policy`)).toBeOK()
      expect(await shown()).toBe(false)
      expect(await summary()).toMatchObject({ attestationsCount: 0, paidTotal: 0 })
    }
  } finally {
    await thirdParty.dispose()
    await db.insuranceContract.deleteMany({ where: { userId: user.id } })
    await db.user.deleteMany({ where: { id: { in: [user.id, outsider.id] } } })
    await db.$disconnect()
  }
})

test("un jeton /v reste lié à son document et n’anticipe pas l’effet de son contrat", async ({ request }) => {
  const db = new PrismaClient()
  const user = await db.user.create({ data: { email: `${randomUUID()}@example.invalid`, passwordHash: "inutilisable" } })
  try {
    const contract = await db.document.create({ data: {
      type: "contrat", userId: user.id, numero: randomUUID(), status: "valide", data: "{}",
    } })
    const verificationToken = randomBytes(16).toString("hex")
    const certificate = await db.document.create({ data: {
      type: "attestation", numero: randomUUID(), userId: user.id, status: "valide", verificationToken,
      data: JSON.stringify({ raisonSociale: "Entreprise test", activites: ["Maçonnerie"] }),
    } })
    await db.insuranceContractManualActivation.create({ data: {
      documentId: contract.id, certificateDocumentId: certificate.id,
      effectiveDate: new Date(Date.now() + 86_400_000), coverageUntil: new Date(Date.now() + 5 * 86_400_000),
      paymentMode: "pending", insurerApprovalReference: "NON-PUBLIC", reason: "Non publié",
      actorEmail: "gestion@example.invalid",
    } })
    const qr = `/v/${verificationToken}`
    expect(await (await request.get(qr)).text()).toContain("Attestation pas encore en vigueur")
    expect(new URL((await request.get(`/verify/${certificate.numero}`, { maxRedirects: 0 })).headers().location, "http://localhost").pathname).toBe(qr)
    await db.insuranceContractManualActivation.update({ where: { documentId: contract.id }, data: {
      effectiveDate: new Date(Date.now() - 86_400_000),
    } })
    expect(await (await request.get(qr)).text()).toContain("Attestation valide")
    await db.document.update({ where: { id: contract.id }, data: { status: "suspendu" } })
    expect(await (await request.get(qr)).text()).toContain("Attestation non valide")
  } finally {
    await db.document.deleteMany({ where: { userId: user.id } })
    await db.user.delete({ where: { id: user.id } })
    await db.$disconnect()
  }
})
