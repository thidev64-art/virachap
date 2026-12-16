import { and, eq, ne } from 'drizzle-orm';
import type { Tx } from '../../db/index.js';
import { merchants, type NotificationEvent, notificationOutbox, transfers, wallets } from '../../db/schema.js';

type TransferRow = typeof transfers.$inferSelect;

export async function enqueue(tx: Tx, userId: string, event: NotificationEvent, transferId: string | null) {
  await tx.insert(notificationOutbox).values({ userId, event, transferId }).onConflictDoNothing();
}

/**
 * Appelé dans la transaction de chaque changement de statut : décide qui prévenir.
 * - l'expéditeur : réussite, échec, remboursement ;
 * - le destinataire, s'il a un compte ViraChap : argent reçu ;
 * - le marchand : paiement reçu.
 */
export async function enqueueForTransition(tx: Tx, t: TransferRow) {
  switch (t.status) {
    case 'COMPLETED': {
      await enqueue(tx, t.userId, 'TRANSFER_COMPLETED', t.id);
      if (t.type === 'MERCHANT' && t.merchantId) {
        const [m] = await tx.select({ owner: merchants.ownerUserId }).from(merchants).where(eq(merchants.id, t.merchantId));
        if (m && m.owner !== t.userId) await enqueue(tx, m.owner, 'MERCHANT_PAYMENT_RECEIVED', t.id);
        return;
      }
      const recipient =
        t.recipientUserId ??
        (await tx
          .select({ userId: wallets.userId })
          .from(wallets)
          .where(and(eq(wallets.msisdn, t.recipientMsisdn), ne(wallets.userId, t.userId)))
          .limit(1))[0]?.userId;
      if (recipient && recipient !== t.userId) await enqueue(tx, recipient, 'MONEY_RECEIVED', t.id);
      return;
    }
    case 'FAILED':
      await enqueue(tx, t.userId, 'TRANSFER_FAILED', t.id);
      return;
    case 'REFUNDED':
      await enqueue(tx, t.userId, 'TRANSFER_REFUNDED', t.id);
      return;
    default:
      return;
  }
}
