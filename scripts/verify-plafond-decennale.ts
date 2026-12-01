import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import {
  ACTIVITE_ELECTRICITE_INDUSTRIELLE,
  EXCLUSIONS_ELECTRICITE_INDUSTRIELLE,
  GARANTIES_ELECTRICITE_INDUSTRIELLE,
  PLAFOND_BIENNALE_EUR,
  PLAFOND_DECENNALE_MINIMUM_EUR,
  PLAFOND_RC_PRO_EUR,
  garantiesDecennale,
  ouvragesGarantisDecennale,
  plafondDecennaleDepuisCa,
} from "../lib/garanties-data"
import { DECENNALE_CP_CADRE, DECENNALE_REGIME_EXPERT } from "../lib/conditions-particulieres"
import { calculerTarif, FRANCHISE_DECENNALE_EUR } from "../lib/tarification"
import { decennaleGarantieRows, resolveDecennaleFranchisePlafond } from "../lib/decennale-garanties-affichage"
import { ACTIVITE_CATALOGUE, assertActiviteCatalogueComplet } from "../lib/decennale-activites-catalogue"
import { ACTIVITES_AVEC_TARIFS } from "../lib/activites-btp"
import { PROTECTION_JURIDIQUE_GARANTIE_EUR } from "../lib/legal-protection"

assert.equal(PLAFOND_DECENNALE_MINIMUM_EUR, 3_000_000)
assert.equal(PLAFOND_RC_PRO_EUR, 3_000_000)
assert.equal(PLAFOND_BIENNALE_EUR, 1_000_000)
assert.equal(FRANCHISE_DECENNALE_EUR, 1000)
assert.equal(PROTECTION_JURIDIQUE_GARANTIE_EUR, 20_000)

assert.equal(plafondDecennaleDepuisCa(80_000), 3_000_000)
assert.equal(plafondDecennaleDepuisCa(1_500_000), 3_000_000)
assert.equal(plafondDecennaleDepuisCa(2_000_000), 4_000_000)
assert.equal(plafondDecennaleDepuisCa(Number.NaN), 3_000_000)

assert.equal(garantiesDecennale[0].plafond, "3\u202f000\u202f000 €")
assert.equal(garantiesDecennale[1].plafond, "3\u202f000\u202f000 €")
assert.equal(garantiesDecennale[2].plafond, "1\u202f000\u202f000 €")
assert.equal(garantiesDecennale[3].plafond, "Selon conditions contractuelles")

const tarif = calculerTarif({
  chiffreAffaires: 80_000,
  sinistres: 0,
  jamaisAssure: false,
  resilieNonPaiement: false,
  activites: ["Maçon"],
})
assert.equal(tarif.plafond, 3_000_000)
assert.equal(tarif.franchise, 1000)

assert.equal(resolveDecennaleFranchisePlafond({ chiffreAffaires: 2_000_000 }).plafond, 4_000_000)
assert.equal(resolveDecennaleFranchisePlafond({ plafond: 160_000, chiffreAffaires: 80_000 }).plafond, 160_000)
assert.equal(resolveDecennaleFranchisePlafond({}).plafondLabel, "3\u202f000\u202f000 €")

const cadre = DECENNALE_CP_CADRE.join("\n")
assert.match(cadre, /au moins 3\u202f000\u202f000 €/)
assert.doesNotMatch(cadre, /ce plafond est égal à deux fois ce chiffre d'affaires\./)
const regime = DECENNALE_REGIME_EXPERT.join("\n")
assert.match(regime, /au moins 3\u202f000\u202f000 €/)
assert.match(regime, /deux fois ce chiffre d'affaires/)

const avenant = readFileSync("components/documents/AvenantTemplate.tsx", "utf8")
assert.match(avenant, /plafondDecennaleDepuisCa/)
assert.doesNotMatch(avenant, /chiffreAffaires \* 2/)

const page = readFileSync("app/page.tsx", "utf8")
assert.match(page, /3&nbsp;000&nbsp;000&nbsp;€ minimum/)

assertActiviteCatalogueComplet(ACTIVITES_AVEC_TARIFS)
assert.ok(ACTIVITES_AVEC_TARIFS.some((item) => item.activite === ACTIVITE_ELECTRICITE_INDUSTRIELLE))
const fiche = ACTIVITE_CATALOGUE[ACTIVITE_ELECTRICITE_INDUSTRIELLE]
assert.ok(fiche)
for (const garantie of GARANTIES_ELECTRICITE_INDUSTRIELLE) {
  assert.match(fiche.description, new RegExp(garantie.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")))
}
for (const exclusion of EXCLUSIONS_ELECTRICITE_INDUSTRIELLE) {
  assert.ok(fiche.exclusions.includes(exclusion))
}
const lignes = decennaleGarantieRows({ activites: [ACTIVITE_ELECTRICITE_INDUSTRIELLE] })
assert.deepEqual(lignes[0].ouvrages, [...GARANTIES_ELECTRICITE_INDUSTRIELLE])
assert.deepEqual(ouvragesGarantisDecennale({}), [])

console.log("plafond décennale : 3 000 000 € minimum, ou 2× le CA")
