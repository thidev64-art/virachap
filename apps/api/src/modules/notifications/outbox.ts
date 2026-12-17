import { and, eq, ne } from 'drizzle-orm';
import type { Tx } from '../../db/index.js';
import { merchants, type NotificationEvent, notificationOutbox, transfers, wallets } from '../../db/schema.js';

type TransferRow = typeof transfers.$inferSelect;

export async function enqueue(tx: Tx, userId: string, event: NotificationEvent, transferId: string | null) {
  await tx.insert(notificationOutbox).values({ userId, event, transferId }).onConflictDoNothing();
}

/**
 * Appelé dans la transaction de chaque changement de statut : décide qui prévenir.
 * - le payeur (s'il a un compte) : réussite, échec, remboursement ;
 * - le destinataire, s'il a un compte ViraChap : argent reçu ;
 * - le marchand : paiement reçu ;
 * - l'auteur d'une demande « Payez-moi » : demande payée.
 */
export async function enqueueForTransition(tx: Tx, t: TransferRow) {
  const payer = t.userId;
  switch (t.status) {
    case 'COMPLETED': {
      if (payer) await enqueue(tx, payer, 'TRANSFER_COMPLETED', t.id);
      if (t.type === 'REQUEST') {
        if (t.recipientUserId && t.recipientUserId !== payer) await enqueue(tx, t.recipientUserId, 'REQUEST_PAID', t.id);
        return;
      }
      if (t.type === 'MERCHANT' && t.merchantId) {
        const [m] = await tx.select({ owner: merchants.ownerUserId }).from(merchants).where(eq(merchants.id, t.merchantId));
        if (m && m.owner !== payer) await enqueue(tx, m.owner, 'MERCHANT_PAYMENT_RECEIVED', t.id);
        return;
      }
      let recipient = t.recipientUserId;
      if (!recipient) {
        const cond = payer ? and(eq(wallets.msisdn, t.recipientMsisdn), ne(wallets.userId, payer)) : eq(wallets.msisdn, t.recipientMsisdn);
        recipient = (await tx.select({ userId: wallets.userId }).from(wallets).where(cond).limit(1))[0]?.userId ?? null;
      }
      if (recipient && recipient !== payer) await enqueue(tx, recipient, 'MONEY_RECEIVED', t.id);
      return;
    }
    case 'FAILED':
      if (payer) await enqueue(tx, payer, 'TRANSFER_FAILED', t.id);
      return;
    case 'REFUNDED':
      if (payer) await enqueue(tx, payer, 'TRANSFER_REFUNDED', t.id);
      return;
    default:
      return;
  }
}
