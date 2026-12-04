import assert from "node:assert/strict"
import {
  afficherValiditeDecennale,
  finValiditeDecennale,
  periodeDecennale,
  validiteDecennaleEnCours,
} from "@/lib/decennale-validite"

const hiver = new Date("2026-12-04T15:00:00.000Z")
const periode = periodeDecennale(hiver)
assert.equal(periode.dateEffet, "04/12/2026")
assert.equal(periode.dateEcheance, "31/12/2026")
assert.equal(periode.dateEffetIso, "2026-12-04")
assert.equal(periode.dateEcheanceIso, "2026-12-31")

const fin = finValiditeDecennale(hiver)
assert.ok(fin.getTime() > hiver.getTime(), "l'échéance est après la prise d'effet")
assert.equal(periodeDecennale(fin).dateEcheance, "31/12/2026")

const minuitParis = new Date("2026-12-31T23:30:00.000Z")
assert.equal(periodeDecennale(minuitParis).dateEffet, "01/01/2027")
assert.equal(periodeDecennale(minuitParis).dateEcheance, "31/12/2027")

const anniversaire = afficherValiditeDecennale({
  dateEffet: "04/12/2026",
  dateEcheance: "04/12/2027",
})
assert.equal(anniversaire.dateEffet, "04/12/2026")
assert.equal(anniversaire.dateEcheance, "31/12/2026")

const dejaBonne = afficherValiditeDecennale({
  dateEffet: "15/03/2026",
  dateEcheance: "31/12/2026",
})
assert.equal(dejaBonne.dateEcheance, "31/12/2026")

const reconduite = afficherValiditeDecennale({
  dateEffet: "15/03/2026",
  dateEcheance: "31/12/2027",
})
assert.equal(reconduite.dateEcheance, "31/12/2027")

const iso = afficherValiditeDecennale({
  dateEffet: "2026-03-15T10:00:00.000Z",
  dateEcheance: "2027-03-15T10:00:00.000Z",
})
assert.equal(iso.dateEffet, "15/03/2026")
assert.equal(iso.dateEcheance, "31/12/2026")

const reprise = afficherValiditeDecennale({
  dateEffet: "04/12/2026",
  dateEcheance: "31/12/2026",
  reprisePasse: true,
  dateReprisePasse: "2026-10-04",
})
assert.equal(reprise.reprise, "04/10/2026")
assert.equal(reprise.dateEffet, "04/10/2026")
assert.equal(reprise.dateEcheance, "31/12/2026")

assert.equal(
  validiteDecennaleEnCours(
    { dateEffet: "04/12/2026", dateEcheance: "04/12/2027" },
    new Date("2026-12-31T12:00:00.000Z")
  ),
  true,
  "le 31 décembre, le QR reste valide"
)
assert.equal(
  validiteDecennaleEnCours(
    { dateEffet: "04/12/2026", dateEcheance: "04/12/2027" },
    new Date("2027-01-01T12:00:00.000Z")
  ),
  false,
  "après le 31 décembre, le QR ne prolonge pas l'année jour pour jour"
)
assert.equal(validiteDecennaleEnCours({ dateEffet: "", dateEcheance: "" }), null)

console.log("validité décennale : échéance au 31 décembre")
