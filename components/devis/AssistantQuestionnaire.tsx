"use client"

import { useEffect, useId, useRef, useState } from "react"
import { IncidentNotice } from "@/components/IncidentNotice"
import { reportClientIncident, type ClientIncident } from "@/lib/client-incident"
import {
  normalizeQuestionnaireAnswer,
  quoteQuestions,
  type QuestionnaireAnswers,
  type QuoteQuestionnaireProduct,
} from "@/lib/quote-questionnaire"

const primary = "rounded-xl bg-blue-700 px-4 py-2 font-semibold text-white hover:bg-blue-800"
const secondary = "rounded-xl border border-slate-400 bg-white px-4 py-2 font-medium text-slate-900 hover:bg-slate-50"
const field = "w-full rounded-xl border border-slate-400 bg-white px-3 py-2 text-slate-900"

function searchKey(value: string) {
  return value.trim().toLocaleLowerCase("fr").normalize("NFD").replace(/\p{Diacritic}/gu, "")
}

export function AssistantQuestionnaire({
  product, initial, onApply,
}: {
  product: QuoteQuestionnaireProduct
  initial: QuestionnaireAnswers
  onApply: (answers: QuestionnaireAnswers) => void
}) {
  const [open, setOpen] = useState(false)
  const [applied, setApplied] = useState(false)
  const start = useRef<HTMLButtonElement>(null)
  const titleId = useId()
  return (
    <section aria-labelledby={titleId} className="mb-6 space-y-3 rounded-2xl border border-blue-200 bg-blue-50 p-4 text-slate-900 sm:p-5">
      <h2 id={titleId} className="font-semibold">Assistant IA du questionnaire</h2>
      <p className="text-sm">Répondez aux questions principales une par une. Vous pourrez vérifier les réponses avant de les reporter dans le devis.</p>
      {open ? (
        <Questionnaire
          product={product}
          initial={initial}
          onClose={() => {
            setOpen(false)
            requestAnimationFrame(() => start.current?.focus())
          }}
          onApply={(answers) => {
            onApply(answers)
            setApplied(true)
            setOpen(false)
            requestAnimationFrame(() => start.current?.focus())
          }}
        />
      ) : (
        <button type="button" ref={start} className={primary} onClick={() => { setOpen(true); setApplied(false) }}>
          Ouvrir le questionnaire guidé
        </button>
      )}
      {applied && <p role="status" className="text-sm">Réponses reportées. Vérifiez le devis et complétez les champs restants avant de le valider.</p>}
    </section>
  )
}

function Questionnaire({
  product, initial, onApply, onClose,
}: {
  product: QuoteQuestionnaireProduct
  initial: QuestionnaireAnswers
  onApply: (answers: QuestionnaireAnswers) => void
  onClose: () => void
}) {
  const questions = quoteQuestions(product)
  const [position, setPosition] = useState(0)
  const [draft, setDraft] = useState(initial)
  const [confirmed, setConfirmed] = useState<QuestionnaireAnswers>({})
  const [query, setQuery] = useState("")
  const [error, setError] = useState("")
  const [explanation, setExplanation] = useState<{ text: string; source: "ia" | "guide" } | null>(null)
  const [incident, setIncident] = useState<ClientIncident | null>(null)
  const [loading, setLoading] = useState(false)
  const pending = useRef<AbortController | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const fieldId = useId()
  const question = questions[position]
  const value = question ? draft[question.id] : undefined
  const selected = Array.isArray(value) ? value : []
  const search = searchKey(query)
  const matchingActivities = question?.kind === "multiple"
    ? question.choices.filter((choice) => searchKey(choice.label).includes(search))
    : []
  const selectedQuestions = questions.filter(({ id }) => confirmed[id] !== undefined)

  useEffect(() => { heading.current?.focus() }, [position])
  useEffect(() => () => pending.current?.abort(), [])

  function move(next: number) {
    pending.current?.abort()
    setPosition(next)
    setQuery("")
    setError("")
    setExplanation(null)
    setIncident(null)
    setLoading(false)
  }

  function advance(skip = false) {
    if (!question) return
    const answer = skip ? null : normalizeQuestionnaireAnswer(question, value)
    if (!skip && answer === null) {
      setError(question.kind === "number"
        ? `Saisissez un montant ou un nombre valide (minimum ${question.min.toLocaleString("fr-FR")}${question.step > 1 ? `, par pas de ${question.step.toLocaleString("fr-FR")}` : ""}), ou passez la question.`
        : "Sélectionnez une réponse ou passez la question.")
      return
    }
    setConfirmed((previous) => {
      const next = { ...previous }
      if (answer === null) delete next[question.id]
      else next[question.id] = answer
      return next
    })
    move(position + 1)
  }

  async function explain() {
    if (!question || loading) return
    const controller = new AbortController()
    pending.current = controller
    setLoading(true)
    setIncident(null)
    let status: number | undefined
    const showFallback = () => {
      setExplanation({ text: question.help, source: "guide" })
      if (status !== 429) setIncident(reportClientIncident("explication-devis", status))
    }
    const timer = window.setTimeout(() => {
      if (controller.signal.aborted) return
      controller.abort()
      showFallback()
      setLoading(false)
    }, 6500)
    try {
      const response = await fetch("/api/questionnaire/explication", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ product, questionId: question.id }),
        signal: controller.signal,
      })
      status = response.status
      if (!response.ok) throw new Error("Explication indisponible")
      const result = await response.json() as { explanation?: unknown; source?: unknown; degraded?: unknown }
      if (result?.degraded === true) throw new Error("Explication indisponible")
      if (typeof result.explanation !== "string" || !result.explanation) throw new Error("Explication vide")
      if (!controller.signal.aborted) setExplanation({ text: result.explanation, source: result.source === "ia" ? "ia" : "guide" })
    } catch {
      if (!controller.signal.aborted) showFallback()
    } finally {
      window.clearTimeout(timer)
      if (!controller.signal.aborted) setLoading(false)
    }
  }

  function setValue(value: string | string[]) {
    if (!question) return
    setDraft((previous) => ({ ...previous, [question.id]: value }))
    setError("")
  }

  return (
    <div className="space-y-4 rounded-xl border border-blue-200 bg-white p-3 sm:p-4">
      {question ? (
        <>
          <p className="text-sm font-semibold">Question {position + 1} sur {questions.length}</p>
          <h3 ref={heading} tabIndex={-1} className="font-semibold"><label htmlFor={fieldId}>{question.label}</label></h3>
          {question.kind === "number" ? (
            <input id={fieldId} inputMode="numeric" value={typeof value === "string" ? value : ""} onChange={(event) => setValue(event.target.value)} className={field} />
          ) : question.kind === "choice" ? (
            <select id={fieldId} className={field} value={typeof value === "string" ? value : ""} onChange={(event) => setValue(event.target.value)}>
              <option value="">Choisir une réponse</option>
              {question.choices.map((choice) => <option key={choice.value} value={choice.value}>{choice.label}</option>)}
            </select>
          ) : (
            <>
              <input id={fieldId} placeholder="Rechercher une activité" className={field} value={query} onChange={(event) => setQuery(event.target.value)} />
              <p className="text-sm">{selected.length} sur {question.max} sélectionnées{selected.length > 0 ? ` : ${selected.join(", ")}` : "."}</p>
              <div className="max-h-44 space-y-1 overflow-y-auto rounded-lg border border-slate-200 p-2">
                {matchingActivities.length === 0 && <p className="text-sm">Aucune activité trouvée. Modifiez la recherche ou passez cette question.</p>}
                {matchingActivities.map((choice) => (
                    <label className="flex items-start gap-2 text-sm" key={choice.value}>
                      <input type="checkbox" className="mt-1" checked={selected.includes(choice.value)}
                        disabled={!selected.includes(choice.value) && selected.length >= question.max}
                        onChange={(event) => setValue(event.target.checked ? [...selected, choice.value] : selected.filter((item) => item !== choice.value))} />
                      {choice.label}
                    </label>
                  ))}
              </div>
            </>
          )}
          {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
          <button type="button" onClick={() => void explain()} disabled={loading} className={secondary}>
            {loading ? "Explication en cours…" : "Expliquer cette question"}
          </button>
          {explanation && <p role="status" className="rounded-lg bg-blue-50 p-3 text-sm"><strong>{explanation.source === "ia" ? "Explication IA : " : "Aide du formulaire : "}</strong>{explanation.text}</p>}
          {incident && <IncidentNotice incident={incident} />}
          <p className="text-xs text-slate-600">Pour l’explication, seule la question est envoyée au service IA, jamais vos réponses.</p>
          <div className="flex flex-wrap gap-2">
            {position > 0 && <button type="button" className={secondary} onClick={() => move(position - 1)}>Précédente</button>}
            <button type="button" className={secondary} onClick={() => advance(true)}>Passer cette question</button>
            <button type="button" className={primary} onClick={() => advance()}>Valider la réponse</button>
          </div>
        </>
      ) : (
        <>
          <h3 ref={heading} tabIndex={-1} className="font-semibold">Vérifiez vos réponses</h3>
          {selectedQuestions.length ? (
            <dl className="space-y-2 text-sm">
              {selectedQuestions.map((item) => {
                const answer = confirmed[item.id]
                const label = item.kind === "choice" ? item.choices.find((choice) => choice.value === answer)?.label
                  : item.kind === "multiple" && Array.isArray(answer) ? answer.join(", ")
                  : Number(answer).toLocaleString("fr-FR")
                return <div key={item.id}><dt className="font-semibold">{item.label}</dt><dd>{label}</dd></div>
              })}
            </dl>
          ) : <p className="text-sm">Aucune réponse à reporter. Vous pouvez revenir en arrière ou continuer avec le formulaire.</p>}
          <div className="flex flex-wrap gap-2">
            <button type="button" className={secondary} onClick={() => move(position - 1)}>Précédente</button>
            {selectedQuestions.length > 0 && <button type="button" className={primary} onClick={() => onApply(confirmed)}>Reporter dans le formulaire</button>}
          </div>
        </>
      )}
      <button type="button" className="text-sm font-semibold text-blue-800 underline" onClick={onClose}>Fermer et utiliser le formulaire</button>
    </div>
  )
}
