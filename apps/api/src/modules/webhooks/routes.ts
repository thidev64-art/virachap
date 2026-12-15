import { and, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../../context.js';
import { providerOperations, webhookEvents } from '../../db/schema.js';
import { AppError, badRequest, notFound, unauthorized } from '../../lib/errors.js';
import type { WebhookInput } from '../../providers/types.js';

export const WEBHOOK_TOLERANCE_MS = 5 * 60 * 1000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * POST /v1/webhooks/:provider
 * 1. raw-body signature check (constant time)  2. timestamp tolerance (when signed by the provider)
 * 3. replay protection (event id stored)        4. status re-fetched from the provider API, never trusted.
 */
export async function webhookRoutes(app: FastifyInstance, { ctx }: { ctx: AppContext }) {
  // Keep the exact bytes: signatures are computed over the raw body.
  app.removeAllContentTypeParsers();
  app.addContentTypeParser('*', { parseAs: 'buffer', bodyLimit: 256 * 1024 }, (_req, body, done) => done(null, body));

  app.post<{ Params: { provider: string } }>('/webhooks/:provider', async (req, reply) => {
    const provider = ctx.router.get(req.params.provider);
    if (!provider) throw notFound('UNKNOWN_PROVIDER', 'Unknown provider');
    const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    const input: WebhookInput = { rawBody, headers: req.headers, query: (req.query ?? {}) as Record<string, string | undefined> };

    if (!provider.verifyWebhook(input)) {
      req.log.warn({ provider: provider.name }, 'webhook signature rejected');
      throw unauthorized('INVALID_SIGNATURE', 'Invalid webhook signature');
    }
    let parsed;
    try {
      parsed = provider.parseWebhook(input);
    } catch {
      throw badRequest('INVALID_PAYLOAD', 'Invalid webhook payload');
    }
    if (parsed.timestamp !== undefined && (!Number.isFinite(parsed.timestamp) || Math.abs(Date.now() - parsed.timestamp) > WEBHOOK_TOLERANCE_MS)) {
      throw badRequest('STALE_WEBHOOK', 'Webhook timestamp outside tolerance');
    }

    const fresh = await ctx.db.insert(webhookEvents).values({ provider: provider.name, eventId: parsed.eventId }).onConflictDoNothing().returning();
    if (fresh.length === 0) return { received: true, duplicate: true };

    try {
      let leg: typeof providerOperations.$inferSelect | undefined;
      if (parsed.providerRef) {
        [leg] = await ctx.db
          .select()
          .from(providerOperations)
          .where(and(eq(providerOperations.provider, provider.name), eq(providerOperations.providerRef, parsed.providerRef)));
      }
      if (!leg && parsed.reference && UUID.test(parsed.reference)) {
        [leg] = await ctx.db
          .select()
          .from(providerOperations)
          .where(and(eq(providerOperations.provider, provider.name), eq(providerOperations.id, parsed.reference)));
      }
      if (!leg) throw notFound('OPERATION_NOT_FOUND', 'Unknown operation');
      if (parsed.providerRef && leg.providerRef && parsed.providerRef !== leg.providerRef) {
        throw badRequest('REFERENCE_MISMATCH', 'Webhook does not match the operation');
      }
      await ctx.processor.reconcileLeg(leg.id);
    } catch (err) {
      // Let the provider retry later: forget this event id.
      await ctx.db.delete(webhookEvents).where(and(eq(webhookEvents.provider, provider.name), eq(webhookEvents.eventId, parsed.eventId)));
      if (err instanceof AppError) throw err;
      req.log.error({ provider: provider.name, err: (err as Error).message }, 'webhook processing failed');
      throw new AppError(503, 'WEBHOOK_RETRY', 'Temporary failure, retry later');
    }
    reply.code(200);
    return { received: true };
  });
}
