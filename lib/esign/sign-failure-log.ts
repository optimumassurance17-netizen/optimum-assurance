import { logAdminActivity } from "@/lib/admin-activity"
import { safeLogMessage } from "@/lib/esign/local-signature-fallback"

export const SIGNATURE_FAILURE_ACTION = "signature_echec"

/**
 * Garde la cause d'un échec de signature dans le journal de la fiche client.
 * Sans cela, elle n'existe que dans les journaux de l'hébergeur. Ne lève jamais.
 */
export async function recordSignatureFailure(input: {
  pending: { userId: string; signatureRequestId: string; contractNumero: string }
  email: string
  stage: "locale" | "reconstruite"
  error: unknown
}): Promise<void> {
  try {
    await logAdminActivity({
      adminEmail: "signature@system",
      action: SIGNATURE_FAILURE_ACTION,
      targetType: "user",
      targetId: input.pending.userId,
      details: {
        userId: input.pending.userId,
        signatureRequestId: input.pending.signatureRequestId,
        contractNumero: input.pending.contractNumero,
        signerEmail: input.email,
        stage: input.stage,
        cause: safeLogMessage(input.error),
      },
    })
  } catch (error) {
    console.error("[api/sign] échec non journalisé", safeLogMessage(error))
  }
}
