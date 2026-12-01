import { getServerSession } from "next-auth"
import type { NextRequest } from "next/server"
import { NextResponse } from "next/server"
import { authOptions } from "@/lib/auth"
import { isAdmin } from "@/lib/admin"
import { getSupabaseAdminClient } from "@/lib/supabase/admin"

export async function assertAdminApiAccess() {
  const session = await getServerSession(authOptions)
  if (!session || !isAdmin(session)) {
    return NextResponse.json({ error: "Accès administrateur requis" }, { status: 401 })
  }
  return null
}

export function getAdminSb() {
  return getSupabaseAdminClient()
}

export function isLinkPilotSetupError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false
  const payload = error as { code?: unknown; message?: unknown }
  const code = typeof payload.code === "string" ? payload.code : ""
  const message = typeof payload.message === "string" ? payload.message : ""
  return (
    code === "42P01" ||
    (/backlink_prospects|acquired_backlinks|outreach_campaigns|toxic_domains/i.test(message) &&
      /does not exist|schema cache|relation .* not found|Could not find the table/i.test(message))
  )
}

export function emptyLinkPilotListResponse(error?: unknown) {
  const message =
    error && typeof error === "object" && "message" in error && typeof (error as { message?: unknown }).message === "string"
      ? (error as { message: string }).message
      : undefined
  return NextResponse.json({
    items: [],
    setupRequired: true,
    warning:
      "LinkPilot AI n'est pas encore initialisé côté Supabase. Appliquez la migration SQL LinkPilot pour activer les données.",
    ...(message ? { details: message } : {}),
  })
}

export function getQueryParam(request: NextRequest, key: string): string | null {
  const value = new URL(request.url).searchParams.get(key)
  const normalized = value?.trim()
  return normalized ? normalized : null
}
