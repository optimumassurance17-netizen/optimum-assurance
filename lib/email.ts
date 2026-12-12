/**
 * Structure d'envoi d'emails
 * Utilise Resend (RESEND_API_KEY) ou autre fournisseur
 */

import { SITE_URL as APP_URL } from "@/lib/site-url"
import {
  appendTransactionalEmailTextFooter,
  wrapTransactionalEmailHtml,
} from "@/lib/email-layout"
import { buildReminderUnsubscribeUrl, type ReminderUnsubscribeType } from "@/lib/reminder-unsubscribe"
import { DEFAULT_PUBLIC_CONTACT_EMAIL } from "@/lib/public-contact-email"
import { DO_DOSSIER_VALIDE_MESSAGE } from "@/lib/do-dossier-valide"
import { QUOTE_VALIDITY_DAYS } from "@/lib/quote-validity"
import { REPRISE_PASSE_CLIENT_ETAPES, reprisePasseClientText } from "@/lib/decennale-reprise-passe"

/**
 * Émission et réponses : info@optimum-assurance.eu.
 * Resend n'accepte ce From que si le domaine .eu est vérifié.
 * Sinon repli sur contact@optimum-assurance.fr (domaine déjà vérifié),
 * en gardant la réponse sur info@.
 */
const PUBLIC_FROM = `Optimum Assurance <${DEFAULT_PUBLIC_CONTACT_EMAIL}>`
const FALLBACK_FROM = "Optimum Assurance <contact@optimum-assurance.fr>"

function resolveFromAddress(): string {
  return PUBLIC_FROM
}

/** En-têtes de désabonnement en un clic, uniquement si le message contient déjà le lien signé. */
function listUnsubscribeHeaders(text: string): Record<string, string> | undefined {
  const match = text.match(/https?:\/\/[^\s<>"]+\/api\/email\/unsubscribe\?token=[^\s<>"]+/)
  if (!match) return undefined
  const url = match[0].replace(/[),.;]+$/, "")
  return {
    "List-Unsubscribe": `<${url}>`,
    "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
  }
}

function escapeHtmlForEmail(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
}

function reminderUnsubscribeTextFooter(
  type: ReminderUnsubscribeType,
  email: string
): string {
  const url = buildReminderUnsubscribeUrl(type, email)
  return `\n\n—\nSe désabonner de ces relances : ${url}`
}

function reminderUnsubscribeHtmlFooter(
  type: ReminderUnsubscribeType,
  email: string
): string {
  const url = buildReminderUnsubscribeUrl(type, email)
  return `<p style="font-size:12px;color:#64748b;margin-top:16px;">Vous ne souhaitez plus recevoir ces relances ? <a href="${url}" style="color:#2563eb;">Se désabonner</a>.</p>`
}

export async function sendEmail(params: {
  to: string
  subject: string
  text: string
  html?: string
  attachments?: Array<{ filename: string; content: Buffer | string }>
  /**
   * Conservé pour les appelants. Ignoré : toute réponse revient sur info@optimum-assurance.eu.
   * API Resend : reply_to
   */
  replyTo?: string
  /** Désactive logo + pied de page (cas exceptionnels). */
  skipBranding?: boolean
  /** Envoi rejouable : expéditeur .fr vérifié et fixe, même clé et contenu dans la fenêtre Resend. */
  idempotencyKey?: string
}): Promise<boolean> {
  const apiKey = process.env.RESEND_API_KEY
  if (!apiKey) {
    console.warn("RESEND_API_KEY non configuré - email non envoyé")
    return false
  }

  const htmlOut =
    params.html && !params.skipBranding
      ? wrapTransactionalEmailHtml(params.html)
      : params.html
  const textOut = params.skipBranding ? params.text : appendTransactionalEmailTextFooter(params.text)

  const unsubscribeHeaders = listUnsubscribeHeaders(textOut)
  const replyTo = DEFAULT_PUBLIC_CONTACT_EMAIL
  const payloadFor = (from: string) =>
    JSON.stringify({
      from,
      to: params.to,
      subject: params.subject,
      text: textOut,
      ...(htmlOut && { html: htmlOut }),
      ...(unsubscribeHeaders && { headers: unsubscribeHeaders }),
      reply_to: replyTo,
      ...(params.attachments &&
        params.attachments.length > 0 && {
          attachments: params.attachments.map((a) => ({
            filename: a.filename,
            content: Buffer.isBuffer(a.content) ? a.content.toString("base64") : a.content,
          })),
        }),
    })

  const post = (from: string) =>
    fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        ...(params.idempotencyKey ? { "Idempotency-Key": params.idempotencyKey } : {}),
      },
      body: payloadFor(from),
      ...(params.idempotencyKey ? { signal: AbortSignal.timeout(8000) } : {}),
    })

  const from = params.idempotencyKey ? FALLBACK_FROM : resolveFromAddress()
  let res = await post(from)
  if (!res.ok && from !== FALLBACK_FROM) {
    const text = await res.text()
    const domainRefused = res.status === 403 || /not verified|domain/i.test(text)
    if (domainRefused) {
      console.error("Resend refuse l'expéditeur .eu, repli .fr:", res.status)
      res = await post(FALLBACK_FROM)
    } else {
      try {
        console.error("Resend API:", res.status, JSON.parse(text))
      } catch {
        console.error("Resend API:", res.status, text)
      }
      return false
    }
  }

  if (!res.ok) {
    const text = await res.text()
    try {
      console.error("Resend API:", res.status, JSON.parse(text))
    } catch {
      console.error("Resend API:", res.status, text)
    }
  }

  return res.ok
}

/** Réponse HTTP 200 quand l'action gestion est valide mais que Resend n'a pas délivré l'email. */
export const EMAIL_NOT_SENT_MESSAGE =
  "Email non envoyé (Resend ou domaine expéditeur). Aucun message n'est parti."

export function emailNotSentBody() {
  return {
    ok: true as const,
    emailSent: false as const,
    warning: EMAIL_NOT_SENT_MESSAGE,
  }
}

export const EMAIL_TEMPLATES = {
  /** Devis / proposition PDF uploadé par la gestion — signature puis paiement depuis l’espace client. */
  invitationSignatureDevisPersonnalise: (
    raisonSociale: string,
    signatureLink: string,
    opts?: { produitLabel?: string; montantTtc?: number; reference?: string }
  ) => {
    const ref = opts?.reference?.trim()
    const label = opts?.produitLabel?.trim() || "Proposition commerciale"
    const montant =
      opts?.montantTtc != null && opts.montantTtc > 0
        ? `Montant TTC indiqué : ${opts.montantTtc.toLocaleString("fr-FR")} €\n\n`
        : ""
    const refLine = ref ? `Référence dossier : ${ref}\n\n` : ""
    const safeLabel = escapeHtmlForEmail(label)
    const safeRef = ref ? escapeHtmlForEmail(ref) : ""
    const safeName = escapeHtmlForEmail(raisonSociale)
    return {
      subject: `${label} — signature électronique — Optimum Assurance`,
      text: `Bonjour ${raisonSociale},\n\nVeuillez signer électroniquement le document qui vous a été préparé (${label}).\n\n${refLine}${montant}Cette proposition est valable ${QUOTE_VALIDITY_DAYS} jours à compter de son envoi.\n\nLien sécurisé :\n${signatureLink}\n\nAprès signature, votre dossier sera disponible dans votre espace client ${APP_URL}/espace-client pour le règlement (virement bancaire sécurisé), sauf instructions contraires de votre conseiller.\n\nCordialement,\nOptimum Assurance`,
      html: `<p>Bonjour ${safeName},</p><p>Veuillez <strong>signer électroniquement</strong> le document qui vous a été préparé — <strong>${safeLabel}</strong>.</p>${ref ? `<p style="font-size:13px;color:#64748b;">Référence dossier : <strong>${safeRef}</strong></p>` : ""}${opts?.montantTtc != null && opts.montantTtc > 0 ? `<p><strong>Montant TTC indiqué :</strong> ${opts.montantTtc.toLocaleString("fr-FR")} €</p>` : ""}<p>Cette proposition est valable <strong>${QUOTE_VALIDITY_DAYS} jours</strong> à compter de son envoi.</p><p><a href="${signatureLink}" style="color:#2563eb;font-weight:bold;background:#eff6ff;padding:12px 24px;border-radius:8px;text-decoration:none;display:inline-block">Signer le document</a></p><p style="font-size:13px;color:#64748b;">Après signature : connectez-vous à votre <a href="${APP_URL}/espace-client" style="color:#2563eb;font-weight:bold">espace client</a> pour le <strong>règlement</strong> (virement bancaire sécurisé), sauf instructions contraires de votre conseiller.</p><p>Cordialement,<br>Optimum Assurance</p>`,
    }
  },
  invitationSignatureDecennale: (raisonSociale: string, signatureLink: string, devisNumero: string) => ({
    subject: `Signature de votre contrat décennale — devis ${devisNumero} - Optimum Assurance`,
    text: `Bonjour ${raisonSociale},\n\nVotre contrat d’assurance décennale est prêt à être signé électroniquement.\n\nLien de signature :\n${signatureLink}\n\nRéférence devis : ${devisNumero}\n\nCette proposition est valable ${QUOTE_VALIDITY_DAYS} jours à compter de cet envoi.\n\nAprès signature : connectez-vous sur ${APP_URL} avec votre compte, puis ouvrez la page Mandat SEPA (${APP_URL}/mandat-sepa) pour l’IBAN et le 1er mois par carte (Mollie). Les échéances suivantes : prélèvements SEPA mensuels automatiques (reconduction annuelle).\n\nCordialement,\nOptimum Assurance`,
    html: `<p>Bonjour ${raisonSociale},</p><p>Votre <strong>contrat d’assurance décennale</strong> est prêt à être signé électroniquement.</p><p><a href="${signatureLink}" style="color:#2563eb;font-weight:bold;background:#eff6ff;padding:12px 24px;border-radius:8px;text-decoration:none;display:inline-block">Signer le contrat</a></p><p style="font-size:13px;color:#64748b;">Référence devis : <strong>${devisNumero}</strong></p><p>Cette proposition est valable <strong>${QUOTE_VALIDITY_DAYS} jours</strong> à compter de cet envoi.</p><p style="font-size:13px;color:#64748b;"><strong>Après signature</strong> : connectez-vous, puis <strong>Mandat SEPA</strong> — IBAN puis <strong>1er mois par carte</strong> (Mollie) ; ensuite prélèvements SEPA mensuels automatiques (reconduction annuelle).</p><p>Cordialement,<br>Optimum Assurance</p>`,
  }),
  rappelSignatureEnAttente: (
    raisonSociale: string,
    signatureLink: string,
    recipientEmail: string,
    opts?: { produitLabel?: string; reference?: string }
  ) => {
    const produit = opts?.produitLabel?.trim() || "votre document"
    const ref = opts?.reference?.trim()
    const refText = ref ? `\nRéférence : ${ref}` : ""
    const refHtml = ref
      ? `<p style="font-size:13px;color:#64748b;margin:8px 0 0;">Référence : <strong>${escapeHtmlForEmail(ref)}</strong></p>`
      : ""
    return {
      subject: `Rappel signature électronique — ${produit} - Optimum Assurance`,
      text:
        `Bonjour ${raisonSociale},\n\nNous vous rappelons que la signature électronique de ${produit} est toujours en attente.${refText}\n\nLien sécurisé :\n${signatureLink}\n\nAprès signature, votre dossier continue automatiquement son traitement.\n\nCordialement,\nOptimum Assurance` +
        reminderUnsubscribeTextFooter("signature", recipientEmail),
      html:
        `<p>Bonjour ${escapeHtmlForEmail(raisonSociale)},</p><p>Nous vous rappelons que la <strong>signature électronique</strong> de <strong>${escapeHtmlForEmail(produit)}</strong> est toujours en attente.</p>${refHtml}<p><a href="${signatureLink}" style="color:#2563eb;font-weight:bold;background:#eff6ff;padding:12px 24px;border-radius:8px;text-decoration:none;display:inline-block">Signer maintenant</a></p><p style="font-size:13px;color:#64748b;">Après signature, votre dossier continue automatiquement son traitement.</p><p>Cordialement,<br>Optimum Assurance</p>` +
        reminderUnsubscribeHtmlFooter("signature", recipientEmail),
    }
  },
  rappelPaiementContrat: (
    raisonSociale: string,
    produitLabel: string,
    montant: number,
    espaceClientUrl: string,
    recipientEmail: string,
    opts?: { reference?: string; dossierDoValide?: boolean }
  ) => {
    const ref = opts?.reference?.trim()
    const refText = ref ? `\nRéférence contrat : ${ref}` : ""
    const refHtml = ref
      ? `<p style="font-size:13px;color:#64748b;margin:8px 0 0;">Référence contrat : <strong>${escapeHtmlForEmail(ref)}</strong></p>`
      : ""
    const dossierText = opts?.dossierDoValide
      ? `${DO_DOSSIER_VALIDE_MESSAGE}\n\nLe paiement de votre dossier dommage ouvrage reste en attente.`
      : `Votre dossier ${produitLabel} est prêt, mais le paiement reste en attente.`
    const dossierHtml = opts?.dossierDoValide
      ? `<p>${escapeHtmlForEmail(DO_DOSSIER_VALIDE_MESSAGE)}</p><p>Le paiement de votre dossier <strong>dommage ouvrage</strong> reste en attente.</p>`
      : `<p>Votre dossier <strong>${escapeHtmlForEmail(produitLabel)}</strong> est prêt, mais le paiement reste en attente.</p>`
    return {
      subject: opts?.dossierDoValide
        ? `Dossier dommage ouvrage validé — paiement - Optimum Assurance`
        : `Rappel paiement ${produitLabel} - Optimum Assurance`,
      text:
        `Bonjour ${raisonSociale},\n\n${dossierText}${refText}\n\nMontant attendu : ${montant.toLocaleString("fr-FR")} €\n\nAccédez à votre espace client pour finaliser le règlement :\n${espaceClientUrl}\n\nCordialement,\nOptimum Assurance` +
        reminderUnsubscribeTextFooter("paiement", recipientEmail),
      html:
        `<p>Bonjour ${escapeHtmlForEmail(raisonSociale)},</p>${dossierHtml}${refHtml}<p><strong>Montant attendu :</strong> ${montant.toLocaleString("fr-FR")} €</p><p><a href="${espaceClientUrl}" style="color:#2563eb;font-weight:bold;background:#eff6ff;padding:12px 24px;border-radius:8px;text-decoration:none;display:inline-block">Accéder à mon espace client</a></p><p>Cordialement,<br>Optimum Assurance</p>` +
        reminderUnsubscribeHtmlFooter("paiement", recipientEmail),
    }
  },
  relanceEcheanceDixJours: (
    raisonSociale: string,
    label: string,
    montant: number,
    echeanceLe: string,
    numeroFacture: string,
    recipientEmail: string,
    daysUntil: number
  ) => {
    const when = daysUntil === 10 ? `dans 10 jours, le ${echeanceLe}` : `le ${echeanceLe}`
    return {
      subject: `Échéance du ${echeanceLe} — facture ${numeroFacture} - Optimum Assurance`,
      text:
        `Bonjour ${raisonSociale},\n\nVotre ${label} de ${montant.toLocaleString("fr-FR")} € arrive à échéance ${when}.\n\nLa facture ${numeroFacture} est jointe à cet email. Le prélèvement automatique interviendra à cette date si votre mandat SEPA est actif.\n\nEspace client : ${APP_URL}/espace-client\n\nCordialement,\nOptimum Assurance` +
        reminderUnsubscribeTextFooter("paiement", recipientEmail),
      html:
        `<p>Bonjour ${escapeHtmlForEmail(raisonSociale)},</p><p>Votre <strong>${escapeHtmlForEmail(label)}</strong> de <strong>${montant.toLocaleString("fr-FR")} €</strong> arrive à échéance ${escapeHtmlForEmail(when)}.</p><p>La facture <strong>${escapeHtmlForEmail(numeroFacture)}</strong> est jointe à cet email. Le prélèvement automatique interviendra à cette date si votre mandat SEPA est actif.</p><p><a href="${APP_URL}/espace-client" style="color:#2563eb;font-weight:bold;background:#eff6ff;padding:12px 24px;border-radius:8px;text-decoration:none;display:inline-block">Accéder à mon espace client</a></p><p>Cordialement,<br>Optimum Assurance</p>` +
        reminderUnsubscribeHtmlFooter("paiement", recipientEmail),
    }
  },
  relanceEcheanceCarte: (
    raisonSociale: string,
    montant: number,
    checkoutUrl: string,
    recipientEmail: string
  ) => ({
    subject: "Paiement de votre échéance décennale par carte - Optimum Assurance",
    text:
      `Bonjour ${raisonSociale},\n\nLe prélèvement de votre échéance n'a pas abouti. Vous pouvez la régler par carte bancaire.\n\nMontant : ${montant.toLocaleString("fr-FR")} €\n\nLien de paiement (valable 7 jours) :\n${checkoutUrl}\n\nCordialement,\nOptimum Assurance` +
      reminderUnsubscribeTextFooter("paiement", recipientEmail),
    html:
      `<p>Bonjour ${escapeHtmlForEmail(raisonSociale)},</p><p>Le prélèvement de votre échéance n'a pas abouti. Vous pouvez la régler par <strong>carte bancaire</strong>.</p><p><strong>Montant :</strong> ${montant.toLocaleString("fr-FR")} €</p><p><a href="${checkoutUrl}" style="color:#2563eb;font-weight:bold;background:#eff6ff;padding:12px 24px;border-radius:8px;text-decoration:none;display:inline-block">Payer par carte</a></p><p style="font-size:13px;color:#64748b;">Ce lien reste valable 7 jours.</p><p>Cordialement,<br>Optimum Assurance</p>` +
      reminderUnsubscribeHtmlFooter("paiement", recipientEmail),
  }),
  paiementEcheanceCarte: (
    raisonSociale: string,
    label: string,
    montant: number,
    checkoutUrl: string,
    recipientEmail: string
  ) => ({
    subject: `Règlement par carte — ${label} - Optimum Assurance`,
    text:
      `Bonjour ${raisonSociale},\n\nVous pouvez régler ${label.toLowerCase()} par carte bancaire.\n\nMontant : ${montant.toLocaleString("fr-FR")} €\n\nLien de paiement (valable 7 jours) :\n${checkoutUrl}\n\nCordialement,\nOptimum Assurance` +
      reminderUnsubscribeTextFooter("paiement", recipientEmail),
    html:
      `<p>Bonjour ${escapeHtmlForEmail(raisonSociale)},</p><p>Vous pouvez régler <strong>${escapeHtmlForEmail(label.toLowerCase())}</strong> par carte bancaire.</p><p><strong>Montant :</strong> ${montant.toLocaleString("fr-FR")} €</p><p><a href="${checkoutUrl}" style="color:#2563eb;font-weight:bold;background:#eff6ff;padding:12px 24px;border-radius:8px;text-decoration:none;display:inline-block">Payer par carte</a></p><p style="font-size:13px;color:#64748b;">Ce lien reste valable 7 jours.</p><p>Cordialement,<br>Optimum Assurance</p>` +
      reminderUnsubscribeHtmlFooter("paiement", recipientEmail),
  }),
  confirmationEcheancePayee: (
    raisonSociale: string,
    label: string,
    montant: number,
    mode?: "virement"
  ) => {
    const recu =
      mode === "virement"
        ? `votre virement direct pour ${label.toLowerCase()}`
        : `le paiement de ${label.toLowerCase()}`
    const safeRecu =
      mode === "virement"
        ? `votre virement direct pour <strong>${escapeHtmlForEmail(label.toLowerCase())}</strong>`
        : `le paiement de <strong>${escapeHtmlForEmail(label.toLowerCase())}</strong>`
    return {
      subject: `${mode === "virement" ? "Virement direct reçu" : "Paiement reçu"} — ${label} - Optimum Assurance`,
      text: `Bonjour ${raisonSociale},\n\nNous avons bien reçu ${recu}.\n\nMontant : ${montant.toLocaleString("fr-FR")} €\n\nCordialement,\nOptimum Assurance`,
      html: `<p>Bonjour ${escapeHtmlForEmail(raisonSociale)},</p><p>Nous avons bien reçu ${safeRecu}.</p><p><strong>Montant :</strong> ${montant.toLocaleString("fr-FR")} €</p><p>Cordialement,<br>Optimum Assurance</p>`,
    }
  },
  informationRefusSepa: (
    raisonSociale: string,
    label: string,
    motif: string,
    espaceUrl: string,
    recipientEmail: string
  ) => ({
    subject: `Prélèvement non abouti — ${label} - Optimum Assurance`,
    text:
      `Bonjour ${raisonSociale},\n\nLe prélèvement de ${label.toLowerCase()} n'a pas abouti.\n\nMotif : ${motif}\n\nVous pouvez consulter votre espace client :\n${espaceUrl}\n\nCordialement,\nOptimum Assurance` +
      reminderUnsubscribeTextFooter("paiement", recipientEmail),
    html:
      `<p>Bonjour ${escapeHtmlForEmail(raisonSociale)},</p><p>Le prélèvement de <strong>${escapeHtmlForEmail(label.toLowerCase())}</strong> n'a pas abouti.</p><p><strong>Motif :</strong> ${escapeHtmlForEmail(motif)}</p><p><a href="${espaceUrl}" style="color:#2563eb;font-weight:bold;background:#eff6ff;padding:12px 24px;border-radius:8px;text-decoration:none;display:inline-block">Ouvrir mon espace client</a></p><p>Cordialement,<br>Optimum Assurance</p>` +
      reminderUnsubscribeHtmlFooter("paiement", recipientEmail),
  }),
  motDePasseReinitialisation: (resetUrl: string) => ({
    subject: "Réinitialisation de votre mot de passe - Optimum Assurance",
    text: `Bonjour,\n\nVous avez demandé la réinitialisation de votre mot de passe.\n\nOuvrez ce lien (valable 1 heure) :\n${resetUrl}\n\nSi vous n'avez pas fait cette demande, ignorez cet email.\n\nCordialement,\nOptimum Assurance`,
    html: `<p>Bonjour,</p><p>Vous avez demandé la réinitialisation de votre mot de passe.</p><p><a href="${resetUrl}" style="color:#2563eb;font-weight:bold;background:#eff6ff;padding:12px 24px;border-radius:8px;text-decoration:none;display:inline-block">Réinitialiser mon mot de passe</a></p><p style="font-size:13px;color:#64748b;margin-top:16px;">Ce lien expire dans <strong>1 heure</strong>. Si vous n'avez pas fait cette demande, ignorez cet email.</p><p>Cordialement,<br>Optimum Assurance</p>`,
  }),
  confirmationSouscription: (raisonSociale: string) => ({
    subject: "Souscription confirmée - Optimum Assurance",
    text: `Bonjour ${raisonSociale},\n\nVotre assurance décennale a été souscrite avec succès.\n\nAccédez à votre espace client pour télécharger votre attestation : ${APP_URL}/espace-client\n\nCordialement,\nOptimum Assurance`,
    html: `<p>Bonjour ${raisonSociale},</p><p>Votre assurance décennale a été souscrite avec succès.</p><p><a href="${APP_URL}/espace-client" style="color:#2563eb;font-weight:bold">Accéder à mon espace client</a></p><p>Cordialement,<br>Optimum Assurance</p>`,
  }),
  rappelRenouvellement: (raisonSociale: string, dateEcheance: string) => ({
    subject: "Rappel : échéance de votre assurance décennale",
    text: `Bonjour ${raisonSociale},\n\nVotre attestation arrive à échéance le ${dateEcheance}.\n\nPensez à renouveler votre contrat pour rester couvert.\n\nCordialement,\nOptimum Assurance`,
    html: `<p>Bonjour ${raisonSociale},</p><p>Votre attestation arrive à échéance le <strong>${dateEcheance}</strong>.</p><p>Pensez à renouveler votre contrat pour rester couvert.</p><p><a href="${APP_URL}/devis" style="color:#2563eb;font-weight:bold;background:#eff6ff;padding:12px 24px;border-radius:8px;text-decoration:none;display:inline-block">Renouveler mon assurance</a></p><p>Cordialement,<br>Optimum Assurance</p>`,
  }),
  rappelRenouvellementAvecDesabonnement: (
    raisonSociale: string,
    dateEcheance: string,
    recipientEmail: string
  ) => ({
    subject: "Rappel : échéance de votre assurance décennale",
    text:
      `Bonjour ${raisonSociale},\n\nVotre attestation arrive à échéance le ${dateEcheance}.\n\nPensez à renouveler votre contrat pour rester couvert.\n\nCordialement,\nOptimum Assurance` +
      reminderUnsubscribeTextFooter("renouvellement", recipientEmail),
    html:
      `<p>Bonjour ${raisonSociale},</p><p>Votre attestation arrive à échéance le <strong>${dateEcheance}</strong>.</p><p>Pensez à renouveler votre contrat pour rester couvert.</p><p><a href="${APP_URL}/devis" style="color:#2563eb;font-weight:bold;background:#eff6ff;padding:12px 24px;border-radius:8px;text-decoration:none;display:inline-block">Renouveler mon assurance</a></p><p>Cordialement,<br>Optimum Assurance</p>` +
      reminderUnsubscribeHtmlFooter("renouvellement", recipientEmail),
  }),
  /** Décennale uniquement (échéances / SEPA). Le DO est réglé en une fois avant l’attestation. */
  alerteImpaye: (raisonSociale: string) => ({
    subject: "Régularisation — assurance décennale - Optimum Assurance",
    text: `Bonjour ${raisonSociale},\n\nVotre attestation d’assurance décennale a été suspendue pour défaut de paiement.\n\nRégularisez en ligne par carte bancaire : ${APP_URL}/espace-client/regularisation\n\nCordialement,\nOptimum Assurance`,
    html: `<p>Bonjour ${raisonSociale},</p><p>Votre <strong>attestation d’assurance décennale</strong> a été suspendue pour défaut de paiement.</p><p><a href="${APP_URL}/espace-client/regularisation" style="color:#2563eb;font-weight:bold">Régulariser mon paiement par CB</a></p><p>Cordialement,<br>Optimum Assurance</p>`,
  }),
  rappelDevisAbandonne: (
    raisonSociale: string,
    recipientEmail: string,
    primeAnnuelle?: number
  ) => ({
    subject: "Votre devis assurance décennale vous attend - Optimum Assurance",
    text:
      `Bonjour ${raisonSociale},\n\nVous avez demandé un devis assurance décennale. La prime annuelle était de ${primeAnnuelle ? primeAnnuelle.toLocaleString("fr-FR") + " €" : "disponible"}.\n\nFinalisez votre souscription en ligne : ${APP_URL}/devis\n\nCordialement,\nOptimum Assurance` +
      reminderUnsubscribeTextFooter("devis", recipientEmail),
    html:
      `<p>Bonjour ${raisonSociale},</p><p>Vous avez demandé un devis assurance décennale. La prime annuelle était de <strong>${primeAnnuelle ? primeAnnuelle.toLocaleString("fr-FR") + " €" : "disponible"}</strong>.</p><p><a href="${APP_URL}/devis" style="color:#2563eb;font-weight:bold;background:#eff6ff;padding:12px 24px;border-radius:8px;text-decoration:none;display:inline-block">Finaliser mon devis</a></p><p>Cordialement,<br>Optimum Assurance</p>` +
      reminderUnsubscribeHtmlFooter("devis", recipientEmail),
  }),
  rappelDossierIncomplet: (
    raisonSociale: string,
    espaceClientUrl: string,
    recipientEmail: string,
    opts?: { produitLabel?: string; reference?: string }
  ) => {
    const produit = opts?.produitLabel?.trim() || "votre dossier"
    const reference = opts?.reference?.trim()
    const refTxt = reference ? `\nRéférence : ${reference}` : ""
    const refHtml = reference
      ? `<p style="font-size:13px;color:#64748b;margin:8px 0 0;">Référence : <strong>${escapeHtmlForEmail(reference)}</strong></p>`
      : ""
    return {
      subject: `Action requise : dossier incomplet (${produit}) - Optimum Assurance`,
      text:
        `Bonjour ${raisonSociale},\n\nVotre dossier ${produit} est en attente car certaines étapes ne sont pas terminées (signature, pièces ou paiement).${refTxt}\n\nFinalisez votre dossier depuis votre espace client :\n${espaceClientUrl}\n\nSi vous avez besoin d’aide, répondez directement à cet e-mail.\n\nCordialement,\nOptimum Assurance` +
        reminderUnsubscribeTextFooter("dossier", recipientEmail),
      html:
        `<p>Bonjour ${escapeHtmlForEmail(raisonSociale)},</p><p>Votre dossier <strong>${escapeHtmlForEmail(produit)}</strong> est en attente car certaines étapes ne sont pas terminées (signature, pièces ou paiement).</p>${refHtml}<p><a href="${espaceClientUrl}" style="color:#2563eb;font-weight:bold;background:#eff6ff;padding:12px 24px;border-radius:8px;text-decoration:none;display:inline-block">Finaliser mon dossier</a></p><p style="font-size:13px;color:#64748b;">Besoin d’aide ? Répondez directement à cet e-mail.</p><p>Cordialement,<br>Optimum Assurance</p>` +
        reminderUnsubscribeHtmlFooter("dossier", recipientEmail),
    }
  },
  relanceConformiteDda: (
    raisonSociale: string,
    opts: {
      produitLabel: string
      ctaUrl: string
      reference?: string
      manque?: string
    }
  ) => {
    const reference = opts.reference?.trim()
    const manque = opts.manque?.trim() || "validation des exigences et besoins"
    const referenceText = reference ? `\nRéférence : ${reference}` : ""
    const referenceHtml = reference
      ? `<p style="font-size:13px;color:#64748b;margin:8px 0 0;">Référence : <strong>${escapeHtmlForEmail(reference)}</strong></p>`
      : ""
    return {
      subject: `Action requise : conformité DDA (${opts.produitLabel}) - Optimum Assurance`,
      text:
        `Bonjour ${raisonSociale},\n\nVotre dossier ${opts.produitLabel} nécessite une action de conformité DDA (${manque}).${referenceText}\n\nMerci de vous reconnecter et de confirmer vos exigences/besoins depuis votre espace client :\n${opts.ctaUrl}\n\nCette étape est nécessaire pour poursuivre le traitement de votre dossier.\n\nCordialement,\nOptimum Assurance`,
      html:
        `<p>Bonjour ${escapeHtmlForEmail(raisonSociale)},</p><p>Votre dossier <strong>${escapeHtmlForEmail(opts.produitLabel)}</strong> nécessite une action de conformité DDA (<strong>${escapeHtmlForEmail(manque)}</strong>).</p>${referenceHtml}<p><a href="${opts.ctaUrl}" style="color:#2563eb;font-weight:bold;background:#eff6ff;padding:12px 24px;border-radius:8px;text-decoration:none;display:inline-block">Finaliser ma conformité DDA</a></p><p style="font-size:13px;color:#64748b;">Cette étape est nécessaire pour poursuivre le traitement de votre dossier.</p><p>Cordialement,<br>Optimum Assurance</p>`,
    }
  },
  devoirConseilConfirme: (
    raisonSociale: string,
    opts: {
      produitLabel: string
      contenu: string
      acceptedAt: string
      liens: { label: string; href: string }[]
      needsSummary?: string
      recommendedProduct?: string
    }
  ) => {
    const linksText = opts.liens.map((l) => `- ${l.label} : ${l.href}`).join("\n")
    const linksHtml = opts.liens
      .map(
        (l) =>
          `<li><a href="${escapeHtmlForEmail(l.href)}" style="color:#2563eb;">${escapeHtmlForEmail(l.label)}</a></li>`
      )
      .join("")
    const needsText = opts.needsSummary?.trim()
      ? `\n\nRésumé des besoins déclarés :\n${opts.needsSummary.trim()}`
      : ""
    const needsHtml = opts.needsSummary?.trim()
      ? `<p><strong>Résumé des besoins déclarés :</strong><br/>${escapeHtmlForEmail(opts.needsSummary.trim())}</p>`
      : ""
    const recommendationText = opts.recommendedProduct?.trim()
      ? `\nProduit recommandé : ${opts.recommendedProduct.trim()}`
      : ""
    const recommendationHtml = opts.recommendedProduct?.trim()
      ? `<p><strong>Produit recommandé :</strong> ${escapeHtmlForEmail(opts.recommendedProduct.trim())}</p>`
      : ""
    return {
      subject: `Devoir de conseil confirmé — ${opts.produitLabel} - Optimum Assurance`,
      text: `Bonjour ${raisonSociale},\n\nNous vous confirmons l'enregistrement de votre devoir de conseil pour votre dossier ${opts.produitLabel}.\n\nDate de confirmation : ${opts.acceptedAt}\n\nRappel du devoir de conseil :\n${opts.contenu}${needsText}${recommendationText}\n\nRéférences utiles :\n${linksText}\n\nConservez cet email avec vos documents contractuels.\n\nCordialement,\nOptimum Assurance`,
      html: `<p>Bonjour ${escapeHtmlForEmail(raisonSociale)},</p><p>Nous vous confirmons l'enregistrement de votre <strong>devoir de conseil</strong> pour votre dossier <strong>${escapeHtmlForEmail(opts.produitLabel)}</strong>.</p><p><strong>Date de confirmation :</strong> ${escapeHtmlForEmail(opts.acceptedAt)}</p><p><strong>Rappel du devoir de conseil :</strong><br/>${escapeHtmlForEmail(opts.contenu)}</p>${needsHtml}${recommendationHtml}<p><strong>Références utiles :</strong></p><ul>${linksHtml}</ul><p style="font-size:13px;color:#64748b;">Conservez cet email avec vos documents contractuels.</p><p>Cordialement,<br>Optimum Assurance</p>`,
    }
  },
  pieceGedRefusee: (raisonSociale: string, documentLabel: string, reason: string) => ({
    subject: "Action requise : pièce justificative à remplacer - Optimum Assurance",
    text: `Bonjour ${raisonSociale},\n\nUne pièce justificative déposée dans votre espace client doit être remplacée.\n\nPièce concernée : ${documentLabel}\nMotif : ${reason}\n\nMerci de vous connecter à votre espace client pour déposer une nouvelle version : ${APP_URL}/espace-client\n\nCordialement,\nOptimum Assurance`,
    html: `<p>Bonjour ${escapeHtmlForEmail(raisonSociale)},</p><p>Une <strong>pièce justificative</strong> déposée dans votre espace client doit être remplacée.</p><p><strong>Pièce concernée :</strong> ${escapeHtmlForEmail(documentLabel)}<br/><strong>Motif :</strong> ${escapeHtmlForEmail(reason)}</p><p><a href="${APP_URL}/espace-client" style="color:#2563eb;font-weight:bold;background:#eff6ff;padding:12px 24px;border-radius:8px;text-decoration:none;display:inline-block">Déposer une nouvelle pièce</a></p><p>Cordialement,<br>Optimum Assurance</p>`,
  }),
  bienvenue: (raisonSociale: string) => ({
    subject: "Bienvenue chez Optimum Assurance",
    text: `Bonjour ${raisonSociale},\n\nVotre compte a été créé avec succès.\n\nConnectez-vous à votre espace client pour gérer vos documents et votre assurance décennale : ${APP_URL}/espace-client\n\nCordialement,\nOptimum Assurance`,
    html: `<p>Bonjour ${raisonSociale},</p><p>Votre compte a été créé avec succès.</p><p><a href="${APP_URL}/connexion" style="color:#2563eb;font-weight:bold">Se connecter à mon espace client</a></p><p>Cordialement,<br>Optimum Assurance</p>`,
  }),
  confirmationPaiementDo: (raisonSociale: string, numero: string, montant: number) => ({
    subject: `Paiement confirmé - Devis dommage ouvrage ${numero} - Optimum Assurance`,
    text: `Bonjour ${raisonSociale},\n\nVotre virement de ${montant.toLocaleString("fr-FR")} € (Mollie) pour le devis dommage ouvrage ${numero} a bien été enregistré.\n\nVotre attestation DO et votre facture acquittée sont dans votre espace client. L'attestation comporte un QR code de vérification. Validité 10 ans, non résiliable.\n\n${APP_URL}/espace-client\n\nCordialement,\nOptimum Assurance`,
    html: `<p>Bonjour ${raisonSociale},</p><p>Votre <strong>virement</strong> de <strong>${montant.toLocaleString("fr-FR")} €</strong> (Mollie) pour le devis dommage ouvrage ${numero} a bien été enregistré.</p><p>Votre attestation DO et votre facture acquittée sont dans votre espace client. QR code sur l’attestation. Validité 10 ans, non résiliable.</p><p><a href="${APP_URL}/espace-client" style="color:#2563eb;font-weight:bold;background:#eff6ff;padding:12px 24px;border-radius:8px;text-decoration:none;display:inline-block">Accéder à mon espace client</a></p><p>Cordialement,<br>Optimum Assurance</p>`,
  }),
  confirmationPaiementRcManuel: (
    raisonSociale: string,
    numero: string,
    montant: number,
    validite?: { du: string; au: string }
  ) => {
    const periode = validite
      ? `Validité de l'attestation : du ${validite.du} au ${validite.au}.`
      : "Votre attestation est disponible dans votre espace client."
    return {
      subject: `Virement enregistré — RC fabriquant ${numero} - Optimum Assurance`,
      text: `Bonjour ${raisonSociale},\n\nNous avons enregistré le virement de ${montant.toLocaleString("fr-FR")} € de votre contrat RC fabriquant ${numero}.\n\n${periode}\n\n${APP_URL}/espace-client\n\nCordialement,\nOptimum Assurance`,
      html: `<p>Bonjour ${escapeHtmlForEmail(raisonSociale)},</p><p>Nous avons enregistré le virement de <strong>${montant.toLocaleString("fr-FR")} €</strong> de votre contrat <strong>RC fabriquant ${escapeHtmlForEmail(numero)}</strong>.</p><p>${escapeHtmlForEmail(periode)}</p><p><a href="${APP_URL}/espace-client" style="color:#2563eb;font-weight:bold;background:#eff6ff;padding:12px 24px;border-radius:8px;text-decoration:none;display:inline-block">Accéder à mon espace client</a></p><p>Cordialement,<br>Optimum Assurance</p>`,
    }
  },
  confirmationPaiementDoManuel: (raisonSociale: string, numero: string, montant: number) => ({
    subject: `Paiement enregistré — dommage ouvrage ${numero} - Optimum Assurance`,
    text: `Bonjour ${raisonSociale},\n\nNous avons enregistré le règlement de ${montant.toLocaleString("fr-FR")} € de votre contrat dommage ouvrage ${numero}.\n\nVotre attestation et votre facture sont disponibles dans votre espace client. Validité 10 ans.\n\n${DO_DOSSIER_VALIDE_MESSAGE}\n\n${APP_URL}/espace-client\n\nCordialement,\nOptimum Assurance`,
    html: `<p>Bonjour ${escapeHtmlForEmail(raisonSociale)},</p><p>Nous avons enregistré le règlement de <strong>${montant.toLocaleString("fr-FR")} €</strong> de votre contrat <strong>dommage ouvrage ${escapeHtmlForEmail(numero)}</strong>.</p><p>Votre attestation et votre facture sont disponibles dans votre espace client. Validité 10 ans.</p><p>${escapeHtmlForEmail(DO_DOSSIER_VALIDE_MESSAGE)}</p><p><a href="${APP_URL}/espace-client" style="color:#2563eb;font-weight:bold;background:#eff6ff;padding:12px 24px;border-radius:8px;text-decoration:none;display:inline-block">Accéder à mon espace client</a></p><p>Cordialement,<br>Optimum Assurance</p>`,
  }),
  /** Décennale — première échéance CB (distinct du DO). Pièce jointe : facture FAC-DEC. */
  confirmationPaiementDecennalePremierTrimestre: (
    raisonSociale: string,
    numeroFacture: string,
    montant: number
  ) => ({
    subject: `Paiement reçu — première échéance décennale (${numeroFacture}) - Optimum Assurance`,
    text: `Bonjour ${raisonSociale},\n\nNous avons bien enregistré votre paiement de ${montant.toLocaleString("fr-FR")} € (Mollie) pour la première échéance de votre assurance décennale.\n\nVotre facture acquittée ${numeroFacture} est jointe à cet email et disponible dans votre espace client.\n\n${APP_URL}/espace-client\n\nCordialement,\nOptimum Assurance`,
    html: `<p>Bonjour ${raisonSociale},</p><p>Nous avons bien enregistré votre <strong>paiement par carte</strong> de <strong>${montant.toLocaleString("fr-FR")} €</strong> (Mollie) pour la <strong>première échéance</strong> de votre assurance décennale.</p><p>Votre <strong>facture acquittée ${numeroFacture}</strong> est jointe à cet email et disponible dans votre espace client.</p><p><a href="${APP_URL}/espace-client" style="color:#2563eb;font-weight:bold;background:#eff6ff;padding:12px 24px;border-radius:8px;text-decoration:none;display:inline-block">Accéder à mon espace client</a></p><p>Cordialement,<br>Optimum Assurance</p>`,
  }),
  devisDoAjoute: (
    raisonSociale: string,
    numero: string,
    primeAnnuelle: number,
    opts?: { signatureLink?: string | null }
  ) => {
    const signatureLink = opts?.signatureLink?.trim() || ""
    const signatureText = signatureLink
      ? `\nSignez d'abord le devis :\n${signatureLink}\n\nAprès signature, le règlement est un virement unique Mollie, une fois le dossier accepté. L'attestation est délivrée après encaissement.\n`
      : `\nSignez le devis depuis votre espace client, puis réglez par virement unique Mollie une fois le dossier accepté. L'attestation est délivrée après encaissement.\n\n${APP_URL}/espace-client\n`
    const signatureHtml = signatureLink
      ? `<p><a href="${signatureLink}" style="color:#2563eb;font-weight:bold;background:#eff6ff;padding:12px 24px;border-radius:8px;text-decoration:none;display:inline-block">Signer le devis</a></p><p>Après signature, le règlement est un <strong>virement unique</strong> Mollie, une fois le dossier accepté. L'attestation est délivrée après encaissement.</p>`
      : `<p>Signez le devis depuis votre espace client, puis réglez par <strong>virement unique</strong> Mollie une fois le dossier accepté. L'attestation est délivrée après encaissement.</p><p><a href="${APP_URL}/espace-client" style="color:#2563eb;font-weight:bold;background:#eff6ff;padding:12px 24px;border-radius:8px;text-decoration:none;display:inline-block">Accéder à mon espace client</a></p>`
    return {
      subject: `Votre devis dommage ouvrage ${numero} est à signer - Optimum Assurance`,
      text: `Bonjour ${raisonSociale},\n\nVotre devis dommage ouvrage est émis.\n\nRéférence : ${numero}\nMontant TTC : ${primeAnnuelle.toLocaleString("fr-FR")} €\n\nCette proposition est valable ${QUOTE_VALIDITY_DAYS} jours à compter de son émission.\n${signatureText}\nCordialement,\nOptimum Assurance`,
      html: `<p>Bonjour ${raisonSociale},</p><p>Votre <strong>devis dommage ouvrage</strong> est émis.</p><p><strong>Référence :</strong> ${numero}<br><strong>Montant TTC :</strong> ${primeAnnuelle.toLocaleString("fr-FR")} €</p><p>Cette proposition est valable <strong>${QUOTE_VALIDITY_DAYS} jours</strong> à compter de son émission.</p>${signatureHtml}<p>Cordialement,<br>Optimum Assurance</p>`,
    }
  },
  devisSauvegarde: (email: string, resumeUrl: string, opts?: { pdfJoint?: boolean }) => {
    const pdfLine = opts?.pdfJoint
      ? "\n\nVotre devis (PDF) est joint à ce message."
      : ""
    const pdfHtml = opts?.pdfJoint
      ? "<p>Votre <strong>devis au format PDF</strong> est joint à ce message.</p>"
      : ""
    return {
      subject: "Reprendre votre devis - Optimum Assurance",
      text: `Bonjour,\n\nVous avez sauvegardé votre devis en cours. Cliquez sur le lien ci-dessous pour le reprendre :\n\n${resumeUrl}\n\nCe lien est valable ${QUOTE_VALIDITY_DAYS} jours.${pdfLine}\n\nCordialement,\nOptimum Assurance`,
      html: `<p>Bonjour,</p>${pdfHtml}<p>Vous avez sauvegardé votre devis en cours. Cliquez sur le lien ci-dessous pour le reprendre :</p><p><a href="${resumeUrl}" style="color:#2563eb;font-weight:bold;background:#eff6ff;padding:12px 24px;border-radius:8px;text-decoration:none;display:inline-block">Reprendre mon devis</a></p><p>Ce lien est valable ${QUOTE_VALIDITY_DAYS} jours.</p><p>Cordialement,<br>Optimum Assurance</p>`,
    }
  },
  devisDoEstimationJointe: (
    raisonSociale: string,
    numeroReference: string,
    opts?: { canContinueOnline?: boolean; dossierPath?: string }
  ) => {
    const safeName = escapeHtmlForEmail(raisonSociale)
    const safeRef = escapeHtmlForEmail(numeroReference)
    const continueUrl = `${APP_URL}${opts?.dossierPath ?? "/souscription-dommage-ouvrage"}`
    const clientUrl = `${APP_URL}${opts?.dossierPath ?? "/espace-client"}`
    const nextText = opts?.canContinueOnline
      ? `\n\nProchaine étape : connectez-vous ou créez votre compte avec cette adresse email, puis poursuivez la souscription :\n${continueUrl}\n\nAprès la souscription, signez le devis. Le règlement est ensuite un virement unique Mollie du montant indiqué, une fois le dossier accepté. L'attestation est délivrée après réception des fonds.\n`
      : `\n\nNotre équipe étudie votre dossier. Vous pouvez accéder à l'espace client pour déposer les pièces :\n${clientUrl}\n`
    const nextHtml = opts?.canContinueOnline
      ? `<p>Prochaine étape : connectez-vous ou créez votre compte avec cette adresse email, puis poursuivez la souscription.</p><p><a href="${continueUrl}" style="color:#2563eb;font-weight:bold;background:#eff6ff;padding:12px 24px;border-radius:8px;text-decoration:none;display:inline-block">Poursuivre ma souscription</a></p><p>Après la souscription, <strong>signez le devis</strong>. Le règlement est ensuite un <strong>virement unique</strong> Mollie du montant indiqué, une fois le dossier accepté. L'attestation est délivrée après réception des fonds.</p>`
      : `<p>Notre équipe étudie votre dossier. Vous pouvez accéder à l'espace client pour déposer les pièces.</p><p><a href="${escapeHtmlForEmail(clientUrl)}" style="color:#2563eb;font-weight:bold;background:#eff6ff;padding:12px 24px;border-radius:8px;text-decoration:none;display:inline-block">Accéder à l'espace client</a></p>`
    return {
      subject: `Votre estimation dommage ouvrage ${numeroReference} - Optimum Assurance`,
      text: `Bonjour ${raisonSociale},\n\nNous avons bien enregistré votre demande de devis dommage ouvrage (référence ${numeroReference}). Vous trouverez en pièce jointe une estimation indicative (PDF).${nextText}\nCordialement,\nOptimum Assurance`,
      html: `<p>Bonjour ${safeName},</p><p>Nous avons bien enregistré votre <strong>demande de devis dommage ouvrage</strong> (référence <strong>${safeRef}</strong>). Vous trouverez en pièce jointe une <strong>estimation indicative</strong> (PDF).</p>${nextHtml}<p>Cordialement,<br>Optimum Assurance</p>`,
    }
  },
  demandeAssuranceTitreRecue: (nomComplet: string) => ({
    subject: "Demande Assurance titre bien reçue - Optimum Assurance",
    text: `Bonjour ${nomComplet},\n\nNous avons bien enregistré votre demande d'étude pour une assurance titre.\n\nNotre équipe analyse votre dossier (type d'actif, opération, calendrier et points de risque identifiés) et revient vers vous en général sous 24 à 48 h ouvrées.\n\nL'assurance titre est étudiée au cas par cas et intervient en complément des vérifications notariales / juridiques.\n\nPour toute précision : répondez à cet email ou écrivez-nous via ${APP_URL}/contact\n\nCordialement,\nOptimum Assurance`,
    html: `<p>Bonjour ${nomComplet},</p><p>Nous avons bien enregistré votre <strong>demande d'étude Assurance titre</strong>.</p><p>Notre équipe analyse votre dossier (type d'actif, opération, calendrier et points de risque identifiés) et revient vers vous en général sous <strong>24 à 48 h ouvrées</strong>.</p><p>L'assurance titre est étudiée au cas par cas et intervient en complément des vérifications notariales / juridiques.</p><p>Pour toute précision : répondez à cet email ou utilisez notre <a href="${APP_URL}/contact" style="color:#2563eb;font-weight:bold">formulaire de contact</a>.</p><p>Cordialement,<br>Optimum Assurance</p>`,
  }),
  /** RC Fabriquant — pas de PDF automatique ; étude par un conseiller. */
  demandeRcFabriquantRecue: (raisonSociale: string) => ({
    subject: "Demande de devis RC Fabriquant bien reçue - Optimum Assurance",
    text: `Bonjour ${raisonSociale},\n\nNous avons bien enregistré votre demande de devis pour une assurance Responsabilité Civile Fabriquant.\n\nUn conseiller étudiera votre dossier (activité, zones de commercialisation, chiffre d’affaires) et vous recontacte en général sous 24 à 48 h ouvrées avec une proposition adaptée.\n\nPour toute précision : répondez à cet email ou écrivez-nous via ${APP_URL}/contact\n\nCordialement,\nOptimum Assurance`,
    html: `<p>Bonjour ${raisonSociale},</p><p>Nous avons bien enregistré votre demande de devis pour une assurance <strong>Responsabilité Civile Fabriquant</strong>.</p><p>Un conseiller étudiera votre dossier (activité, zones de commercialisation, chiffre d’affaires) et vous recontacte en général sous <strong>24 à 48 h ouvrées</strong> avec une proposition adaptée.</p><p>Pour toute précision : répondez à cet email ou utilisez notre <a href="${APP_URL}/contact" style="color:#2563eb;font-weight:bold">formulaire de contact</a>.</p><p>Cordialement,<br>Optimum Assurance</p>`,
  }),
  /**
   * Proposition métier après étude (RC Fabriquant) — message rédigé par l’admin, envoyé au prospect.
   * La prime éventuelle est indicative ; pas de souscription en ligne sur ce produit.
   */
  propositionRcFabriquant: (
    raisonSociale: string,
    messagePlain: string,
    primeAnnuelle?: number,
    opts?: {
      espaceClient?: {
        mode: "existing" | "created"
        email: string
        tempPassword?: string
      }
    }
  ) => {
    const primeTxt =
      primeAnnuelle != null && primeAnnuelle > 0
        ? `Indication de prime annuelle proposée : ${primeAnnuelle.toLocaleString("fr-FR")} € TTC (sous réserve de validation définitive du dossier et des conditions générales).\n\n`
        : ""
    const primeHtml =
      primeAnnuelle != null && primeAnnuelle > 0
        ? `<p style="margin:16px 0;padding:12px 16px;background:#f0fdfa;border-radius:8px;border:1px solid #99f6e4;"><strong>Indication de prime annuelle proposée :</strong> ${primeAnnuelle.toLocaleString("fr-FR")} € TTC <span style="font-size:13px;color:#0f766e;">(sous réserve de validation définitive du dossier et des conditions générales)</span></p>`
        : ""
    const paras = messagePlain
      .trim()
      .split(/\n\n+/)
      .map((p) => `<p>${escapeHtmlForEmail(p).replace(/\n/g, "<br/>")}</p>`)
      .join("")
    const espaceClient = opts?.espaceClient
    const loginUrl = `${APP_URL}/connexion`
    const clientSpaceText =
      espaceClient?.mode === "created"
        ? `\n\nVotre espace client a été créé automatiquement.\nEmail de connexion : ${espaceClient.email}\nMot de passe temporaire : ${espaceClient.tempPassword ?? "—"}\nConnexion : ${loginUrl}\nMerci de changer votre mot de passe dès la première connexion.`
        : espaceClient?.mode === "existing"
          ? `\n\nVous pouvez suivre votre dossier depuis votre espace client : ${loginUrl}`
          : ""
    const clientSpaceHtml =
      espaceClient?.mode === "created"
        ? `<div style="margin:16px 0;padding:14px 16px;background:#eff6ff;border-radius:10px;border:1px solid #bfdbfe;">
             <p style="margin:0 0 8px;color:#1e3a8a;font-weight:700;">Espace client ouvert</p>
             <p style="margin:0 0 6px;"><strong>Email :</strong> ${escapeHtmlForEmail(espaceClient.email)}</p>
             <p style="margin:0 0 10px;"><strong>Mot de passe temporaire :</strong> ${escapeHtmlForEmail(espaceClient.tempPassword ?? "—")}</p>
             <p style="margin:0;color:#334155;font-size:13px;">Merci de changer votre mot de passe dès la première connexion.</p>
           </div>
           <p><a href="${loginUrl}" style="color:#2563eb;font-weight:bold;background:#eff6ff;padding:12px 24px;border-radius:8px;text-decoration:none;display:inline-block">Se connecter à mon espace client</a></p>`
        : espaceClient?.mode === "existing"
          ? `<p><a href="${loginUrl}" style="color:#2563eb;font-weight:bold;background:#eff6ff;padding:12px 24px;border-radius:8px;text-decoration:none;display:inline-block">Accéder à mon espace client</a></p>`
          : ""
    return {
      subject: "Votre proposition RC Fabriquant - Optimum Assurance",
      text: `Bonjour ${raisonSociale},\n\nSuite à l’étude de votre demande d’assurance Responsabilité Civile Fabriquant, nous vous adressons les éléments suivants.\n\n${primeTxt}${messagePlain.trim()}${clientSpaceText}\n\nCette proposition est valable ${QUOTE_VALIDITY_DAYS} jours à compter de cet envoi.\n\nPour toute question, répondez directement à cet e-mail ou utilisez notre formulaire : ${APP_URL}/contact\n\nCordialement,\nOptimum Assurance`,
      html: `<p>Bonjour ${raisonSociale},</p><p>Suite à l’étude de votre demande d’assurance <strong>Responsabilité Civile Fabriquant</strong>, nous vous adressons les éléments suivants.</p>${primeHtml}<div style="margin:16px 0;color:#0f172a;line-height:1.5;">${paras}</div>${clientSpaceHtml}<p>Cette proposition est valable <strong>${QUOTE_VALIDITY_DAYS} jours</strong> à compter de cet envoi.</p><p style="font-size:14px;color:#64748b;">Pour toute question, répondez à cet e-mail ou utilisez notre <a href="${APP_URL}/contact" style="color:#2563eb;font-weight:bold">formulaire de contact</a>.</p><p>Cordialement,<br>Optimum Assurance</p>`,
    }
  },
  remisePersonnaliseeEtude: (raisonSociale: string, primeAnnuelle: number, resumeUrl: string) => ({
    subject: "Votre proposition personnalisée - Assurance décennale - Optimum Assurance",
    text: `Bonjour ${raisonSociale},\n\nSuite à l'étude de votre dossier, nous avons le plaisir de vous transmettre notre proposition personnalisée.\n\nPrime annuelle : ${primeAnnuelle.toLocaleString("fr-FR")} €\n\nCliquez sur le lien ci-dessous pour finaliser votre souscription :\n\n${resumeUrl}\n\nCe lien est valable ${QUOTE_VALIDITY_DAYS} jours.\n\nCordialement,\nOptimum Assurance`,
    html: `<p>Bonjour ${raisonSociale},</p><p>Suite à l'étude de votre dossier, nous avons le plaisir de vous transmettre notre <strong>proposition personnalisée</strong>.</p><p><strong>Prime annuelle :</strong> ${primeAnnuelle.toLocaleString("fr-FR")} €</p><p><a href="${resumeUrl}" style="color:#2563eb;font-weight:bold;background:#eff6ff;padding:12px 24px;border-radius:8px;text-decoration:none;display:inline-block">Finaliser ma souscription</a></p><p>Ce lien est valable ${QUOTE_VALIDITY_DAYS} jours.</p><p>Cordialement,<br>Optimum Assurance</p>`,
  }),
  attestationMiseAJour: (raisonSociale: string, numero: string, documentUrl: string) => ({
    subject: `Attestation mise à jour - ${numero} - Optimum Assurance`,
    text: `Bonjour ${raisonSociale},\n\nVos coordonnées ont été mises à jour. Votre attestation décennale ${numero} a été modifiée en conséquence.\n\nConsultez votre attestation à jour : ${documentUrl}\n\nCordialement,\nOptimum Assurance`,
    html: `<p>Bonjour ${raisonSociale},</p><p>Vos coordonnées ont été mises à jour. Votre attestation décennale <strong>${numero}</strong> a été modifiée en conséquence.</p><p><a href="${documentUrl}" style="color:#2563eb;font-weight:bold;background:#eff6ff;padding:12px 24px;border-radius:8px;text-decoration:none;display:inline-block">Voir mon attestation</a></p><p>Cordialement,<br>Optimum Assurance</p>`,
  }),
  clientAutonomeAutorise: (raisonSociale: string, espaceUrl: string) => ({
    subject: "Votre espace client autonome - Optimum Assurance",
    text: `Bonjour ${raisonSociale},\n\nVotre compte est autorisé en client autonome.\n\nVous pouvez ajouter une activité à votre assurance décennale depuis votre espace. Si l'activité augmente la cotisation, la différence sur les échéances déjà payées est régularisée.\n\n${espaceUrl}\n\nCordialement,\nOptimum Assurance`,
    html: `<p>Bonjour ${raisonSociale},</p><p>Votre compte est autorisé en <strong>client autonome</strong>.</p><p>Vous pouvez ajouter une activité à votre assurance décennale depuis votre espace. Si l'activité augmente la cotisation, la différence sur les échéances déjà payées est régularisée.</p><p><a href="${espaceUrl}" style="color:#2563eb;font-weight:bold;background:#eff6ff;padding:12px 24px;border-radius:8px;text-decoration:none;display:inline-block">Accéder à mon espace client</a></p><p>Cordialement,<br>Optimum Assurance</p>`,
  }),
  ajoutActiviteDecennale: (
    raisonSociale: string,
    activite: string,
    primeAnnuelle: number,
    regularisation: number
  ) => {
    const prime = primeAnnuelle.toLocaleString("fr-FR")
    const due = regularisation.toLocaleString("fr-FR")
    const suite =
      regularisation > 0
        ? `La régularisation due est de ${due} €. Elle est reportée sur votre prochaine échéance. Votre nouvelle cotisation annuelle est de ${prime} €. Les échéances à venir suivent cette cotisation.`
        : `Votre cotisation annuelle reste de ${prime} €. Aucune régularisation n'est due.`
    return {
      subject: `Activité ajoutée : ${activite} - Optimum Assurance`,
      text: `Bonjour ${raisonSociale},\n\nL'activité « ${activite} » a été ajoutée à votre assurance décennale.\n\n${suite}\n\nConsultez votre espace client :\n${APP_URL}/espace-client\n\nCordialement,\nOptimum Assurance`,
      html: `<p>Bonjour ${raisonSociale},</p><p>L'activité <strong>${activite}</strong> a été ajoutée à votre assurance décennale.</p><p>${suite}</p><p><a href="${APP_URL}/espace-client" style="color:#2563eb;font-weight:bold;background:#eff6ff;padding:12px 24px;border-radius:8px;text-decoration:none;display:inline-block">Accéder à mon espace client</a></p><p>Cordialement,<br>Optimum Assurance</p>`,
    }
  },
  reprisePasseDecennale: (raisonSociale: string, dateReprise: string, numero: string, documentUrl: string) => ({
    subject: `Reprise du passé au ${dateReprise} - Optimum Assurance`,
    text: `Bonjour ${raisonSociale},\n\n${reprisePasseClientText(dateReprise, numero)}\n\nConsultez l'attestation modifiée :\n${documentUrl}\n\nCordialement,\nOptimum Assurance`,
    html: `<p>Bonjour ${raisonSociale},</p><p>Votre assurance décennale a été modifiée. La reprise du passé est autorisée au <strong>${dateReprise}</strong>.</p><ol>${REPRISE_PASSE_CLIENT_ETAPES.map((etape) => `<li style="margin:0 0 8px">${etape}</li>`).join("")}</ol><p>Votre attestation <strong>${numero}</strong> porte cette date de reprise.</p><p><a href="${documentUrl}" style="color:#2563eb;font-weight:bold;background:#eff6ff;padding:12px 24px;border-radius:8px;text-decoration:none;display:inline-block">Voir mon attestation modifiée</a></p><p>Cordialement,<br>Optimum Assurance</p>`,
  }),
  attestationDecennaleDisponible: (raisonSociale: string, numero: string) => ({
    subject: `Votre attestation décennale ${numero} est disponible - Optimum Assurance`,
    text: `Bonjour ${raisonSociale},\n\nVotre attestation décennale ${numero} est maintenant disponible dans votre espace client.\n\nAccès direct : ${APP_URL}/espace-client\n\nCordialement,\nOptimum Assurance`,
    html: `<p>Bonjour ${raisonSociale},</p><p>Votre <strong>attestation décennale ${numero}</strong> est maintenant disponible dans votre espace client.</p><p><a href="${APP_URL}/espace-client" style="color:#2563eb;font-weight:bold;background:#eff6ff;padding:12px 24px;border-radius:8px;text-decoration:none;display:inline-block">Accéder à mon espace client</a></p><p>Cordialement,<br>Optimum Assurance</p>`,
  }),
  confirmationResiliation: (raisonSociale: string, numero: string, typeDoc: string) => ({
    subject: `Résiliation confirmée - ${numero} - Optimum Assurance`,
    text: `Bonjour ${raisonSociale},\n\nVotre ${typeDoc} ${numero} a été résilié(e) conformément à votre demande.\n\nPour toute nouvelle souscription : ${APP_URL}/devis\n\nCordialement,\nOptimum Assurance`,
    html: `<p>Bonjour ${raisonSociale},</p><p>Votre ${typeDoc} <strong>${numero}</strong> a été résilié(e) conformément à votre demande.</p><p>Pour toute nouvelle souscription : <a href="${APP_URL}/devis" style="color:#2563eb;font-weight:bold">Obtenir un devis</a></p><p>Cordialement,<br>Optimum Assurance</p>`,
  }),
}
