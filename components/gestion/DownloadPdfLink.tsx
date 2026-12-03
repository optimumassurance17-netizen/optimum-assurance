"use client"

import { useState, type ReactNode } from "react"

type Props = {
  href: string
  className?: string
  /** `button` garde le cadre du bouton. Sinon le lien reste sans cadre, pour une ligne de tableau. */
  appearance?: "plain" | "button"
  children: ReactNode
  onStart?: () => void
  onError?: (message: string) => void
}

/** Enregistre le PDF. Une erreur JSON du serveur s'affiche dans la page, pas dans un nouvel onglet. */
export function DownloadPdfLink({ href, className, appearance = "plain", children, onStart, onError }: Props) {
  const [busy, setBusy] = useState(false)

  return (
    <button
      type="button"
      disabled={busy}
      className={`cursor-pointer text-left disabled:opacity-60 ${appearance === "button" ? "" : "border-0 bg-transparent p-0"} ${className ?? ""}`}
      onClick={() => {
        void (async () => {
          setBusy(true)
          onStart?.()
          try {
            const response = await fetch(href, { credentials: "same-origin" })
            const contentType = response.headers.get("content-type") || ""
            if (!response.ok || contentType.includes("json") || contentType.includes("text/html")) {
              const text = await response.text()
              let message = "Impossible de télécharger l'échéancier."
              try {
                const json = JSON.parse(text) as { error?: string }
                if (typeof json.error === "string" && json.error.trim()) message = json.error
              } catch {
                // Le corps n'est pas du JSON : on garde le message général.
              }
              onError?.(message)
              return
            }
            const blob = await response.blob()
            const signature = new TextDecoder().decode(await blob.slice(0, 5).arrayBuffer())
            if (signature !== "%PDF-") {
              onError?.("Le serveur n'a pas renvoyé un PDF.")
              return
            }
            const url = URL.createObjectURL(blob)
            const link = document.createElement("a")
            const match = /filename="([^"]+)"/.exec(response.headers.get("Content-Disposition") || "")
            link.href = url
            link.download = match?.[1] || "echeancier.pdf"
            document.body.appendChild(link)
            link.click()
            link.remove()
            // Révoquer tout de suite annule le téléchargement sur Firefox et Safari.
            window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
          } catch {
            onError?.("Impossible de télécharger l'échéancier.")
          } finally {
            setBusy(false)
          }
        })()
      }}
    >
      {busy ? "Téléchargement…" : children}
    </button>
  )
}
