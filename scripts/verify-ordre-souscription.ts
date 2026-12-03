import assert from "node:assert/strict"
import { readFileSync } from "node:fs"

import { selectNewDevisInbox } from "../lib/new-devis-inbox"
import { sortBySubscriptionOrder } from "../lib/subscription-order"

const documents = sortBySubscriptionOrder([
  { id: "facture", type: "facture_decennale", createdAt: "2026-03-01T00:00:00.000Z" },
  { id: "attestation", type: "attestation", createdAt: "2026-02-01T00:00:00.000Z" },
  { id: "devis", type: "devis", createdAt: "2026-01-01T00:00:00.000Z" },
  { id: "contrat", type: "contrat", createdAt: "2026-02-01T00:00:00.000Z" },
])
assert.deepEqual(
  documents.map((row) => row.id),
  ["devis", "contrat", "attestation", "facture"],
  "le devis précède le contrat, puis le paiement et l'attestation suivent la souscription"
)

const payments = sortBySubscriptionOrder([
  { id: "second", createdAt: "2026-04-01T00:00:00.000Z" },
  { id: "premier", createdAt: "2026-01-15T00:00:00.000Z" },
])
assert.deepEqual(payments.map((row) => row.id), ["premier", "second"], "le premier paiement reste devant")

const undated = sortBySubscriptionOrder([
  { id: "sans-date", type: "devis_do" },
  { id: "ancien", type: "devis", createdAt: "2026-01-01T00:00:00.000Z" },
])
assert.deepEqual(
  undated.map((row) => row.id),
  ["ancien", "sans-date"],
  "un devis sans date ne passe pas devant la première souscription"
)

const inbox = selectNewDevisInbox(
  {
    devisLeads: [
      { id: "recent", email: "recent@example.com", raisonSociale: "Récent", createdAt: "2026-11-20T00:00:00.000Z", parcours: "abandonne" },
      { id: "ancien", email: "ancien@example.com", raisonSociale: "Ancien", createdAt: "2026-11-01T00:00:00.000Z", parcours: "abandonne" },
    ],
    devisDoLeads: [
      { id: "do", email: "do@example.com", raisonSociale: "Chantier", createdAt: "2026-11-10T00:00:00.000Z" },
    ],
  },
  new Date("2026-11-25T00:00:00.000Z")
)
assert.deepEqual(
  inbox.map((row) => row.email),
  ["ancien@example.com", "do@example.com", "recent@example.com"],
  "les demandes de devis suivent l'ordre de souscription"
)

const files = [
  "app/api/documents/list/route.ts",
  "app/api/documents/export-all-pdf/route.ts",
  "app/api/client/payments/route.ts",
  "app/api/client/devis-drafts/route.ts",
  "app/api/client/insurance-contracts/route.ts",
  "app/api/client/pending-signatures/route.ts",
  "app/api/gestion/dashboard/route.ts",
  "app/api/gestion/clients/[id]/route.ts",
  "app/gestion/page.tsx",
]
for (const file of files) {
  assert.ok(readFileSync(file, "utf8").includes("sortBySubscriptionOrder"), `${file} range les devis et paiements`)
}

console.log("Ordre de souscription : OK")
