import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { createRequire, Module } from "node:module"
import { NextRequest } from "next/server"
import { PrismaClient } from "../lib/prisma-client"
import { doProjectContact } from "../lib/do-project"

const require = createRequire(import.meta.url)
function stub(specifier: string, exports: object) {
  const filename = require.resolve(specifier)
  require.cache[filename] = Object.assign(new Module(filename), { filename, loaded: true, exports })
}

async function main() {
  const url = new URL(process.env.DO_PROJECTS_TEST_DATABASE_URL ?? "postgresql://missing/invalid")
  assert.ok(["127.0.0.1", "localhost"].includes(url.hostname) && ["/optimum_do_projects_test", "/optimum_ci"].includes(url.pathname),
    "Utiliser exclusivement une base PostgreSQL locale dédiée optimum_do_projects_test ou optimum_ci")
  const prisma = new PrismaClient({ datasourceUrl: url.href })
  const stamp = randomUUID()
  const contact = {
    raisonSociale: "Camille Test", email: `${stamp}@example.test`, adresse: "14 rue du Client",
    codePostal: "17000", ville: "La Rochelle", telephone: "0600000000",
  }
  const site = "http://localhost"
  const body = (path: string, data: object, method = "POST") => new NextRequest(`${site}${path}`, {
    method, headers: { "content-type": "application/json" }, body: JSON.stringify(data),
  })
  const get = (path: string) => new NextRequest(`${site}${path}`)
  const old = JSON.stringify({ ...contact, adresseConstruction: "Ancien chantier", coutTravauxVrd: 90_000 })
  const user = await prisma.user.create({
    data: { ...contact, passwordHash: "fixture", doInitialQuestionnaireJson: old, doEtudeQuestionnaireJson: "{}" },
  })
  const other = await prisma.user.create({
    data: { email: `autre-${contact.email}`, passwordHash: "fixture" },
  })
  const createdGedIds: string[] = []
  let current = user
  let alerts = 0
  let mails = 0
  const transactions = new Map<string, { id: string; status: string; amount: unknown; metadata: unknown; _links: object }>()
  process.env.MOLLIE_API_KEY = "test_fictif"
  process.env.NEXTAUTH_SECRET = "cle-fictive-du-test-projets-do"
  stub("server-only", {})
  stub("../lib/prisma", { prisma })
  stub("next-auth", { getServerSession: async () => ({ user: current }) })
  stub("../lib/auth", { authOptions: {} })
  stub("../lib/admin", { isAdmin: () => true })
  stub("../lib/admin-activity", { logAdminActivity: async () => {} })
  stub("../lib/pdf/logPdfGeneration", { logPdfGeneration: async () => {} })
  stub("../lib/dda-compliance", {
    assertRecentDdaConsent: async () => ({ ok: true, log: {} }),
    normalizeDdaProduct: () => "dommage-ouvrage",
    buildDdaNeedSummary: () => "",
    buildDdaSuitabilityStatement: () => "",
  })
  stub("../lib/devis-alert", {
    sendNewDevisRequestAlert: async () => { alerts++ },
    sendDoEtudeSavedAlert: async () => {},
  })
  stub("../lib/email", {
    EMAIL_TEMPLATES: {
      devisDoEstimationJointe: () => ({ subject: "Estimation" }),
      devisDoAjoute: () => ({ subject: "Devis" }),
    },
    sendEmail: async () => { mails++; return true },
  })
  stub("../lib/supabase", { createSupabaseServiceClient: () => null })
  stub("../lib/esign/create-sign-request-with-fallback", {
    createSignRequestWithFallback: async () => ({ id: randomUUID(), signatureProvider: "local" }),
  })
  stub("@mollie/api-client", {
    PaymentMethod: { banktransfer: "banktransfer" }, Locale: { fr_FR: "fr_FR" },
    createMollieClient: () => ({ payments: {
      create: async (input: { amount: unknown; metadata: unknown }) => {
        const id = `tr_fixture${transactions.size}`
        const result = { ...input, id, status: "open", _links: { checkout: { href: `https://example.test/${id}` } } }
        transactions.set(id, result)
        return result
      },
      get: async (id: string) => transactions.get(id),
    } }),
  })

  try {
    const intake = await import("../app/api/devis-dommage-ouvrage/route")
    const projects = await import("../app/api/client/do-projects/route")
    const questionnaire = await import("../app/api/client/do-questionnaire/route")
    const subscription = await import("../app/api/client/do-souscription/route")
    const contract = await import("../app/api/contracts/create/route")
    const managedContract = await import("../app/api/gestion/contracts/do/create/route")
    const payment = await import("../app/api/contracts/pay/route")
    const estimate = await import("../app/api/client/do-projects/[id]/estimation/route")
    const upload = await import("../app/api/documents/uploaded/upload/route")
    const ged = await import("../app/api/documents/uploaded/list/route")
    const doc = await import("../app/api/documents/uploaded/[id]/route")
    const { emptyDoEtudeQuestionnaire } = await import("../lib/do-etude-questionnaire-types")
    const { loadDoAttestationFacts } = await import("../lib/do-attestation-source")
    const { issueGedUploadReceipt } = await import("../lib/ged-upload-receipt")

    assert.deepEqual(doProjectContact({ ...contact, typeOuvrage: "maison_individuelle", coutTravauxVrd: 99 }), contact)
    const make = (cost: number, ref: string, submissionKey = randomUUID()) => ({
      submissionKey, email: contact.email, coutTotal: cost,
      data: {
        ...contact, qualiteMaitreOuvrage: "particulier_habitation", typeOuvrage: "maison_individuelle",
        adresseConstruction: "25 rue du Chantier", codePostalConstruction: "17000", villeConstruction: "La Rochelle",
        permisConstruireNumero: ref, coutTravauxVrd: cost, garanties: ["do"],
      },
    })
    const aInput = make(160_000, "PC A")
    assert.equal((await intake.POST(body("/api/devis-dommage-ouvrage", {
      ...aInput, data: { ...aInput.data, adresseConstruction: "" },
    }))).status, 400)
    const submit = (data: object) => intake.POST(body("/api/devis-dommage-ouvrage", data))
    const [a1, a2] = await Promise.all([submit(aInput), submit(aInput)])
    assert.equal(a1.status, 200)
    assert.equal(a2.status, 200)
    const { projectId: a } = await a1.json()
    assert.ok(a)
    assert.equal((await a2.json()).projectId, a)
    const retried = await submit({ ...aInput, data: { ...aInput.data, adresseConstruction: "Ne doit pas écraser" } })
    assert.equal((await retried.json()).projectId, a)
    const { projectId: b } = await (await submit(make(280_000, "PC B"))).json()
    assert.ok(b && a !== b, "deux opérations à la même adresse restent distinctes")
    assert.equal(alerts, 2)
    assert.equal(mails, 2)
    const listed = (await (await projects.GET()).json()).projects
    assert.deepEqual(new Set(listed.map((p: { id: string }) => p.id)), new Set([a, b]))
    assert.notEqual(listed[0].estimationNumber, listed[1].estimationNumber)
    const estimation = await estimate.GET(get("/"), { params: Promise.resolve({ id: a }) })
    assert.equal(estimation.status, 200)
    assert.equal(estimation.headers.get("content-type"), "application/pdf")

    const scopedQuestionnaire = (id: string) => `/api/client/do-questionnaire?projet=${id}`
    const form = emptyDoEtudeQuestionnaire()
    form.operation.adresseChantier = "Précision étude du chantier A"
    assert.equal((await questionnaire.PUT(body(scopedQuestionnaire(a), { form }, "PUT"))).status, 200)
    const readA = await (await questionnaire.GET(get(scopedQuestionnaire(a)))).json()
    const readB = await (await questionnaire.GET(get(scopedQuestionnaire(b)))).json()
    assert.equal(readA.form.operation.adresseChantier, form.operation.adresseChantier)
    assert.equal(readB.form.operation.adresseChantier, "25 rue du Chantier")
    assert.equal(readB.hasEtudeSaved, false)
    assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).doInitialQuestionnaireJson, old)
    assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).doEtudeQuestionnaireJson, "{}")

    for (const [id, name] of [[a, "permis-a.pdf"], [b, "permis-b.pdf"]]) {
      const multipart = new FormData()
      multipart.set("type", "permis_construire")
      multipart.set("file", new File(["%PDF-1.0\n Fiction"], name, { type: "application/pdf" }))
      const uploaded = await upload.POST(new NextRequest(`${site}/api/documents/uploaded/upload?projet=${id}`, {
        method: "POST", body: multipart,
      }))
      assert.equal(uploaded.status, 200)
      createdGedIds.push((await uploaded.json()).id)
    }
    const listGed = async (id?: string) => (await (await ged.GET(get(`/api/documents/uploaded/list${id ? `?projet=${id}` : ""}`))).json())
    assert.deepEqual((await listGed(a)).map((d: { filename: string }) => d.filename), ["permis-a.pdf"])
    assert.deepEqual((await listGed(b)).map((d: { filename: string }) => d.filename), ["permis-b.pdf"])
    assert.deepEqual(await listGed(), [])
    const receipt = issueGedUploadReceipt({
      userId: user.id, doProjectScope: a, type: "permis_construire",
      bucket: "ged-fictive", storagePath: `ged/${user.id}/do/${a}/permis_construire/fichier.pdf`,
      size: 4_000_000, mimeType: "application/pdf", filename: "fichier.pdf",
    }, process.env.NEXTAUTH_SECRET)
    assert.equal((await upload.POST(body(`/api/documents/uploaded/upload?projet=${b}`, { confirm: true, receipt }))).status, 400)

    current = other
    for (const result of [
      await questionnaire.GET(get(scopedQuestionnaire(a))),
      await questionnaire.PUT(body(scopedQuestionnaire(a), { form }, "PUT")),
      await subscription.GET(get(`/api/client/do-souscription?projet=${a}`)),
      await contract.POST(body("/api/contracts/create", { productType: "do", doProjectId: a })),
      await ged.GET(get(`/api/documents/uploaded/list?projet=${a}`)),
      await estimate.GET(get("/"), { params: Promise.resolve({ id: a }) }),
    ]) assert.equal(result.status, 404)
    current = user
    const subscribe = async (id: string) => {
      const res = await contract.POST(body("/api/contracts/create", {
        productType: "do", doProjectId: id, projectAddress: "Donnée de navigateur à ignorer", premium: 1,
      }))
      assert.equal(res.status, 200, await res.clone().text())
      return res.json()
    }
    const [contractA, repeatedA, contractB] = await Promise.all([subscribe(a), subscribe(a), subscribe(b)])
    assert.equal(contractA.contract.id, repeatedA.contract.id)
    assert.equal(contractA.signatureLink, repeatedA.signatureLink)
    assert.notEqual(contractA.contract.id, contractB.contract.id)
    assert.notEqual(contractA.signatureLink, contractB.signatureLink)
    for (const [result, projectId] of [[contractA, a], [contractB, b]] as const) {
      assert.equal(new URL(result.signatureLink).searchParams.get("next"), `/espace-client#do-project-${projectId}`)
    }
    assert.equal(await prisma.pendingSignature.count({ where: { userId: user.id } }), 2)
    const rows = await prisma.insuranceContract.findMany({ where: { userId: user.id } })
    assert.equal(rows.length, 2)
    assert.equal(rows.every((row) => row.projectAddress?.startsWith("25 rue du Chantier") && row.premium > 1), true)
    assert.equal((await loadDoAttestationFacts(rows.find((row) => row.doProjectId === a)!)).guaranteeAmount, 160_000)
    assert.equal((await loadDoAttestationFacts(rows.find((row) => row.doProjectId === b)!)).guaranteeAmount, 280_000)
    const pay = (id: string) => payment.POST(body("/api/contracts/pay", { contractId: id }))
    const idA = contractA.contract.id
    const idB = contractB.contract.id
    await prisma.insuranceContract.updateMany({ where: { id: { in: [idA, idB] } }, data: { status: "approved" } })
    assert.equal((await pay(idA)).status, 409)
    await prisma.insuranceContract.update({ where: { id: idA }, data: { signedQuoteStorageKey: "local-document:a" } })
    assert.equal((await pay(idB)).status, 409, "la signature du chantier A ne rend pas payable le chantier B")
    await prisma.insuranceContract.update({ where: { id: idB }, data: { signedQuoteStorageKey: "local-document:b" } })
    const payments = await Promise.all([pay(idA), pay(idB)])
    assert.deepEqual(payments.map((res) => res.status), [200, 200])
    assert.deepEqual(new Set((await prisma.contractLifecyclePayment.findMany({
      where: { contractId: { in: [idA, idB] } }, select: { contractId: true },
    })).map((row) => row.contractId)), new Set([idA, idB]))
    assert.equal((await pay(idA)).status, 200)
    assert.equal(transactions.size, 2, "relancer un paiement ne crée pas une deuxième transaction")
    const { projectId: c } = await (await submit(make(300_000, "PC C"))).json()
    const makeManaged = () => managedContract.POST(body("/api/gestion/contracts/do/create", {
      userId: user.id, leadId: c, primeAnnuelle: 4000, adresseOperation: rows[0].projectAddress,
      coutConstruction: 300_000, typeConstruction: "Maison individuelle",
    }))
    const m1 = await makeManaged()
    const m2 = await makeManaged()
    assert.equal(m1.status, 200, await m1.clone().text())
    assert.equal(m2.status, 200, await m2.clone().text())
    const first = await m1.json()
    const again = await m2.json()
    assert.ok(again.reused)
    assert.equal(first.contract.id, again.contract.id)
    assert.ok(![idA, idB].includes(first.contract.id))
    assert.equal((await prisma.insuranceContract.findUniqueOrThrow({ where: { id: first.contract.id } })).doProjectId, c)
    current = user
    for (const id of createdGedIds) await doc.DELETE(get("/"), { params: Promise.resolve({ id }) })
    console.log("Dossiers DO : demande, estimation, questionnaire, GED, contrat, signature et virement isolés ; rejeux vérifiés.")
  } finally {
    await prisma.pendingSignature.deleteMany({ where: { userId: user.id } })
    await prisma.insuranceContract.deleteMany({ where: { userId: user.id } })
    await prisma.devisDommageOuvrageLead.deleteMany({ where: { userId: user.id } })
    await prisma.user.deleteMany({ where: { id: { in: [user.id, other.id] } } })
    await prisma.$disconnect()
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1 })
