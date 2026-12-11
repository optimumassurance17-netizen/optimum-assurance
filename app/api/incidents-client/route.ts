import { NextRequest, NextResponse } from "next/server"
import { isIncidentKind, isIncidentReference } from "@/lib/client-incident"
import { checkRateLimitMemory, getClientIp } from "@/lib/rate-limit"

export async function POST(request: NextRequest) {
  const origin = request.headers.get("sec-fetch-site")
  if (origin && origin !== "same-origin") return new NextResponse(null, { status: 403 })
  if (!checkRateLimitMemory(`incident-client:${getClientIp(request)}`, 12, 60_000).ok) {
    return new NextResponse(null, { status: 429 })
  }
  const body: unknown = await request.json().catch(() => null)
  if (!body || typeof body !== "object" ||
    Object.keys(body).some((key) => key !== "kind" && key !== "reference" && key !== "status") ||
    !("kind" in body) || !isIncidentKind(body.kind) ||
    !("reference" in body) || !isIncidentReference(body.reference) ||
    ("status" in body && (typeof body.status !== "number" || !Number.isInteger(body.status) || body.status < 100 || body.status > 599))) {
    return new NextResponse(null, { status: 400 })
  }

  console.warn("[incident-client]", { kind: body.kind, reference: body.reference, status: "status" in body ? body.status : undefined })
  return new NextResponse(null, { status: 204 })
}
