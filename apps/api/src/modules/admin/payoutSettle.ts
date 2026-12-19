/**
 * Versements réels depuis /admin (transferts ADMIN_PAYOUT) : ce que le moteur de transferts appelle, dans SES
 * transactions. Ce fichier n'importe pas le moteur (state.ts / processor.ts) : pas d'import circulaire.
 *
 * Grand livre :
 *  création  : DÉBIT bénéfice fondateur (ou dépense app) → CRÉDIT versements en cours   (ADMIN_PAYOUT_RESERVE)
 *  réussite  : DÉBIT versements en cours → CRÉDIT compensation agrégateur               (PAYOUT, par le moteur)
 *  échec     : DÉBIT versements en cours → CRÉDIT bénéfice fondateur (ou dépense app)   (ADMIN_PAYOUT_RELEASE)
 */
import { and, desc, eq } from 'drizzle-orm';
import type { Tx } from '../../db/index.js';
import { founderWithdrawals, operatingExpenses, providerOperations, transfers } from '../../db/schema.js';
import { ACCOUNTS, postJournal } from '../transfers/ledger.js';

type TransferRow = typeof transfers.$inferSelect;
type WithdrawalRow = typeof founderWithdrawals.$inferSelect;

export const payoutSourceAccount = (purpose: WithdrawalRow['purpose']) =>
  purpose === 'APP_EXPENSE' ? ACCOUNTS.appExpensePayouts : ACCOUNTS.founderDraws;

async function lockWithdrawal(tx: Tx, transferId: string) {
  const [w] = await tx.select().from(founderWithdrawals).where(eq(founderWithdrawals.transferId, transferId)).for('update');
  return w;
}

/** Versement impossible chez tous les agrégateurs : l'argent réservé revient au bénéfice disponible. */
export async function releaseAdminPayout(tx: Tx, t: TransferRow) {
  if (t.type !== 'ADMIN_PAYOUT') throw new Error('releaseAdminPayout: not an admin payout');
  const w = await lockWithdrawal(tx, t.id);
  if (!w) throw new Error('releaseAdminPayout: withdrawal not found');
  await postJournal(tx, { transferId: t.id, kind: 'ADMIN_PAYOUT_RELEASE', debit: ACCOUNTS.adminPayoutsInFlight, credit: payoutSourceAccount(w.purpose), amount: t.receive });
}

/** Appelé à chaque changement de statut d'un transfert : le retrait /admin suit son versement. */
export async function onAdminPayoutTransition(tx: Tx, t: TransferRow) {
  if (t.type !== 'ADMIN_PAYOUT') return;
  const w = await lockWithdrawal(tx, t.id);
  if (!w || w.status !== 'PENDING') return;
  if (t.status === 'COMPLETED') {
    const [leg] = await tx
      .select()
      .from(providerOperations)
      .where(and(eq(providerOperations.transferId, t.id), eq(providerOperations.kind, 'PAYOUT'), eq(providerOperations.status, 'SUCCEEDED')))
      .orderBy(desc(providerOperations.createdAt))
      .limit(1);
    // Frais réels si MoneyFusion les a donnés, sinon l'estimation (2,5 %) faite à la création reste.
    const providerFee = leg?.providerFee ?? w.providerFee;
    const providerFeeEstimated = leg ? leg.providerFeeEstimated !== false : w.providerFeeEstimated;
    const totalDeducted = w.amount + providerFee;
    const now = new Date();
    let linkedExpenseId = w.linkedExpenseId;
    if (w.purpose === 'APP_EXPENSE' && w.expenseName && w.expenseCategory && !linkedExpenseId) {
      const [e] = await tx
        .insert(operatingExpenses)
        .values({
          name: w.expenseName,
          category: w.expenseCategory,
          billingCycle: 'ONE_TIME',
          amountFcfa: totalDeducted,
          nextBillingDate: now,
          notes: `Versement direct MoneyFusion (${w.amount} FCFA + ${providerFee} FCFA de frais) vers ${w.recipientPhone ?? '?'}${w.note ? ` : ${w.note}` : ''}`,
        })
        .returning();
      linkedExpenseId = e!.id;
    }
    await tx
      .update(founderWithdrawals)
      .set({ status: 'COMPLETED', providerFee, providerFeeEstimated, totalDeducted, externalProviderRef: leg?.providerRef ?? null, completedAt: now, linkedExpenseId })
      .where(eq(founderWithdrawals.id, w.id));
  } else if (t.status === 'FAILED' || t.status === 'REFUNDED') {
    await tx.update(founderWithdrawals).set({ status: 'FAILED', completedAt: new Date() }).where(eq(founderWithdrawals.id, w.id));
  }
}
