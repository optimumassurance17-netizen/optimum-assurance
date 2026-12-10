import { readFileSync } from "node:fs"
import { isValidIban } from "../lib/iban"
import {
  decennaleCanStartFollowingDebit,
  nextInstallmentToCollect,
  readSepaIbanFromMetadata,
  scheduleNextSepaDue,
  sepaMandateIsUsable,
} from "../lib/sepa-schedule"

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message)
}

const stored = readSepaIbanFromMetadata(
  JSON.stringify({
    type: "decennale_premier_trimestre",
    iban: "FR76 3000 6000 0112 3456 7890 189",
    titulaireCompte: "SCA Démo",
    primeAnnuelle: "1200",
    periodicite: "mensuel",
  })
)
assert(stored?.titulaire === "SCA Démo", "le titulaire du paiement carte est relu")
assert(stored?.primeAnnuelle === 1200, "la prime du paiement carte est relue")
assert(stored?.periodicite === "mensuel", "le rythme mensuel est relu")
assert(stored != null && isValidIban(stored.iban), "l'IBAN du paiement carte est valide")
assert(readSepaIbanFromMetadata(JSON.stringify({ iban: "FR00" })) == null, "un IBAN invalide n'ouvre pas de mandat")

const now = new Date("2026-12-03T08:00:00.000Z")
const overdue = scheduleNextSepaDue({
  now,
  anchor: new Date("2026-01-15T00:00:00.000Z"),
  periodicite: "mensuel",
  nextInstallmentNumber: 2,
})
assert(overdue.getTime() === now.getTime(), "une échéance déjà passée part au prochain passage, une seule fois")

const upcoming = scheduleNextSepaDue({
  now,
  anchor: new Date("2026-12-01T00:00:00.000Z"),
  periodicite: "mensuel",
  nextInstallmentNumber: 2,
})
assert(upcoming.toISOString().startsWith("2027-01-01"), "une échéance future attend sa date")
assert(
  nextInstallmentToCollect({ openingSettled: true, sepaPaidCount: 0, explicitPaid: [1] }) === 2,
  "après le premier paiement, le prélèvement vise l'échéance 2"
)
assert(
  nextInstallmentToCollect({ openingSettled: true, sepaPaidCount: 1, explicitPaid: [1, 3] }) === 4,
  "les échéances déjà réglées sont sautées"
)

const recentUnpaid = decennaleCanStartFollowingDebit({
  hasContract: true,
  pendingSignature: false,
  mandatePresent: false,
  firstPaymentDone: false,
  certificateAvailable: false,
  contractCreatedAt: new Date("2026-12-02T08:00:00.000Z"),
  now,
})
assert(recentUnpaid === false, "un contrat tout juste signé passe encore par le paiement carte")

const running = decennaleCanStartFollowingDebit({
  hasContract: true,
  pendingSignature: false,
  mandatePresent: false,
  firstPaymentDone: false,
  certificateAvailable: true,
  contractCreatedAt: new Date("2026-12-02T08:00:00.000Z"),
  now,
})
assert(running, "un contrat déjà en cours peut enregistrer l'IBAN des prélèvements")
assert(
  decennaleCanStartFollowingDebit({
    hasContract: true,
    pendingSignature: true,
    mandatePresent: false,
    firstPaymentDone: true,
    certificateAvailable: false,
    contractCreatedAt: new Date("2026-12-02T08:00:00.000Z"),
    now,
  }),
  "un nouveau devis en attente n'arrête pas les prélèvements d'un contrat déjà payé"
)
assert(sepaMandateIsUsable("mdt_1", null), "un mandat enregistré est conservé")
assert(sepaMandateIsUsable("mdt_1", "Mandat invalid") === false, "un mandat invalide peut être remplacé")
assert(sepaMandateIsUsable("mdt_1", null, "cancelled") === false, "un mandat annulé peut être remplacé")

const enroll = readFileSync(new URL("../lib/sepa-enroll.ts", import.meta.url), "utf8")
const excerpts = readFileSync(new URL("../lib/client-dossier-excerpt.ts", import.meta.url), "utf8")
assert(enroll.includes("loadUncoveredContratExcerpts"), "l'enrôlement part des contrats en cours")
assert(excerpts.includes("type = 'contrat'"), "l'enrôlement ne lit que les contrats")
assert(enroll.includes("loadUncoveredContratExcerpts(coveredUsers"), "un contrat qui a déjà un mandat n'est pas repris")
assert(excerpts.includes('"userId" NOT IN'), "les clients déjà mandatés sont exclus de la lecture")

const cron = readFileSync(new URL("../app/api/cron/sepa-trimestriel/route.ts", import.meta.url), "utf8")
assert(cron.includes("createSepaTrimestrePayment"), "le cron crée le paiement Mollie")
assert(cron.includes("enrollDecennaleContractsWithStoredIban"), "le cron ouvre le mandat des IBAN déjà connus")
assert(cron.includes('if (mandateStatus !== "valid") continue'), "Mollie exige un mandat valide pour un prélèvement ponctuel récurrent")
assert(cron.includes('mandateStatus === "invalid"'), "un mandat invalide n'est pas envoyé")

const client = readFileSync(new URL("../app/espace-client/page.tsx", import.meta.url), "utf8")
const form = readFileSync(new URL("../components/espace-client/MandatPrelevementForm.tsx", import.meta.url), "utf8")
assert(client.includes("MandatPrelevementForm"), "l'espace client enregistre l'IBAN des prélèvements suivants")
assert(form.includes("Signer le mandat SEPA"), "le bouton annonce la signature, pas une activation immédiate")
assert(form.includes("/api/client/sepa-mandat"), "le formulaire ouvre le mandat côté serveur")

console.log("Prélèvements SEPA : OK")
