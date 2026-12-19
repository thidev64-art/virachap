/**
 * Centre de support : fiche complète d'une transaction (chronologie), synchronisation avec l'agrégateur,
 * remboursement sur le solde ViraChap.
 *
 * Remboursement sur le solde — garde-fous contre le double paiement :
 *  - l'argent du client doit être chez nous (encaissement confirmé, ou solde débité pour un retrait) ;
 *  - AUCUN versement ni remboursement agrégateur ne doit être en cours, incertain ou réussi (sinon il pourrait
 *    aboutir quand même : synchroniser d'abord) ;
 *  - le payeur doit avoir un compte ViraChap ;
 *  - verrou FOR UPDATE sur le transfert ; une seule écriture WALLET_REFUND possible (index unique du grand livre) ;
 *  - rejouer la demande renvoie le remboursement déjà fait (idempotent), sans recréditer.
 */
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { AppContext } from '../../context.js';
import type { Tx } from '../../db/index.js';
import {
  balanceTransactions,
  balances,
  ledgerEntries,
  promoCodes,
  providerOperations,
  transferEvents,
  transfers,
  users,
} from '../../db/schema.js';
import { AppError, notFound } from '../../lib/errors.js';
import { adjustBalance, ensureBalance, lockBalances, newReference } from '../balance/settle.js';
import { sha256Hex } from '../../lib/crypto.js';
import { ACCOUNTS, postJournal } from '../transfers/ledger.js';
import { type TransferRow, transition } from '../transfers/state.js';
import { audit } from '../admin/common.js';

type LegRow = typeof providerOperations.$inferSelect;
type EventRow = typeof transferEvents.$inferSelect;
type LedgerRow = typeof ledgerEntries.$inferSelect;

const userCols = {
  id: users.id,
  phone: users.phone,
  username: users.username,
  displayName: users.displayName,
  createdAt: users.createdAt,
};

async function userSummaries(ctx: AppContext, ids: (string | null | undefined)[]) {
  const list = [...new Set(ids.filter((x): x is string => !!x))];
  if (list.length === 0) return new Map<string, Awaited<ReturnType<typeof loadUsers>>[number]>();
  const rows = await loadUsers(ctx, list);
  return new Map(rows.map((u) => [u.id, u]));
}
async function loadUsers(ctx: AppContext, ids: string[]) {
  const rows = await ctx.db
    .select({ ...userCols, balance: balances.balance, balanceStatus: balances.status })
    .from(users)
    .leftJoin(balances, eq(balances.userId, users.id))
    .where(inArray(users.id, ids));
  return rows.map((u) => ({
    id: u.id,
    phone: u.phone,
    username: u.username,
    displayName: u.displayName,
    createdAt: u.createdAt.toISOString(),
    balance: u.balance ?? 0,
    status: u.balanceStatus === 'FROZEN' ? ('frozen' as const) : ('active' as const),
  }));
}

// ---------- Remboursable ? ----------

export const ACTIVE_OR_DONE = (l: LegRow) => (l.kind === 'PAYOUT' || l.kind === 'REFUND') && l.status !== 'FAILED';

/** null si le remboursement sur le solde est permis, sinon { code, message }. */
export function refundBlocker(ctx: AppContext, t: TransferRow, legs: LegRow[], walletEnabled = ctx.env.ENABLE_INTERNAL_BALANCE): { code: string; message: string } | null {
  if (!walletEnabled) return { code: 'FEATURE_DISABLED', message: 'Le portefeuille ViraChap est désactivé : remboursement sur le solde impossible.' };
  if (!t.userId) return { code: 'PAYER_HAS_NO_ACCOUNT', message: 'Le payeur n’a pas de compte ViraChap (paiement invité) : remboursement sur un solde impossible.' };
  if (t.status === 'COMPLETED') return { code: 'ALREADY_COMPLETED', message: 'Opération terminée : l’argent a déjà été livré.' };
  if (t.status === 'REFUNDED') return { code: 'ALREADY_REFUNDED', message: 'Opération déjà remboursée.' };
  if (t.status === 'PENDING_COLLECTION' || t.status === 'FAILED') {
    return { code: 'NOT_COLLECTED', message: 'Aucun encaissement confirmé : il n’y a rien à rembourser. Synchronisez si le client affirme avoir payé.' };
  }
  const collected = t.type === 'WITHDRAWAL' || legs.some((l) => l.kind === 'COLLECT' && l.status === 'SUCCEEDED');
  if (!collected) return { code: 'NOT_COLLECTED', message: 'Encaissement non confirmé : synchronisez avec MoneyFusion d’abord.' };
  const out = legs.find(ACTIVE_OR_DONE);
  if (out) {
    const what = out.kind === 'PAYOUT' ? 'Un versement' : 'Un remboursement';
    return out.status === 'SUCCEEDED'
      ? { code: 'PROVIDER_LEG_SUCCEEDED', message: `${what} MoneyFusion a déjà réussi : rembourser sur le solde paierait deux fois.` }
      : { code: 'PROVIDER_LEG_ACTIVE', message: `${what} MoneyFusion est en cours ou incertain : synchronisez d’abord (il pourrait encore aboutir).` };
  }
  return null;
}

// ---------- Fiche détaillée ----------

type TimelineItem = { at: string; kind: string; title: string; detail?: Record<string, unknown> | null };

const LEG_LABEL = { COLLECT: 'Encaissement', PAYOUT: 'Versement', REFUND: 'Remboursement' } as const;
const LEDGER_LABEL: Record<string, string> = {
  COLLECTION: 'Encaissement reçu',
  PAYOUT: 'Versement au destinataire',
  FEE: 'Frais ViraChap',
  REFUND: 'Remboursement agrégateur',
  WALLET_CREDIT: 'Crédit du solde',
  WALLET_DEBIT: 'Débit du solde',
  WALLET_REFUND: 'Remboursement sur le solde',
  INTERNAL_TRANSFER: 'Envoi interne',
  INTERNAL_FEE: 'Frais envoi interne',
};

function timeline(events: EventRow[], legs: LegRow[], ledger: LedgerRow[], createdAt?: Date): TimelineItem[] {
  const items: TimelineItem[] = [];
  if (createdAt && events.length === 0) items.push({ at: createdAt.toISOString(), kind: 'CREATED', title: 'Opération créée' });
  for (const e of events) {
    items.push({
      at: e.createdAt.toISOString(),
      kind: e.fromStatus === null ? 'CREATED' : e.fromStatus === e.toStatus ? 'NOTE' : 'STATUS',
      title: e.note ?? `${e.fromStatus ?? '—'} → ${e.toStatus}`,
      detail: { from: e.fromStatus, to: e.toStatus, ...(e.data ? { data: e.data } : {}) },
    });
  }
  for (const l of legs) {
    items.push({
      at: l.createdAt.toISOString(),
      kind: 'PROVIDER_CALL',
      title: `${LEG_LABEL[l.kind]} demandé à ${l.provider}`,
      detail: { legId: l.id, provider: l.provider, network: l.network, amount: l.amount, providerRef: l.providerRef },
    });
    if (l.lastCheckedAt) {
      items.push({ at: l.lastCheckedAt.toISOString(), kind: 'PROVIDER_CHECK', title: `Statut vérifié chez ${l.provider} : ${l.providerStatus ?? l.status}`, detail: { legId: l.id } });
    }
    if (l.status === 'SUCCEEDED' || l.status === 'FAILED') {
      items.push({
        at: l.updatedAt.toISOString(),
        kind: 'PROVIDER_RESULT',
        title: `${LEG_LABEL[l.kind]} ${l.status === 'SUCCEEDED' ? 'confirmé' : 'échoué'} (${l.provider})`,
        detail: { legId: l.id, providerStatus: l.providerStatus, error: l.error, providerFee: l.providerFee, providerFeeEstimated: l.providerFeeEstimated },
      });
    }
  }
  for (const j of ledger) {
    items.push({
      at: j.createdAt.toISOString(),
      kind: 'LEDGER',
      title: `${LEDGER_LABEL[j.kind] ?? j.kind} : ${j.direction === 'DEBIT' ? 'débit' : 'crédit'} ${j.account}`,
      detail: { kind: j.kind, account: j.account, direction: j.direction, amount: j.amount },
    });
  }
  return items.sort((a, b) => a.at.localeCompare(b.at));
}

const ledgerView = (j: LedgerRow) => ({ id: j.id, kind: j.kind, account: j.account, direction: j.direction, amount: j.amount, createdAt: j.createdAt.toISOString() });

export async function transactionDetail(ctx: AppContext, id: string) {
  const [t] = await ctx.db.select().from(transfers).where(eq(transfers.id, id));
  if (t) return transferDetail(ctx, t);
  const [b] = await ctx.db.select().from(balanceTransactions).where(eq(balanceTransactions.id, id));
  if (b?.transferId) {
    const [linked] = await ctx.db.select().from(transfers).where(eq(transfers.id, b.transferId));
    if (linked) return transferDetail(ctx, linked);
  }
  if (b) return internalDetail(ctx, b);
  throw notFound('TRANSACTION_NOT_FOUND', 'Opération introuvable');
}

async function transferDetail(ctx: AppContext, t: TransferRow) {
  const [legs, events, ledger, [btx], [promo]] = await Promise.all([
    ctx.db.select().from(providerOperations).where(eq(providerOperations.transferId, t.id)).orderBy(asc(providerOperations.createdAt)),
    ctx.db.select().from(transferEvents).where(eq(transferEvents.transferId, t.id)).orderBy(asc(transferEvents.createdAt)),
    ctx.db.select().from(ledgerEntries).where(eq(ledgerEntries.transferId, t.id)).orderBy(asc(ledgerEntries.createdAt)),
    ctx.db.select().from(balanceTransactions).where(eq(balanceTransactions.transferId, t.id)),
    t.promoCodeId ? ctx.db.select({ code: promoCodes.code, discountPercent: promoCodes.discountPercent }).from(promoCodes).where(eq(promoCodes.id, t.promoCodeId)) : Promise.resolve([]),
  ]);
  const people = await userSummaries(ctx, [t.userId, t.recipientUserId]);
  const succeeded = legs.filter((l) => l.status === 'SUCCEEDED');
  const providerReal = succeeded.filter((l) => !l.providerFeeEstimated).reduce((s, l) => s + (l.providerFee ?? 0), 0);
  const providerEstimated = succeeded.filter((l) => l.providerFeeEstimated).reduce((s, l) => s + (l.providerFee ?? 0), 0);
  const earned = ledger.filter((j) => j.account === ACCOUNTS.feeRevenue && j.direction === 'CREDIT').reduce((s, j) => s + j.amount, 0);
  const blocker = refundBlocker(ctx, t, legs, (await ctx.settings.get()).controls.wallet.enabled);
  const activeLegs = legs.filter((l) => l.status === 'PENDING' || l.status === 'UNKNOWN');
  return {
    kind: 'transfer' as const,
    id: t.id,
    reference: btx?.reference ?? null,
    type: t.type,
    status: t.status,
    needsReview: t.needsReview,
    failureReason: t.failureReason,
    amount: t.amount,
    fee: t.fee,
    total: t.total,
    receive: t.receive,
    fromNetwork: t.fromNetwork,
    toNetwork: t.toNetwork,
    sourceMsisdn: t.sourceMsisdn,
    recipientMsisdn: t.recipientMsisdn,
    payerName: t.payerName,
    createdAt: t.createdAt.toISOString(),
    updatedAt: t.updatedAt.toISOString(),
    payer: t.userId ? (people.get(t.userId) ?? null) : null,
    recipient: t.recipientUserId ? (people.get(t.recipientUserId) ?? null) : null,
    promo: promo ? { ...promo, discount: t.promoDiscount } : null,
    fees: {
      charged: t.fee,
      promoDiscount: t.promoDiscount,
      earned,
      provider: providerReal + providerEstimated,
      providerReal,
      providerEstimated,
      net: earned - providerReal - providerEstimated,
    },
    legs: legs.map((l) => ({
      id: l.id,
      kind: l.kind,
      provider: l.provider,
      status: l.status,
      providerStatus: l.providerStatus,
      providerRef: l.providerRef,
      network: l.network,
      msisdn: l.msisdn,
      amount: l.amount,
      providerFee: l.providerFee,
      providerFeeEstimated: l.providerFeeEstimated,
      error: l.error,
      lastCheckedAt: l.lastCheckedAt?.toISOString() ?? null,
      createdAt: l.createdAt.toISOString(),
      updatedAt: l.updatedAt.toISOString(),
    })),
    ledger: ledger.map(ledgerView),
    timeline: timeline(events, legs, ledger),
    actions: {
      canSync: activeLegs.length > 0,
      canRefundToBalance: blocker === null,
      refundBlockedReason: blocker?.message ?? null,
      refundBlockedCode: blocker?.code ?? null,
    },
  };
}

async function internalDetail(ctx: AppContext, b: typeof balanceTransactions.$inferSelect) {
  const ledger = await ctx.db.select().from(ledgerEntries).where(eq(ledgerEntries.balanceTxId, b.id)).orderBy(asc(ledgerEntries.createdAt));
  const meta = (b.metadata ?? {}) as { senderUserId?: string; counterpartyUserId?: string; note?: string };
  const people = await userSummaries(ctx, [meta.senderUserId ?? b.initiatorUserId, meta.counterpartyUserId]);
  const earned = ledger.filter((j) => j.account === ACCOUNTS.feeRevenue && j.direction === 'CREDIT').reduce((s, j) => s + j.amount, 0);
  return {
    kind: 'internal' as const,
    id: b.id,
    reference: b.reference,
    type: b.type,
    status: b.status,
    amount: b.amount,
    fee: b.fee,
    total: b.totalAmount,
    note: meta.note ?? null,
    createdAt: b.createdAt.toISOString(),
    payer: people.get(meta.senderUserId ?? b.initiatorUserId) ?? null,
    recipient: meta.counterpartyUserId ? (people.get(meta.counterpartyUserId) ?? null) : null,
    fees: { charged: b.fee, promoDiscount: b.promoDiscount, earned, provider: 0, providerReal: 0, providerEstimated: 0, net: earned },
    legs: [],
    ledger: ledger.map(ledgerView),
    timeline: timeline([], [], ledger, b.createdAt),
    actions: { canSync: false, canRefundToBalance: false, refundBlockedReason: 'Envoi interne exécuté immédiatement : rien à rembourser.', refundBlockedCode: 'INTERNAL' },
  };
}

// ---------- Synchronisation ----------

/** Redemande le statut à l'agrégateur pour chaque opération en cours ou incertaine, puis relance si besoin. */
export async function syncTransaction(ctx: AppContext, id: string) {
  const [t] = await ctx.db.select().from(transfers).where(eq(transfers.id, id));
  if (!t) throw notFound('TRANSACTION_NOT_FOUND', 'Opération introuvable (un envoi interne n’a rien à synchroniser)');
  const legs = await ctx.db
    .select()
    .from(providerOperations)
    .where(and(eq(providerOperations.transferId, id), inArray(providerOperations.status, ['PENDING', 'UNKNOWN'])));
  const results: { legId: string; kind: string; before: string; after: string; error?: string }[] = [];
  for (const l of legs) {
    let error: string | undefined;
    try {
      await ctx.processor.reconcileLeg(l.id);
    } catch (err) {
      error = (err as Error).message;
    }
    const [after] = await ctx.db.select({ status: providerOperations.status }).from(providerOperations).where(eq(providerOperations.id, l.id));
    results.push({ legId: l.id, kind: l.kind, before: l.status, after: after?.status ?? l.status, ...(error ? { error } : {}) });
  }
  // Transfert bloqué entre deux étapes (aucune opération active) : on relance l'étape suivante.
  const [fresh] = await ctx.db.select().from(transfers).where(eq(transfers.id, id));
  if (fresh && !fresh.needsReview && ['COLLECTED', 'PAYOUT_PENDING', 'REFUNDING'].includes(fresh.status)) {
    try {
      await ctx.processor.startLeg(id, fresh.status === 'REFUNDING' ? 'REFUND' : 'PAYOUT');
    } catch (err) {
      ctx.log.warn({ transferId: id, err: (err as Error).message }, 'support sync resume failed');
    }
  }
  return { checked: results.length, legs: results, statusBefore: t.status };
}

// ---------- Remboursement sur le solde ----------

export async function refundToBalance(ctx: AppContext, adminId: string, id: string, note: string) {
  // Réglages lus avant la transaction (PGlite : une seule connexion).
  const walletEnabled = (await ctx.settings.get()).controls.wallet.enabled;
  return ctx.db.transaction(async (tx) => {
    const [t] = await tx.select().from(transfers).where(eq(transfers.id, id)).for('update');
    if (!t) throw notFound('TRANSACTION_NOT_FOUND', 'Opération introuvable');
    const prior = await previousSupportRefund(tx, t.id);
    if (prior) return { replayed: true, transferId: t.id, amount: t.total, userId: t.userId };

    const legs = await tx.select().from(providerOperations).where(eq(providerOperations.transferId, t.id));
    const blocker = refundBlocker(ctx, t, legs, walletEnabled);
    if (blocker) throw new AppError(409, blocker.code, blocker.message);
    const userId = t.userId!;

    const refunding = t.status === 'REFUNDING' ? t : await transition(tx, t, 'REFUNDING', 'Remboursement sur le solde ViraChap décidé par le support');
    await ensureBalance(tx, userId);
    const b = (await lockBalances(tx, [userId])).get(userId)!;
    await postJournal(tx, { transferId: t.id, kind: 'WALLET_REFUND', debit: ACCOUNTS.customerFunds, credit: ACCOUNTS.balance(userId), amount: t.total });
    await adjustBalance(tx, b.id, t.total);
    // Ligne visible dans l'historique du portefeuille : « Remboursement ViraChap (+X FCFA) ».
    // transferId reste vide (une recharge a déjà sa propre ligne liée à ce transfert) : il est dans metadata.
    await tx.insert(balanceTransactions).values({
      reference: newReference(),
      type: 'SUPPORT_REFUND',
      status: 'COMPLETED',
      initiatorUserId: userId,
      receiverBalanceId: b.id,
      amount: t.total,
      fee: 0,
      totalAmount: t.total,
      idempotencyKey: `support-refund:${t.id}`,
      requestHash: sha256Hex(`support-refund:${t.id}`),
      metadata: { refundedTransferId: t.id, refundedReference: t.id.slice(0, 8).toUpperCase(), refundedType: t.type },
    });
    await transition(tx, refunding, 'REFUNDED', `Remboursé sur le solde ViraChap : ${t.total} FCFA (support)`, {
      needsReview: false,
      data: { supportRefund: true, adminId, note },
    });
    await audit(tx, adminId, 'TRANSACTION_REFUND_TO_BALANCE', { transferId: t.id, userId, amount: t.total, previousStatus: t.status, note });
    return { replayed: false, transferId: t.id, amount: t.total, userId };
  });
}

async function previousSupportRefund(tx: Tx, transferId: string) {
  const [e] = await tx
    .select({ id: transferEvents.id })
    .from(transferEvents)
    .where(and(eq(transferEvents.transferId, transferId), sql`${transferEvents.data} ->> 'supportRefund' = 'true'`));
  return e ?? null;
}

