import { eq } from 'drizzle-orm';
import type { Executor, Tx } from '../../db/index.js';
import { ledgerEntries } from '../../db/schema.js';

export const ACCOUNTS = {
  providerClearing: (provider: string) => `provider:${provider}:clearing`,
  /** Funds received from customers that we still owe (to the recipient or back to the sender). */
  customerFunds: 'liability:customer_funds',
  feeRevenue: 'revenue:fees',
  /** Ce que ViraChap doit à un utilisateur : son solde interne. */
  balance: (userId: string) => `liability:balance:${userId}`,
  /** Versements /admin lancés et pas encore confirmés (réservés sur le bénéfice). */
  adminPayoutsInFlight: 'treasury:admin_payouts',
  /** Bénéfice versé au fondateur. */
  founderDraws: 'equity:founder_draws',
  /** Dépenses de l'appli payées directement depuis le compte MoneyFusion. */
  appExpensePayouts: 'expense:app_payouts',
} as const;

export type LedgerKind = (typeof ledgerEntries.$inferInsert)['kind'];

/**
 * Posts one balanced journal (one DEBIT + one CREDIT of the same amount). The unique index
 * (transfer_id, kind, direction) makes a second posting of the same kind fail loudly.
 */
export async function postJournal(
  tx: Tx,
  j: ({ transferId: string; balanceTxId?: undefined } | { transferId?: undefined; balanceTxId: string }) & {
    kind: LedgerKind;
    debit: string;
    credit: string;
    amount: number;
    operationId?: string | null;
  },
): Promise<void> {
  if (!Number.isSafeInteger(j.amount) || j.amount < 0) throw new Error('ledger amount must be a non-negative integer');
  if (j.amount === 0) return;
  const base = { transferId: j.transferId ?? null, balanceTxId: j.balanceTxId ?? null, kind: j.kind, amount: j.amount, operationId: j.operationId ?? null };
  await tx.insert(ledgerEntries).values([
    { ...base, account: j.debit, direction: 'DEBIT' },
    { ...base, account: j.credit, direction: 'CREDIT' },
  ]);
}

/** Balance check helper: debits - credits per transfer (must be 0) and the net customer-funds position. */
export async function ledgerSummary(db: Executor, transferId: string) {
  const rows = await db.select().from(ledgerEntries).where(eq(ledgerEntries.transferId, transferId));
  let debits = 0;
  let credits = 0;
  const byAccount: Record<string, number> = {};
  for (const r of rows) {
    const signed = r.direction === 'DEBIT' ? r.amount : -r.amount;
    if (r.direction === 'DEBIT') debits += r.amount;
    else credits += r.amount;
    byAccount[r.account] = (byAccount[r.account] ?? 0) + signed;
  }
  return { debits, credits, balanced: debits === credits, byAccount, entries: rows };
}

/** Solde d'un compte du grand livre (crédits - débits) : pour un solde interne, doit égaler balances.balance. */
export async function accountBalance(db: Executor, account: string): Promise<number> {
  const rows = await db.select({ direction: ledgerEntries.direction, amount: ledgerEntries.amount }).from(ledgerEntries).where(eq(ledgerEntries.account, account));
  return rows.reduce((s, r) => s + (r.direction === 'CREDIT' ? r.amount : -r.amount), 0);
}
