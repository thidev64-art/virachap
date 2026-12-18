import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { eq } from 'drizzle-orm';
import { users } from '../../db/schema.js';
import type { AppContext } from '../../context.js';
import { canonicalJson, sha256Hex } from '../../lib/crypto.js';
import { badRequest } from '../../lib/errors.js';
import { amountSchema, msisdnSchema, networkSchema, parse, pinSchema } from '../../lib/validation.js';
import { publicProfile, resolveRecipient } from '../profiles/service.js';
import { makeAuthenticate, requireUser } from '../auth/routes.js';
import { verifyPin } from '../auth/service.js';
import {
  type CreateTransferArgs,
  createQuote,
  createTransfer,
  findIdempotent,
  getTransfer,
  listTransfers,
  lockQuote,
  quoteView,
  transferView,
} from './service.js';

const IDEMPOTENCY_KEY = /^[A-Za-z0-9_\-:.]{8,128}$/;

export function idempotencyKeyOf(req: FastifyRequest): string {
  const raw = req.headers['idempotency-key'];
  const key = Array.isArray(raw) ? raw[0] : raw;
  if (!key) throw badRequest('IDEMPOTENCY_KEY_REQUIRED', 'En-tête Idempotency-Key obligatoire');
  if (!IDEMPOTENCY_KEY.test(key)) throw badRequest('IDEMPOTENCY_KEY_INVALID', 'Idempotency-Key invalide (8-128 caractères [A-Za-z0-9_-:.])');
  return key;
}

/**
 * Shared idempotent money-operation runner: same key + same body -> same transfer (200, replayed);
 * same key + different body -> 409; PIN is verified on every call (and never part of the request hash).
 */
export async function runIdempotentTransfer(
  ctx: AppContext,
  req: FastifyRequest,
  reply: FastifyReply,
  a: Omit<CreateTransferArgs, 'userId' | 'idempotencyKey'> & { pin: string | null },
) {
  const userId = requireUser(req);
  const idempotencyKey = idempotencyKeyOf(req);
  const existing = await findIdempotent(ctx, userId, a.scope, idempotencyKey, a.requestHash);
  if (a.pin !== null) await verifyPin(ctx, userId, a.pin);
  let transferId = existing?.transferId ?? null;
  let created = false;
  if (!transferId) {
    const r = await createTransfer(ctx, { ...a, userId, idempotencyKey });
    transferId = r.transferId;
    created = r.created;
    if (created) {
      try {
        await ctx.processor.startLeg(transferId, 'COLLECT');
      } catch (err) {
        // The reconciler will pick it up; the transfer exists and the client can poll it.
        req.log.error({ transferId, err: (err as Error).message }, 'collection start failed');
      }
    }
  }
  reply.code(created ? 201 : 200);
  if (!created) reply.header('Idempotent-Replayed', 'true');
  return transferView(ctx, await getTransfer(ctx, userId, transferId), true);
}

export async function transferRoutes(app: FastifyInstance, { ctx }: { ctx: AppContext }) {
  const authenticate = makeAuthenticate(ctx);
  const rl = (max: number) => ({ rateLimit: { max, timeWindow: '1 minute' } });

  app.post('/quotes', { preHandler: authenticate, config: rl(30) }, async (req, reply) => {
    const body = parse(
      z
        .object({
          amount: amountSchema,
          from: networkSchema,
          to: networkSchema,
          recipientMsisdn: msisdnSchema.optional(),
          recipientUsername: z.string().min(1).max(40).optional(),
          promoCode: z.string().trim().min(1).max(40).optional(),
        })
        .refine((b) => !!b.recipientMsisdn !== !!b.recipientUsername, 'Indiquez un numéro ou un pseudo'),
      req.body,
    );
    const userId = requireUser(req);
    if (body.recipientUsername) {
      // Envoi par pseudo : le serveur choisit le numéro du destinataire sur le réseau d'arrivée.
      const r = await resolveRecipient(ctx, userId, body.recipientUsername, body.to);
      const q = await createQuote(ctx, userId, { ...body, recipientMsisdn: r.msisdn, recipientUserId: r.user.id, recipientByUsername: true });
      reply.code(201);
      return quoteView(q, publicProfile(r.user));
    }
    // Numéro de connexion (vérifié par SMS) d'un utilisateur ViraChap : il verra l'argent reçu dans son historique.
    const [holder] = await ctx.db.select({ id: users.id }).from(users).where(eq(users.phone, body.recipientMsisdn!));
    const q = await createQuote(ctx, userId, { ...body, recipientMsisdn: body.recipientMsisdn!, recipientUserId: holder && holder.id !== userId ? holder.id : null });
    reply.code(201);
    return quoteView(q);
  });

  app.post('/transfers', { preHandler: authenticate, config: rl(10) }, async (req, reply) => {
    const body = parse(z.object({ quoteId: z.uuid(), sourceMsisdn: msisdnSchema, pin: pinSchema }), req.body);
    return runIdempotentTransfer(ctx, req, reply, {
      scope: 'transfer',
      requestHash: sha256Hex(canonicalJson({ quoteId: body.quoteId, sourceMsisdn: body.sourceMsisdn })),
      sourceMsisdn: body.sourceMsisdn,
      pin: body.pin,
      resolveQuote: lockQuote(body.quoteId),
    });
  });

  app.get('/transfers', { preHandler: authenticate }, async (req) => {
    const q = parse(z.object({ cursor: z.string().max(200).optional(), limit: z.coerce.number().int().min(1).max(50).default(20) }), req.query);
    return listTransfers(ctx, requireUser(req), q.cursor, q.limit);
  });

  app.get('/transfers/:id', { preHandler: authenticate }, async (req) => {
    const { id } = parse(z.object({ id: z.uuid() }), req.params);
    const userId = requireUser(req);
    return transferView(ctx, await getTransfer(ctx, userId, id), true, undefined, userId);
  });
}
