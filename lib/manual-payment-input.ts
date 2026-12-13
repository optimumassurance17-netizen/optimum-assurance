import { z } from "zod"
import { addCalendarDays, parisCalendarDay } from "@/lib/echeance-reminder"

export const manualMethods = ["creditcard", "paybybank"] as const
export const MANUAL_PAYMENT_TYPE = "demande_paiement_manuelle"
export const MANUAL_PAYMENT_DESCRIPTION = /^OA-REGLEMENT\/[0-9a-f-]{36}$/i
const uuid = z.string().uuid()
const email = z.string().trim().max(254).email()
const amount = z.string().trim().regex(/^\d{1,8}(?:[.,]\d{1,2})?$/)
  .transform((value) => {
    const [euros, cents = ""] = value.replace(",", ".").split(".")
    return Number(euros) * 100 + Number(cents.padEnd(2, "0"))
  }).refine((value) => value > 0 && value <= 2_147_483_647)
const parisOffset = new Intl.DateTimeFormat("en", { timeZone: "Europe/Paris", timeZoneName: "longOffset" })

/** Une date inclusive en France : le lien expire au minuit local suivant. */
export function manualPaymentExpiry(day: string): Date | null {
  if (!/^20\d{2}-\d{2}-\d{2}$/.test(day)) return null
  const parsed = new Date(`${day}T00:00:00.000Z`)
  if (!Number.isFinite(+parsed) || parsed.toISOString().slice(0, 10) !== day) return null
  const next = addCalendarDays(day, 1)
  const offset = parisOffset.formatToParts(new Date(`${next}T00:00:00Z`))
    .find((part) => part.type === "timeZoneName")?.value.slice(3)
  return offset ? new Date(`${next}T00:00:00${offset}`) : null
}

export function manualPaymentExpiryDay(expiry: Date): string {
  return parisCalendarDay(new Date(+expiry - 1))
}

export const manualPaymentAction = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("create"), submissionKey: uuid, amount, email,
    reason: z.string().trim().min(1).max(500),
    methods: z.array(z.enum(manualMethods)).min(1).max(2).transform((values) => [...new Set(values)].sort()),
    expiresOn: z.string().length(10).transform((value) => manualPaymentExpiry(value)).pipe(z.date()),
    replacesId: uuid.optional(),
  }),
  z.object({ action: z.literal("resume"), requestId: uuid }),
  z.object({ action: z.literal("resend"), requestId: uuid, submissionKey: uuid, email: email.optional() }),
  z.object({ action: z.literal("copy"), requestId: uuid }),
  z.object({ action: z.literal("verify"), requestId: uuid }),
  z.object({ action: z.literal("cancel"), requestId: uuid }),
])

export type ManualPaymentAction = z.infer<typeof manualPaymentAction>
export type ManualPaymentPreparation = "reserved" | "unconfirmed" | "email" | "ready"
