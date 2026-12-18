/**
 * Merchant payments (phase 2 scaffold). A merchant shows a signed, expiring, single-use QR; the payer
 * scans it and pays with PIN. The payment runs the same collect -> payout flow as a transfer, paying out
 * to the merchant's wallet number.
 */
import { and, asc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { detectNetwork } from '../../config/networks.js';
import type { AppContext } from '../../context.js';
import { merchantQrNonces, merchants } from '../../db/schema.js';
import { canonicalJson, sha256Hex } from '../../lib/crypto.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { amountSchema, msisdnSchema, networkSchema, parse, pinSchema } from '../../lib/validation.js';
import { makeAuthenticate, requireUser } from '../auth/routes.js';
import { runIdempotentTransfer } from '../transfers/routes.js';
import { createQuote } from '../transfers/service.js';
import { signQr, verifyQr } from './qr.js';

const merchantView = (m: typeof merchants.$inferSelect) => ({ id: m.id, name: m.name, network: m.network, msisdn: m.msisdn, active: m.active });

export async function merchantRoutes(app: FastifyInstance, { ctx }: { ctx: AppContext }) {
  const authenticate = makeAuthenticate(ctx);

  /** Scaffold: registers the caller as a merchant (KYC/validation TODO before production). */
  app.post('/merchant', { preHandler: authenticate }, async (req, reply) => {
    const userId = requireUser(req);
    const body = parse(z.object({ name: z.string().trim().min(2).max(60), network: networkSchema, msisdn: msisdnSchema }), req.body);
    if (detectNetwork(body.msisdn) !== body.network) throw badRequest('NETWORK_MISMATCH', 'Ce numéro n’appartient pas au réseau choisi');
    const [m] = await ctx.db.insert(merchants).values({ ownerUserId: userId, ...body }).returning();
    reply.code(201);
    return merchantView(m!);
  });

  app.get('/merchant', { preHandler: authenticate }, async (req) => {
    const rows = await ctx.db.select().from(merchants).where(eq(merchants.ownerUserId, requireUser(req))).orderBy(asc(merchants.createdAt));
    return { merchants: rows.map(merchantView) };
  });

  /** Returns a signed QR payload: VC1.<payload>.<signature>. */
  app.get('/merchant/qr', { preHandler: authenticate }, async (req) => {
    const userId = requireUser(req);
    const q = parse(
      z.object({
        merchantId: z.uuid().optional(),
        amount: z.coerce.number().int().positive().max(100_000_000).optional(),
        ttl: z.coerce.number().int().min(30).max(24 * 3600).default(300),
      }),
      req.query,
    );
    const cond = q.merchantId
      ? and(eq(merchants.ownerUserId, userId), eq(merchants.id, q.merchantId), eq(merchants.active, true))
      : and(eq(merchants.ownerUserId, userId), eq(merchants.active, true));
    const [m] = await ctx.db.select().from(merchants).where(cond).orderBy(asc(merchants.createdAt)).limit(1);
    if (!m) throw notFound('MERCHANT_NOT_FOUND', 'Aucun compte marchand');
    const expiresAt = Math.floor(Date.now() / 1000) + q.ttl;
    const { qr, payload } = signQr(ctx.env.MERCHANT_QR_SECRET, { m: m.id, ...(q.amount !== undefined ? { a: q.amount } : {}), e: expiresAt });
    return { qr, merchant: { id: m.id, name: m.name }, amount: payload.a ?? null, expiresAt: new Date(expiresAt * 1000).toISOString(), nonce: payload.n };
  });

  app.post('/merchant/pay', { preHandler: authenticate, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req, reply) => {
    const userId = requireUser(req);
    const body = parse(z.object({ qr: z.string().min(10).max(2048), amount: amountSchema.optional(), sourceMsisdn: msisdnSchema, pin: pinSchema }), req.body);
    const p = verifyQr(ctx.env.MERCHANT_QR_SECRET, body.qr);
    if (p.a !== undefined && body.amount !== undefined && body.amount !== p.a) throw badRequest('AMOUNT_MISMATCH', 'Montant différent de celui du QR');
    const amount = p.a ?? body.amount;
    if (amount === undefined) throw badRequest('AMOUNT_REQUIRED', 'Montant requis');
    const [m] = await ctx.db.select().from(merchants).where(and(eq(merchants.id, p.m), eq(merchants.active, true)));
    if (!m) throw notFound('MERCHANT_NOT_FOUND', 'Marchand introuvable');
    const from = detectNetwork(body.sourceMsisdn);
    if (!from) throw badRequest('NETWORK_UNKNOWN', 'Réseau du numéro source inconnu');

    return runIdempotentTransfer(ctx, req, reply, {
      scope: 'merchant_pay',
      requestHash: sha256Hex(canonicalJson({ qr: body.qr, amount, sourceMsisdn: body.sourceMsisdn })),
      sourceMsisdn: body.sourceMsisdn,
      pin: body.pin,
      resolveQuote: async (tx, settings) => {
        const used = await tx.insert(merchantQrNonces).values({ nonce: p.n, merchantId: m.id }).onConflictDoNothing().returning();
        if (used.length === 0) throw conflict('QR_ALREADY_USED', 'QR code déjà utilisé');
        return createQuote(ctx, userId, { amount, from, to: m.network, recipientMsisdn: m.msisdn }, tx, { id: m.id }, settings);
      },
    });
  });
}
