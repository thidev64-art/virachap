/**
 * Portefeuille interne ViraChap : aperçus de frais, recharge, envoi interne, retrait, historique.
 *
 * - Recharge : un transfert de type RECHARGE (encaissement seul) ; le moteur crédite le solde à la confirmation.
 * - Envoi interne : une seule transaction SQL (verrous, deux soldes, grand livre, notification).
 * - Retrait : le solde est débité AVANT d'appeler l'agrégateur ; un transfert WITHDRAWAL (versement seul)
 *   part de l'état COLLECTED ; s'il échoue partout, le moteur remet l'argent sur le solde.
 */
import { and, desc, eq, gte, lt, or, sql } from 'drizzle-orm';
import { computeFee, QUOTE_TTL_MS } from '../../config/fees.js';
import { detectNetwork, type Network } from '../../config/networks.js';
import type { AppContext } from '../../context.js';
import type { Tx } from '../../db/index.js';
import { balanceTransactions, quotes, transferEvents, transfers, users } from '../../db/schema.js';
import { canonicalJson, sha256Hex } from '../../lib/crypto.js';
import { AppError, badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { verifyPin } from '../auth/service.js';
import { enqueue } from '../notifications/outbox.js';
import { findByUsername, maskMsisdn, normalizeUsername, profilesById, publicProfile, type PublicProfile } from '../profiles/service.js';
import { ACCOUNTS, postJournal } from '../transfers/ledger.js';
import { startOfUtcDay, usedToday } from '../transfers/service.js';
import { adjustBalance, type BalanceTxRow, ensureBalance, lockBalances, newReference } from './settle.js';
import { DEFAULT_SETTINGS, type PlatformSettings, scheduleOf } from '../control/settings.js';
import { assertOpen } from '../control/switches.js';
import { priceWithPromo, promoView, redeemPromo } from '../control/promos.js';
import { checkNewAccountWithdrawal } from '../control/fraud.js';

type Op = 'recharge' | 'internal' | 'withdrawal';
const MIN_KEY = { recharge: 'rechargeMin', internal: 'internalMin', withdrawal: 'withdrawalMin' } as const;

export function checkBalanceAmount(op: Op, amount: number, s: PlatformSettings = DEFAULT_SETTINGS) {
  const min = s.limits[MIN_KEY[op]];
  const max = s.limits.maxPerTransaction;
  if (amount < min) throw badRequest('AMOUNT_TOO_LOW', `Montant minimum : ${min} FCFA`);
  if (amount > max) throw badRequest('AMOUNT_TOO_HIGH', `Montant maximum par opération : ${max} FCFA`);
}

/** Frais d'une opération du portefeuille. Le client paie / est débité de total ; le bénéficiaire reçoit amount. */
export function previewBalanceOp(op: Op, amount: number, s: PlatformSettings = DEFAULT_SETTINGS) {
  checkBalanceAmount(op, amount, s);
  const fee = computeFee(amount, scheduleOf(s.fees[op]));
  return { operation: op, amount, fee, total: amount + fee, receive: amount, currency: 'XOF' as const };
}

/**
 * Prix réel d'une opération : réglages en vigueur, interrupteurs, code promo éventuel. À appeler HORS
 * transaction (lit les réglages et le code promo).
 */
export async function priceBalanceOp(ctx: AppContext, op: Op, amount: number, userId: string, promoCode?: string, settings?: PlatformSettings) {
  const s = settings ?? (await ctx.settings.get());
  assertOpen(s, op);
  const p = previewBalanceOp(op, amount, s);
  const priced = await priceWithPromo(ctx.db, p.fee, promoCode, userId, op);
  return {
    ...p,
    fee: priced.fee,
    total: amount + priced.fee,
    promo: promoView(priced.promo, priced.discount),
    promoCodeId: priced.promo?.id ?? null,
    promoDiscount: priced.discount,
  };
}
export type BalancePrice = Awaited<ReturnType<typeof priceBalanceOp>>;

/** Vue d'un aperçu (sans les identifiants internes du code promo). */
export const priceView = ({ promoCodeId: _id, promoDiscount: _d, ...p }: BalancePrice) => p;

/** Empreinte d'une requête : le code promo n'y figure que s'il est donné (empreintes d'avant inchangées). */
const withPromo = <T extends object>(o: T, promoCode?: string) => (promoCode ? { ...o, promoCode: promoCode.trim().toUpperCase() } : o);

/** Clé d'idempotence stockée : préfixée par l'opération (une même clé ne peut servir qu'à une opération). */
const scopedKey = (op: Op, key: string) => `${op}:${key}`;

/** Argent sorti aujourd'hui : transferts (pont, recharges, retraits) + envois internes. Plafond journalier commun. */
async function spentToday(tx: Tx, userId: string, balanceId: string) {
  const [row] = await tx
    .select({ s: sql<string>`coalesce(sum(${balanceTransactions.totalAmount}), 0)` })
    .from(balanceTransactions)
    .where(
      and(
        eq(balanceTransactions.senderBalanceId, balanceId),
        eq(balanceTransactions.type, 'INTERNAL_TRANSFER'),
        eq(balanceTransactions.status, 'COMPLETED'),
        gte(balanceTransactions.createdAt, startOfUtcDay()),
      ),
    );
  return (await usedToday(tx, userId)) + Number(row?.s ?? 0);
}

// ---------- Destinataire ----------

/** Utilisateur ViraChap par numéro de connexion (vérifié par SMS) ou par pseudo. */
export async function findUser(ctx: AppContext, query: string) {
  const q = query.trim();
  const digits = q.replace(/[\s.()-]/g, '');
  if (/^(\+?228)?\d{8}$/.test(digits)) {
    const msisdn = `+228${digits.slice(-8)}`;
    const [u] = await ctx.db.select().from(users).where(eq(users.phone, msisdn));
    return u ?? null;
  }
  const username = normalizeUsername(q.replace(/^@/, ''));
  if (!username) return null;
  return (await findByUsername(ctx.db, username)) ?? null;
}

export async function lookupUser(ctx: AppContext, viewerId: string, query: string) {
  const u = await findUser(ctx, query);
  if (!u) return { found: false as const };
  return { found: true as const, self: u.id === viewerId, user: publicProfile(u), phone: maskMsisdn(u.phone) };
}

// ---------- Lecture ----------

export async function balanceView(ctx: AppContext, userId: string) {
  const b = await ensureBalance(ctx.db, userId);
  return { balance: b.balance, currency: b.currency, status: b.status };
}

export async function transactionView(ctx: AppContext, r: BalanceTxRow, viewerBalanceId: string, profiles?: Map<string, PublicProfile>) {
  // Envoi interne reçu (une recharge entre aussi sur le solde, mais c'est le client qui en paie les frais).
  const incoming = r.type === 'INTERNAL_TRANSFER' && r.receiverBalanceId === viewerBalanceId && r.senderBalanceId !== viewerBalanceId;
  const meta = (r.metadata ?? {}) as { network?: Network; msisdn?: string; note?: string; counterpartyUserId?: string; senderUserId?: string; refundedTransferId?: string; refundedReference?: string };
  const counterpartyId = r.type === 'INTERNAL_TRANSFER' ? (incoming ? meta.senderUserId : meta.counterpartyUserId) : undefined;
  const counterparty = counterpartyId ? ((profiles ?? (await profilesById(ctx.db, [counterpartyId]))).get(counterpartyId) ?? null) : null;
  let paymentUrl: string | null = null;
  if (r.type === 'RECHARGE' && r.status === 'PENDING' && r.transferId) {
    const [t] = await ctx.db.select({ url: transfers.paymentUrl, status: transfers.status }).from(transfers).where(eq(transfers.id, r.transferId));
    paymentUrl = t?.status === 'PENDING_COLLECTION' ? t.url : null;
  }
  return {
    id: r.id,
    reference: r.reference,
    type: r.type,
    status: r.status,
    /** IN : argent ajouté au solde (recharge, envoi reçu). OUT : argent sorti (envoi, retrait). */
    direction: r.type === 'RECHARGE' || r.type === 'SUPPORT_REFUND' || incoming ? ('IN' as const) : ('OUT' as const),
    amount: r.amount,
    // Le bénéficiaire d'un envoi interne ne paie rien : il voit seulement ce qu'il a reçu.
    fee: incoming ? 0 : r.fee,
    total: incoming ? r.amount : r.totalAmount,
    currency: 'XOF' as const,
    network: meta.network ?? null,
    msisdn: meta.msisdn ?? null,
    counterparty,
    note: meta.note ?? null,
    // Remboursement support : l'opération remboursée (lien vers son détail dans l'appli).
    transferId: r.transferId ?? meta.refundedTransferId ?? null,
    ...(r.type === 'SUPPORT_REFUND' ? { refundedReference: meta.refundedReference ?? null } : {}),
    externalProviderRef: r.externalProviderRef,
    paymentUrl,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

export async function listTransactions(ctx: AppContext, userId: string, cursor: string | undefined, limit: number) {
  const b = await ensureBalance(ctx.db, userId);
  let cond = or(eq(balanceTransactions.senderBalanceId, b.id), eq(balanceTransactions.receiverBalanceId, b.id))!;
  if (cursor) {
    const [iso, id] = Buffer.from(cursor, 'base64url').toString('utf8').split('|');
    const at = new Date(iso ?? '');
    if (!id || Number.isNaN(at.getTime()) || !/^[0-9a-f-]{36}$/i.test(id)) throw badRequest('INVALID_CURSOR', 'Curseur invalide');
    cond = and(cond, or(lt(balanceTransactions.createdAt, at), and(eq(balanceTransactions.createdAt, at), lt(balanceTransactions.id, id))))!;
  }
  const rows = await ctx.db.select().from(balanceTransactions).where(cond).orderBy(desc(balanceTransactions.createdAt), desc(balanceTransactions.id)).limit(limit + 1);
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  const nextCursor = rows.length > limit && last ? Buffer.from(`${last.createdAt.toISOString()}|${last.id}`).toString('base64url') : null;
  const ids = page.flatMap((r) => {
    const m = (r.metadata ?? {}) as { counterpartyUserId?: string; senderUserId?: string };
    return [m.counterpartyUserId, m.senderUserId].filter((x): x is string => !!x);
  });
  const profiles = await profilesById(ctx.db, ids);
  return { items: await Promise.all(page.map((r) => transactionView(ctx, r, b.id, profiles))), nextCursor };
}

export async function getTransaction(ctx: AppContext, userId: string, id: string) {
  const b = await ensureBalance(ctx.db, userId);
  const [r] = await ctx.db
    .select()
    .from(balanceTransactions)
    .where(and(eq(balanceTransactions.id, id), or(eq(balanceTransactions.senderBalanceId, b.id), eq(balanceTransactions.receiverBalanceId, b.id))));
  if (!r) throw notFound('TRANSACTION_NOT_FOUND', 'Opération introuvable');
  return transactionView(ctx, r, b.id);
}

export async function transactionOfTransfer(ctx: AppContext, userId: string, transferId: string) {
  const b = await ensureBalance(ctx.db, userId);
  const [r] = await ctx.db.select().from(balanceTransactions).where(eq(balanceTransactions.transferId, transferId));
  return r ? transactionView(ctx, r, b.id) : null;
}

// ---------- Recharge ----------

export const rechargeHash = (b: { amount: number; network: Network; sourceMsisdn: string; promoCode?: string | undefined }) =>
  sha256Hex(canonicalJson(withPromo({ op: 'recharge', amount: b.amount, network: b.network, sourceMsisdn: b.sourceMsisdn }, b.promoCode)));

/** Devis + opération du portefeuille d'une recharge, créés dans la transaction du transfert (voir createTransfer). */
export function rechargeHooks(
  userId: string,
  idempotencyKey: string,
  body: { amount: number; network: Network; sourceMsisdn: string; promoCode?: string | undefined },
  price?: BalancePrice,
) {
  const p = price ?? { ...previewBalanceOp('recharge', body.amount), promoCodeId: null, promoDiscount: 0 };
  return {
    resolveQuote: async (tx: Tx) => {
      const [q] = await tx
        .insert(quotes)
        .values({
          userId,
          type: 'RECHARGE',
          amount: p.amount,
          fee: p.fee,
          total: p.total,
          receive: p.receive,
          fromNetwork: body.network,
          toNetwork: body.network,
          recipientMsisdn: body.sourceMsisdn,
          recipientUserId: userId,
          promoCodeId: p.promoCodeId,
          promoDiscount: p.promoDiscount,
          expiresAt: new Date(Date.now() + QUOTE_TTL_MS),
        })
        .returning();
      return q!;
    },
    afterInsert: async (tx: Tx, t: typeof transfers.$inferSelect) => {
      const b = await ensureBalance(tx, userId);
      if (b.status !== 'ACTIVE') throw forbidden('BALANCE_FROZEN', 'Votre solde ViraChap est bloqué');
      await tx.insert(balanceTransactions).values({
        reference: newReference(),
        type: 'RECHARGE',
        status: 'PENDING',
        initiatorUserId: userId,
        receiverBalanceId: b.id,
        amount: t.amount,
        fee: t.fee,
        totalAmount: t.total,
        transferId: t.id,
        promoCodeId: t.promoCodeId,
        promoDiscount: t.promoDiscount,
        idempotencyKey: scopedKey('recharge', idempotencyKey),
        requestHash: rechargeHash(body),
        metadata: { network: body.network, msisdn: body.sourceMsisdn },
      });
    },
  };
}

// ---------- Envoi interne ----------

export async function internalTransfer(
  ctx: AppContext,
  userId: string,
  idempotencyKey: string,
  body: { amount: number; recipient: string; pin: string; note?: string | undefined; promoCode?: string | undefined },
): Promise<{ row: BalanceTxRow; created: boolean }> {
  const requestHash = sha256Hex(canonicalJson(withPromo({ op: 'internal', amount: body.amount, recipient: body.recipient, note: body.note ?? null }, body.promoCode)));
  const key = scopedKey('internal', idempotencyKey);
  const replay = await replayed(ctx, userId, key, requestHash);
  await verifyPin(ctx, userId, body.pin);
  if (replay) return { row: replay, created: false };

  const settings = await ctx.settings.get();
  const p = await priceBalanceOp(ctx, 'internal', body.amount, userId, body.promoCode, settings);
  const recipient = await findUser(ctx, body.recipient);
  if (!recipient) throw notFound('RECIPIENT_NOT_FOUND', 'Aucun compte ViraChap pour ce numéro ou ce pseudo');
  if (recipient.id === userId) throw badRequest('SELF_TRANSFER', 'Vous ne pouvez pas vous envoyer de l’argent à vous-même');

  return ctx.db.transaction(async (tx) => {
    const existing = await claimKey(tx, userId, key, requestHash);
    if (existing) return { row: existing, created: false };
    // Même verrou que les transferts : le plafond journalier se vérifie sans course.
    await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for('update');
    const locked = await lockBalances(tx, [userId, recipient.id]);
    const from = locked.get(userId)!;
    const to = locked.get(recipient.id)!;
    if (from.status !== 'ACTIVE') throw forbidden('BALANCE_FROZEN', 'Votre solde ViraChap est bloqué');
    if (to.status !== 'ACTIVE') throw new AppError(422, 'RECIPIENT_UNAVAILABLE', 'Ce compte ne peut pas recevoir d’argent pour le moment');
    if (from.balance < p.total) {
      throw new AppError(422, 'INSUFFICIENT_BALANCE', 'Solde ViraChap insuffisant', { balance: from.balance, required: p.total });
    }
    if ((await spentToday(tx, userId, from.id)) + p.total > settings.limits.maxPerDay) throw new AppError(422, 'DAILY_LIMIT_EXCEEDED', 'Plafond journalier atteint');

    const [row] = await tx
      .insert(balanceTransactions)
      .values({
        reference: newReference(),
        type: 'INTERNAL_TRANSFER',
        status: 'COMPLETED',
        initiatorUserId: userId,
        senderBalanceId: from.id,
        receiverBalanceId: to.id,
        amount: p.amount,
        fee: p.fee,
        totalAmount: p.total,
        promoCodeId: p.promoCodeId,
        promoDiscount: p.promoDiscount,
        idempotencyKey: key,
        requestHash,
        metadata: { counterpartyUserId: recipient.id, senderUserId: userId, ...(body.note ? { note: body.note } : {}) },
      })
      .returning();
    if (p.promoCodeId) await redeemPromo(tx, { promoCodeId: p.promoCodeId, userId, discount: p.promoDiscount, balanceTxId: row!.id });
    await postJournal(tx, { balanceTxId: row!.id, kind: 'INTERNAL_TRANSFER', debit: ACCOUNTS.balance(userId), credit: ACCOUNTS.balance(recipient.id), amount: p.amount });
    await postJournal(tx, { balanceTxId: row!.id, kind: 'INTERNAL_FEE', debit: ACCOUNTS.balance(userId), credit: ACCOUNTS.feeRevenue, amount: p.fee });
    await adjustBalance(tx, from.id, -p.total);
    await adjustBalance(tx, to.id, p.amount);
    await enqueue(tx, recipient.id, 'BALANCE_RECEIVED', null, row!.id);
    return { row: row!, created: true };
  });
}

// ---------- Retrait ----------

export async function withdraw(
  ctx: AppContext,
  userId: string,
  idempotencyKey: string,
  body: { amount: number; network: Network; msisdn: string; pin: string; promoCode?: string | undefined },
): Promise<{ row: BalanceTxRow; created: boolean }> {
  const requestHash = sha256Hex(canonicalJson(withPromo({ op: 'withdrawal', amount: body.amount, network: body.network, msisdn: body.msisdn }, body.promoCode)));
  const key = scopedKey('withdrawal', idempotencyKey);
  const replay = await replayed(ctx, userId, key, requestHash);
  await verifyPin(ctx, userId, body.pin);
  if (replay) return { row: replay, created: false };

  const settings = await ctx.settings.get();
  assertOpen(settings, 'withdrawal', [body.network]);
  const p = await priceBalanceOp(ctx, 'withdrawal', body.amount, userId, body.promoCode, settings);
  if (detectNetwork(body.msisdn) !== body.network) throw badRequest('NETWORK_MISMATCH', 'Le numéro ne correspond pas au réseau choisi');

  const out = await ctx.db.transaction(async (tx) => {
    const existing = await claimKey(tx, userId, key, requestHash);
    if (existing) return { row: existing, created: false };
    const [user] = await tx.select().from(users).where(eq(users.id, userId)).for('update');
    const b = (await lockBalances(tx, [userId])).get(userId)!;
    if (b.status !== 'ACTIVE') throw forbidden('BALANCE_FROZEN', 'Votre solde ViraChap est bloqué');
    if (b.balance < p.total) throw new AppError(422, 'INSUFFICIENT_BALANCE', 'Solde ViraChap insuffisant', { balance: b.balance, required: p.total });
    if ((await spentToday(tx, userId, b.id)) + p.total > settings.limits.maxPerDay) throw new AppError(422, 'DAILY_LIMIT_EXCEEDED', 'Plafond journalier atteint');

    const fromNetwork = detectNetwork(user!.phone) ?? body.network;
    const [q] = await tx
      .insert(quotes)
      .values({
        userId,
        type: 'WITHDRAWAL',
        amount: p.amount,
        fee: p.fee,
        total: p.total,
        receive: p.receive,
        fromNetwork,
        toNetwork: body.network,
        recipientMsisdn: body.msisdn,
        promoCodeId: p.promoCodeId,
        promoDiscount: p.promoDiscount,
        expiresAt: new Date(Date.now() + QUOTE_TTL_MS),
        usedAt: new Date(),
      })
      .returning();
    // Débité AVANT l'appel à l'agrégateur : l'argent est réservé, il ne peut pas être dépensé deux fois.
    const [t] = await tx
      .insert(transfers)
      .values({
        userId,
        quoteId: q!.id,
        type: 'WITHDRAWAL',
        status: 'COLLECTED',
        amount: p.amount,
        fee: p.fee,
        total: p.total,
        receive: p.receive,
        fromNetwork,
        toNetwork: body.network,
        sourceMsisdn: user!.phone,
        recipientMsisdn: body.msisdn,
        promoCodeId: p.promoCodeId,
        promoDiscount: p.promoDiscount,
      })
      .returning();
    await tx.insert(transferEvents).values({ transferId: t!.id, fromStatus: null, toStatus: 'COLLECTED', note: `Retrait : ${p.total} FCFA débités du solde ViraChap` });
    await postJournal(tx, { transferId: t!.id, kind: 'WALLET_DEBIT', debit: ACCOUNTS.balance(userId), credit: ACCOUNTS.customerFunds, amount: p.total });
    await adjustBalance(tx, b.id, -p.total);
    const [row] = await tx
      .insert(balanceTransactions)
      .values({
        reference: newReference(),
        type: 'WITHDRAWAL',
        status: 'PENDING',
        initiatorUserId: userId,
        senderBalanceId: b.id,
        amount: p.amount,
        fee: p.fee,
        totalAmount: p.total,
        transferId: t!.id,
        promoCodeId: p.promoCodeId,
        promoDiscount: p.promoDiscount,
        idempotencyKey: key,
        requestHash,
        metadata: { network: body.network, msisdn: body.msisdn },
      })
      .returning();
    if (p.promoCodeId) await redeemPromo(tx, { promoCodeId: p.promoCodeId, userId, discount: p.promoDiscount, transferId: t!.id });
    // Radar (non bloquant) : retrait élevé d'un compte de moins de 24 h.
    await checkNewAccountWithdrawal(tx, { userId, userCreatedAt: user!.createdAt, amount: p.amount, transferId: t!.id, threshold: settings.limits.newAccountWithdrawalAlert }, ctx.log);
    return { row: row!, created: true };
  });
  if (out.created && out.row.transferId) {
    try {
      await ctx.processor.startLeg(out.row.transferId, 'PAYOUT');
    } catch (err) {
      // Le réconciliateur reprendra : le retrait existe et le solde est déjà réservé.
      ctx.log.error({ transferId: out.row.transferId, err: (err as Error).message }, 'withdrawal payout start failed');
    }
    const [fresh] = await ctx.db.select().from(balanceTransactions).where(eq(balanceTransactions.id, out.row.id));
    return { row: fresh!, created: true };
  }
  return out;
}

// ---------- Idempotence ----------

/** Rejeu : même clé + même requête -> même opération ; même clé + autre requête -> 409. */
async function replayed(ctx: AppContext, userId: string, key: string, requestHash: string) {
  const [row] = await ctx.db
    .select()
    .from(balanceTransactions)
    .where(and(eq(balanceTransactions.initiatorUserId, userId), eq(balanceTransactions.idempotencyKey, key)));
  if (row && row.requestHash !== requestHash) throw conflict('IDEMPOTENCY_KEY_REUSED', 'Clé d’idempotence déjà utilisée avec une autre requête');
  return row ?? null;
}

/** Dans la transaction : une requête identique arrivée entre-temps a peut-être déjà créé l'opération. */
async function claimKey(tx: Tx, userId: string, key: string, requestHash: string) {
  await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for('update');
  const [row] = await tx
    .select()
    .from(balanceTransactions)
    .where(and(eq(balanceTransactions.initiatorUserId, userId), eq(balanceTransactions.idempotencyKey, key)));
  if (row && row.requestHash !== requestHash) throw conflict('IDEMPOTENCY_KEY_REUSED', 'Clé d’idempotence déjà utilisée avec une autre requête');
  return row ?? null;
}

