import { eq } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../../context.js';
import { transfers } from '../../db/schema.js';
import { notFound } from '../../lib/errors.js';
import { amountSchema, msisdnSchema, parse } from '../../lib/validation.js';
import { makeAuthenticate, requireUser } from '../auth/routes.js';
import {
  attemptToken,
  attemptView,
  cancelRequest,
  checkAttemptToken,
  CODE_RE,
  createRequest,
  findByCode,
  getOwnedRequest,
  listRequests,
  ownerViews,
  payRequest,
  publicView,
} from './service.js';

export async function requestRoutes(app: FastifyInstance, { ctx }: { ctx: AppContext }) {
  const authenticate = makeAuthenticate(ctx);
  const rl = (max: number) => ({ rateLimit: { max, timeWindow: '1 minute' } });

  /** Session facultative : un utilisateur connecté paie en son nom, sinon paiement invité. */
  const optionalUser = async (req: FastifyRequest): Promise<string | null> => {
    const h = req.headers.authorization;
    if (!h?.startsWith('Bearer ')) return null;
    try {
      return (await ctx.tokens.verifyAccess(h.slice(7).trim())).userId;
    } catch {
      return null;
    }
  };

  // ----- demandeur -----

  app.post('/requests', { preHandler: authenticate, config: rl(20) }, async (req, reply) => {
    const body = parse(z.object({ amount: amountSchema, note: z.string().max(200).nullish(), walletId: z.uuid() }), req.body);
    const r = await createRequest(ctx, requireUser(req), body);
    reply.code(201);
    return (await ownerViews(ctx, [r]))[0];
  });

  app.get('/requests', { preHandler: authenticate }, async (req) => ({ items: await listRequests(ctx, requireUser(req)) }));

  app.get('/requests/:id', { preHandler: authenticate }, async (req) => {
    const { id } = parse(z.object({ id: z.uuid() }), req.params);
    return (await ownerViews(ctx, [await getOwnedRequest(ctx, requireUser(req), id)]))[0];
  });

  app.post('/requests/:id/cancel', { preHandler: authenticate }, async (req) => {
    const { id } = parse(z.object({ id: z.uuid() }), req.params);
    return (await ownerViews(ctx, [await cancelRequest(ctx, requireUser(req), id)]))[0];
  });

  // ----- payeur (public, sans compte) -----

  const codeParam = z.object({ code: z.string().regex(CODE_RE) });

  app.get('/pay/:code', { config: rl(60) }, async (req) => {
    const { code } = parse(codeParam, req.params);
    return publicView(ctx, await findByCode(ctx, code));
  });

  app.post('/pay/:code', { config: rl(5) }, async (req, reply) => {
    const { code } = parse(codeParam, req.params);
    const body = parse(z.object({ msisdn: msisdnSchema, payerName: z.string().max(80).nullish() }), req.body);
    const userId = await optionalUser(req);
    const { transfer, created } = await payRequest(ctx, code, { msisdn: body.msisdn, payerName: body.payerName, userId });
    if (created) {
      try {
        await ctx.processor.startLeg(transfer.id, 'COLLECT');
      } catch (err) {
        req.log.error({ transferId: transfer.id, err: (err as Error).message }, 'collection start failed');
      }
    }
    const [fresh] = await ctx.db.select().from(transfers).where(eq(transfers.id, transfer.id));
    reply.code(created ? 201 : 200);
    return { attempt: attemptView(fresh ?? transfer), token: attemptToken(ctx, transfer.id) };
  });

  app.get('/pay/:code/attempts/:id', { config: rl(120) }, async (req) => {
    const { code, id } = parse(codeParam.extend({ id: z.uuid() }), req.params);
    const { token } = parse(z.object({ token: z.string().min(16).max(64) }), req.query);
    if (!checkAttemptToken(ctx, id, token)) throw notFound('ATTEMPT_NOT_FOUND', 'Paiement introuvable');
    const r = await findByCode(ctx, code);
    const [t] = await ctx.db.select().from(transfers).where(eq(transfers.id, id));
    if (!t || t.requestId !== r.id) throw notFound('ATTEMPT_NOT_FOUND', 'Paiement introuvable');
    return attemptView(t);
  });
}
