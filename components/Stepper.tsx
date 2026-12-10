"use client"

const DECENNALE_STEPS = [
  { id: "devis", label: "Devis", path: "/devis" },
  { id: "souscription", label: "Souscription", path: "/souscription" },
  { id: "compte", label: "Compte", path: "/creer-compte" },
  { id: "signature", label: "Signature", path: "/signature" },
  { id: "mandat-sepa", label: "IBAN & SEPA", path: "/mandat-sepa" },
  { id: "paiement", label: "Paiement", path: "/paiement" },
]

/** Devis, compte automatique, souscription, puis virement unique. */
const DO_STEPS = [
  { id: "devis", label: "Devis", path: "/devis-dommage-ouvrage" },
  { id: "compte", label: "Compte", path: "/creer-compte" },
  { id: "souscription", label: "Souscription", path: "/souscription-dommage-ouvrage" },
  { id: "virement", label: "Virement", path: "/espace-client" },
]

export function Stepper({
  currentStep,
  parcours = "decennale",
}: {
  currentStep: string
  parcours?: "decennale" | "do"
}) {
  const steps = parcours === "do" ? DO_STEPS : DECENNALE_STEPS
  const currentIndex = steps.findIndex((s) => s.id === currentStep)
  const progress = currentIndex >= 0 ? ((currentIndex + 1) / steps.length) * 100 : 0
  return (
    <div className="mb-10 rounded-2xl border border-slate-200/90 bg-white p-6 shadow-sm">
      <div className="mb-4 flex items-center justify-between">
        <span className="text-sm font-medium text-slate-700">
          Étape {currentIndex >= 0 ? currentIndex + 1 : 1} sur {steps.length}
        </span>
        <span className="text-sm font-semibold text-blue-600">{Math.round(progress)} %</span>
      </div>
      <div className="mb-6 h-2 overflow-hidden rounded-full bg-slate-200">
        <div
          className="h-full rounded-full bg-blue-600 transition-all duration-500"
          style={{ width: `${progress}%` }}
        />
      </div>
      <div className={`grid items-start gap-x-2 gap-y-4 sm:gap-0 ${parcours === "do" ? "grid-cols-2 sm:grid-cols-4" : "grid-cols-3 sm:grid-cols-6"}`}>
        {steps.map((step, i) => (
          <div key={step.id} className="relative flex min-w-0 flex-col items-center" aria-current={i === currentIndex ? "step" : undefined}>
            <div
              className={`flex h-10 w-10 items-center justify-center rounded-full text-sm font-semibold transition-all ${
                i < currentIndex
                  ? "bg-blue-600 text-white"
                  : i === currentIndex
                  ? "scale-110 bg-blue-600 text-white ring-4 ring-blue-600/30"
                  : "bg-slate-200 text-slate-800"
              }`}
            >
              {i < currentIndex ? "✓" : i + 1}
            </div>
            <span className={`mt-2 block w-full text-center text-[10px] font-medium leading-tight wrap-break-word sm:text-xs ${i <= currentIndex ? "text-[#0a0a0a]" : "text-[#171717]"}`} title={step.label}>
              {step.label}
            </span>
            {i < steps.length - 1 && (
              <div
                aria-hidden="true"
                className={`absolute top-[18px] left-[calc(50%+1.75rem)] hidden h-1 w-[calc(100%-3.5rem)] rounded-full sm:block ${i < currentIndex ? "bg-blue-600" : "bg-slate-200"}`}
              />
            )}
          </div>
        ))}
      </div>
    </div>
  )
}
