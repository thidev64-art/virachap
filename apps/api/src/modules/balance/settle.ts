/**
 * Portefeuille interne : ce que le moteur de transferts appelle, dans SES transactions.
 * Ce fichier n'importe pas le moteur (state.ts / processor.ts) : pas d'import circulaire.
 *
 * Règle : un solde ne bouge jamais sans l'écriture comptable correspondante, dans la même transaction,
 * la ligne du solde verrouillée (SELECT ... FOR UPDATE). La contrainte CHECK (balance >= 0) est le dernier rempart.
 */
import { randomBytes } from 'node:crypto';
import { and, desc, eq, sql } from 'drizzle-orm';
import type { Executor, Tx } from '../../db/index.js';
import { balances, balanceTransactions, providerOperations, transfers } from '../../db/schema.js';
import { ACCOUNTS, postJournal } from '../transfers/ledger.js';

type TransferRow = typeof transfers.$inferSelect;
export type BalanceRow = typeof balances.$inferSelect;
export type BalanceTxRow = typeof balanceTransactions.$inferSelect;

const BASE32 = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // sans 0/O, 1/I : lisible au téléphone

/** Référence donnée au client : VC-AAMMJJ-XXXXXX. */
export function newReference(now = new Date()): string {
  const d = now.toISOString().slice(2, 10).replaceAll('-', '');
  const r = [...randomBytes(6)].map((b) => BASE32[b % BASE32.length]).join('');
  return `VC-${d}-${r}`;
}

/** Le solde d'un utilisateur, créé (à 0) s'il n'existe pas encore. */
export async function ensureBalance(db: Executor, userId: string): Promise<BalanceRow> {
  await db.insert(balances).values({ userId }).onConflictDoNothing({ target: balances.userId });
  const [b] = await db.select().from(balances).where(eq(balances.userId, userId));
  return b!;
}

/** Verrouille les soldes demandés, toujours dans le même ordre (par id) pour éviter les interblocages. */
export async function lockBalances(tx: Tx, userIds: string[]): Promise<Map<string, BalanceRow>> {
  const rows: BalanceRow[] = [];
  for (const userId of [...userIds].sort()) {
    const b = await ensureBalance(tx, userId);
    rows.push(b);
  }
  const out = new Map<string, BalanceRow>();
  for (const b of rows.sort((a, z) => (a.id < z.id ? -1 : 1))) {
    const [locked] = await tx.select().from(balances).where(eq(balances.id, b.id)).for('update');
    out.set(locked!.userId, locked!);
  }
  return out;
}

/** Ajoute (ou retire, si négatif) un montant au solde. L'appelant tient le verrou et passe l'écriture comptable. */
export async function adjustBalance(tx: Tx, balanceId: string, delta: number) {
  await tx
    .update(balances)
    .set({ balance: sql`${balances.balance} + ${delta}`, updatedAt: new Date() })
    .where(eq(balances.id, balanceId));
}

const statusOf = (t: TransferRow): BalanceTxRow['status'] =>
  t.status === 'COMPLETED' ? 'COMPLETED' : t.status === 'FAILED' || t.status === 'REFUNDED' ? 'FAILED' : 'PENDING';

/** Appelé à chaque changement de statut d'un transfert : l'opération du portefeuille suit son transfert. */
export async function onBalanceTransition(tx: Tx, t: TransferRow) {
  if (t.type !== 'RECHARGE' && t.type !== 'WITHDRAWAL') return;
  const status = statusOf(t);
  let externalProviderRef: string | null = null;
  if (status === 'COMPLETED') {
    const [leg] = await tx
      .select({ ref: providerOperations.providerRef })
      .from(providerOperations)
      .where(and(eq(providerOperations.transferId, t.id), eq(providerOperations.kind, t.type === 'RECHARGE' ? 'COLLECT' : 'PAYOUT'), eq(providerOperations.status, 'SUCCEEDED')))
      .orderBy(desc(providerOperations.createdAt))
      .limit(1);
    externalProviderRef = leg?.ref ?? null;
  }
  await tx
    .update(balanceTransactions)
    .set({ status, updatedAt: new Date(), ...(externalProviderRef ? { externalProviderRef } : {}) })
    .where(eq(balanceTransactions.transferId, t.id));
}

/**
 * Recharge encaissée : le montant (hors frais) est crédité sur le solde. Appelé une seule fois, dans la
 * transaction qui confirme l'encaissement : l'index unique du grand livre interdit un second crédit.
 */
export async function creditRecharge(tx: Tx, t: TransferRow, legId: string) {
  if (t.type !== 'RECHARGE' || !t.userId) throw new Error('creditRecharge: not a recharge');
  const b = (await lockBalances(tx, [t.userId])).get(t.userId)!;
  await postJournal(tx, { transferId: t.id, kind: 'WALLET_CREDIT', debit: ACCOUNTS.customerFunds, credit: ACCOUNTS.balance(t.userId), amount: t.receive, operationId: legId });
  await postJournal(tx, { transferId: t.id, kind: 'FEE', debit: ACCOUNTS.customerFunds, credit: ACCOUNTS.feeRevenue, amount: t.fee, operationId: legId });
  await adjustBalance(tx, b.id, t.receive);
}

/** Retrait impossible chez tous les agrégateurs : tout ce qui a été débité (frais compris) revient sur le solde. */
export async function refundWithdrawal(tx: Tx, t: TransferRow) {
  if (t.type !== 'WITHDRAWAL' || !t.userId) throw new Error('refundWithdrawal: not a withdrawal');
  const b = (await lockBalances(tx, [t.userId])).get(t.userId)!;
  await postJournal(tx, { transferId: t.id, kind: 'WALLET_REFUND', debit: ACCOUNTS.customerFunds, credit: ACCOUNTS.balance(t.userId), amount: t.total });
  await adjustBalance(tx, b.id, t.total);
}
