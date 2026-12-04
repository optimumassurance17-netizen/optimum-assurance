import { readFileSync } from "node:fs"
import { describeClientActivity, signatureFailureActivityLabel } from "../lib/admin-activity-label"
import { clientFacingSignatureFailure } from "../lib/esign/local-signature-fallback"

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message)
}

const finalize = readFileSync("lib/pending-signature-finalize.ts", "utf8")
assert(!finalize.includes("pendingSignature.delete({"), "la demande déjà supprimée par un autre envoi ne fait pas échouer la signature")
assert(finalize.includes("pendingSignature.deleteMany"), "la demande en attente est retirée sans erreur si elle a déjà disparu")
assert(
  /try \{\s*await collapseDecennaleContractDuplicates[\s\S]*?catch/.test(finalize),
  "le retrait des anciens contrats ne bloque pas la signature"
)

const doQuote = readFileSync("lib/esign/complete-do-quote-signature.ts", "utf8")
assert(/try \{\s*await logContractAction\(contractId, "do_quote_signed"[\s\S]*?catch/.test(doQuote), "le journal du devis DO ne fait pas échouer une signature réussie")

const route = readFileSync("app/api/sign/route.ts", "utf8")
assert((route.match(/recordSignatureFailure\(/g) ?? []).length === 2, "les deux échecs 500 sont journalisés")
assert(route.includes("clientFacingSignatureFailure"), "l'écran de signature affiche la cause, pas seulement une phrase générique")

const localSign = readFileSync("lib/esign/complete-local-signature.ts", "utf8")
assert(localSign.includes("signedPdfDocumentId"), "le contrat pointe vers le PDF signé")
assert(!localSign.includes("nextData[LOCAL_SIGNED_PDF_KEY] ="), "le PDF signé n'est plus copié dans le contrat")
assert(
  finalize.includes("select: { id: true, userId: true, type: true, createdAt: true }"),
  "reprendre un contrat déjà créé ne relit pas son PDF"
)
assert(
  clientFacingSignatureFailure(new Error("P2003")).includes("Détail : P2003"),
  "la cause courte est visible par le signataire"
)

const failureLog = readFileSync("lib/esign/sign-failure-log.ts", "utf8")
assert(failureLog.includes('targetType: "user"'), "l'échec apparaît sur la fiche du client")
assert(failureLog.includes("safeLogMessage"), "la cause journalisée est nettoyée des secrets")

assert(
  signatureFailureActivityLabel(JSON.stringify({ cause: "P2002 numero" })) === "Échec de la signature électronique : P2002 numero",
  "la fiche affiche la cause"
)
assert(signatureFailureActivityLabel(null) === "Échec de la signature électronique", "sans détail, le libellé reste lisible")
const [item] = describeClientActivity([
  {
    id: "log1",
    action: "signature_echec",
    adminEmail: "signature@system",
    createdAt: new Date("2026-12-04T09:00:00.000Z"),
    details: JSON.stringify({ cause: "connexion à la base coupée" }),
  },
])
assert(item?.actionLabel === "Échec de la signature électronique : connexion à la base coupée", "le journal de la fiche reprend la cause")

console.log("verify-signature-robuste: ok")
