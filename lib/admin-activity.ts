import { prisma } from "./prisma"
import type { Prisma } from "./prisma-client"

export async function logAdminActivity(params: {
  adminEmail: string
  action: string
  targetType?: string
  targetId?: string
  details?: Record<string, unknown>
}, db: Pick<Prisma.TransactionClient, "adminActivityLog"> = prisma) {
  try {
    await db.adminActivityLog.create({
      data: {
        adminEmail: params.adminEmail,
        action: params.action,
        targetType: params.targetType ?? null,
        targetId: params.targetId ?? null,
        details: params.details ? JSON.stringify(params.details) : null,
      },
    })
  } catch (e) {
    console.error("Erreur log admin:", e)
  }
}
