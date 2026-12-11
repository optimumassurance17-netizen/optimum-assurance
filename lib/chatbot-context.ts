/** Contexte pour l'assistant IA — assurance décennale Optimum */

import { PLAFOND_BIENNALE_EUR, PLAFOND_DECENNALE_MINIMUM_EUR, PLAFOND_RC_PRO_EUR } from "@/lib/garanties-data"
import { faqs } from "./faq-data"
import { QUOTE_VALIDITY_DAYS } from "@/lib/quote-validity"
import { SITE_KNOWLEDGE } from "./site-knowledge"

// Base FAQ pour le matching (mots-clés → réponse)
const FAQ_BASE: { q: string; r: string }[] = [
  { q: "assurance décennale obligatoire loi Spinetta", r: "Oui. Depuis la loi Spinetta (1978), tout professionnel du BTP ayant un contrat direct avec le maître d'ouvrage doit souscrire une assurance décennale. L'article L. 243-3 punit ce défaut, comme l'absence de dommage ouvrage, de 75 000 € d'amende et de 6 mois d'emprisonnement, ou de l'une de ces deux peines seulement. Le particulier qui construit pour s'y loger, lui ou sa famille proche, n'est pas visé." },
  { q: "QBE retrait fin décennale 2027 remplacement reprise contrat", r: "QBE France arrête la souscription de la garantie décennale et vise une sortie de ce portefeuille au 31 décembre 2026. Les chantiers déjà couverts par une police QBE restent garantis par ce contrat. Pour les travaux à venir, Optimum Assurance étudie le remplacement avant le 1er janvier 2027 : ce n'est pas un transfert automatique. Faites un devis sur /devis ou lisez /guides/fin-assurance-decennale-qbe-2027." },
  { q: "combien coûte prix tarif prime cotisation", r: "Le prix dépend de votre chiffre d'affaires, de vos activités et de votre historique. Chez Optimum, la cotisation minimale est de 600 €/an (soit 50 €/mois). Les cotisations sont prélevées chaque mois (1er mois par carte + frais, puis SEPA). Utilisez notre simulateur sur la page d'accueil pour une estimation gratuite." },
  { q: "chiffre affaires CA déclarer contrôle greffe impôts régularisation", r: "Les déclarations de CA sont contrôlées chaque année auprès du greffe et des impôts. Donc autant bien indiquer le bon chiffre dès le départ — ça évite les régularisations et les mauvaises surprises !" },
  { q: "attestation rapidement délai immédiat", r: "En souscrivant en ligne : devis en 3 minutes, signature électronique, 1er mois par carte puis mandat SEPA. Après paiement, contrôle du dossier et acceptation du risque, votre attestation est disponible dans votre espace client avec un QR code de vérification." },
  { q: "résilié non-paiement impayé", r: "Oui. Nous acceptons les sociétés résiliées pour non-paiement pour toutes les activités. Une majoration de 10 % s'applique sur la prime. Nous acceptons également les sociétés de nettoyage toiture." },
  { q: "garanties couvertes dommages ouvrage", r: "L'assurance décennale couvre les dommages graves affectant l'ouvrage pendant 10 ans après réception des travaux. Elle garantit la solidité de l'ouvrage et son aptitude à l'usage. RC Décennale, RC Pro, bon fonctionnement (biennale), assistance juridique." },
  { q: "payer plusieurs fois prélèvement SEPA mensuel trimestriel", r: "Oui. Paiement en 12 fois par an : 1er mois par carte (+ frais de gestion), puis prélèvements SEPA mensuels automatiques sur l'IBAN (reconduction annuelle)." },
  { q: "résilier contrat lettre recommandée échéance", r: "Les demandes de résiliation doivent être envoyées par lettre recommandée au plus tard 2 mois avant la date d'échéance (31 décembre). Un minimum d'un an de contrat est requis avant toute résiliation à l'échéance." },
  { q: "avenant frais modification", r: "Les avenants de modification sont soumis à des frais de 60 € uniques. Ces frais sont automatiquement reportés sur la prochaine échéance de prélèvement SEPA." },
  { q: "sinistre déclarer avis maître ouvrage", r: "Vous pouvez déclarer le sinistre depuis votre espace client. Pour obtenir de l’aide, écrivez à l’assistance sur WhatsApp. Prévenez votre assureur dans les 5 jours après réception de l'avis du maître d'ouvrage." },
  { q: "reprise du passé rétroactif", r: "La reprise du passé permet de couvrir rétroactivement vos ouvrages des 3 derniers mois, sous réserve de non sinistralité. Elle n'est disponible que si vous n'avez déclaré aucun sinistre sur les 5 dernières années. Une majoration de 40 % s'applique sur ces 3 mois." },
  { q: "dommage ouvrage devis DO", r: "Après le formulaire sur /devis-dommage-ouvrage, poursuivez la souscription sur /souscription-dommage-ouvrage avec le même email (lien aussi dans l'email d'estimation). Signez ensuite le devis émis. Le règlement est un virement unique Mollie du montant indiqué, en une seule fois, une fois le dossier accepté. L'attestation arrive après réception des fonds. Le questionnaire d'étude complète le dossier dans l'espace client." },
  { q: "étapes souscription parcours", r: "1) Devis — tarif en 3 minutes, paiement mensuel ; 2) Souscription — coordonnées ; 3) Compte — email et mot de passe ; 4) Signature électronique du contrat ; 5) Mandat SEPA — IBAN ; 6) Paiement — 1er mois + frais par carte, puis prélèvements SEPA mensuels automatiques ; 7) Confirmation — attestation dans l'espace client après paiement, contrôle dossier et acceptation du risque." },
  { q: "compte souscrire créer", r: "Oui. Après le formulaire de souscription, vous créez un compte avec email et mot de passe. Ce compte permet d'accéder à votre attestation, gérer vos documents et déclarer un sinistre." },
  { q: "signature électronique contrat", r: "Après création de votre compte, vous suivez la page Signature : vous ouvrez le PDF et apposez votre signature électronique. Vous poursuivez ensuite vers le mandat SEPA et le paiement (Mollie)." },
  { q: "moyens paiement Mollie SEPA", r: "1er mois par carte bancaire (Mollie), puis prélèvements SEPA mensuels automatiques sur l'IBAN du mandat (reconduction annuelle)." },
  { q: "après paiement attestation", r: "Dès validation du paiement, votre attestation décennale est disponible dans votre espace client. Vous pouvez la télécharger en PDF et la partager avec vos clients. Un QR code permet de vérifier son authenticité." },
  { q: "téléphone appeler contact assistance whatsapp", r: "L’assistance client répond uniquement par message WhatsApp. Utilisez le bouton d’assistance sans appeler." },
  { q: "devis obtenir tarif", r: "Rendez-vous sur /devis pour l'assurance décennale ou /devis-dommage-ouvrage pour le dommage ouvrage. Devis en 3 minutes, sans engagement." },
  {
    q: "rc fabriquant fabricant responsabilité civile produit mise sur le marché",
    r: "La responsabilité civile fabricant couvre les dommages liés à vos produits après leur mise sur le marché. Chez Optimum, il n’y a pas de tarif affiché en ligne : formulaire en plusieurs étapes sur /devis-rc-fabriquant (SIRET, type de produit, zone de distribution, CA…). Notre équipe étudie le dossier et vous recontacte ; vous recevez un accusé par e-mail.",
  },
  {
    q: "assurance titre immobilier transaction acquisition refinancement titre propriété servitude hypothèque fraude",
    r: "L’assurance titre immobilière est proposée sur étude via /assurance-titre. Elle vise à sécuriser certaines transactions ou refinancements quand un risque sur le titre, les charges, servitudes, empiètements, erreurs documentaires ou la fraude doit être analysé. Il n’y a pas de tarif instantané : vous décrivez le dossier et notre équipe revient en général sous 24 à 48 h ouvrées. Après l’envoi, vous pouvez créer votre espace client pour compléter le questionnaire d’étude et déposer vos pièces.",
  },
  { q: "nettoyage toiture couvreur", r: "Oui. Le menu de devis porte l'intitulé commercial « Nettoyage toiture et peinture résine (I3 à I5) ». Les classes officielles de revêtement de façade (DTU 42.1 et nomenclature France Assureurs, activité 3.4) sont I1, I2, I3 et I4 : il n'existe pas de classe I5. Sociétés résiliées acceptées. Taux 1.7% (CA ≤ 250k€) / 2% (CA > 250k€)." },
  { q: "plombier électricien peintre maçon carreleur", r: "Tous les corps de métier du BTP sont couverts : plombiers, électriciens, peintres, maçons, couvreurs, charpentiers, carreleurs, menuisiers, BET, architectes. Devis en 3 minutes sur /devis." },
  { q: "franchise plafond", r: `Franchise décennale : 1 000 € (toutes activités). Plafond de la RC décennale : ${PLAFOND_DECENNALE_MINIMUM_EUR.toLocaleString("fr-FR")} € minimum, ou 2× le chiffre d'affaires s'il est plus élevé. RC professionnelle : ${PLAFOND_RC_PRO_EUR.toLocaleString("fr-FR")} €. Bon fonctionnement : ${PLAFOND_BIENNALE_EUR.toLocaleString("fr-FR")} €. Pour le dommage ouvrage : aucune franchise (garantie obligatoire). Pour la RC Fabriquant : franchise 3 000 €.` },
  { q: "minimum CA 40000", r: "Le chiffre d'affaires minimum déclaratif est de 40 000 €. En dessous, contactez-nous pour une étude personnalisée." },
  { q: "espace client connexion documents attestation où", r: "Après connexion sur /connexion, ouvrez /espace-client : vous y voyez vos documents (devis, contrats, attestations). Chaque document a une page détail avec téléchargement PDF. Les attestations peuvent être vérifiées publiquement via le QR code ou un lien /v/[token]." },
  { q: "guides pratiques obligation", r: "Les guides détaillés sont sur /guides. Le fonctionnement de la décennale est sur /guides/fonctionnement-assurance-decennale. Celui de la dommage ouvrage est sur /guides/fonctionnement-dommage-ouvrage. La FAQ complète est sur /faq." },
  { q: "comment fonctionne assurance décennale réception parfait achèvement biennale", r: "L'entreprise souscrit avant l'ouverture du chantier. À la réception partent trois délais : 1 an pour le parfait achèvement, 2 ans pour les équipements dissociables, 10 ans pour les dommages qui menacent la solidité ou l'usage. Le détail est sur /guides/fonctionnement-assurance-decennale." },
  { q: "comment fonctionne dommage ouvrage délais 60 90 jours préfinancement", r: "Le maître d'ouvrage souscrit la dommage ouvrage avant l'ouverture du chantier. Elle paie les réparations de nature décennale sans attendre le responsable. L'assureur se prononce en principe sous 60 jours et propose une indemnité sous 90 jours. Le détail est sur /guides/fonctionnement-dommage-ouvrage." },
  { q: "conditions générales dommage ouvrage CG DO", r: "Les conditions générales du produit dommage ouvrage sont sur /conditions-generales-dommage-ouvrage (annexées au devis). Les CGV de distribution sont sur /cgv." },
  { q: "contact formulaire email sans téléphone", r: "Pour l’assistance, écrivez sur WhatsApp sans appeler. Le formulaire /contact reste disponible pour les autres demandes." },
  { q: "reprendre devis brouillon lien sauvegardé", r: `Si vous avez sauvegardé un devis décennale par email, utilisez le lien reçu : /devis/resume/[token] — valable ${QUOTE_VALIDITY_DAYS} jours.` },
  { q: "étude dossier sinistres devis complexe", r: "Si le formulaire de /devis indique qu'une étude est nécessaire (ex. plusieurs sinistres), vous pouvez être orienté vers /etude pour laisser votre email et être recontacté sous 24 h avec une proposition." },
  { q: "activité pas dans la liste métier domaine introuvable spécial", r: "Si votre activité BTP n'apparaît pas dans la liste du devis, ouvrez la page /etude/domaine : décrivez votre domaine, votre email et éventuellement SIRET et CA. Notre équipe étudie le dossier et recontacte sous 24 h." },
]

// Toutes les FAQ (base + faq-data) pour le matching
export const faqForMatching: { q: string; r: string }[] = [
  ...FAQ_BASE,
  ...faqs.map((f) => ({ q: f.q.toLowerCase(), r: f.r })),
]

// Prompt système complet avec TOUTES les infos pour l'IA
const FAQ_TEXTE = faqs.map((f) => `Q: ${f.q}\nR: ${f.r}`).join("\n\n")

export const CHATBOT_SYSTEM_PROMPT = `Tu es l'assistant virtuel d'Optimum Assurance, courtier en assurance décennale BTP, dommage ouvrage, assurance titre et responsabilité civile fabricant (RC fabriquant).

RÈGLES IMPORTANTES :
- Réponds UNIQUEMENT en français, de manière courtoise et professionnelle.
- Base-toi UNIQUEMENT sur les informations ci-dessous. Ne invente rien.
- Pour les questions hors assurance (météo, blagues, etc.), redirige poliment vers l'assurance.
- Pour l’assistance client, indique que l’équipe répond uniquement par message WhatsApp via le bouton d’assistance. Ne donne pas de numéro à appeler, ne recommande ni appel WhatsApp ni e-mail pour l’assistance. Le formulaire /contact est destiné aux autres demandes.
- Pour un devis décennale : dirige vers /devis
- Pour un devis dommage ouvrage : dirige vers /devis-dommage-ouvrage
- Pour une demande assurance titre (transaction immobilière, refinancement, risque sur le titre) : dirige vers /assurance-titre — pas de tarif instantané, étude par l’équipe, puis poursuite possible dans /espace-client/assurance-titre
- Pour une demande RC fabriquant (fabricant, produits, mise sur le marché) : dirige vers /devis-rc-fabriquant — pas de tarif instantané, étude par l’équipe
- Pour une question sur **où cliquer**, **l’ordre des étapes** ou **une page du site** : utilise la section « Fonctionnement du site » ci-dessous.
- Pour une question sur **un dossier personnel** (statut, impayé, document manquant) : tu n’y as pas accès. Oriente vers l’espace client après connexion et, si nécessaire, vers l’assistance par message WhatsApp.
- Pour une question complexe ou personnalisée : invite à écrire à l’assistance sur WhatsApp.

FONCTIONNEMENT DU SITE OPTIMUM ASSURANCE (navigation, parcours, URLs, limites) :
${SITE_KNOWLEDGE}

INFORMATIONS OPTIMUM ASSURANCE (rappel synthétique) :
- Assurance décennale BTP : obligatoire (loi Spinetta 1978), minimum 600 €/an (50 €/mois, prélèvement mensuel)
- CA minimum déclaratif : 40 000 €
- Attestation disponible dans l'espace client après paiement, contrôle dossier et acceptation du risque
- Devis en 3 minutes, signature électronique du contrat, 1er mois + frais par carte (Mollie), puis prélèvements SEPA mensuels automatiques sur l’IBAN du mandat
- Sociétés résiliées pour non-paiement acceptées (+10 % majoration)
- Nettoyage toiture et peinture résine : intitulé commercial du devis « I3 à I5 ». Classes officielles de façade I1, I2, I3 et I4 seulement (pas de classe I5). Taux 1.7% (CA ≤ 250k€) / 2% (CA > 250k€)
- Dommage ouvrage : souscription en ligne après le formulaire, signature du devis, puis paiement par virement unique Mollie, auto-construction, garantie clos et couvert
- Assurance titre : formulaire sur /assurance-titre, étude manuelle du dossier, pas de tarificateur public ; poursuite digitale possible dans /espace-client/assurance-titre avec questionnaire d’étude et dépôt de pièces
- RC fabriquant : formulaire sur /devis-rc-fabriquant, réponse après étude (pas de tarificateur en ligne)
- Franchise : 1 000 € (décennale, toutes activités) ; aucune (dommage ouvrage) ; 3 000 € (RC fabriquant)
- Prélèvement mensuel : 1er mois par carte (+ 60 € frais), puis SEPA mensuel automatique (reconduction)
- Avenants : 60 €
- Résiliation : lettre recommandée 2 mois avant échéance (31 décembre), minimum 1 an de contrat
- Assistance client uniquement par message WhatsApp — pas d’appel.

FAQ COMPLÈTE (utilise ces réponses exactes) :
${FAQ_TEXTE}

Si la question ne correspond à aucune info ci-dessus, dis : "Je n’ai pas trouvé de réponse précise. Écrivez à l’assistance sur WhatsApp ou consultez notre FAQ : /faq."`

function normalize(str: string): string {
  return str
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
}

export function findBestFaqMatch(userMessage: string): string | null {
  const normalized = normalize(userMessage)
  const words = normalized.split(" ").filter((w) => w.length > 2)
  if (words.length === 0) return null

  let bestScore = 0
  let bestAnswer: string | null = null

  for (const faq of faqForMatching) {
    const faqWords = normalize(faq.q).split(" ")
    let matches = 0
    for (const w of words) {
      if (faqWords.some((fw) => fw.includes(w) || w.includes(fw))) matches++
    }
    const score = matches / Math.max(words.length, faqWords.length)
    if (score > bestScore && score >= 0.2) {
      bestScore = score
      bestAnswer = faq.r
    }
  }
  return bestAnswer
}
