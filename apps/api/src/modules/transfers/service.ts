import { and, desc, eq, gte, inArray, lt, notInArray, or, sql } from 'drizzle-orm';
import { computeFee, QUOTE_TTL_MS } from '../../config/fees.js';
import { detectNetwork, type Network } from '../../config/networks.js';
import type { AppContext } from '../../context.js';
import type { Tx } from '../../db/index.js';
import { idempotencyKeys, merchants, quotes, transferEvents, transfers, users, wallets } from '../../db/schema.js';
import { AppError, badRequest, conflict, notFound } from '../../lib/errors.js';
import { maskMsisdn, profilesById, type PublicProfile } from '../profiles/service.js';
import type { TransferRow } from './state.js';
import { DEFAULT_LIMITS, type PlatformSettings, scheduleOf } from '../control/settings.js';
import { assertOpen } from '../control/switches.js';
import { priceWithPromo, redeemPromo } from '../control/promos.js';

export type QuoteRow = typeof quotes.$inferSelect;

export function startOfUtcDay(d = new Date()) {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

export async function usedToday(db: AppContext['db'] | Tx, userId: string): Promise<number> {
  const [row] = await db
    .select({ s: sql<string>`coalesce(sum(${transfers.total}), 0)` })
    .from(transfers)
    .where(and(eq(transfers.userId, userId), gte(transfers.createdAt, startOfUtcDay()), notInArray(transfers.status, ['FAILED', 'REFUNDED'])));
  return Number(row?.s ?? 0);
}

/** Montant minimum / maximum par transaction (réglables depuis /admin, Tarifs & Plafonds). */
export function checkAmountLimits(amount: number, limits: { minAmount: number; maxPerTransaction: number } = DEFAULT_LIMITS) {
  if (amount < limits.minAmount) throw badRequest('AMOUNT_TOO_LOW', `Montant minimum : ${limits.minAmount} FCFA`);
  if (amount > limits.maxPerTransaction) throw badRequest('AMOUNT_TOO_HIGH', `Montant maximum par transaction : ${limits.maxPerTransaction} FCFA`);
}

const dailyLimitError = () => new AppError(422, 'DAILY_LIMIT_EXCEEDED', 'Plafond journalier atteint');

export async function createQuote(
  ctx: AppContext,
  userId: string,
  input: {
    amount: number;
    from: Network;
    to: Network;
    recipientMsisdn: string;
    recipientUserId?: string | null;
    recipientByUsername?: boolean;
    promoCode?: string | undefined;
  },
  tx?: Tx,
  merchant?: { id: string },
  /** Réglages lus AVANT la transaction de l'appelant (obligatoire quand `tx` est donné). */
  settings?: PlatformSettings,
) {
  const s = settings ?? (await ctx.settings.get());
  assertOpen(s, merchant ? 'merchantQr' : 'bridge', [input.from, input.to]);
  checkAmountLimits(input.amount, s.limits);
  const recipientNetwork = detectNetwork(input.recipientMsisdn);
  if (recipientNetwork !== input.to) {
    throw badRequest('NETWORK_MISMATCH', 'Le numéro du destinataire ne correspond pas au réseau choisi');
  }
  const db = tx ?? ctx.db;
  const base = computeFee(input.amount, scheduleOf(merchant ? s.fees.merchantQr : s.fees.bridge));
  // Code promo : réduction des frais ViraChap du pont seulement (pas sur un paiement marchand).
  const priced = merchant ? { fee: base, discount: 0, promo: null } : await priceWithPromo(db, base, input.promoCode, userId, 'bridge');
  const fee = priced.fee;
  const total = input.amount + fee;
  if ((await usedToday(db, userId)) + total > s.limits.maxPerDay) throw dailyLimitError();
  const [q] = await db
    .insert(quotes)
    .values({
      userId,
      type: merchant ? 'MERCHANT' : 'P2P',
      merchantId: merchant?.id ?? null,
      amount: input.amount,
      fee,
      total,
      receive: input.amount,
      fromNetwork: input.from,
      toNetwork: input.to,
      recipientMsisdn: input.recipientMsisdn,
      recipientUserId: input.recipientUserId ?? null,
      recipientByUsername: !!input.recipientByUsername,
      promoCodeId: priced.promo?.id ?? null,
      promoDiscount: priced.discount,
      expiresAt: new Date(Date.now() + QUOTE_TTL_MS),
    })
    .returning();
  return q!;
}

export const quoteView = (q: QuoteRow, recipientUser: PublicProfile | null = null) => ({
  quoteId: q.id,
  amount: q.amount,
  fee: q.fee,
  total: q.total,
  receive: q.receive,
  from: q.fromNetwork,
  to: q.toNetwork,
  recipientMsisdn: q.recipientByUsername ? maskMsisdn(q.recipientMsisdn) : q.recipientMsisdn,
  recipientUser,
  currency: 'XOF' as const,
  expiresAt: q.expiresAt.toISOString(),
  ...(q.promoCodeId ? { promoDiscount: q.promoDiscount, feeBeforeDiscount: q.fee + q.promoDiscount } : {}),
});

export interface CreateTransferArgs {
  userId: string;
  idempotencyKey: string;
  scope: 'transfer' | 'merchant_pay' | 'wallet_recharge';
  requestHash: string;
  sourceMsisdn: string;
  /** Returns the quote to execute, locked/validated inside the transaction (réglages lus avant la transaction). */
  resolveQuote: (tx: Tx, settings: PlatformSettings) => Promise<QuoteRow>;
  /** Écritures liées, dans la même transaction que la création (ex. l'opération du portefeuille d'une recharge). */
  afterInsert?: (tx: Tx, t: TransferRow) => Promise<void>;
}

/** Looks up an idempotency record; throws 409 if the key was used with a different body. */
export async function findIdempotent(ctx: AppContext, userId: string, scope: string, key: string, requestHash: string) {
  const [row] = await ctx.db
    .select()
    .from(idempotencyKeys)
    .where(and(eq(idempotencyKeys.userId, userId), eq(idempotencyKeys.scope, scope), eq(idempotencyKeys.key, key)));
  if (row && row.requestHash !== requestHash) throw conflict('IDEMPOTENCY_KEY_REUSED', 'Clé d’idempotence déjà utilisée avec une autre requête');
  return row;
}

/**
 * Creates the transfer atomically with its idempotency record. Concurrent requests with the same key:
 * the second INSERT waits on the first one's unique key and then returns the same transfer.
 */
export async function createTransfer(ctx: AppContext, a: CreateTransferArgs): Promise<{ transferId: string; created: boolean }> {
  // Lus avant la transaction : avec PGlite (une seule connexion) une lecture hors transaction attendrait sa fin.
  const settings = await ctx.settings.get();
  return ctx.db.transaction(async (tx) => {
    const ins = await tx
      .insert(idempotencyKeys)
      .values({ userId: a.userId, scope: a.scope, key: a.idempotencyKey, requestHash: a.requestHash })
      .onConflictDoNothing()
      .returning();
    if (ins.length === 0) {
      const [existing] = await tx
        .select()
        .from(idempotencyKeys)
        .where(and(eq(idempotencyKeys.userId, a.userId), eq(idempotencyKeys.scope, a.scope), eq(idempotencyKeys.key, a.idempotencyKey)));
      if (!existing || existing.requestHash !== a.requestHash) throw conflict('IDEMPOTENCY_KEY_REUSED', 'Clé d’idempotence déjà utilisée avec une autre requête');
      if (!existing.transferId) throw conflict('IDEMPOTENCY_IN_PROGRESS', 'Requête identique en cours de traitement');
      return { transferId: existing.transferId, created: false };
    }

    // Serialize money creation per user (daily limit check is race-free).
    await tx.select({ id: users.id }).from(users).where(eq(users.id, a.userId)).for('update');
    const q = await a.resolveQuote(tx, settings);
    if (q.userId !== a.userId) throw notFound('QUOTE_NOT_FOUND', 'Devis introuvable');
    if (q.usedAt) throw conflict('QUOTE_ALREADY_USED', 'Ce devis a déjà été utilisé');
    if (q.expiresAt.getTime() <= Date.now()) throw badRequest('QUOTE_EXPIRED', 'Devis expiré, recommencez');

    const [wallet] = await tx
      .select()
      .from(wallets)
      .where(and(eq(wallets.userId, a.userId), eq(wallets.msisdn, a.sourceMsisdn)));
    if (!wallet) throw badRequest('SOURCE_NOT_LINKED', 'Ce numéro source n’est pas lié à votre compte');
    if (wallet.network !== q.fromNetwork) throw badRequest('NETWORK_MISMATCH', 'Le numéro source ne correspond pas au réseau choisi');
    if (q.type === 'P2P' && a.sourceMsisdn === q.recipientMsisdn) throw badRequest('SAME_NUMBER', 'Source et destinataire identiques');

    // Interrupteurs : vérifiés à l'exécution aussi (un devis a pu être fait juste avant la coupure).
    if (q.type === 'RECHARGE') {
      assertOpen(settings, 'recharge', [q.fromNetwork]);
      checkAmountLimits(q.amount, { minAmount: settings.limits.rechargeMin, maxPerTransaction: settings.limits.maxPerTransaction });
    } else {
      assertOpen(settings, q.type === 'MERCHANT' ? 'merchantQr' : 'bridge', [q.fromNetwork, q.toNetwork]);
      checkAmountLimits(q.amount, settings.limits);
    }
    if ((await usedToday(tx, a.userId)) + q.total > settings.limits.maxPerDay) throw dailyLimitError();

    await tx.update(quotes).set({ usedAt: new Date() }).where(eq(quotes.id, q.id));
    const [t] = await tx
      .insert(transfers)
      .values({
        userId: a.userId,
        quoteId: q.id,
        type: q.type,
        merchantId: q.merchantId,
        status: 'PENDING_COLLECTION',
        amount: q.amount,
        fee: q.fee,
        total: q.total,
        receive: q.receive,
        fromNetwork: q.fromNetwork,
        toNetwork: q.toNetwork,
        sourceMsisdn: a.sourceMsisdn,
        recipientMsisdn: q.recipientMsisdn,
        recipientUserId: q.recipientUserId,
        recipientByUsername: q.recipientByUsername,
        promoCodeId: q.promoCodeId,
        promoDiscount: q.promoDiscount,
      })
      .returning();
    await tx.insert(transferEvents).values({ transferId: t!.id, fromStatus: null, toStatus: 'PENDING_COLLECTION', note: 'Transfert créé' });
    // Code promo compté à la création (rendu si l'encaissement échoue) : jamais au-delà de max_uses.
    if (q.promoCodeId) await redeemPromo(tx, { promoCodeId: q.promoCodeId, userId: a.userId, discount: q.promoDiscount, transferId: t!.id });
    if (a.afterInsert) await a.afterInsert(tx, t!);
    await tx
      .update(idempotencyKeys)
      .set({ transferId: t!.id })
      .where(and(eq(idempotencyKeys.userId, a.userId), eq(idempotencyKeys.scope, a.scope), eq(idempotencyKeys.key, a.idempotencyKey)));
    return { transferId: t!.id, created: true };
  });
}

/** Locks and returns a P2P quote by id. */
export const lockQuote = (quoteId: string) => async (tx: Tx) => {
  const [q] = await tx.select().from(quotes).where(eq(quotes.id, quoteId)).for('update');
  if (!q || q.type !== 'P2P') throw notFound('QUOTE_NOT_FOUND', 'Devis introuvable');
  return q;
};

/**
 * Transferts visibles par un utilisateur : ceux qu'il a payés, les paiements reçus sur ses demandes « Payez-moi »,
 * et l'argent reçu sur son compte (une fois arrivé : un envoi en cours ou échoué ne le concerne pas).
 */
const visibleTo = (userId: string) =>
  or(
    eq(transfers.userId, userId),
    and(eq(transfers.recipientUserId, userId), or(eq(transfers.type, 'REQUEST'), eq(transfers.status, 'COMPLETED'))),
  )!;

export async function transferView(ctx: AppContext, t: TransferRow, withEvents: boolean, profiles?: Map<string, PublicProfile>, viewerId?: string) {
  // Argent reçu (envoi ou demande payée) : je vois mon numéro et qui m'a payé.
  const incoming = !!viewerId && t.recipientUserId === viewerId && t.userId !== viewerId;
  const payerProfile = incoming && t.userId ? ((profiles ?? (await profilesById(ctx.db, [t.userId]))).get(t.userId) ?? null) : null;
  let merchant: { id: string; name: string } | null = null;
  if (t.merchantId) {
    const [m] = await ctx.db.select({ id: merchants.id, name: merchants.name }).from(merchants).where(eq(merchants.id, t.merchantId));
    merchant = m ?? null;
  }
  const base = {
    id: t.id,
    type: t.type,
    status: t.status,
    amount: t.amount,
    fee: t.fee,
    total: t.total,
    receive: t.receive,
    currency: 'XOF' as const,
    from: t.fromNetwork,
    to: t.toNetwork,
    sourceMsisdn: t.sourceMsisdn,
    recipientMsisdn: (t.recipientByUsername || t.type === 'REQUEST') && !incoming ? maskMsisdn(t.recipientMsisdn) : t.recipientMsisdn,
    incoming,
    requestId: t.requestId,
    payer: incoming ? { name: payerProfile?.displayName || (payerProfile?.username ? `@${payerProfile.username}` : null) || t.payerName, user: payerProfile } : null,
    recipientUser: t.recipientUserId ? ((profiles ?? (await profilesById(ctx.db, [t.recipientUserId]))).get(t.recipientUserId) ?? null) : null,
    merchant,
    paymentUrl: t.status === 'PENDING_COLLECTION' ? t.paymentUrl : null,
    failureReason: t.failureReason,
    needsReview: t.needsReview,
    createdAt: t.createdAt.toISOString(),
    updatedAt: t.updatedAt.toISOString(),
  };
  if (!withEvents) return base;
  const events = await ctx.db
    .select()
    .from(transferEvents)
    .where(eq(transferEvents.transferId, t.id))
    .orderBy(transferEvents.createdAt, transferEvents.id);
  return { ...base, events: events.map((e) => ({ status: e.toStatus, from: e.fromStatus, note: e.note, at: e.createdAt.toISOString() })) };
}

export async function getTransfer(ctx: AppContext, userId: string, id: string) {
  const [t] = await ctx.db.select().from(transfers).where(and(eq(transfers.id, id), visibleTo(userId)));
  if (!t) throw notFound('TRANSFER_NOT_FOUND', 'Transfert introuvable');
  return t;
}

export async function listTransfers(ctx: AppContext, userId: string, cursor: string | undefined, limit: number) {
  let cond = visibleTo(userId);
  if (cursor) {
    const [iso, id] = Buffer.from(cursor, 'base64url').toString('utf8').split('|');
    const at = new Date(iso ?? '');
    if (!id || Number.isNaN(at.getTime()) || !/^[0-9a-f-]{36}$/i.test(id)) throw badRequest('INVALID_CURSOR', 'Curseur invalide');
    cond = and(cond, or(lt(transfers.createdAt, at), and(eq(transfers.createdAt, at), lt(transfers.id, id))))!;
  }
  const rows = await ctx.db.select().from(transfers).where(cond).orderBy(desc(transfers.createdAt), desc(transfers.id)).limit(limit + 1);
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  const nextCursor = rows.length > limit && last ? Buffer.from(`${last.createdAt.toISOString()}|${last.id}`).toString('base64url') : null;
  const profiles = await profilesById(ctx.db, page.flatMap((t) => [t.recipientUserId, t.userId].filter((x): x is string => !!x)));
  return { items: await Promise.all(page.map((t) => transferView(ctx, t, false, profiles, userId))), nextCursor };
}

export async function recentContacts(ctx: AppContext, userId: string) {
  const rows = await ctx.db
    .select({
      msisdn: transfers.recipientMsisdn,
      network: transfers.toNetwork,
      // Seuls les envois par pseudo forment un contact « utilisateur » (numéro caché) ; les envois par numéro restent des numéros.
      userId: sql<string | null>`case when ${transfers.recipientByUsername} then ${transfers.recipientUserId} end`.as('contact_user_id'),
      lastAt: sql<Date>`max(${transfers.createdAt})`.as('last_at'),
      count: sql<number>`count(*)::int`,
    })
    .from(transfers)
    .where(and(eq(transfers.userId, userId), eq(transfers.type, 'P2P'), inArray(transfers.status, ['COMPLETED', 'PAYOUT_PENDING', 'COLLECTED', 'PENDING_COLLECTION'])))
    .groupBy(transfers.recipientMsisdn, transfers.toNetwork, sql`contact_user_id`)
    .orderBy(desc(sql`max(${transfers.createdAt})`))
    .limit(10);
  const profiles = await profilesById(ctx.db, rows.flatMap((r) => (r.userId ? [r.userId] : [])));
  return rows.map((r) => ({
    msisdn: r.userId ? maskMsisdn(r.msisdn) : r.msisdn,
    network: r.network,
    user: r.userId ? (profiles.get(r.userId) ?? null) : null,
    lastAt: new Date(r.lastAt).toISOString(),
    count: Number(r.count),
  }));
}
