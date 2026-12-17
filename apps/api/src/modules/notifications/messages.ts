import { and, eq } from 'drizzle-orm';
import type { Network } from '../../config/networks.js';
import type { DB } from '../../db/index.js';
import { favorites, merchants, type NotificationEvent, paymentRequests, transfers, users } from '../../db/schema.js';

/**
 * Contenu des notifications, façon iOS : titre court (le nom de l'app est déjà affiché par le système),
 * une phrase factuelle, pas d'emoji, pas de point d'exclamation, montant toujours explicite.
 */
export interface NotificationContent {
  title: string;
  body: string;
  /** Chemin dans l'appli ouvert au toucher */
  path: string;
  /** Regroupe / remplace les notifications d'un même transfert */
  tag: string;
}

const NBSP = '\u00a0';
const NNBSP = '\u202f';
export const fcfa = (n: number) => `${String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, NNBSP)}${NBSP}FCFA`;
export const phone = (m: string) => `+228${NBSP}${m.slice(-8).replace(/(\d{2})(?=\d)/g, `$1${NBSP}`)}`;
/** Noms courts, ceux que les gens utilisent au quotidien. */
const net = (n: Network) => (n === 'TMONEY' ? 'T-Money' : 'Flooz');

type TransferRow = typeof transfers.$inferSelect;

async function userLabel(db: DB, userId: string | null): Promise<string | null> {
  if (!userId) return null;
  const [u] = await db.select({ displayName: users.displayName, username: users.username }).from(users).where(eq(users.id, userId));
  return u?.displayName || (u?.username ? `@${u.username}` : null);
}

/** Nom du destinataire vu par l'expéditeur : son favori, sinon son nom ViraChap, sinon le numéro. */
async function recipientLabel(db: DB, t: TransferRow): Promise<string> {
  const payer = t.userId;
  const [fav] = !payer
    ? []
    : t.recipientByUsername && t.recipientUserId
    ? await db.select({ name: favorites.name }).from(favorites).where(and(eq(favorites.userId, payer), eq(favorites.contactUserId, t.recipientUserId)))
    : await db.select({ name: favorites.name }).from(favorites).where(and(eq(favorites.userId, payer), eq(favorites.msisdn, t.recipientMsisdn)));
  if (fav) return fav.name;
  // Envoi par pseudo : son nom. Envoi par numéro : le numéro tapé (le nom ViraChap s'affiche déjà avant l'envoi).
  return (t.recipientByUsername ? await userLabel(db, t.recipientUserId) : null) ?? phone(t.recipientMsisdn);
}

export async function buildContent(db: DB, event: NotificationEvent, transferId: string | null): Promise<NotificationContent | null> {
  if (event === 'TEST') {
    return { title: 'Notifications activées', body: 'Vous serez prévenu à chaque envoi et à chaque argent reçu.', path: '/', tag: 'test' };
  }
  if (!transferId) return null;
  const [t] = await db.select().from(transfers).where(eq(transfers.id, transferId));
  if (!t) return null;
  const tag = `t-${t.id}`;
  const detail = `/historique?t=${t.id}`;
  const merchantName = t.merchantId
    ? ((await db.select({ name: merchants.name }).from(merchants).where(eq(merchants.id, t.merchantId)))[0]?.name ?? 'Le marchand')
    : null;

  switch (event) {
    case 'TRANSFER_COMPLETED':
      return merchantName
        ? { title: 'Paiement effectué', body: `${merchantName} a reçu ${fcfa(t.amount)}.`, path: detail, tag }
        : { title: 'Transfert réussi', body: `${await recipientLabel(db, t)} a reçu ${fcfa(t.receive)} sur ${net(t.toNetwork)}.`, path: detail, tag };
    case 'TRANSFER_FAILED':
      return {
        title: merchantName ? 'Paiement non abouti' : 'Transfert non abouti',
        body: `Le débit de ${fcfa(t.total)} n’a pas été effectué. Aucun montant n’a été prélevé.`,
        path: detail,
        tag,
      };
    case 'TRANSFER_REFUNDED':
      return { title: 'Remboursement effectué', body: `${fcfa(t.total)} ont été recrédités sur votre ${net(t.fromNetwork)}.`, path: detail, tag };
    case 'MONEY_RECEIVED': {
      const sender = (await userLabel(db, t.userId)) ?? phone(t.sourceMsisdn);
      return { title: 'Argent reçu', body: `${sender} vous a envoyé ${fcfa(t.receive)} sur ${net(t.toNetwork)}.`, path: '/historique', tag: `r-${t.id}` };
    }
    case 'REQUEST_PAID': {
      const payer = (await userLabel(db, t.userId)) ?? t.payerName ?? phone(t.sourceMsisdn);
      const [req] = t.requestId ? await db.select({ id: paymentRequests.id, note: paymentRequests.note }).from(paymentRequests).where(eq(paymentRequests.id, t.requestId)) : [];
      return {
        title: 'Demande payée',
        body: `${payer} vous a payé ${fcfa(t.receive)}${req?.note ? ` · ${req.note}` : ''}.`,
        path: req ? `/demander/${req.id}` : '/historique',
        tag: `q-${t.id}`,
      };
    }
    case 'MERCHANT_PAYMENT_RECEIVED':
      return { title: 'Paiement reçu', body: `${fcfa(t.amount)} reçus · ${merchantName}.`, path: '/profil/marchand', tag: `m-${t.id}` };
    default:
      return null;
  }
}
