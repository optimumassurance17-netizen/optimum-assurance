import { documentDevisEditionActivityLabel } from "@/lib/devis-edition"
import { documentRequestActivityLabel } from "@/lib/document-request"

const ACTION_LABELS: Record<string, string> = {
  cron_echeance_reminder_10d_sent: "Relance d'échéance envoyée 10 jours avant",
  cron_facture_en_retard_alert_sent: "Alerte factures en retard",
  echeance_refus_sepa_prevenu: "Client prévenu du refus de prélèvement",
  echeance_lien_carte: "Lien carte envoyé",
  echeance_virement_externe: "Virement externe validé",
  rc_payment_validated_manually: "Virement RC fabriquant validé",
  echeance_marquee_reglee: "Échéance marquée réglée",
  echeance_pointage_annule: "Validation du paiement annulée",
  payment_paid: "Paiement confirmé",
  payment_rectified: "Paiement rectifié",
  installment_paid: "Échéance de contrat payée",
  regularisation_attestation_restored: "Attestation régularisée",
  impaye_relance_email: "Relance d'impayé envoyée",
  user_delete: "Compte client supprimé",
  clients_fusionnes: "Comptes fusionnés",
  note_created: "Note ajoutée",
  email_sent: "Email envoyé au client",
  signature_echec: "Échec de la signature électronique",
  signature_relance_manuelle: "Signature électronique relancée",
  cron_signature_reminder_client_sent: "Rappel de signature envoyé",
  signature_send_from_devis: "Invitation de signature envoyée",
  signature_contrat_existant_ouverte: "Signature du contrat existant ouverte",
  signature_contrat_existant_invitation: "Envoi de l’invitation à signer le contrat existant",
  pending_signature_cancelled: "Demande de signature annulée",
  crm_suivi_updated: "Suivi CRM modifié",
  crm_do_request_created: "Nouvelle demande dommages-ouvrage enregistrée",
  manual_payment_created: "Demande de règlement créée",
  manual_payment_link_created: "Lien de règlement Mollie généré",
  manual_payment_replaced: "Demande de règlement remplacée",
  manual_payment_replacement_check: "Clôture Mollie vérifiée avant remplacement",
  manual_payment_email: "Envoi de la demande de règlement",
  manual_payment_reminder: "Relance de la demande de règlement",
  manual_payment_cancel: "Annulation de la demande vérifiée chez Mollie",
  manual_payment_copied: "Lien de règlement récupéré pour copie",
  manual_payment_verify: "Demande de règlement vérifiée chez Mollie",
  manual_activation_without_sepa: "Contrat activé manuellement sans mandat SEPA",
  retroactive_decennale_activation: "Prise d’effet rétroactive du contrat décennal enregistrée",
  manual_activation_sepa_reminder: "Relance du mandat SEPA indépendant envoyée",
  manual_activation_standalone_sepa_mandate: "Mandat SEPA indépendant signé",
  status_change: "Statut de document modifié",
  resiliation: "Document résilié",
  attestation_decennale_generated_by_admin: "Attestation décennale générée",
  attestation_decennale_layout_failed: "Attestation décennale bloquée : contrôle de mise en page",
  attestation_annuelle_confirmation: "Renouvellement d’attestation : accord assureur enregistré",
  attestation_annuelle_apercu: "Aperçu de l’attestation annuelle",
  attestation_annuelle_generation: "Attestation annuelle générée",
  attestation_annuelle_correction: "Attestation annuelle corrigée et rééditée",
  attestation_annuelle_telechargement: "Attestation annuelle téléchargée",
  attestation_annuelle_publication: "Attestation annuelle publiée dans l’espace client",
  attestation_annuelle_tentative_envoi: "Tentative d’envoi de l’attestation annuelle",
  attestation_annuelle_envoi_accepte: "Envoi de l’attestation annuelle accepté",
  attestation_annuelle_envoi_a_verifier: "Envoi de l’attestation annuelle à vérifier",
  user_update: "Fiche client mise à jour",
  user_client_access_sent: "Accès client envoyé",
  user_create_from_lead: "Compte client créé",
  user_created_from_gestion: "Compte client créé depuis la gestion",
  user_created_from_gestion_email_failed: "Compte client créé, email d'accès non envoyé",
  user_create_existing_kept: "Compte client déjà existant, mot de passe conservé",
  rc_fabriquant_contrat_genere: "Contrat RC fabricant généré",
  sinistre_declare_client: "Sinistre déclaré par le client",
  document_request_sent: "Demande de document envoyée",
  document_devis_edition_updated: "Autorisation de devis mise à jour",
  devis_do_pending_updated: "Devis DO en attente corrigé",
  dda_advice_acknowledged: "Devoir de conseil confirmé",
  dda_contract_suitability_checked: "Adéquation du contrat contrôlée",
  dda_do_payment_suitability_checked: "Adéquation contrôlée avant le paiement",
  dda_rc_fabriquant_lead_collected: "Besoins RC fabricant enregistrés",
  dda_rc_fabriquant_needs_captured: "Besoins RC fabricant enregistrés",
  dda_rc_fabriquant_initial_request_logged: "Demande RC fabricant enregistrée",
  dda_rc_fabriquant_proposition_sent: "Proposition RC fabricant envoyée",
  dda_rc_fabriquant_proposition_checked: "Adéquation de la proposition RC fabricant contrôlée",
  dda_rc_fabriquant_proposition_suitability_checked: "Adéquation de la proposition RC fabricant contrôlée",
  dda_rc_fabriquant_signature_invited: "Invitation de signature RC fabricant envoyée",
  dda_rc_fabriquant_signature_suitability_checked: "Adéquation contrôlée avant la signature RC fabricant",
  dda_rc_fabriquant_contract_created: "Contrat RC fabricant créé après contrôle",
  dda_rc_fabriquant_contract_created_after_signature: "Contrat RC fabricant créé après signature",
  dda_rc_fabriquant_contract_suitability_checked: "Adéquation du contrat RC fabricant contrôlée",
  dda_avenant_created: "Avenant créé après contrôle d'adéquation",
  dda_avenant_updated: "Avenant mis à jour après contrôle d'adéquation",
  dda_avenant_suitability_checked: "Adéquation de l'avenant contrôlée",
  dda_document_update_suitability_checked: "Adéquation contrôlée après mise à jour du document",
  client_login_pending: "Connexion à l'espace client",
  client_login_alert: "Connexion à l'espace client",
  client_login_alert_failed: "Connexion à l'espace client, alerte non envoyée",
  client_quote_deleted: "Devis supprimé par le client",
  decennale_quote_replaced: "Devis décennale remplacé",
  client_quote_draft_deleted: "Brouillon de devis supprimé",
  gestion_quote_draft_deleted: "Brouillon de devis supprimé depuis la gestion",
  gestion_contract_deleted_after_error: "Contrat supprimé après erreur",
  gestion_contract_updated: "Contrat modifié",
  reprise_passe_autorisee: "Reprise du passé autorisée",
  client_activite_ajoutee: "Activité ajoutée par le client",
  client_devis_autonomy_updated: "Autonomie du client mise à jour",
}

const DOCUMENT_TYPE_LABELS: Record<string, string> = {
  devis: "Devis",
  devis_do: "Devis DO",
  contrat: "Contrat",
  attestation: "Attestation",
  attestation_nominative: "Attestation nominative",
  attestation_do: "Attestation DO",
  attestation_non_sinistralite: "Attestation non sinistralité",
  avenant: "Avenant",
  facture_do: "Facture acquittée DO",
  facture_decennale: "Facture acquittée décennale",
}

const SAFE_USER_ID = /^[A-Za-z0-9_-]{8,80}$/

export function adminActivityLabel(action: string, details?: string | null): string {
  if (action === "manual_activation_sepa_reminder" && readActivityDetails(details)?.sent === false) {
    return "Relance du mandat SEPA indépendant : e-mail non confirmé"
  }
  if (action === "signature_relance_manuelle") {
    const sent = readActivityDetails(details)?.emailSent
    if (sent === false || sent === "false") return "Relance de signature : e-mail non envoyé"
  }
  if ((action === "manual_payment_email" || action === "manual_payment_reminder") && readActivityDetails(details)?.sent === false) {
    return action === "manual_payment_email" ? "Demande de règlement : e-mail non envoyé" : "Relance de règlement : e-mail non envoyé"
  }
  return ACTION_LABELS[action] ?? action
}

function readActivityDetails(details: string | null | undefined): Record<string, unknown> | null {
  if (!details?.trim()) return null
  try {
    const parsed = JSON.parse(details) as unknown
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null
    return parsed as Record<string, unknown>
  } catch {
    return null
  }
}

/** Le journal nomme le chantier et le coût déjà enregistrés avec la correction. */
export function pendingDoQuoteActivityLabel(details: string | null | undefined): string {
  const fallback = "Devis DO en attente corrigé"
  const parsed = readActivityDetails(details)
  if (!parsed) return fallback
  const chantier = typeof parsed.chantier === "string" ? parsed.chantier.trim() : ""
  const constructionCost =
    typeof parsed.constructionCost === "number" && Number.isFinite(parsed.constructionCost)
      ? parsed.constructionCost
      : null
  const costLabel = constructionCost != null ? `${constructionCost.toLocaleString("fr-FR")} €` : ""
  if (chantier && costLabel) return `${fallback} : ${chantier}, ${costLabel}`
  if (chantier) return `${fallback} : ${chantier}`
  if (costLabel) return `${fallback} : ${costLabel}`
  return fallback
}

/** Le journal de la fiche affiche la cause enregistrée avec l'échec de signature. */
export function signatureFailureActivityLabel(details: string | null | undefined): string {
  const fallback = "Échec de la signature électronique"
  const cause = readActivityDetails(details)?.cause
  const text = typeof cause === "string" ? cause.trim() : ""
  return text ? `${fallback} : ${text}` : fallback
}

function textDetail(parsed: Record<string, unknown> | null, key: string): string {
  const value = parsed?.[key]
  return typeof value === "string" ? value.trim() : ""
}

/** Le journal cite le type et le numéro déjà enregistrés avec la modification. */
export function documentChangeActivityLabel(action: string, details: string | null | undefined): string {
  const parsed = readActivityDetails(details)
  const typeRaw = textDetail(parsed, "documentType") || textDetail(parsed, "type")
  const numero = textDetail(parsed, "documentNumero") || textDetail(parsed, "numero")
  const typeLabel = DOCUMENT_TYPE_LABELS[typeRaw] || ""
  const identity = [typeLabel, numero].filter(Boolean).join(" ")
  if (action === "client_devis_autonomy_updated") {
    if (
      parsed?.clientAutonomeChange === "granted" ||
      (parsed?.clientAutonome === true && parsed.clientAutonomeChange == null)
    ) {
      return "Client autonome autorisé"
    }
    if (parsed?.clientAutonomeChange === "revoked") return "Autorisation de client autonome retirée"
    return "Autonomie du client mise à jour"
  }
  if (action === "client_document_update") {
    return identity ? `Modification client : ${identity}` : "Document modifié par le client"
  }
  if (action === "document_update") {
    return identity ? `Mise à jour : ${identity}` : "Document mis à jour"
  }
  if (action === "document_create") {
    return identity ? `Création : ${identity}` : "Document créé"
  }
  if (action === "client_quote_deleted") {
    const removed = typeRaw === "contrat" ? "Contrat supprimé" : "Devis supprimé"
    if (identity) return `${removed} : ${identity}`
    return typeRaw === "contrat" ? "Contrat supprimé par le client" : "Devis supprimé par le client"
  }
  if (action === "decennale_quote_replaced") {
    const previousNumero = textDetail(parsed, "previousNumero")
    const replacement = parsed?.replacement
    const nextNumero = replacement && typeof replacement === "object" && "numero" in replacement && typeof replacement.numero === "string"
      ? replacement.numero.trim() : ""
    return previousNumero && nextNumero
      ? `Devis décennale ${previousNumero} remplacé par ${nextNumero}`
      : adminActivityLabel(action)
  }
  if (action === "client_quote_draft_deleted") {
    const company = textDetail(parsed, "raisonSociale")
    return company ? `Brouillon de devis supprimé : ${company}` : "Brouillon de devis supprimé"
  }
  return adminActivityLabel(action)
}

export type ClientActivityItem = {
  id: string
  action: string
  actionLabel: string
  adminEmail: string
  createdAt: string
}

/** Journal de la fiche, lecture seule. */
export function describeClientActivity(
  logs: {
    id: string
    action: string
    adminEmail: string
    createdAt: Date | string
    details?: string | null
  }[]
): ClientActivityItem[] {
  const items: ClientActivityItem[] = []
  for (const log of logs) {
    const date = log.createdAt instanceof Date ? log.createdAt : new Date(log.createdAt)
    if (!log.id || Number.isNaN(date.getTime())) continue
    items.push({
      id: log.id,
      action: log.action,
      actionLabel:
        log.action === "document_request_sent"
          ? documentRequestActivityLabel(log.details)
          : log.action === "document_devis_edition_updated"
            ? documentDevisEditionActivityLabel(log.details)
            : log.action === "signature_echec"
              ? signatureFailureActivityLabel(log.details)
              : log.action === "devis_do_pending_updated"
              ? pendingDoQuoteActivityLabel(log.details)
              : log.action === "client_devis_autonomy_updated" ||
                  log.action === "client_document_update" ||
                  log.action === "document_update" ||
                  log.action === "document_create" ||
                  log.action === "client_quote_deleted" ||
                  log.action === "decennale_quote_replaced" ||
                  log.action === "client_quote_draft_deleted"
                ? documentChangeActivityLabel(log.action, log.details)
                : adminActivityLabel(log.action, log.details),
      adminEmail: log.adminEmail,
      createdAt: date.toISOString(),
    })
  }
  return items
}

function userIdFromDetails(details: string | null | undefined): string | null {
  if (!details?.trim()) return null
  try {
    const parsed = JSON.parse(details) as Record<string, unknown>
    const userId = parsed.userId
    return typeof userId === "string" && userId.trim() ? userId.trim() : null
  } catch {
    return null
  }
}

/** Lien vers la fiche quand la cible est un compte client. */
export function adminActivityClientHref(log: {
  targetType?: string | null
  targetId?: string | null
  details?: string | null
}): string | null {
  const direct = log.targetType === "user" ? log.targetId?.trim() || "" : ""
  const fromDetails = userIdFromDetails(log.details) || ""
  const userId = SAFE_USER_ID.test(direct) ? direct : SAFE_USER_ID.test(fromDetails) ? fromDetails : ""
  return userId ? `/gestion/clients/${userId}` : null
}
