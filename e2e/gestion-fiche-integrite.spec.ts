import { randomUUID } from "node:crypto"
import { expect, test, type APIRequestContext } from "@playwright/test"
import { PrismaClient } from "../lib/prisma-client"

async function loginAdmin(request: APIRequestContext) {
  const email = process.env.E2E_ADMIN_EMAIL
  const password = process.env.E2E_ADMIN_PASSWORD
  if (!email || !password) throw new Error("Compte de recette Gestion manquant")
  const { csrfToken } = await (await request.get("/api/auth/csrf")).json()
  await request.post("/api/auth/callback/credentials", {
    form: { csrfToken, email, password, json: "true" },
  })
  expect((await (await request.get("/api/auth/session")).json()).user?.email).toBe(email)
}

test("Une modification de coordonnées ne réécrit pas le contrat historique et est auditée", async ({ request }) => {
  const prisma = new PrismaClient()
  const ref = randomUUID()
  const user = await prisma.user.create({
    data: { email: `${ref}@example.test`, passwordHash: "non-utilisé", adresse: "Ancienne adresse" },
  })
  try {
    const snapshot = JSON.stringify({ adresse: user.adresse, email: user.email, signedAt: "2026-03-04T10:00:00Z" })
    const contract = await prisma.document.create({
      data: { userId: user.id, numero: ref, type: "contrat", data: snapshot },
    })
    await loginAdmin(request)
    const res = await request.patch(`/api/gestion/clients/${user.id}`, { data: { adresse: "Nouvelle adresse" } })
    expect(res.status()).toBe(200)
    expect.soft(await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).toMatchObject({ adresse: "Nouvelle adresse" })
    expect.soft((await prisma.document.findUniqueOrThrow({ where: { id: contract.id } })).data).toBe(snapshot)
    const edit = await prisma.adminActivityLog.findFirstOrThrow({ where: { targetId: user.id, action: "user_update" } })
    expect.soft(edit.adminEmail).toBe(process.env.E2E_ADMIN_EMAIL)
    expect(JSON.parse(edit.details!)).toMatchObject({ changes: { adresse: { before: "Ancienne adresse", after: "Nouvelle adresse" } } })
  } finally {
    await prisma.adminActivityLog.deleteMany({ where: { targetId: user.id } })
    await prisma.user.deleteMany({ where: { id: user.id } })
    await prisma.$disconnect()
  }
})

test("La suppression d’une fiche ne peut effacer ni encaissement ni tentative en cours", async ({ request }) => {
  const prisma = new PrismaClient()
  const ref = randomUUID()
  const user = await prisma.user.create({ data: { email: `${ref}@example.test`, passwordHash: "non-utilisé" } })
  try {
    await prisma.payment.createMany({ data: [
      { userId: user.id, molliePaymentId: `virement_${ref}`, amount: 120, status: "paid", paidAt: new Date() },
      { userId: user.id, molliePaymentId: `tr_${ref.replaceAll("-", "")}`, amount: 120, status: "pending" },
    ] })
    const endpoint = `/api/gestion/clients/${user.id}`
    expect((await request.delete(endpoint, { data: { confirmEmail: user.email } })).status()).toBe(403)
    await loginAdmin(request)
    const res = await request.delete(endpoint, { data: { confirmEmail: user.email } })
    expect.soft(res.status()).toBe(409)
    expect(await prisma.payment.count({ where: { userId: user.id } })).toBe(2)
  } finally {
    await prisma.adminActivityLog.deleteMany({ where: { targetId: user.id } })
    await prisma.user.deleteMany({ where: { id: user.id } })
    await prisma.$disconnect()
  }
})

test("Deux éditions simultanées du même champ ne peuvent pas écraser la première", async ({ request }) => {
  const prisma = new PrismaClient()
  const ref = randomUUID()
  const user = await prisma.user.create({
    data: { email: `${ref}@example.test`, passwordHash: "non-utilisé", adresse: "Adresse initiale" },
  })
  try {
    await loginAdmin(request)
    const endpoint = `/api/gestion/clients/${user.id}`
    const responses = await Promise.all(["Adresse A", "Adresse B"].map((adresse) => request.patch(endpoint, {
      data: { adresse, expectedProfile: { adresse: "Adresse initiale" } },
    })))
    expect(responses.map((response) => response.status()).sort()).toEqual([200, 409])
    const audits = await prisma.adminActivityLog.findMany({ where: { targetId: user.id, action: "user_update" } })
    expect(audits).toHaveLength(1)
    const updatedUser = await prisma.user.findUniqueOrThrow({ where: { id: user.id } })
    expect(JSON.parse(audits[0].details!)).toMatchObject({
      changes: { adresse: { before: "Adresse initiale", after: updatedUser.adresse } },
    })
  } finally {
    await prisma.adminActivityLog.deleteMany({ where: { targetId: user.id } })
    await prisma.user.deleteMany({ where: { id: user.id } })
    await prisma.$disconnect()
  }
})

test("Une fusion doit conserver la fiche liée à un mandat Mollie", async ({ request }) => {
  const prisma = new PrismaClient()
  const ref = randomUUID()
  const keep = await prisma.user.create({ data: { email: `${ref}@example.test`, passwordHash: "non-utilisé" } })
  const drop = await prisma.user.create({
    data: { email: `${ref.toUpperCase()}@example.test`, passwordHash: "non-utilisé", raisonSociale: "Société d’essai" },
  })
  const third = await prisma.user.create({
    data: { email: `${ref}@EXAMPLE.TEST`, passwordHash: "non-utilisé", adresse: "Adresse à conserver" },
  })
  try {
    const sepa = await prisma.sepaSubscription.create({
      data: { userId: drop.id, mollieCustomerId: "cst_fictif", mollieMandateId: "mdt_fictif", primeAnnuelle: 900 },
    })
    await loginAdmin(request)
    const endpoint = "/api/gestion/clients/duplicates"
    const refused = await request.post(endpoint, { data: { keepId: keep.id, mergeIds: [third.id, drop.id] } })
    expect(refused.status()).toBe(409)
    expect(await prisma.user.findUniqueOrThrow({ where: { id: keep.id } })).toMatchObject({ raisonSociale: null })
    expect(await prisma.user.findUniqueOrThrow({ where: { id: third.id } })).toMatchObject({ adresse: "Adresse à conserver" })
    expect(await prisma.sepaSubscription.findUniqueOrThrow({ where: { id: sepa.id } })).toMatchObject({ userId: drop.id })

    const allowed = await request.post(endpoint, { data: { keepId: drop.id, mergeIds: [keep.id, third.id] } })
    expect(allowed.status()).toBe(200)
    expect(await prisma.user.findUnique({ where: { id: keep.id } })).toBeNull()
    expect(await prisma.user.findUnique({ where: { id: third.id } })).toBeNull()
    expect(await prisma.user.findUniqueOrThrow({ where: { id: drop.id } })).toMatchObject({ adresse: "Adresse à conserver" })
    expect(await prisma.sepaSubscription.findUniqueOrThrow({ where: { id: sepa.id } })).toMatchObject({ userId: drop.id })
  } finally {
    await prisma.adminActivityLog.deleteMany({ where: { targetId: { in: [keep.id, drop.id, third.id] } } })
    await prisma.user.deleteMany({ where: { id: { in: [keep.id, drop.id, third.id] } } })
    await prisma.$disconnect()
  }
})

test("L’export distingue les écritures locales d’un encaissement confirmé et reste limité à la fiche", async ({ request }) => {
  const prisma = new PrismaClient()
  const ref = randomUUID()
  const user = await prisma.user.create({ data: { email: `${ref}@example.test`, passwordHash: "non-utilisé" } })
  const other = await prisma.user.create({ data: { email: `${ref}-other@example.test`, passwordHash: "non-utilisé" } })
  try {
    await prisma.payment.createMany({ data: [
      { userId: user.id, molliePaymentId: `virement_${ref}`, amount: 25.5, status: "pointage_annule" },
      { userId: user.id, molliePaymentId: `avoir_${ref}`, amount: -12, status: "paid" },
      { userId: other.id, molliePaymentId: `virement_autre_${ref}`, amount: 199, status: "paid" },
    ] })
    const contract = await prisma.insuranceContract.create({
      data: { userId: user.id, contractNumber: `DO-${ref}`, productType: "do", clientName: "Client fictif", address: "Rue de test", premium: 150, status: "approved" },
    })
    await prisma.contractLifecyclePayment.create({
      data: { contractId: contract.id, molliePaymentId: "tr_EcritureFictive", amount: 150, status: "paid" },
    })

    const endpoint = `/api/gestion/clients/${user.id}/ecritures`
    expect((await request.get(endpoint)).status()).toBe(403)
    await loginAdmin(request)
    const res = await request.get(endpoint)
    expect(res.status()).toBe(200)
    expect(res.headers()["cache-control"]).toContain("no-store")
    expect(res.headers()["content-type"]).toContain("text/csv")
    const csv = await res.text()
    expect(csv).toContain('"Statut local"')
    expect(csv).toContain(`"virement_${ref}";"25,50";"EUR";"pointage_annule"`)
    expect(csv).toContain(`"avoir_${ref}";"-12,00";"EUR";"paid"`)
    expect(csv).toContain(`"DO-${ref}";"tr_EcritureFictive";"150,00";"EUR";"paid"`)
    expect(csv).not.toContain(`virement_autre_${ref}`)
    expect(csv).not.toContain(user.email)
  } finally {
    await prisma.insuranceContract.deleteMany({ where: { userId: user.id } })
    await prisma.user.deleteMany({ where: { id: { in: [user.id, other.id] } } })
    await prisma.$disconnect()
  }
})
