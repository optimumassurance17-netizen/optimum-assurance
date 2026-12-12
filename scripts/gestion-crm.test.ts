import assert from "node:assert/strict"
import { test } from "node:test"
import { crmCsvCell, crmIsoDate, isCrmProduct, readCrmFilters } from "../lib/gestion-crm-filters"

test("les filtres CRM bornent les entrées et préservent les dates réelles", () => {
  const filters = readCrmFilters(new URLSearchParams({
    vue: "__proto__", tri: "constructor", q: "a".repeat(200), siren: "123 456 789 00012",
    du: "2028-02-29", au: "2027-02-29", min: "12,34", max: "1e10", page: "9999", priorite: "urgente",
  }), "decennale")
  assert.equal(filters.view, "tous")
  assert.equal(filters.sort, "recent")
  assert.equal(filters.siren, "123456789")
  assert.equal(filters.q.length, 120)
  assert.equal(filters.since, "2028-02-29")
  assert.equal(filters.until, "")
  assert.equal(filters.min, 12.34)
  assert.equal(filters.max, undefined)
  assert.equal(filters.page, 1000)
  assert.equal(filters.priority, "urgente")
  assert.equal(readCrmFilters(new URLSearchParams("siren=123456789"), "do").siren, "")
  assert.equal(isCrmProduct("constructor"), false)
  assert.equal(crmIsoDate("2026-04-31"), "")
})

test("l’export protège le tableur et conserve les montants numériques", () => {
  assert.equal(crmCsvCell(` \t=HYPERLINK("lien")`), `"' \t=HYPERLINK(""lien"")"`)
  assert.equal(crmCsvCell("+33612345678"), `"'+33612345678"`)
  assert.equal(crmCsvCell("Normal;\nAutre"), `"Normal;\nAutre"`)
  assert.equal(crmCsvCell(-10), `"-10"`)
})
