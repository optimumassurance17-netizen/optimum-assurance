"use client"

const tabs = [
  ["vue-generale", "Vue générale"],
  ["informations", "Informations client"],
  ["contrats", "Contrats"],
  ["devis", "Devis"],
  ["paiements", "Paiements"],
  ["demandes-reglement", "Demandes de règlement"],
  ["comptabilite", "Comptabilité"],
  ["rib-sepa", "RIB et mandats SEPA"],
  ["documents", "Documents"],
  ["signatures", "Signatures"],
  ["communications", "Communications"],
  ["sinistres", "Sinistres"],
  ["actions", "Actions administrateur"],
  ["historique", "Historique et journal d’activité"],
] as const

export type ClientWorkspaceTab = (typeof tabs)[number][0]
export const clientTabId = (tab: ClientWorkspaceTab) => `fiche-${tab}`

const legacyTargets: Record<string, ClientWorkspaceTab> = {
  "signature-contrat": "signatures",
  "documents-client": "documents",
  "assurances-client": "contrats",
  "echeances-client": "comptabilite",
  "paiements-client": "paiements",
  "demandes-reglement-client": "demandes-reglement",
  "suivi-sepa-client": "rib-sepa",
  "questionnaires-conformite": "devis",
  "demande-document": "communications",
  "supprimer-fiche": "actions",
}

export function clientWorkspaceTabForAnchor(anchor: string): ClientWorkspaceTab {
  const explicit = tabs.find(([key]) => clientTabId(key) === anchor)?.[0]
  if (explicit) return explicit
  if (anchor.startsWith("echeance-")) return "comptabilite"
  if (anchor.startsWith("assurance-client-")) return "contrats"
  return Object.hasOwn(legacyTargets, anchor) ? legacyTargets[anchor] : "vue-generale"
}

export function ClientWorkspaceTabs({ current, onSelect }: {
  current: ClientWorkspaceTab
  onSelect: (tab: ClientWorkspaceTab) => void
}) {
  return (
    <div role="tablist" aria-label="Rubriques de la fiche client" className="flex flex-wrap gap-2">
      {tabs.map(([key, label], index) => (
        <button
          key={key}
          id={clientTabId(key)}
          type="button"
          role="tab"
          tabIndex={key === current ? 0 : -1}
          aria-selected={key === current}
          aria-controls="fiche-client-contenu"
          className={`rounded-md border px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-sky-300 ${
            key === current ? "border-sky-500 bg-sky-950 text-white" : "border-gray-600 bg-[#2d2d2d] text-gray-200 hover:text-white"
          }`}
          onClick={() => onSelect(key)}
          onKeyDown={(event) => {
            let next: number
            switch (event.key) {
              case "ArrowRight": next = (index + 1) % tabs.length; break
              case "ArrowLeft": next = (index + tabs.length - 1) % tabs.length; break
              case "Home": next = 0; break
              case "End": next = tabs.length - 1; break
              default: return
            }
            event.preventDefault()
            const tab = tabs[next][0]
            onSelect(tab)
            document.getElementById(clientTabId(tab))?.focus()
          }}
        >
          {label}
        </button>
      ))}
    </div>
  )
}
