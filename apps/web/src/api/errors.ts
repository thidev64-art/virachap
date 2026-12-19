/** Messages français pour les codes d'erreur de l'API (cf. docs/architecture.md). */
import { formatAmount } from '../lib/format';
import { liveLimits } from '../lib/liveLimits';

type Details = Record<string, unknown> | undefined;

const plural = (n: number, w: string) => `${n} ${w}${n > 1 ? 's' : ''}`;
const num = (d: Details, k: string): number | null => (d && typeof d[k] === 'number' ? (d[k] as number) : null);

const MESSAGES: Record<string, string | ((d: Details) => string)> = {
  NETWORK: 'Connexion impossible. Vérifiez votre réseau.',
  RATE_LIMITED: 'Trop de requêtes. Patientez un instant.',
  SELF_REPORT: 'Vous ne pouvez pas signaler votre propre numéro.',
  REPORT_NOT_ALLOWED: 'Vous pouvez signaler un numéro seulement après lui avoir envoyé de l’argent.',
  ALREADY_REPORTED: 'Vous avez déjà signalé ce numéro.',
  DISPLAY_NAME_RESERVED: 'Ce nom est réservé (opérateur, service client, agent…). Utilisez votre vrai nom.',
  VALIDATION_ERROR: 'Données invalides.',
  INTERNAL_ERROR: 'Erreur du serveur. Réessayez plus tard.',
  // Session
  UNAUTHORIZED: 'Session expirée. Reconnectez-vous.',
  INVALID_TOKEN: 'Session expirée. Reconnectez-vous.',
  NO_REFRESH: 'Session expirée. Reconnectez-vous.',
  INVALID_REFRESH: 'Session expirée. Reconnectez-vous.',
  REFRESH_REUSED: 'Session révoquée par sécurité. Reconnectez-vous.',
  // OTP
  OTP_INVALID: (d) => {
    const n = num(d, 'remainingAttempts');
    return n === null ? 'Code incorrect.' : n > 0 ? `Code incorrect. Il vous reste ${plural(n, 'essai')}.` : 'Code incorrect. Demandez un nouveau code.';
  },
  OTP_EXPIRED: 'Ce code a expiré. Demandez-en un nouveau.',
  OTP_LOCKED: 'Trop de tentatives. Demandez un nouveau code.',
  OTP_COOLDOWN: (d) => {
    const s = num(d, 'retryAfter');
    return s ? `Patientez ${s} s avant de redemander un code.` : 'Patientez avant de redemander un code.';
  },
  OTP_TOO_MANY: 'Trop de codes demandés. Réessayez dans une heure.',
  OTP_DAILY_LIMIT: 'Trop de codes demandés aujourd’hui. Réessayez demain.',
  SMS_IP_LIMIT: 'Trop de codes demandés depuis cette connexion. Réessayez plus tard.',
  SMS_UNAVAILABLE: 'Le SMS n’a pas pu être envoyé. Réessayez dans un instant.',
  PHONE_NOT_ALLOWED: 'Seuls les numéros du Togo (+228) peuvent recevoir un code.',
  // PIN
  WEAK_PIN: 'PIN trop simple (évitez 0000, 1234…). Choisissez-en un autre.',
  PIN_ALREADY_SET: 'Un PIN existe déjà : saisissez l’actuel pour le changer.',
  INVALID_PIN: (d) => {
    const n = num(d, 'remainingAttempts');
    return n === null ? 'PIN incorrect.' : n > 0 ? `PIN incorrect. Il vous reste ${plural(n, 'essai')}.` : 'PIN incorrect.';
  },
  PIN_LOCKED: 'PIN bloqué pendant 30 minutes après 5 erreurs.',
  PIN_NOT_SET: 'Créez d’abord votre PIN.',
  // Portefeuilles
  NETWORK_MISMATCH: 'Ce numéro n’appartient pas au réseau choisi.',
  NETWORK_UNKNOWN: 'Réseau du numéro inconnu.',
  WALLET_EXISTS: 'Ce numéro est déjà lié à votre compte.',
  TOO_MANY_WALLETS: 'Nombre maximal de numéros liés atteint.',
  // Devis / transferts
  AMOUNT_TOO_LOW: `Montant minimum : ${formatAmount(100)}.`,
  AMOUNT_TOO_HIGH: () => `Plafond par transaction : ${formatAmount(liveLimits.maxPerTransaction)}.`,
  DAILY_LIMIT_EXCEEDED: () => `Plafond journalier atteint (${formatAmount(liveLimits.maxPerDay)}).`,
  QUOTE_EXPIRED: 'Le devis a expiré. Il a été recalculé, confirmez à nouveau.',
  QUOTE_ALREADY_USED: 'Ce devis a déjà été utilisé.',
  SOURCE_NOT_LINKED: 'Le numéro source n’est pas lié à votre compte.',
  SAME_NUMBER: 'Le numéro source et le bénéficiaire sont identiques.',
  IDEMPOTENCY_KEY_REQUIRED: 'Requête incomplète. Réessayez.',
  IDEMPOTENCY_KEY_REUSED: 'Cette opération a déjà été envoyée avec d’autres données.',
  NOT_FOUND: 'Élément introuvable.',
  // Profil, pseudo, favoris
  USERNAME_INVALID: 'Pseudo invalide : 3 à 20 caractères, lettres, chiffres, « _ » ou « . ».',
  USERNAME_TAKEN: 'Ce pseudo est déjà pris.',
  AVATAR_INVALID: 'Photo invalide ou trop lourde.',
  USER_NOT_FOUND: 'Aucun utilisateur avec ce pseudo.',
  SELF_RECIPIENT: 'C’est votre propre pseudo.',
  RECIPIENT_NO_WALLET: 'Ce destinataire ne reçoit pas sur ce réseau.',
  FAVORITE_EXISTS: 'Déjà dans vos favoris.',
  FAVORITE_NOT_FOUND: 'Favori introuvable.',
  TOO_MANY_FAVORITES: 'Nombre maximal de favoris atteint (50).',
  SELF_FAVORITE: 'Vous ne pouvez pas vous ajouter vous-même.',
  UNKNOWN_NETWORK: 'Préfixe non reconnu : ni T-Money ni Flooz.',
  NOTE_INVALID: 'La note ne peut contenir ni lien, ni numéro, ni e-mail.',
  NOTE_TOO_LONG: 'Note trop longue (60 caractères maximum).',
  PAYER_NAME_INVALID: 'Nom invalide.',
  WALLET_NOT_FOUND: 'Numéro de réception introuvable.',
  TOO_MANY_REQUESTS: 'Trop de demandes en cours : annulez-en une.',
  REQUEST_NOT_FOUND: 'Ce lien de paiement n’existe pas.',
  REQUEST_ALREADY_PAID: 'Cette demande a déjà été payée.',
  REQUEST_CANCELLED: 'Cette demande a été annulée.',
  REQUEST_EXPIRED: 'Ce lien de paiement a expiré.',
  REQUEST_PAYMENT_IN_PROGRESS: 'Un paiement est déjà en cours pour cette demande. Réessayez dans quelques minutes.',
  SELF_PAYMENT: 'Vous ne pouvez pas payer votre propre demande.',
  TOO_MANY_ATTEMPTS: 'Trop de tentatives avec ce numéro. Réessayez dans une heure.',
  ATTEMPT_NOT_FOUND: 'Paiement introuvable.',
  // Marchand
  MERCHANT_NOT_FOUND: 'Aucun compte marchand.',
  QR_INVALID: 'QR code invalide.',
  QR_EXPIRED: 'QR code expiré. Demandez-en un nouveau au marchand.',
  QR_ALREADY_USED: 'Ce QR code a déjà été utilisé.',
  AMOUNT_REQUIRED: 'Saisissez un montant.',
  AMOUNT_MISMATCH: 'Le montant ne correspond pas à celui du QR code.',
  // Portefeuille ViraChap
  FEATURE_DISABLED: 'Le portefeuille ViraChap n’est pas encore disponible.',
  // Tableau de bord admin
  ADMIN_ONLY: 'Accès réservé aux administrateurs.',
  EXCEEDS_AVAILABLE: (d) => {
    const a = num(d, 'available');
    return a !== null ? `Ce retrait dépasse le bénéfice disponible (${formatAmount(a)}). Cochez « Forcer » et justifiez-le pour l’enregistrer quand même.` : 'Ce retrait dépasse le bénéfice disponible.';
  },
  NOTE_REQUIRED: 'Un retrait forcé doit être justifié par une note.',
  WITHDRAWAL_NOT_FOUND: 'Ce retrait n’existe plus.',
  EXPENSE_NOT_FOUND: 'Cette dépense n’existe plus.',
  INVALID_DATE: 'Date invalide.',
  EMPTY_UPDATE: 'Rien à modifier.',
  INSUFFICIENT_BALANCE: (d) => {
    const b = num(d, 'balance');
    const r = num(d, 'required');
    return b !== null && r !== null ? `Solde insuffisant : ${formatAmount(b)} disponibles, ${formatAmount(r)} nécessaires.` : 'Solde ViraChap insuffisant.';
  },
  RECIPIENT_NOT_FOUND: 'Aucun compte ViraChap avec ce numéro ou ce pseudo.',
  SELF_TRANSFER: 'Vous ne pouvez pas vous envoyer de l’argent à vous-même.',
  BALANCE_FROZEN: 'Votre solde ViraChap est bloqué. Contactez le support.',
  RECIPIENT_UNAVAILABLE: 'Ce compte ViraChap ne peut pas recevoir d’argent pour le moment.',
  TRANSACTION_NOT_FOUND: 'Opération introuvable.',
};

/** Message à afficher pour un code ; à défaut, le message du serveur. */
export function messageForCode(code: string, details?: Details, fallback?: string): string {
  const m = MESSAGES[code];
  if (typeof m === 'function') return m(details);
  return m ?? fallback ?? 'Une erreur est survenue.';
}

/** Codes qui signifient « jeton d'accès expiré » (déclenchent un refresh). */
export const ACCESS_TOKEN_CODES = new Set(['UNAUTHORIZED', 'INVALID_TOKEN']);
/** Codes qui signifient « session terminée ». */
export const SESSION_ENDED_CODES = new Set(['NO_REFRESH', 'INVALID_REFRESH', 'REFRESH_REUSED']);
