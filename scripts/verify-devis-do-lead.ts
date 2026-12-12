import { readFileSync } from "node:fs"
import {
  DO_DEVIS_LEADS_SECTION_ID,
  doDevisLeadGestionUrl,
  doDevisLeadRowId,
  leadHasIssuedDoQuote,
  leadIdFromDoDevisRowHash,
  doLeadMatchesSearch,
  readDoLeadChantier,
  readDoLeadCompanyName,
  selectDoDevisDashboardActions,
  sortRequestsByArrival,
  visibleDoDevisLeads,
} from "../lib/devis-do-lead"

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message)
}

const company = readDoLeadCompanyName(
  JSON.stringify({ raisonSociale: "  SCA   Démo  ", typeOuvrage: "immeuble_logements" })
)
assert(company === "SCA Démo", "la raison sociale est nettoyée")
assert(readDoLeadCompanyName("pas du json") === null, "un JSON invalide ne donne pas de société")
assert(readDoLeadCompanyName(JSON.stringify({ raisonSociale: "   " })) === null, "une société vide reste vide")
assert(
  readDoLeadCompanyName(JSON.stringify({ raisonSociale: "A".repeat(200) }))?.length === 160,
  "la raison sociale est limitée à 160 caractères"
)

const lead = { email: "prospect@example.com", raisonSociale: "SCA Démo" }
assert(doLeadMatchesSearch(lead, ""), "une recherche vide garde la demande")
assert(doLeadMatchesSearch(lead, "PROSPECT"), "la recherche retrouve l'e-mail")
assert(doLeadMatchesSearch(lead, "demo"), "la recherche ignore les accents")
assert(!doLeadMatchesSearch(lead, "autre-societe"), "une autre société ne correspond pas")

const chantierRaw = JSON.stringify({
  raisonSociale: "SCA Démo",
  typeOuvrage: "immeuble_logements",
  destinationConstruction: "exploitation_directe",
  ville: "Paris",
  villeConstruction: "Lyon",
  telephone: "06 12 34 56 78",
})
const chantier = readDoLeadChantier(chantierRaw)
assert(chantier.typeOuvrage === "Immeuble logements collectifs", "le type d'ouvrage est en français")
assert(chantier.destination === "Exploitation directe", "la destination est en français")
assert(chantier.ville === "Lyon", "la ville du chantier est préférée à la ville du siège")
assert(chantier.telephone === "06 12 34 56 78", "le téléphone est repris")
assert(readDoLeadChantier(JSON.stringify({ typeOuvrage: "code_inconnu" })).typeOuvrage === null, "un code inconnu n'est pas affiché brut")
assert(
  doLeadMatchesSearch({ email: "prospect@example.com", chantier }, "logements"),
  "la recherche retrouve le type d'ouvrage"
)
assert(
  doLeadMatchesSearch({ email: "prospect@example.com", chantier }, "061234"),
  "la recherche retrouve le téléphone"
)

const waitingLeads = [
  { email: "prospect@example.com", raisonSociale: "SCA Démo" },
  { email: "deja@example.com", raisonSociale: "Déjà client" },
]
const known = new Set(["deja@example.com"])
assert(
  visibleDoDevisLeads(waitingLeads, known, "").length === 1,
  "sans recherche, l'inbox laisse de côté une demande qui a déjà une fiche"
)
assert(
  visibleDoDevisLeads(waitingLeads, known, "", null, true).length === 2,
  "la liste complète garde la demande qui a déjà une fiche"
)
assert(leadHasIssuedDoQuote("Deja@example.com", new Set(["deja@example.com"])), "un devis émis se reconnaît à l'e-mail")
assert(!leadHasIssuedDoQuote("prospect@example.com", new Set(["deja@example.com"])), "sans devis, pas de voyant")
assert(
  visibleDoDevisLeads(waitingLeads, known, "deja").some((item) => item.email === "deja@example.com"),
  "la recherche retrouve une demande déjà rattachée à une fiche"
)
assert(
  visibleDoDevisLeads(
    [
      { id: "lead_do_deja01", email: "deja@example.com", raisonSociale: "Déjà client" },
      { id: "lead_do_prospect", email: "prospect@example.com", raisonSociale: "SCA Démo" },
    ],
    known,
    "",
    "lead_do_deja01"
  ).some((item) => item.id === "lead_do_deja01"),
  "le lien direct réaffiche la demande même si la fiche existe"
)
assert(leadIdFromDoDevisRowHash("#demande-do-lead_do_deja01") === "lead_do_deja01", "le hash de ligne donne l'identifiant")
assert(leadIdFromDoDevisRowHash("#demandes-devis-do") === null, "le hash du bloc ne désigne pas une ligne")
const orderedWaiting = visibleDoDevisLeads(
  [
    { email: "recent@example.com", createdAt: "2026-10-02T00:00:00.000Z" },
    { email: "ancien@example.com", createdAt: "2026-10-01T00:00:00.000Z" },
  ],
  new Set<string>(),
  ""
)
assert(orderedWaiting[0]?.email === "ancien@example.com", "la liste d'attente commence par la demande la plus ancienne")
assert(orderedWaiting[1]?.email === "recent@example.com", "la demande plus récente arrive ensuite")
const sameInstantRows = [
  { id: "a", createdAt: "2026-10-01T00:00:00.000Z" },
  { id: "b", createdAt: "2026-10-01T00:00:00.000Z" },
]
assert(
  sortRequestsByArrival(sameInstantRows).map((row) => row.id).join(",") === "a,b",
  "deux demandes à la même heure gardent leur ordre"
)
const undatedRows: Array<{ id: string; createdAt?: string | null }> = [{ id: "x" }, { id: "y" }]
assert(
  sortRequestsByArrival(undatedRows).map((row) => row.id).join(",") === "x,y",
  "sans date, l'ordre reçu est conservé"
)
assert(
  sortRequestsByArrival([
    { id: "sans", createdAt: null },
    { id: "ancien", createdAt: "2026-10-01T00:00:00.000Z" },
  ]).map((row) => row.id).join(",") === "ancien,sans",
  "une demande sans date ne passe pas devant la plus ancienne"
)

const now = new Date("2026-10-09T16:00:00.000Z")
const recentId = "cldo00000000000000000001"
const olderId = "cldo00000000000000000002"
const knownId = "cldo00000000000000000003"
const lateId = "cldo00000000000000000099"
const actions = selectDoDevisDashboardActions(
  [
    {
      id: olderId,
      email: "ancien@example.com",
      data: JSON.stringify({ raisonSociale: "Ancien" }),
      createdAt: new Date("2026-10-08T16:00:00.000Z"),
    },
    {
      id: recentId,
      email: "prospect@example.com",
      data: JSON.stringify({ raisonSociale: "SCA Démo" }),
      createdAt: new Date("2026-10-09T15:30:00.000Z"),
    },
    {
      id: knownId,
      email: "deja@example.com",
      data: JSON.stringify({ raisonSociale: "Déjà client" }),
      createdAt: new Date("2026-10-09T12:00:00.000Z"),
    },
    {
      id: "cldo00000000000000000004",
      email: "   ",
      data: JSON.stringify({ raisonSociale: "Sans email" }),
      createdAt: new Date("2026-10-09T12:00:00.000Z"),
    },
    {
      id: lateId,
      email: "vieux@example.com",
      data: JSON.stringify({ raisonSociale: "Trop ancien" }),
      createdAt: new Date("2026-10-01T15:00:00.000Z"),
    },
    {
      id: "cldo00000000000000000080",
      email: "attente@example.com",
      data: JSON.stringify({ raisonSociale: "En attente" }),
      createdAt: new Date(now.getTime() - 80 * 60 * 60 * 1000),
    },
    ...Array.from({ length: 5 }, (_, index) => ({
      id: `cldo0000000000000000001${index}`,
      email: `extra${index}@example.com`,
      data: JSON.stringify({ raisonSociale: `Extra ${index}` }),
      createdAt: new Date(now.getTime() - (index + 2) * 60 * 60 * 1000),
    })),
  ],
  new Set(["deja@example.com"]),
  now
)

const oldestInWindowId = "cldo00000000000000000080"
const recentAction = actions.find((action) => action.leadId === recentId)
assert(actions[0]?.id === `lead-do-${oldestInWindowId}`, "la demande la plus ancienne de la fenêtre est en tête")
assert(actions[0]?.priority === "high" && (actions[0]?.ageHours ?? 0) >= 72, "une demande de plus de 72 heures passe en priorité haute")
assert(actions.at(-1)?.id === `lead-do-${recentId}`, "la demande la plus récente arrive en dernier")
assert(recentAction?.description === "SCA Démo — prospect@example.com", "l'action nomme la société et l'e-mail")
assert(recentAction?.href === `#${doDevisLeadRowId(recentId)}`, "l'action pointe vers la ligne")
assert(recentAction?.kind === "do_devis_pending", "l'action est une demande devis DO")
assert(recentAction?.leadId === recentId, "l'action porte l'identifiant de la demande")
assert(recentAction?.priority === "medium", "une demande du jour n'est pas marquée urgente")
assert(actions.some((action) => action.id === `lead-do-${olderId}`), "une demande de la semaine reste visible")
assert(!actions.some((action) => action.description.includes("Déjà client")), "une fiche déjà ouverte n'est pas une action")
assert(!actions.some((action) => action.description.includes("Trop ancien")), "une demande de plus de 7 jours n'est pas une action")
assert(!actions.some((action) => action.description.includes("Sans email")), "une demande sans e-mail est ignorée")
assert(actions.length === 8, "la liste d'actions reste plafonnée")

assert(
  doDevisLeadGestionUrl("https://www.optimum-assurance.fr/", recentId) ===
    `https://www.optimum-assurance.fr/gestion#demande-do-${recentId}`,
  "le mail pointe vers la ligne de la demande"
)
assert(
  doDevisLeadGestionUrl("https://www.optimum-assurance.fr", "mauvais id") ===
    `https://www.optimum-assurance.fr/gestion#${DO_DEVIS_LEADS_SECTION_ID}`,
  "un identifiant illisible retombe sur le bloc"
)

const alert = readFileSync(new URL("../lib/devis-alert.ts", import.meta.url), "utf8")
const route = readFileSync(new URL("../app/api/devis-dommage-ouvrage/route.ts", import.meta.url), "utf8")
const dashboard = readFileSync(new URL("../app/api/gestion/dashboard/route.ts", import.meta.url), "utf8")
const page = readFileSync(new URL("../app/gestion/page.tsx", import.meta.url), "utf8")
const search = readFileSync(new URL("../app/api/gestion/clients/search/route.ts", import.meta.url), "utf8")
const quickSearch = readFileSync(new URL("../components/gestion/ClientQuickSearch.tsx", import.meta.url), "utf8")

assert(alert.includes("doDevisLeadGestionUrl"), "l'alerte construit le lien de gestion")
assert(alert.includes('params.type === "dommage_ouvrage"'), "le lien de gestion est réservé au devis DO")
assert(alert.includes("Ouvrir la demande dans la gestion"), "l'alerte affiche le lien vers la demande")
assert(alert.includes("return [getOwnerAlertEmail()]"), "l'alerte part sur une seule adresse")
assert(alert.includes("return DEFAULT_PUBLIC_CONTACT_EMAIL"), "sans adresse personnelle, l'alerte reste sur info@")
assert(route.includes("gestionLeadId: lead.id") && route.includes("notifyRequest(project,"), "la demande enregistrée transmet son identifiant à l'alerte")
assert(!route.includes("user.create"), "enregistrer un devis DO ne crée pas de fiche")

assert(dashboard.includes("ficheSectionHref"), "la fiche s'ouvre sur la section de l'action")
assert(dashboard.includes('"#signature-contrat"'), "une signature en attente ouvre le bloc signature")
assert(dashboard.includes('"#assurances-client"'), "un contrat non payé ouvre les assurances de la fiche")
assert(dashboard.includes("#lead-decennale-"), "un lead décennale ouvre sa ligne")
assert(dashboard.includes("#lead-rc-"), "un lead RC ouvre sa ligne")
assert(!dashboard.includes("ficheClientHref"), "l'action ne coupe plus l'ancre de la fiche")
assert(page.includes("focusQuery"), "l'action de liste filtre la recherche sur le client")
assert(page.includes("id={`lead-decennale-${l.id}`}"), "la ligne décennale a une ancre")
const inbox = readFileSync(new URL("../lib/new-devis-inbox.ts", import.meta.url), "utf8")
assert(inbox.includes("lead-decennale-${lead.id}"), "Voir ouvre la ligne décennale, pas seulement le bloc")
assert(inbox.includes("lead-rc-${lead.id}"), "Voir ouvre la ligne RC")
assert(inbox.includes("lead-etude-${lead.id}"), "Voir ouvre la ligne étude")
assert(inbox.includes("lead-titre-${lead.id}"), "Voir ouvre la ligne assurance titre")
assert(quickSearch.includes("#assurances-client"), "la recherche de contrat ouvre les assurances")

assert(dashboard.includes("selectDoDevisDashboardActions"), "le tableau de bord prépare les actions devis DO")
assert(
  dashboard.includes("[...doDevisActionsVisible, ...dashboardActionsVisible]"),
  "les demandes DO restent en tête des actions du jour"
)
assert(!dashboard.includes("sendClientAccessEmail"), "ouvrir le tableau de bord n'envoie pas d'accès client")
assert(!dashboard.includes("create-from-lead"), "ouvrir le tableau de bord ne crée pas de fiche")

assert(page.includes("Société"), "le tableau affiche la société")
assert(page.includes("visibleDoDevisLeads"), "la recherche de la page inclut les demandes DO")
assert(page.includes("leadIdFromDoDevisRowHash"), "la page ouvre la ligne désignée par le lien")
assert(page.includes("openedDoLeadId"), "la ligne ouverte reste visible malgré la fiche")
assert(page.includes("DO_DEVIS_LEADS_SECTION_ID"), "le bloc des demandes a une ancre")
assert(page.includes('handleCreateLeadAccount(d.id, "dommage_ouvrage")'), "la fiche se crée encore par le bouton")
assert(page.includes("do_devis_pending"), "l'action du jour ouvre la ligne sans créer de compte")
assert(page.includes("Préparer le devis"), "la ligne prépare le devis déjà présent")
assert(page.includes("prefillDevisDoFromLead"), "le préremplissage réutilise le formulaire de contrat")
assert(page.includes("openedDoLeadId, true"), "la liste complète garde les demandes qui ont une fiche")
assert(page.includes("Devis émis"), "le voyant vert nomme le devis déjà émis")
assert(page.includes("Aucune demande."), "une liste vide le dit")
assert(dashboard.includes("fetchDoQuotedEmails"), "le tableau repère les e-mails qui ont déjà un devis")
assert(dashboard.includes("hasDevis: submissionKey ? Boolean(contract) : leadHasIssuedDoQuote"), "le devis émis est attribué au chantier identifié")
const doLeadQuery = dashboard.slice(
  dashboard.indexOf("devisDommageOuvrageLead.findMany"),
  dashboard.indexOf("devisDommageOuvrageLead.findMany") + 220
)
assert(doLeadQuery.includes("DASH_LIST_LIMIT"), "toutes les demandes DO sont lues, dans la limite du tableau")
assert(!doLeadQuery.includes("take: 50"), "les demandes DO ne sont plus coupées à 50")
assert(page.includes(">Chantier<"), "le tableau affiche le chantier")
assert(
  page.includes('handleCreateLeadAccount(a.leadId ?? "", "dommage_ouvrage")'),
  "créer le compte depuis l'action du jour reste un clic"
)
assert(page.includes("Demandes DO"), "un accès rapide mène au bloc")

assert(search.includes("doLeadMatchesSearch"), "la recherche rapide retrouve les demandes")
assert(search.includes("devisDoLeads"), "la recherche rapide renvoie les demandes à part des fiches")
assert(!search.includes("user.create"), "la recherche ne crée pas de fiche")
assert(quickSearch.includes("Demande devis"), "la recherche rapide distingue la demande d'une fiche")
assert(quickSearch.includes('lead.href.startsWith("/gestion#")'), "la recherche rapide n'ouvre pas une fausse fiche")

console.log("Demandes devis DO : OK")
