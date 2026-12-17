import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../../context.js';
import { REPORT_REASONS } from '../../db/schema.js';
import { msisdnSchema, parse } from '../../lib/validation.js';
import { makeAuthenticate, requireUser } from '../auth/routes.js';
import { checkRecipient, reportNumber, withdrawReport } from './service.js';

/** Anti-arnaque : vérification du destinataire avant l'envoi, et signalements. */
export async function trustRoutes(app: FastifyInstance, { ctx }: { ctx: AppContext }) {
  const authenticate = makeAuthenticate(ctx);
  const rl = (max: number) => ({ rateLimit: { max, timeWindow: '1 minute' } });
  const msisdnBody = z.object({ msisdn: msisdnSchema });

  // Limité : on ne doit pas pouvoir parcourir l'annuaire numéro par numéro.
  app.get('/recipients/check', { preHandler: authenticate, config: rl(20) }, async (req) => {
    const { msisdn } = parse(msisdnBody, req.query);
    return checkRecipient(ctx, requireUser(req), msisdn);
  });

  app.post('/reports', { preHandler: authenticate, config: rl(10) }, async (req, reply) => {
    const { msisdn, reason } = parse(msisdnBody.extend({ reason: z.enum(REPORT_REASONS) }), req.body);
    reply.code(201);
    return reportNumber(ctx, requireUser(req), msisdn, reason);
  });

  app.post('/reports/withdraw', { preHandler: authenticate, config: rl(10) }, async (req) => {
    const { msisdn } = parse(msisdnBody, req.body);
    return withdrawReport(ctx, requireUser(req), msisdn);
  });
}
