import { readFileSync } from "node:fs"
import {
  alignDoDevisStoredData,
  collectDocumentDevisEditionDecisions,
  documentSyncsAccountIdentity,
  filterGestionDocumentPatch,
  isClientQuoteEditionLocked,
  isContractCoverageLocked,
  isGestionEditableDocumentType,
  isPerDocumentDevisEditionType,
  overlayAccountIdentityOnDocument,
  describeDocumentDevisEdition,
  documentDevisEditionActivityLabel,
  parseDocumentDevisEditionDecision,
  quoteKeepsOwnIdentity,
  resolveDocumentDevisEdition,
} from "../lib/devis-edition"

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message)
}

function read(path: string): string {
  return readFileSync(new URL(path, import.meta.url), "utf8")
}

assert(isGestionEditableDocumentType("devis"), "un devis se modifie depuis la gestion")
assert(isGestionEditableDocumentType("devis_do"), "un devis DO se modifie depuis la gestion")
assert(isGestionEditableDocumentType("contrat"), "un contrat reste modifiable")
assert(!isGestionEditableDocumentType("attestation"), "une attestation ne passe pas par cette modification")

const patch = filterGestionDocumentPatch({
  raisonSociale: " SCA Démo ",
  primeAnnuelle: "1 200,50",
  activites: "Maçonnerie\nÉtanchéité",
  adresseOperation: " 10 rue du Chantier ",
  coutConstruction: "180000",
  secret: "interdit",
})
assert(patch.raisonSociale === "SCA Démo", "la raison sociale est nettoyée")
assert(patch.primeAnnuelle === 1200.5, "la prime accepte l'espace et la virgule")
assert(
  Array.isArray(patch.activites) && patch.activites.join("|") === "Maçonnerie|Étanchéité",
  "les activités restent une liste"
)
assert(patch.secret == null, "un champ inconnu est ignoré")
assert(Object.keys(filterGestionDocumentPatch({ primeAnnuelle: "" })).length === 0, "une prime vide n'efface pas le devis")

const stored = alignDoDevisStoredData(
  "devis_do",
  {
    raisonSociale: "SCA Démo",
    activites: ["Maçonnerie", "Coût construction : 1000"],
    projectAddress: "ancienne adresse",
  },
  patch
)
assert(stored.adresseOperation === "10 rue du Chantier", "l'adresse de construction est enregistrée")
assert(stored.projectAddress === "10 rue du Chantier", "l'adresse du projet suit le chantier")
assert(stored.adresseConstruction === "10 rue du Chantier", "l'adresse imprimée suit le chantier")
assert(stored.coutConstruction === 180000, "le montant des garanties est enregistré")
assert(
  Array.isArray(stored.activites) &&
    stored.activites.includes("Maçonnerie") &&
    stored.activites.some((line) => line === "Coût construction : 180000"),
  "la ligne de coût imprimée suit le nouveau montant"
)
assert(
  alignDoDevisStoredData("devis", { primeAnnuelle: 10 }, { coutConstruction: 12, adresseOperation: "chantier" })
    .primeAnnuelle === 10,
  "un devis décennale n'est pas réécrit comme un devis DO"
)

assert(isContractCoverageLocked("contrat", "valide", false), "un contrat en vigueur reste verrouillé")
assert(isContractCoverageLocked("contrat", "active", false), "un contrat actif reste verrouillé")
assert(!isContractCoverageLocked("contrat", "valide", true), "l'autorisation de ce devis débloque le contrat")
assert(!isContractCoverageLocked("devis", "valide", false), "le verrou de couverture ne concerne pas le devis")
assert(!isContractCoverageLocked("devis_do", "valide", false), "le verrou de couverture ne concerne pas le devis DO")
assert(!isClientQuoteEditionLocked("devis", false), "un devis décennale reste modifiable")
assert(isClientQuoteEditionLocked("devis_do", false), "un devis DO non autorisé reste fermé")
assert(!isClientQuoteEditionLocked("devis", true), "un devis autorisé s'ouvre")
assert(!isClientQuoteEditionLocked("devis_do", true), "un devis DO autorisé s'ouvre")
assert(!isClientQuoteEditionLocked("contrat", false), "le verrou du devis ne remplace pas celui du contrat")

assert(isPerDocumentDevisEditionType("devis"), "un devis a sa propre autorisation")
assert(isPerDocumentDevisEditionType("devis_do"), "un devis DO a sa propre autorisation")
assert(isPerDocumentDevisEditionType("contrat"), "un contrat a sa propre autorisation")
assert(!isPerDocumentDevisEditionType("attestation"), "une attestation n'a pas cette autorisation")
assert(parseDocumentDevisEditionDecision('{"allowDevisEdition":true}') === true, "une autorisation explicite est lue")
assert(parseDocumentDevisEditionDecision('{"allowDevisEdition":false}') === false, "un retrait explicite est lu")
assert(parseDocumentDevisEditionDecision("pas du json") === null, "un journal illisible n'invente pas d'autorisation")
assert(
  resolveDocumentDevisEdition({ documentDecision: true, clientWide: false }) === true,
  "l'autorisation de ce devis prime sur le refus général"
)
assert(
  resolveDocumentDevisEdition({ documentDecision: false, clientWide: true }) === false,
  "le retrait de ce devis prime sur l'autorisation générale"
)
assert(
  resolveDocumentDevisEdition({ documentDecision: null, clientWide: true }) === true,
  "sans réglage propre, l'ancienne autorisation de fiche reste"
)
const explicitEdition = describeDocumentDevisEdition({ documentDecision: true, clientWide: false })
assert(explicitEdition.allowed && explicitEdition.source === "document", "un devis réglé se distingue de la règle générale")
const closedEdition = describeDocumentDevisEdition({ documentDecision: false, clientWide: true })
assert(!closedEdition.allowed && closedEdition.source === "document", "un retrait propre prime sur la règle générale")
const inheritedEdition = describeDocumentDevisEdition({ documentDecision: null, clientWide: true })
assert(inheritedEdition.allowed && inheritedEdition.source === "fiche", "sans réglage propre, l'ouverture vient de la fiche")
const closedFiche = describeDocumentDevisEdition({ documentDecision: null, clientWide: false })
assert(!closedFiche.allowed && closedFiche.source === "aucune", "sans règle, le devis reste fermé")
assert(
  documentDevisEditionActivityLabel(JSON.stringify({ allowDevisEdition: true, numero: "DO-1" })) ===
    "Modification autorisée pour le devis DO-1",
  "le journal nomme le devis ouvert"
)
assert(
  documentDevisEditionActivityLabel(JSON.stringify({ allowDevisEdition: false, numero: "DO-1" })) ===
    "Autorisation retirée pour le devis DO-1",
  "le journal nomme le devis fermé"
)
assert(
  documentDevisEditionActivityLabel(JSON.stringify({ allowDevisEdition: true })) ===
    "Modification autorisée pour un devis",
  "sans numéro, le journal dit qu'un devis est ouvert"
)
assert(
  documentDevisEditionActivityLabel("pas du json") === "Autorisation de devis mise à jour",
  "un journal illisible garde le libellé générique"
)
const decisions = collectDocumentDevisEditionDecisions([
  {
    targetId: "doc_1",
    details: '{"allowDevisEdition":false}',
    createdAt: "2026-10-11T12:00:00.000Z",
  },
  {
    targetId: "doc_1",
    details: '{"allowDevisEdition":true}',
    createdAt: "2026-10-11T08:00:00.000Z",
  },
  {
    targetId: "doc_2",
    details: '{"allowDevisEdition":true}',
    createdAt: "2026-10-11T09:00:00.000Z",
  },
])
assert(decisions.get("doc_1") === false, "le dernier journal de ce devis l'emporte")
assert(decisions.get("doc_2") === true, "un autre devis garde sa propre autorisation")

assert(quoteKeepsOwnIdentity("devis") && quoteKeepsOwnIdentity("devis_do"), "un devis garde son identité")
assert(!quoteKeepsOwnIdentity("contrat") && !quoteKeepsOwnIdentity("avenant"), "un contrat peut suivre la fiche")
assert(documentSyncsAccountIdentity("contrat") && documentSyncsAccountIdentity("avenant"), "le contrat aligne le compte")
assert(!documentSyncsAccountIdentity("devis") && !documentSyncsAccountIdentity("devis_do"), "le devis n'aligne pas le compte")
const quoteIdentity = overlayAccountIdentityOnDocument(
  "devis_do",
  { email: "chantier@example.com", raisonSociale: "Chantier SAS" },
  { email: "compte@example.com", raisonSociale: "Compte SAS" }
)
assert(quoteIdentity.email === "chantier@example.com", "le devis DO garde son email")
assert(quoteIdentity.raisonSociale === "Chantier SAS", "le devis DO garde sa raison sociale")
const contractIdentity = overlayAccountIdentityOnDocument(
  "contrat",
  { email: "ancien@example.com", raisonSociale: "Ancienne SAS" },
  { email: "compte@example.com", raisonSociale: "Compte SAS" }
)
assert(contractIdentity.email === "compte@example.com", "le contrat affiche l'email du compte")
assert(contractIdentity.raisonSociale === "Compte SAS", "le contrat affiche la raison sociale du compte")

const gestionRoute = read("../app/api/gestion/documents/[id]/route.ts")
const editionRoute = read("../app/api/gestion/documents/[id]/edition/route.ts")
const clientRoute = read("../app/api/documents/[id]/route.ts")
const ficheRoute = read("../app/api/gestion/clients/[id]/route.ts")
const fiche = read("../app/gestion/clients/[id]/page.tsx")
const clientPage = read("../app/espace-client/documents/[id]/page.tsx")
const button = read("../components/gestion/ModifierDevisButton.tsx")
const pdfRoute = read("../app/api/documents/[id]/pdf/route.ts")
const exportRoute = read("../app/api/documents/export-all-pdf/route.ts")
const authorizeButton = read("../components/gestion/AutoriserDevisButton.tsx")
const activityLabel = read("../lib/admin-activity-label.ts")
const devisDoRoute = read("../app/api/gestion/clients/[id]/devis-do/route.ts")

assert(gestionRoute.includes("documentSyncsAccountIdentity"), "la gestion n'aligne le compte que pour un contrat")
assert(gestionRoute.includes("overlayAccountIdentityOnDocument"), "la gestion laisse l'identité du devis")
assert(clientRoute.includes("documentSyncsAccountIdentity"), "l'espace client n'aligne le compte que pour un contrat")
assert(!pdfRoute.includes("document.user.email"), "le PDF du devis garde l'email du document")
assert(!exportRoute.includes("doc.user.email"), "l'export PDF garde l'email du devis")
assert(gestionRoute.includes("isGestionEditableDocumentType"), "la gestion accepte le devis")
assert(gestionRoute.includes("alignDoDevisStoredData"), "le devis DO aligne l'adresse et le montant")
assert(!gestionRoute.includes("payments.create"), "modifier un devis ne crée pas de paiement")
assert(!gestionRoute.includes("allocateNextContractNumber"), "modifier un devis ne prend pas un nouveau numéro")
assert(clientRoute.includes("getDocumentDevisEdition"), "l'espace client lit l'autorisation de ce devis")
assert(clientRoute.includes("isClientQuoteEditionLocked"), "l'espace client refuse un devis non autorisé")
assert(clientRoute.includes("isContractCoverageLocked"), "l'espace client respecte l'autorisation de ce devis")
const coverageRefusal = clientRoute.indexOf("Contrat en vigueur : la modification est verrouillée.")
const identitySync = clientRoute.lastIndexOf("syncUserFromDocumentMergedData")
assert(
  coverageRefusal >= 0 && identitySync > coverageRefusal,
  "un contrat en vigueur est refusé avant d'aligner le compte"
)
assert(
  !clientRoute.includes('"activites" in filtered || "chiffreAffaires" in filtered'),
  "le verrou ne se limite plus aux activités et au chiffre d'affaires"
)
assert(clientRoute.includes("allowDevisEdition"), "le document indique si la modification est autorisée")
assert(ficheRoute.includes("collectDocumentDevisEditionDecisions"), "la fiche distingue l'autorisation de chaque devis")
assert(editionRoute.includes("DOCUMENT_DEVIS_EDITION_ACTION"), "l'autorisation est enregistrée sur le devis")
assert(editionRoute.includes("isPerDocumentDevisEditionType"), "seuls les devis et contrats reçoivent cette autorisation")
assert(
  fiche.includes("Un devis dommage ouvrage a sa propre autorisation."),
  "la fiche annonce l'autorisation du devis dommage ouvrage"
)
assert(fiche.includes("Ouvert par l'autorisation générale"), "la fiche distingue l'autorisation héritée")
assert(fiche.includes("devisEditionSource: \"document\""), "un réglage sur ce devis remplace l'héritage")
assert(ficheRoute.includes("devisEditionSource"), "la fiche indique si l'autorisation est héritée")
assert(ficheRoute.includes("doLeadId"), "la fiche pointe la demande DO")
assert(activityLabel.includes("documentDevisEditionActivityLabel"), "le journal nomme le devis autorisé")
assert(devisDoRoute.includes("applyPendingDoQuoteCorrection"), "la correction réécrit le questionnaire affiché")
assert(!devisDoRoute.includes("payments.create"), "corriger le devis DO ne crée pas de paiement")
assert(!devisDoRoute.includes("allocateNextContractNumber"), "corriger le devis DO n'ouvre pas de numéro")
assert(fiche.includes("Retirer l'autorisation générale"), "la fiche retire l'autorisation générale")
assert(fiche.includes("Elle ouvre aussi les nouveaux devis."), "la fiche explique l'effet sur les nouveaux devis")
assert(fiche.includes("AutoriserDevisButton"), "la fiche autorise chaque devis")
assert(!fiche.includes("Autoriser la modification du devis"), "la fiche n'autorise plus tous les devis d'un coup")
assert(fiche.includes("ModifierDevisButton"), "la fiche ouvre la modification du devis")
assert(fiche.includes('d.type === "devis" || d.type === "devis_do"'), "le bouton vise les devis de la fiche")
assert(clientPage.includes("isClientQuoteEditionLocked"), "l'écran client ferme le devis non autorisé")
assert(clientPage.includes("isContractCoverageLocked"), "l'écran client débloque le contrat autorisé")
assert(
  fiche.includes("Un devis décennale se modifie dans l&apos;espace client."),
  "la fiche dit que le devis décennale est modifiable"
)
assert(
  fiche.includes("Le client peut aussi supprimer") &&
    fiche.includes("un devis ou un contrat tant que le paiement n&apos;est pas effectué."),
  "la fiche rappelle la suppression d'un devis ou d'un contrat impayé"
)
assert(
  fiche.includes("Chaque devis dommage ouvrage a sa propre autorisation"),
  "la fiche garde le verrou du devis dommage ouvrage"
)
assert(button.includes("ne changent pas le compte de connexion"), "le devis prévient que le compte reste inchangé")
assert(clientPage.includes("ne modifient pas l&apos;email de connexion"), "l'écran client prévient que le compte reste inchangé")
assert(button.includes("Modifier le devis"), "le bouton annonce la modification du devis")
assert(button.includes("Enregistrer le devis"), "l'enregistrement met à jour le devis ouvert")
assert(!button.includes("payments.create"), "le bouton ne crée pas de paiement")
assert(authorizeButton.includes("Autoriser ce devis"), "le bouton autorise ce devis")
assert(authorizeButton.includes("/edition"), "le bouton enregistre l'autorisation de ce devis")

console.log("Modification devis fiche : OK")
