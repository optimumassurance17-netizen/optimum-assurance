import { LocalSignatureError } from "@/lib/esign/local-signature-error"
import { prisma } from "@/lib/prisma"

export function normalizeSignatureEmail(value: unknown): string | null {
  if (typeof value !== "string") return null
  const email = value.trim().toLowerCase()
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null
}

/**
 * L'adresse de l'invitation prime. Les anciens dossiers DO et décennale envoyés par
 * e-mail utilisaient `email`. Sans ces champs (dont les anciens PDF personnalisés
 * et la souscription décennale), on utilise le compte rattaché, jamais `leadEmail`.
 * Ce contrôle de concordance n'est ni un OTP ni une preuve de possession de la boîte.
 */
export async function requireMatchingSignerEmail(
  userId: string,
  data: Record<string, unknown>,
  declaredEmail: string
): Promise<string> {
  let expected: string | null
  if ("signatureRecipientEmail" in data) {
    expected = normalizeSignatureEmail(data.signatureRecipientEmail)
  } else {
    expected = normalizeSignatureEmail(data.email)
    if (!expected) {
      const owner = await prisma.user.findUnique({ where: { id: userId }, select: { email: true } })
      expected = normalizeSignatureEmail(owner?.email)
    }
  }
  if (!expected) {
    throw new LocalSignatureError("Aucune adresse de signature n’est disponible. Contactez votre conseiller.", 409)
  }
  if (normalizeSignatureEmail(declaredEmail) !== expected) {
    throw new LocalSignatureError("L’adresse e-mail ne correspond pas à celle de l’invitation ou du dossier.", 403)
  }
  return expected
}
