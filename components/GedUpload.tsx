"use client"

import { useState, useEffect, useCallback } from "react"
import { sendGedUpload } from "@/lib/ged-client-upload"
import {
  DOC_TYPES_DECENNALE,
  DOC_TYPES_DO,
  DOC_TYPES_TITRE,
  UPLOAD_DOC_LABELS,
} from "@/lib/user-document-types"
import { readResponseJson } from "@/lib/read-response-json"
import { doProjectHref } from "@/lib/do-project"

interface UploadedDoc {
  id: string
  type: string
  filename: string
  size: number
  createdAt: string
  review?: {
    status: "valid" | "invalid"
    reason: string | null
    updatedAt: string
  } | null
}

const typeIcons: Record<string, string> = {
  kbis: "🏢",
  piece_identite: "🪪",
  justificatif_activite: "📋",
  qualification: "📜",
  rib: "🏦",
  releve_sinistralite: "📊",
  permis_construire: "🏗️",
  doc_droc: "📅",
  plans_construction: "📐",
  convention_maitrise_oeuvre: "✍️",
  convention_controle_technique: "🔍",
  rapport_etude_sol: "🌍",
  titre_propriete: "🏠",
  projet_acte: "🖋️",
  etat_hypothecaire: "📚",
  plan_cadastral: "🗺️",
  piece_identite_titre: "🪪",
  note_notaire: "⚖️",
}

export function GedUpload({ doProjectId }: { doProjectId?: string }) {
  const projectUrl = (path: string) => doProjectId === undefined ? path : doProjectHref(path, doProjectId)
  const listUrl = projectUrl("/api/documents/uploaded/list")
  const [uploaded, setUploaded] = useState<UploadedDoc[]>([])
  const [loading, setLoading] = useState(true)
  const [uploading, setUploading] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const fetchList = useCallback(async () => {
    try {
      const res = await fetch(listUrl)
      if (res.ok) {
        const data = await readResponseJson<UploadedDoc[]>(res)
        setUploaded(data)
      } else if (doProjectId !== undefined) {
        setError("Impossible de charger les pièces de ce chantier.")
      }
    } catch {
      if (doProjectId !== undefined) setError("Impossible de charger les pièces de ce chantier.")
    } finally {
      setLoading(false)
    }
  }, [listUrl, doProjectId])

  useEffect(() => {
    fetchList()
  }, [fetchList])

  const handleUpload = async (type: string, file: File) => {
    setError(null)
    setUploading(type)
    try {
      await sendGedUpload(projectUrl("/api/documents/uploaded/upload"), file, { type })
      await fetchList()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Erreur lors de l'upload")
    } finally {
      setUploading(null)
    }
  }

  const handleDelete = async (id: string) => {
    setError(null)
    try {
      const res = await fetch(`/api/documents/uploaded/${id}`, { method: "DELETE" })
      if (res.ok) await fetchList()
      else setError("Erreur lors de la suppression")
    } catch {
      setError("Erreur lors de la suppression")
    }
  }

  if (loading) {
    return (
      <div className="bg-white border border-[#e5e5e5] rounded-2xl p-6 shadow-sm animate-pulse">
        <div className="h-6 bg-[#e5e5e5] rounded w-48 mb-6" />
        <div className="space-y-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-16 bg-[#e5e5e5] rounded-xl" />
          ))}
        </div>
      </div>
    )
  }

  if (doProjectId !== undefined) {
    return (
      <section id="pieces-do" className="scroll-mt-24 rounded-2xl border border-[#d4d4d4] bg-[#f5f5f5] p-6 shadow-sm">
        <h2 className="mb-2 text-lg font-bold text-[#0a0a0a]">Pièces de ce chantier</h2>
        <p className="mb-4 text-sm text-[#171717]">PDF ou image, 10 Mo maximum par fichier.</p>
        {error && <p role="alert" className="mb-4 text-sm text-red-700">{error}</p>}
        <div className="space-y-4">
          {DOC_TYPES_DO.map((type) => docRow(type, uploaded, uploading, handleUpload, handleDelete))}
        </div>
      </section>
    )
  }

  return (
    <div className="bg-[#f5f5f5] border border-[#d4d4d4] rounded-2xl p-6 shadow-sm">
      <h2 className="font-bold text-[#0a0a0a] mb-2 text-lg">
        Mes documents personnels (GED)
      </h2>
      <p className="text-sm text-[#171717] mb-6">
        Décennale : KBIS, pièce d&apos;identité, justificatif d&apos;activité, qualification, RIB. Dommage ouvrage :
        permis de construire, DOC/DROC, plans, conventions maîtrise d&apos;œuvre et contrôle technique, rapport étude
        de sol. Assurance titre : titre de propriété, projet d&apos;acte, état hypothécaire, plan cadastral, note du
        notaire. PDF ou image (max 10 Mo).
      </p>

      {error && (
        <div className="mb-6 p-4 bg-red-50 border border-red-200 rounded-xl text-red-700 text-sm">
          {error}
        </div>
      )}

      <div className="space-y-6">
        <div>
          <h3 className="font-semibold text-[#0a0a0a] mb-3 text-sm">Décennale</h3>
          <div className="space-y-4">
            {DOC_TYPES_DECENNALE.map((type) => docRow(type, uploaded, uploading, handleUpload, handleDelete))}
          </div>
        </div>
        <div>
          <h3 className="font-semibold text-[#0a0a0a] mb-3 text-sm">Dommage ouvrage</h3>
          <div className="space-y-4">
            {DOC_TYPES_DO.map((type) => docRow(type, uploaded, uploading, handleUpload, handleDelete))}
          </div>
        </div>
        <div>
          <h3 className="font-semibold text-[#0a0a0a] mb-3 text-sm">Assurance titre</h3>
          <div className="space-y-4">
            {DOC_TYPES_TITRE.map((type) => docRow(type, uploaded, uploading, handleUpload, handleDelete))}
          </div>
          <div className="mt-4 rounded-xl border border-violet-200 bg-violet-50 p-4">
            <div className="flex items-start gap-3">
              <span className="text-2xl" aria-hidden="true">
                📘
              </span>
              <div>
                <p className="font-medium text-[#0a0a0a]">Référentiel couverture / exclusions Assurance titre</p>
                <p className="mt-1 text-sm text-[#171717]">
                  Rapport de synthèse sur les garanties de couverture, exclusions standard, exceptions particulières,
                  polices propriétaire / prêteur, variantes renforcées et références ALTA.
                </p>
                <a
                  href="/assurance-titre/referentiel-couverture"
                  className="mt-3 inline-flex rounded-xl border border-violet-300 bg-white px-4 py-2 text-sm font-medium text-violet-900 hover:bg-violet-100"
                >
                  Consulter le référentiel
                </a>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

function docRow(
  type: string,
  uploaded: UploadedDoc[],
  uploading: string | null,
  handleUpload: (type: string, file: File) => void,
  handleDelete: (id: string) => void
) {
  const doc = uploaded.find((d) => d.type === type)
  const isUploading = uploading === type

  const formatSize = (bytes: number) => {
    if (bytes < 1024) return `${bytes} o`
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} Ko`
    return `${(bytes / (1024 * 1024)).toFixed(1)} Mo`
  }

  return (
    <div
      key={type}
      id={`ged-doc-${type}`}
      data-ged-doc-type={type}
      className="flex flex-col sm:flex-row sm:items-center gap-4 p-4 bg-[#e4e4e4] rounded-xl border border-[#d4d4d4]"
    >
      <div className="flex items-center gap-3 min-w-0">
        <span className="text-2xl">{typeIcons[type] || "📄"}</span>
        <div>
          <p className="font-medium text-[#0a0a0a]">
            {UPLOAD_DOC_LABELS[type as keyof typeof UPLOAD_DOC_LABELS]}
          </p>
          {doc ? (
            <p className="text-sm text-[#171717] truncate">
              {doc.filename} — {formatSize(doc.size)}
            </p>
          ) : (
            <p className="text-sm text-[#171717]">Non déposé</p>
          )}
          {doc?.review?.status === "valid" && (
            <p className="text-xs text-emerald-700 mt-1">Statut : validé par la gestion</p>
          )}
          {doc?.review?.status === "invalid" && (
            <p className="text-xs text-red-700 mt-1">
              Statut : refusé par la gestion
              {doc.review.reason ? ` — ${doc.review.reason}` : ""}
            </p>
          )}
        </div>
      </div>

      <div className="flex items-center gap-2 sm:ml-auto">
        {doc && (
          <>
            <a
              href={`/api/documents/uploaded/${doc.id}`}
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#2563eb] font-medium text-sm hover:underline"
            >
              Voir
            </a>
            <button
              type="button"
              onClick={() => handleDelete(doc.id)}
              className="text-red-600 font-medium text-sm hover:underline"
            >
              Supprimer
            </button>
          </>
        )}
        <label className="cursor-pointer">
          <input
            id={`ged-upload-${type}`}
            type="file"
            accept=".pdf,image/jpeg,image/jpg,image/png,image/webp"
            className="sr-only"
            disabled={isUploading}
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) handleUpload(type, f)
              e.target.value = ""
            }}
          />
          <span className="inline-block bg-[#2563eb] text-white px-4 py-2 rounded-xl hover:bg-[#1d4ed8] text-sm font-medium transition-all">
            {isUploading ? "Envoi..." : doc ? "Remplacer" : "Déposer"}
          </span>
        </label>
      </div>
    </div>
  )
}
