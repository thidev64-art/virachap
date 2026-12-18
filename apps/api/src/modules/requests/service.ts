import { randomBytes } from 'node:crypto';
import { and, count, desc, eq, gt, gte, inArray, notInArray, sql } from 'drizzle-orm';
import { computeFee, QUOTE_TTL_MS } from '../../config/fees.js';
import { detectNetwork, type Network } from '../../config/networks.js';
import type { AppContext } from '../../context.js';
import type { Tx } from '../../db/index.js';
import { paymentRequests, quotes, transferEvents, transfers, users, wallets } from '../../db/schema.js';
import { hmacSha256, safeEqual } from '../../lib/crypto.js';
import { AppError, badRequest, conflict, notFound, tooMany } from '../../lib/errors.js';
import { maskMsisdn, publicProfile } from '../profiles/service.js';
import { checkAmountLimits } from '../transfers/service.js';
import { scheduleOf } from '../control/settings.js';
import { assertOpen } from '../control/switches.js';
import type { TransferRow } from '../transfers/state.js';

export type RequestRow = typeof paymentRequests.$inferSelect;

export const REQUEST_TTL_MS = 7 * 24 * 3600 * 1000;
export const MAX_OPEN_REQUESTS = 20;
/** Tentatives de paiement par numéro payeur et par heure (chaque tentative déclenche une demande de l'opérateur). */
export const MAX_ATTEMPTS_PER_HOUR = 5;
const ACTIVE = notInArray(transfers.status, ['FAILED', 'REFUNDING', 'REFUNDED']);

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
/** 10 caractères sans ambiguïté (0/O, 1/l/I) : ~57 bits, non devinable. */
export function newCode(len = 10): string {
  let out = '';
  while (out.length < len) {
    for (const b of randomBytes(len * 2)) {
      if (b < 256 - (256 % ALPHABET.length)) out += ALPHABET[b % ALPHABET.length];
      if (out.length === len) break;
    }
  }
  return out;
}
export const CODE_RE = /^[A-Za-z0-9]{10}$/;

/**
 * Note affichée publiquement : courte, sans lien, sans numéro, sans e-mail
 * (sinon le lien pourrait servir à de l'hameçonnage « payez sur ce site / appelez ce numéro »).
 */
export function cleanNote(raw: string | null | undefined): string | null {
  const n = (raw ?? '').replace(/\s+/g, ' ').trim();
  if (!n) return null;
  if (n.length > 60) throw badRequest('NOTE_TOO_LONG', 'Note trop longue (60 caractères maximum)');
  if (/(https?:|www\.|@|\b[a-z0-9-]+\.(com|net|org|tg|io|me|ly|app|xyz|link|info|co)\b|\d[\d\s.-]{6,}\d)/i.test(n)) {
    throw badRequest('NOTE_INVALID', 'La note ne peut contenir ni lien, ni numéro, ni e-mail');
  }
  return n;
}

export function cleanPayerName(raw: string | null | undefined): string | null {
  const n = (raw ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);
  if (!n) return null;
  if (/(https?:|www\.|@|\d{4,})/i.test(n)) throw badRequest('PAYER_NAME_INVALID', 'Nom invalide');
  return n;
}

export const requestUrl = (ctx: AppContext, code: string) => new URL(`/p/${code}`, ctx.env.APP_PUBLIC_URL).toString();

export type PublicStatus = 'OPEN' | 'PENDING' | 'PAID' | 'CANCELLED' | 'EXPIRED';

function statusOf(r: RequestRow, active: TransferRow | undefined): PublicStatus {
  if (r.status === 'PAID') return 'PAID';
  if (r.status === 'CANCELLED') return 'CANCELLED';
  if (active && active.status !== 'COMPLETED') return 'PENDING';
  if (r.expiresAt.getTime() <= Date.now()) return 'EXPIRED';
  return 'OPEN';
}

async function activeAttempts(db: AppContext['db'] | Tx, requestIds: string[]): Promise<Map<string, TransferRow>> {
  if (requestIds.length === 0) return new Map();
  const rows = await db.select().from(transfers).where(and(inArray(transfers.requestId, requestIds), ACTIVE));
  return new Map(rows.map((t) => [t.requestId!, t]));
}

// ---------- côté demandeur ----------

export async function createRequest(ctx: AppContext, userId: string, input: { amount: number; note?: string | null; walletId: string }) {
  checkAmountLimits(input.amount, (await ctx.settings.get()).limits);
  const note = cleanNote(input.note);
  const [w] = await ctx.db.select().from(wallets).where(and(eq(wallets.id, input.walletId), eq(wallets.userId, userId)));
  if (!w) throw notFound('WALLET_NOT_FOUND', 'Numéro de réception introuvable');
  const [open] = await ctx.db
    .select({ n: count() })
    .from(paymentRequests)
    .where(and(eq(paymentRequests.userId, userId), eq(paymentRequests.status, 'OPEN'), gt(paymentRequests.expiresAt, new Date())));
  if ((open?.n ?? 0) >= MAX_OPEN_REQUESTS) throw new AppError(422, 'TOO_MANY_REQUESTS', `Maximum ${MAX_OPEN_REQUESTS} demandes en cours : annulez-en une`);
  const [r] = await ctx.db
    .insert(paymentRequests)
    .values({
      code: newCode(),
      userId,
      amount: input.amount,
      note,
      payoutMsisdn: w.msisdn,
      payoutNetwork: w.network,
      expiresAt: new Date(Date.now() + REQUEST_TTL_MS),
    })
    .returning();
  return r!;
}

/** Vue complète pour le demandeur. */
export async function ownerViews(ctx: AppContext, rows: RequestRow[]) {
  const active = await activeAttempts(
    ctx.db,
    rows.map((r) => r.id),
  );
  const payerIds = [...active.values()].flatMap((t) => (t.userId ? [t.userId] : []));
  const payers = payerIds.length ? new Map((await ctx.db.select().from(users).where(inArray(users.id, payerIds))).map((u) => [u.id, u])) : new Map();
  return rows.map((r) => {
    const t = active.get(r.id);
    const payerUser = t?.userId ? payers.get(t.userId) : undefined;
    return {
      id: r.id,
      code: r.code,
      url: requestUrl(ctx, r.code),
      amount: r.amount,
      note: r.note,
      status: statusOf(r, t),
      network: r.payoutNetwork,
      payoutMsisdn: r.payoutMsisdn,
      expiresAt: r.expiresAt.toISOString(),
      createdAt: r.createdAt.toISOString(),
      paidAt: r.paidAt?.toISOString() ?? null,
      payment: t
        ? {
            transferId: t.id,
            status: t.status,
            payerName: payerUser ? payerUser.displayName || (payerUser.username ? `@${payerUser.username}` : null) : t.payerName,
            payerMsisdn: t.sourceMsisdn,
            payerNetwork: t.fromNetwork,
          }
        : null,
    };
  });
}

export async function getOwnedRequest(ctx: AppContext, userId: string, id: string) {
  const [r] = await ctx.db.select().from(paymentRequests).where(and(eq(paymentRequests.id, id), eq(paymentRequests.userId, userId)));
  if (!r) throw notFound('REQUEST_NOT_FOUND', 'Demande introuvable');
  return r;
}

export async function listRequests(ctx: AppContext, userId: string) {
  const rows = await ctx.db.select().from(paymentRequests).where(eq(paymentRequests.userId, userId)).orderBy(desc(paymentRequests.createdAt)).limit(50);
  return ownerViews(ctx, rows);
}

export async function cancelRequest(ctx: AppContext, userId: string, id: string) {
  return ctx.db.transaction(async (tx) => {
    const [r] = await tx.select().from(paymentRequests).where(and(eq(paymentRequests.id, id), eq(paymentRequests.userId, userId))).for('update');
    if (!r) throw notFound('REQUEST_NOT_FOUND', 'Demande introuvable');
    if (r.status === 'PAID') throw conflict('REQUEST_ALREADY_PAID', 'Cette demande a déjà été payée');
    const active = (await activeAttempts(tx, [r.id])).get(r.id);
    if (active) throw conflict('REQUEST_PAYMENT_IN_PROGRESS', 'Un paiement est en cours sur cette demande');
    const [u] = await tx.update(paymentRequests).set({ status: 'CANCELLED' }).where(eq(paymentRequests.id, r.id)).returning();
    return u!;
  });
}

// ---------- côté payeur (public) ----------

export async function findByCode(ctx: AppContext, code: string) {
  if (!CODE_RE.test(code)) throw notFound('REQUEST_NOT_FOUND', 'Lien de paiement introuvable');
  const [r] = await ctx.db.select().from(paymentRequests).where(eq(paymentRequests.code, code));
  if (!r) throw notFound('REQUEST_NOT_FOUND', 'Lien de paiement introuvable');
  return r;
}

/** Ce que voit n'importe qui ayant le lien : jamais le numéro complet du demandeur. */
export async function publicView(ctx: AppContext, r: RequestRow) {
  const [u] = await ctx.db.select().from(users).where(eq(users.id, r.userId));
  const active = (await activeAttempts(ctx.db, [r.id])).get(r.id);
  const fee = computeFee(r.amount, scheduleOf((await ctx.settings.get()).fees.bridge));
  const profile = u ? publicProfile(u) : null;
  return {
    code: r.code,
    url: requestUrl(ctx, r.code),
    amount: r.amount,
    note: r.note,
    status: statusOf(r, active),
    requester: {
      displayName: profile?.displayName ?? null,
      username: profile?.username || null,
      avatarUrl: profile?.avatarUrl ?? null,
      phone: maskMsisdn(r.payoutMsisdn),
    },
    network: r.payoutNetwork,
    fee,
    total: r.amount + fee,
    currency: 'XOF' as const,
    expiresAt: r.expiresAt.toISOString(),
  };
}

/** Jeton de suivi d'une tentative, pour un payeur sans compte (pas de session). */
export const attemptToken = (ctx: AppContext, transferId: string) => hmacSha256(ctx.env.JWT_SECRET, `pay-attempt:${transferId}`, 'base64url').slice(0, 32);
export const checkAttemptToken = (ctx: AppContext, transferId: string, token: string) => safeEqual(attemptToken(ctx, transferId), token);

export const attemptView = (t: TransferRow) => ({
  id: t.id,
  status: t.status,
  amount: t.amount,
  fee: t.fee,
  total: t.total,
  from: t.fromNetwork,
  to: t.toNetwork,
  payerMsisdn: t.sourceMsisdn,
  paymentUrl: t.status === 'PENDING_COLLECTION' ? t.paymentUrl : null,
  failureReason: t.failureReason,
  createdAt: t.createdAt.toISOString(),
});

function startOfUtcDay(d = new Date()) {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

const isUniqueViolation = (err: unknown) => {
  const e = err as { code?: string; cause?: { code?: string } };
  return e.code === '23505' || e.cause?.code === '23505';
};

/**
 * Lance le paiement d'une demande depuis le numéro `msisdn` (T-Money ou Flooz, détecté au préfixe).
 * Pas de PIN : c'est l'opérateur qui fait confirmer le débit sur le téléphone du payeur.
 * Rejouer la même requête avec le même numéro renvoie la tentative en cours.
 */
export async function payRequest(ctx: AppContext, code: string, input: { msisdn: string; payerName?: string | null; userId: string | null }) {
  const from = detectNetwork(input.msisdn) as Network | null;
  if (!from) throw badRequest('UNKNOWN_NETWORK', 'Ce numéro n’est ni T-Money ni Flooz');
  // Connecté ET payant depuis un de ses propres numéros : le paiement apparaît dans son historique.
  // Sinon (numéro d'un proche…) c'est un paiement invité, rattaché à aucun compte.
  let userId = input.userId;
  if (userId) {
    const [own] = await ctx.db.select({ id: wallets.id }).from(wallets).where(and(eq(wallets.userId, userId), eq(wallets.msisdn, input.msisdn)));
    if (!own) userId = null;
  }
  const payerName = userId ? null : cleanPayerName(input.payerName);
  // Réglages lus avant la transaction (voir createTransfer).
  const settings = await ctx.settings.get();
  try {
    return await ctx.db.transaction(async (tx) => {
      const [r] = await tx.select().from(paymentRequests).where(eq(paymentRequests.code, code)).for('update');
      if (!r) throw notFound('REQUEST_NOT_FOUND', 'Lien de paiement introuvable');
      if (r.status === 'PAID') throw conflict('REQUEST_ALREADY_PAID', 'Cette demande a déjà été payée');
      if (r.status === 'CANCELLED') throw new AppError(410, 'REQUEST_CANCELLED', 'Cette demande a été annulée');

      const active = (await activeAttempts(tx, [r.id])).get(r.id);
      if (active) {
        if (active.status === 'COMPLETED') throw conflict('REQUEST_ALREADY_PAID', 'Cette demande a déjà été payée');
        if (active.sourceMsisdn === input.msisdn) return { transfer: active, created: false };
        throw conflict('REQUEST_PAYMENT_IN_PROGRESS', 'Un paiement est déjà en cours pour cette demande. Réessayez dans quelques minutes.');
      }
      if (r.expiresAt.getTime() <= Date.now()) throw new AppError(410, 'REQUEST_EXPIRED', 'Ce lien de paiement a expiré');
      if (input.msisdn === r.payoutMsisdn || userId === r.userId || input.userId === r.userId) throw badRequest('SELF_PAYMENT', 'Vous ne pouvez pas payer votre propre demande');
      assertOpen(settings, 'bridge', [from, r.payoutNetwork]);
      checkAmountLimits(r.amount, settings.limits);

      const hourAgo = new Date(Date.now() - 3600_000);
      const [attempts] = await tx.select({ n: count() }).from(transfers).where(and(eq(transfers.sourceMsisdn, input.msisdn), gte(transfers.createdAt, hourAgo)));
      if ((attempts?.n ?? 0) >= MAX_ATTEMPTS_PER_HOUR) throw tooMany('TOO_MANY_ATTEMPTS', 'Trop de tentatives avec ce numéro. Réessayez dans une heure.');

      const fee = computeFee(r.amount, scheduleOf(settings.fees.bridge));
      const total = r.amount + fee;
      const [used] = await tx
        .select({ s: sql<string>`coalesce(sum(${transfers.total}), 0)` })
        .from(transfers)
        .where(and(eq(transfers.sourceMsisdn, input.msisdn), gte(transfers.createdAt, startOfUtcDay()), notInArray(transfers.status, ['FAILED', 'REFUNDED'])));
      if (Number(used?.s ?? 0) + total > settings.limits.maxPerDay) throw new AppError(422, 'DAILY_LIMIT_EXCEEDED', 'Plafond journalier atteint pour ce numéro');

      const now = new Date();
      const [q] = await tx
        .insert(quotes)
        .values({
          userId,
          type: 'REQUEST',
          amount: r.amount,
          fee,
          total,
          receive: r.amount,
          fromNetwork: from,
          toNetwork: r.payoutNetwork,
          recipientMsisdn: r.payoutMsisdn,
          recipientUserId: r.userId,
          expiresAt: new Date(now.getTime() + QUOTE_TTL_MS),
          usedAt: now,
        })
        .returning();
      const [t] = await tx
        .insert(transfers)
        .values({
          userId,
          quoteId: q!.id,
          type: 'REQUEST',
          requestId: r.id,
          payerName,
          status: 'PENDING_COLLECTION',
          amount: r.amount,
          fee,
          total,
          receive: r.amount,
          fromNetwork: from,
          toNetwork: r.payoutNetwork,
          sourceMsisdn: input.msisdn,
          recipientMsisdn: r.payoutMsisdn,
          recipientUserId: r.userId,
        })
        .returning();
      await tx.insert(transferEvents).values({ transferId: t!.id, fromStatus: null, toStatus: 'PENDING_COLLECTION', note: 'Paiement de demande créé' });
      return { transfer: t!, created: true };
    });
  } catch (err) {
    // Deux payeurs au même instant : l'index unique n'en laisse passer qu'un.
    if (isUniqueViolation(err)) throw conflict('REQUEST_PAYMENT_IN_PROGRESS', 'Un paiement est déjà en cours pour cette demande. Réessayez dans quelques minutes.');
    throw err;
  }
}

/** Dans la transaction de chaque changement de statut : la demande passe à « payée » avec son transfert. */
export async function onRequestTransition(tx: Tx, t: TransferRow) {
  if (!t.requestId || t.status !== 'COMPLETED') return;
  await tx
    .update(paymentRequests)
    .set({ status: 'PAID', paidAt: new Date(), paidTransferId: t.id })
    .where(and(eq(paymentRequests.id, t.requestId), eq(paymentRequests.status, 'OPEN')));
}
