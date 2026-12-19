import { eq } from 'drizzle-orm';
import type { Tx } from '../../db/index.js';
import { type TransferStatus, transferEvents, transfers } from '../../db/schema.js';
import { enqueueForTransition } from '../notifications/outbox.js';
import { onRequestTransition } from '../requests/service.js';
import { onBalanceTransition } from '../balance/settle.js';
import { onAdminPayoutTransition } from '../admin/payoutSettle.js';
import { onPromoTransition } from '../control/promos.js';
import { checkUserFailures } from '../control/fraud.js';

export const TRANSITIONS: Record<TransferStatus, TransferStatus[]> = {
  PENDING_COLLECTION: ['COLLECTED', 'FAILED'],
  // COMPLETED directement : seulement une recharge (l'argent encaissé est crédité sur le solde, sans versement).
  // REFUNDING : remboursement sur le solde décidé par le support (/admin), avant tout versement.
  COLLECTED: ['PAYOUT_PENDING', 'COMPLETED', 'REFUNDING'],
  PAYOUT_PENDING: ['COMPLETED', 'REFUNDING'],
  COMPLETED: [],
  // A collection confirmed AFTER we gave up on it (late payment) must be returned to the payer.
  FAILED: ['REFUNDING'],
  REFUNDING: ['REFUNDED'],
  REFUNDED: [],
};

export type TransferRow = typeof transfers.$inferSelect;

export class IllegalTransition extends Error {}

/** Changes status (caller holds the row lock) and appends a transfer_events row. */
export async function transition(
  tx: Tx,
  t: TransferRow,
  to: TransferStatus,
  note?: string,
  extra: Partial<Pick<TransferRow, 'failureReason' | 'needsReview' | 'paymentUrl'>> & { data?: Record<string, unknown> } = {},
): Promise<TransferRow> {
  if (!TRANSITIONS[t.status].includes(to)) throw new IllegalTransition(`${t.status} -> ${to}`);
  if (t.status === 'COLLECTED' && to === 'COMPLETED' && t.type !== 'RECHARGE') throw new IllegalTransition(`${t.type}: COLLECTED -> COMPLETED`);
  const { data, ...cols } = extra;
  const [updated] = await tx
    .update(transfers)
    .set({ status: to, version: t.version + 1, updatedAt: new Date(), ...cols })
    .where(eq(transfers.id, t.id))
    .returning();
  await tx.insert(transferEvents).values({ transferId: t.id, fromStatus: t.status, toStatus: to, note: note ?? null, data: data ?? null });
  // Notifications push : écrites dans la même transaction, envoyées après validation.
  await onRequestTransition(tx, updated!);
  await onBalanceTransition(tx, updated!);
  await onAdminPayoutTransition(tx, updated!);
  await enqueueForTransition(tx, updated!);
  await onPromoTransition(tx, t, updated!);
  // Radar (non bloquant) : échecs répétés d'un même compte.
  if (to === 'FAILED' && updated!.userId) await checkUserFailures(tx, updated!.userId);
  return updated!;
}

/** Records a non-status event (e.g. provider attempt, failover) in the timeline. */
export async function note(tx: Tx, t: TransferRow, text: string, data?: Record<string, unknown>) {
  await tx.insert(transferEvents).values({ transferId: t.id, fromStatus: t.status, toStatus: t.status, note: text, data: data ?? null });
}
