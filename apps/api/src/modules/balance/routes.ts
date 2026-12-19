import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../../context.js';
import { AppError } from '../../lib/errors.js';
import { amountSchema, msisdnSchema, networkSchema, parse, pinSchema } from '../../lib/validation.js';
import { makeAuthenticate, requireUser } from '../auth/routes.js';
import { findIdempotent, getTransfer, transferView } from '../transfers/service.js';
import { idempotencyKeyOf, runIdempotentTransfer } from '../transfers/routes.js';
import {
  balanceView,
  getTransaction,
  internalTransfer,
  listTransactions,
  lookupUser,
  priceBalanceOp,
  priceView,
  rechargeHash,
  rechargeHooks,
  transactionOfTransfer,
  transactionView,
  withdraw,
} from './service.js';
import { ensureBalance } from './settle.js';

/**
 * Portefeuille interne, piloté par l'interrupteur maître de /admin (valeur de départ : ENABLE_INTERNAL_BALANCE).
 * Coupé : toutes les routes répondent 503 SERVICE_DISABLED (404 FEATURE_DISABLED tant que l'interrupteur n'a
 * jamais été réglé et que .env le désactive). Les soldes ne sont jamais touchés ; le moteur termine toujours
 * les recharges et retraits déjà lancés.
 */
export async function balanceRoutes(app: FastifyInstance, { ctx }: { ctx: AppContext }) {
  const authenticate = makeAuthenticate(ctx);
  const rl = (max: number) => ({ rateLimit: { max, timeWindow: '1 minute' } });
  const enabled = async () => {
    const s = await ctx.settings.get();
    if (s.controls.wallet.enabled) return;
    if (!s.walletSwitchSet && !ctx.env.ENABLE_INTERNAL_BALANCE) throw new AppError(404, 'FEATURE_DISABLED', 'Le portefeuille ViraChap n’est pas disponible');
    throw new AppError(503, 'SERVICE_DISABLED', s.controls.wallet.message || 'Le portefeuille ViraChap est momentanément indisponible.', { service: 'wallet' });
  };
  const guarded = [enabled, authenticate];
  const replay = (reply: FastifyReply, created: boolean) => {
    reply.code(created ? 201 : 200);
    if (!created) reply.header('Idempotent-Replayed', 'true');
  };
  const promoCode = z.string().trim().min(1).max(40).optional();
  const amountBody = z.object({ amount: amountSchema, promoCode });

  /** Fonctions disponibles, pour que l'appli affiche ou cache le portefeuille. */
  app.get('/features', async () => ({ internalBalance: (await ctx.settings.get()).controls.wallet.enabled }));

  app.get('/wallet', { preHandler: guarded }, async (req) => {
    const userId = requireUser(req);
    const page = await listTransactions(ctx, userId, undefined, 20);
    return { ...(await balanceView(ctx, userId)), transactions: page.items, nextCursor: page.nextCursor };
  });

  app.get('/wallet/transactions', { preHandler: guarded }, async (req) => {
    const q = parse(z.object({ cursor: z.string().max(200).optional(), limit: z.coerce.number().int().min(1).max(50).default(20) }), req.query);
    return listTransactions(ctx, requireUser(req), q.cursor, q.limit);
  });

  app.get('/wallet/transactions/:id', { preHandler: guarded }, async (req) => {
    const { id } = parse(z.object({ id: z.uuid() }), req.params);
    return getTransaction(ctx, requireUser(req), id);
  });

  // Limité : on ne doit pas pouvoir parcourir l'annuaire numéro par numéro.
  // (/users/lookup existe déjà : recherche par pseudo seulement, utilisée par l'appli.)
  app.get('/wallet/recipients/lookup', { preHandler: guarded, config: rl(20) }, async (req) => {
    const { query } = parse(z.object({ query: z.string().trim().min(2).max(40) }), req.query);
    return lookupUser(ctx, requireUser(req), query);
  });

  // ----- Recharge -----

  app.post('/wallet/recharge/preview', { preHandler: guarded }, async (req) => {
    const b = parse(amountBody, req.body);
    return priceView(await priceBalanceOp(ctx, 'recharge', b.amount, requireUser(req), b.promoCode));
  });

  app.post('/wallet/recharge', { preHandler: guarded, config: rl(10) }, async (req, reply) => {
    const body = parse(z.object({ amount: amountSchema, network: networkSchema, sourceMsisdn: msisdnSchema, promoCode }), req.body);
    const userId = requireUser(req);
    const key = idempotencyKeyOf(req);
    // Rejeu d'une recharge déjà créée : on la renvoie telle quelle (pas de nouveau prix, ni d'interrupteur).
    const existing = await findIdempotent(ctx, userId, 'wallet_recharge', key, rechargeHash(body));
    const price = existing?.transferId ? undefined : await priceBalanceOp(ctx, 'recharge', body.amount, userId, body.promoCode);
    const hooks = rechargeHooks(userId, key, body, price);
    // Même moteur que le pont direct : encaissement MoneyFusion, webhook, réconciliation, idempotence.
    // Pas de PIN : l'argent entre, le client confirme le débit chez l'agrégateur.
    const transfer = (await runIdempotentTransfer(ctx, req, reply, {
      scope: 'wallet_recharge',
      requestHash: rechargeHash(body),
      sourceMsisdn: body.sourceMsisdn,
      pin: null,
      ...hooks,
    })) as { id: string };
    return { transaction: await transactionOfTransfer(ctx, userId, transfer.id), transfer };
  });

  // ----- Envoi interne -----

  app.post('/wallet/transfer/preview', { preHandler: guarded, config: rl(30) }, async (req) => {
    const body = parse(z.object({ amount: amountSchema, recipient: z.string().trim().min(2).max(40).optional(), promoCode }), req.body);
    const userId = requireUser(req);
    const price = priceView(await priceBalanceOp(ctx, 'internal', body.amount, userId, body.promoCode));
    return { ...price, recipient: body.recipient ? await lookupUser(ctx, userId, body.recipient) : null };
  });

  app.post('/wallet/transfer', { preHandler: guarded, config: rl(10) }, async (req, reply) => {
    const body = parse(
      z.object({ amount: amountSchema, recipient: z.string().trim().min(2).max(40), pin: pinSchema, note: z.string().trim().max(140).optional(), promoCode }),
      req.body,
    );
    const userId = requireUser(req);
    const r = await internalTransfer(ctx, userId, idempotencyKeyOf(req), body);
    replay(reply, r.created);
    const b = await ensureBalance(ctx.db, userId);
    return { transaction: await transactionView(ctx, r.row, b.id), balance: b.balance };
  });

  // ----- Retrait -----

  app.post('/wallet/withdraw/preview', { preHandler: guarded }, async (req) => {
    const b = parse(amountBody, req.body);
    return priceView(await priceBalanceOp(ctx, 'withdrawal', b.amount, requireUser(req), b.promoCode));
  });

  app.post('/wallet/withdraw', { preHandler: guarded, config: rl(10) }, async (req, reply) => {
    const body = parse(z.object({ amount: amountSchema, network: networkSchema, msisdn: msisdnSchema, pin: pinSchema, promoCode }), req.body);
    const userId = requireUser(req);
    const r = await withdraw(ctx, userId, idempotencyKeyOf(req), body);
    replay(reply, r.created);
    const b = await ensureBalance(ctx.db, userId);
    return {
      transaction: await transactionView(ctx, r.row, b.id),
      transfer: r.row.transferId ? await transferView(ctx, await getTransfer(ctx, userId, r.row.transferId), true) : null,
      balance: b.balance,
    };
  });
}
