import { ACTIVITES_AVEC_TARIFS } from "@/lib/activites-btp"
import { QUALITES_MAITRE_OUVRAGE, TYPES_OUVRAGE } from "@/lib/dommage-ouvrage-types"
import { CA_MINIMUM } from "@/lib/tarification"

export type QuoteQuestionnaireProduct = "decennale" | "do"
export type QuestionnaireAnswers = Record<string, string | string[]>

type Choice = { value: string; label: string }
type Question = { id: string; label: string; help: string } & (
  | { kind: "number"; min: number; step: number }
  | { kind: "choice"; choices: readonly Choice[] }
  | { kind: "multiple"; choices: readonly Choice[]; max: number }
)

const yesNo = [{ value: "oui", label: "Oui" }, { value: "non", label: "Non" }] as const
const questions: Record<QuoteQuestionnaireProduct, readonly Question[]> = {
  decennale: [
    { id: "chiffreAffaires", label: "Quel est votre chiffre d’affaires annuel ?", help: "Indiquez le montant annuel réel en euros. Le formulaire de devis applique un minimum déclaratif de 40 000 €.", kind: "number", min: CA_MINIMUM, step: 1000 },
    { id: "activites", label: "Quelles activités souhaitez-vous assurer ?", help: "Sélectionnez les activités que votre entreprise exerce réellement. Vérifiez le libellé précis dans le formulaire avant de calculer le devis.", kind: "multiple", max: 8, choices: [...new Set(ACTIVITES_AVEC_TARIFS.map(({ activite }) => activite))].map((activite) => ({ value: activite, label: activite })) },
    { id: "sinistres", label: "Combien de sinistres avez-vous eus ces cinq dernières années ?", help: "Indiquez le nombre déclaré sur cette période. En cas de doute, vérifiez votre relevé de sinistralité avant de valider la réponse.", kind: "number", min: 0, step: 1 },
    { id: "jamaisAssure", label: "Votre entreprise n’a-t-elle jamais été assurée en décennale ?", help: "Choisissez « Oui » si l’entreprise n’a jamais eu d’assurance décennale. Si elle a déjà été assurée, même si le contrat a pris fin, choisissez « Non ».", kind: "choice", choices: yesNo },
  ],
  do: [
    { id: "qualiteMaitreOuvrage", label: "En quelle qualité lancez-vous le chantier ?", help: "Le maître d’ouvrage est la personne ou la société qui fait réaliser les travaux. Choisissez la qualité qui décrit votre rôle dans le projet.", kind: "choice", choices: QUALITES_MAITRE_OUVRAGE },
    { id: "typeOuvrage", label: "Quel type de bâtiment est concerné ?", help: "Choisissez la catégorie qui décrit l’ouvrage. Une maison individuelle et un immeuble de plusieurs logements sont deux choix différents.", kind: "choice", choices: TYPES_OUVRAGE },
    { id: "surfaceConstruction", label: "Quelle est la surface de la construction (m²) ?", help: "Reprenez la surface du projet indiquée dans vos plans ou le permis. Si vous n’êtes pas sûr de la surface à déclarer, laissez la question de côté pour la vérifier.", kind: "number", min: 1, step: 1 },
    { id: "superficieOuvrage", label: "Quelle est la superficie totale de l’ouvrage (m²) ?", help: "Renseignez la superficie totale de l’ouvrage que vous souhaitez assurer. Ne supposez pas qu’elle est identique à la surface de construction si les documents distinguent les deux.", kind: "number", min: 1, step: 1 },
    { id: "coutTravauxVrd", label: "Quel est le coût des travaux et des VRD (€) ?", help: "Les VRD sont la voirie et les réseaux divers : accès et raccordements, par exemple. Indiquez le montant de ce poste dans vos devis. Les honoraires et études ont des lignes séparées.", kind: "number", min: 0, step: 1 },
  ],
}

export function isQuestionnaireProduct(value: unknown): value is QuoteQuestionnaireProduct {
  return value === "decennale" || value === "do"
}

export function quoteQuestions(product: QuoteQuestionnaireProduct): readonly Question[] {
  return questions[product]
}

export function normalizeQuestionnaireAnswer(question: Question, value: string | string[] | undefined): string | string[] | null {
  if (question.kind === "multiple") {
    if (!Array.isArray(value) || !value.length || value.length > question.max ||
      value.some((entry) => !question.choices.some((choice) => choice.value === entry))) return null
    return [...new Set(value)]
  }
  if (!value || typeof value !== "string") return null
  if (question.kind === "choice") return question.choices.some((choice) => choice.value === value) ? value : null
  if (!/^\d{1,12}$/.test(value)) return null
  const number = Number(value)
  return number >= question.min && (number - question.min) % question.step === 0 ? String(number) : null
}
