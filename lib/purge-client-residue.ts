import { existsSync } from "fs"
import { unlink } from "fs/promises"
import { createSupabaseServiceClient } from "@/lib/supabase"
import {
  GED_SUPABASE_BUCKET,
  getLocalGedPathCandidates,
  isGedDatabaseFile,
  isGedSupabasePath,
} from "@/lib/user-documents"

/** Nettoyage des fichiers GED après suppression d’une fiche sans dossier financier. */
export async function purgeClientExternalResidue(params: {
  gedFilepaths: string[]
}): Promise<void> {
  const supabaseGedPaths = params.gedFilepaths.filter((filepath): filepath is string => isGedSupabasePath(filepath))
  if (supabaseGedPaths.length > 0) {
    const supabase = createSupabaseServiceClient()
    if (supabase) {
      try {
        await supabase.storage.from(GED_SUPABASE_BUCKET).remove(supabaseGedPaths)
      } catch (error) {
        console.warn("[gestion] suppression GED Supabase après delete user:", error)
      }
    }
  }

  for (const filepath of params.gedFilepaths) {
    if (isGedDatabaseFile(filepath) || isGedSupabasePath(filepath)) continue
    const candidates = getLocalGedPathCandidates(filepath)
    try {
      for (const fullPath of candidates) {
        if (existsSync(fullPath)) await unlink(fullPath)
      }
    } catch (error) {
      console.warn("[gestion] suppression fichier GED après delete user:", filepath, error)
    }
  }
}
