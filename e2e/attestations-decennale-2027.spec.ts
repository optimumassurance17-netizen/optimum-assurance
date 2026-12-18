import { randomUUID } from "node:crypto"
import { execFileSync } from "node:child_process"
import { expect, test } from "@playwright/test"
import bcrypt from "bcryptjs"
import { PDFDocument } from "pdf-lib"
import { PrismaClient } from "../lib/prisma-client"
import { annualCoverage, annualDispatchOpen, annualInstallmentsUpToDate } from "../lib/decennale-2027"
import { buildClientEcheances } from "../lib/client-echeances"
import type { sendEmail } from "../lib/email"

function isLocal(value: string | undefined) {
  try { return ["localhost", "127.0.0.1", "[::1]"].includes(new URL(value ?? "").hostname) }
  catch { return false }
}

function execute<T>(action: string, date: Date, param = ""): T {
  const output = execFileSync(process.execPath, [
    "--require", "./scripts/allow-server-only-in-tests.cjs", "--import", "tsx", "scripts/attestations-2027-e2e.ts",
    action, date.toISOString(), param,
  ], { encoding: "utf8" })
  return JSON.parse(output) as T
}

const approve = (id: string, now: Date) => execute<boolean>("approve", now, id)
const dispatch = (date: Date, result = "accept") => execute<{
  report: { sent: number; review: number }; messages: Parameters<typeof sendEmail>[0][]
}>("dispatch", date, result)

test("Une échéance due, non vérifiée ou annulée bloque la campagne", () => {
  const first = new Date("2026-11-15T10:00:00Z")
  const second = new Date("2026-12-15T10:00:00Z")
  const rows = buildClientEcheances({
    primeAnnuelle: 1200, anchorDate: first, firstTrimesterPaidAt: first, trimestresSepaPayes: 0,
    sepaSubscriptionId: null, periodicite: "mensuel", explicitPaidInstallments: [],
    avenantFees: [], suspendedAttestations: [],
  })
  expect(annualInstallmentsUpToDate(rows, new Date("2026-12-14T20:00:00Z"))).toBe(true)
  expect(annualInstallmentsUpToDate(rows, second)).toBe(false)
  rows[1] = { ...rows[1], paid: true, paidAt: second.toISOString(), pointageAnnule: true }
  expect(annualInstallmentsUpToDate(rows, second)).toBe(false)
  rows[1] = { ...rows[1], pointageAnnule: false, unverifiedCardPointage: true }
  expect(annualInstallmentsUpToDate(rows, second)).toBe(false)
  rows[1] = { ...rows[1], unverifiedCardPointage: false }
  expect(annualInstallmentsUpToDate(rows, second)).toBe(true)
})

test("La campagne conserve le numéro, contrôle les règlements et ne renvoie pas le même e-mail", async ({ request, baseURL, playwright }) => {
  test.skip(!isLocal(baseURL) || !isLocal(process.env.DATABASE_URL), "Nécessite le serveur et PostgreSQL de test locaux")
  test.setTimeout(60_000)
  const prisma = new PrismaClient()
  const before = new Date("2026-12-14T22:59:59Z")
  const start = new Date("2026-12-14T23:00:00Z")
  expect(annualDispatchOpen(before)).toBe(false)
  expect(annualDispatchOpen(start)).toBe(true)
  expect(annualCoverage("2026-10-01", "2026-12-31")).toBe("confirmable")
  expect(annualCoverage("2026-10-01", "2027-12-31")).toBe("confirmed")
  expect(annualCoverage("2027-02-01", "2027-12-31")).toBe("blocked")

  const suffix = randomUUID()
  const password = randomUUID()
  const user = await prisma.user.create({
    data: { email: `${suffix}@example.test`, passwordHash: await bcrypt.hash(password, 10) },
  })
  let otherUserId: string | undefined
  let monitoredAttestationId: string | undefined
  try {
    const paidAt = new Date("2026-12-05T10:00:00Z")
    const data = {
      insuranceProduct: "decennale", activites: ["Maçonnerie"], raisonSociale: "Entreprise E2E", siret: "49180627300018",
      primeAnnuelle: 1200, dateEffet: "05/12/2026", dateEcheance: "31/12/2026",
      periodicitePrelevement: "mensuel", reprisePasse: true, dateReprisePasse: "01/11/2026",
    }
    const contract = await prisma.document.create({ data: {
      userId: user.id, numero: `CTR-${suffix}`, type: "contrat", createdAt: paidAt, data: JSON.stringify(data),
    } })
    const original = JSON.stringify({ ...data, sourceContractId: contract.id, contractNumero: contract.numero })
    const attestation = await prisma.document.create({ data: {
      userId: user.id, numero: `ATT-${suffix}`, type: "attestation", createdAt: paidAt, data: original,
    } })
    monitoredAttestationId = attestation.id
    const monitor = await request.get("/api/health/attestation-layout")
    expect(monitor.status()).toBe(200)
    expect(await monitor.json()).toEqual({ status: "ok", models: "ok", incidents: "none" })
    const payment = await prisma.payment.create({ data: {
      userId: user.id, molliePaymentId: `virement_${suffix}`, amount: 100, status: "pending", createdAt: paidAt,
      metadata: JSON.stringify({ type: "virement_externe", echeanceId: "decennale:1", installmentNumber: "1" }),
    } })
    expect(approve(attestation.id, before)).toBe(false)
    await prisma.payment.update({ where: { id: payment.id }, data: { status: "paid", paidAt } })
    expect(approve(attestation.id, before)).toBe(true)
    expect(approve(attestation.id, before)).toBe(false)
    const duplicate = await prisma.document.create({ data: {
      userId: user.id, numero: `ATT-DOUBLE-${suffix}`, type: "attestation", createdAt: paidAt, data: original,
    } })
    expect(approve(duplicate.id, before)).toBe(false)

    expect(dispatch(before).report.sent).toBe(0)
    await prisma.payment.update({ where: { id: payment.id }, data: { status: "pending" } })
    expect(dispatch(start)).toMatchObject({ report: { sent: 0 }, messages: [] })

    await prisma.payment.update({ where: { id: payment.id }, data: { status: "paid" } })
    // Un ancien dossier a été modifié après programmation : le texte sort des marges.
    await prisma.document.update({ where: { id: attestation.id }, data: { data: JSON.stringify({
      ...JSON.parse(original), siret: "9".repeat(220),
    }) } })
    expect(dispatch(new Date(start.getTime() + 30 * 60_000))).toMatchObject({
      report: { sent: 0, review: 1 }, messages: [],
    })
    expect(await prisma.decennaleAnnualEdition.findFirstOrThrow({ where: { documentId: attestation.id } }))
      .toMatchObject({ needsReview: true, firstAttemptAt: null, sentAt: null, snapshot: null })
    const monitorFailure = await request.get("/api/health/attestation-layout")
    expect(monitorFailure.status()).toBe(503)
    expect(await monitorFailure.json()).toEqual({ status: "error", models: "ok", incidents: "detected" })
    await prisma.decennaleAnnualEdition.deleteMany({ where: { documentId: attestation.id, firstAttemptAt: null } })
    await prisma.document.update({ where: { id: attestation.id }, data: { data: original } })
    expect(approve(attestation.id, before)).toBe(true)

    const failed = dispatch(new Date(start.getTime() + 60 * 60_000), "reject")
    const success = dispatch(new Date(start.getTime() + 90 * 60_000))
    expect(failed.report.sent).toBe(0)
    expect(success.report.sent).toBe(1)
    expect(dispatch(new Date(start.getTime() + 120 * 60_000)).report.sent).toBe(0)
    expect(success.messages).toHaveLength(1)
    expect(success.messages).toEqual(failed.messages)
    expect(success.messages[0]?.subject).toContain(attestation.numero)
    const edition = await prisma.decennaleAnnualEdition.findFirstOrThrow({ where: { documentId: attestation.id } })
    expect(edition.sentAt).not.toBeNull()
    expect(JSON.parse(edition.snapshot!)).toMatchObject({
      dateEffet: "01/01/2027", dateEcheance: "31/12/2027", activites: ["Maçonnerie"],
    })
    expect(JSON.parse(edition.snapshot!)).not.toHaveProperty("reprisePasse")
    expect((await prisma.document.findUniqueOrThrow({ where: { id: attestation.id } })).data).toBe(original)
    const publicResponse = await request.get(`/v/${edition.verificationToken}`)
    expect(publicResponse.ok()).toBe(true)
    expect(await publicResponse.text()).toContain(attestation.numero)
    const pdfPath = `/api/documents/attestations-annuelles/${edition.id}`
    const annualPage = `/espace-client/attestations-annuelles/${edition.id}`
    const download = await request.get(pdfPath, { maxRedirects: 0 })
    const login = new URL(download.headers().location, baseURL)
    expect(login.pathname).toBe("/connexion")
    expect(login.searchParams.get("callbackUrl")).toBe(annualPage)

    const other = await prisma.user.create({
      data: { email: `autre-${suffix}@example.test`, passwordHash: await bcrypt.hash(password, 10) },
    })
    otherUserId = other.id
    for (const [email, loginPassword, authorized] of [
      [process.env.E2E_ADMIN_EMAIL!, process.env.E2E_ADMIN_PASSWORD!, true],
      [other.email, password, false],
    ] as const) {
      const session = await playwright.request.newContext({ baseURL })
      try {
        const { csrfToken } = await (await session.get("/api/auth/csrf")).json()
        await session.post("/api/auth/callback/credentials", {
          form: { csrfToken, email, password: loginPassword, json: "true" },
        })
        expect((await (await session.get("/api/auth/session")).json()).user?.email).toBe(email)
        const landing = await session.get(annualPage)
        expect(landing.status()).toBe(authorized ? 200 : 404)
        if (authorized) expect(await landing.text()).toContain("Retour à Gestion")
        const file = await session.get(pdfPath)
        expect(file.status()).toBe(authorized ? 200 : 404)
        if (authorized) expect(file.headers()["content-type"]).toBe("application/pdf")
      } finally {
        await session.dispose()
      }
    }

    const { csrfToken } = await (await request.get("/api/auth/csrf")).json()
    await request.post("/api/auth/callback/credentials", {
      form: { csrfToken, email: user.email, password, json: "true" },
    })
    expect((await (await request.get("/api/auth/session")).json()).user?.email).toBe(user.email)
    expect(await (await request.get(`/api/documents/${attestation.id}`)).json()).toMatchObject({
      numero: attestation.numero, annualEditionId: edition.id,
    })
    expect(await (await request.get(annualPage)).text()).toContain("Télécharger le PDF")
    const pdfResponse = await request.get(pdfPath)
    expect(pdfResponse.headers()["content-type"]).toBe("application/pdf")
    expect(pdfResponse.headers()["content-disposition"]).toContain(`${attestation.numero}-2027.pdf`)
    const pdf = await PDFDocument.load(await pdfResponse.body())
    expect(pdf.getPages()[0]?.getWidth()).toBeCloseTo(595.28, 1)
    expect((await request.get(`/api/documents/${attestation.id}/pdf`)).headers()["content-type"]).toBe("application/pdf")
    expect((await request.get("/api/documents/export-all-pdf?assurance=decennale")).headers()["content-type"]).toBe("application/pdf")
    await prisma.decennaleAnnualEdition.update({ where: { id: edition.id }, data: {
      snapshot: JSON.stringify({ ...JSON.parse(edition.snapshot!), siret: "9".repeat(220) }),
    } })
    const invalidDownload = await request.get(pdfPath)
    expect(invalidDownload.status()).toBe(422)
    expect((await invalidDownload.json()).error).toContain("contrôle de mise en page")
    const incidents = await prisma.adminActivityLog.findMany({ where: {
      action: "attestation_decennale_layout_failed", targetId: attestation.id,
    } })
    expect(incidents).toHaveLength(2) // Envoi + téléchargement.
    expect(incidents.map((incident) => JSON.parse(incident.details!).source).sort())
      .toEqual(["envoi annuel", "téléchargement annuel"])
    await prisma.adminActivityLog.updateMany({
      where: { id: { in: incidents.map(({ id }) => id) } },
      data: { createdAt: new Date(Date.now() - 25 * 60 * 60_000) },
    })
    const healthyAgain = await request.get("/api/health/attestation-layout")
    expect(healthyAgain.status()).toBe(200)
    expect(await healthyAgain.json()).toEqual({ status: "ok", models: "ok", incidents: "none" })
    await prisma.decennaleAnnualEdition.update({ where: { id: edition.id }, data: { snapshot: edition.snapshot } })
    await prisma.document.update({ where: { id: contract.id }, data: { status: "resilie" } })
    expect(await (await request.get(`/v/${edition.verificationToken}`)).text()).toContain("Attestation non valide")
    expect((await request.get(pdfPath)).status()).toBe(404)
  } finally {
    if (monitoredAttestationId) {
      await prisma.adminActivityLog.deleteMany({
        where: { action: "attestation_decennale_layout_failed", targetId: monitoredAttestationId },
      })
    }
    if (otherUserId) await prisma.user.delete({ where: { id: otherUserId } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  }
})
