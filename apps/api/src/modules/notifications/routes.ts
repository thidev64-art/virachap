import { and, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../../context.js';
import { notificationOutbox, pushSubscriptions } from '../../db/schema.js';
import { badRequest } from '../../lib/errors.js';
import { parse } from '../../lib/validation.js';
import { makeAuthenticate, requireUser } from '../auth/routes.js';
import { isAllowedEndpoint } from './sender.js';

const MAX_DEVICES = 10;
const b64url = z.string().regex(/^[A-Za-z0-9_-]+=*$/).min(16).max(200);

export async function notificationRoutes(app: FastifyInstance, { ctx }: { ctx: AppContext }) {
  const authenticate = makeAuthenticate(ctx);
  const rl = (max: number) => ({ rateLimit: { max, timeWindow: '1 minute' } });

  /** Clé publique VAPID (applicationServerKey du navigateur). */
  app.get('/push/key', async () => ({ publicKey: ctx.vapidPublicKey }));

  /** Enregistre (ou rattache à ce compte) l'abonnement push de cet appareil. Idempotent. */
  app.post('/push/subscriptions', { preHandler: authenticate, config: rl(20) }, async (req, reply) => {
    const userId = requireUser(req);
    const body = parse(
      z.object({
        endpoint: z.string().url().max(1000),
        keys: z.object({ p256dh: b64url, auth: b64url.min(8) }),
      }),
      req.body,
    );
    if (!isAllowedEndpoint(body.endpoint)) throw badRequest('PUSH_ENDPOINT_INVALID', 'Service de notification non reconnu');
    const ua = (req.headers['user-agent'] ?? '').slice(0, 200) || null;

    const devices = await ctx.db.select({ id: pushSubscriptions.id, endpoint: pushSubscriptions.endpoint }).from(pushSubscriptions).where(eq(pushSubscriptions.userId, userId));
    if (devices.length >= MAX_DEVICES && !devices.some((d) => d.endpoint === body.endpoint)) {
      // Trop d'appareils : on remplace le plus ancien plutôt que de refuser.
      await ctx.db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, devices[0]!.id));
    }
    await ctx.db
      .insert(pushSubscriptions)
      .values({ userId, endpoint: body.endpoint, p256dh: body.keys.p256dh, auth: body.keys.auth, userAgent: ua })
      .onConflictDoUpdate({
        target: pushSubscriptions.endpoint,
        // Même appareil, autre compte connecté : l'abonnement suit le compte actuel.
        set: { userId, p256dh: body.keys.p256dh, auth: body.keys.auth, userAgent: ua, failures: 0 },
      });
    reply.code(201);
    return { ok: true };
  });

  app.delete('/push/subscriptions', { preHandler: authenticate }, async (req) => {
    const userId = requireUser(req);
    const { endpoint } = parse(z.object({ endpoint: z.string().url().max(1000) }), req.body);
    await ctx.db.delete(pushSubscriptions).where(and(eq(pushSubscriptions.userId, userId), eq(pushSubscriptions.endpoint, endpoint)));
    return { ok: true };
  });

  /** Envoie tout de suite une notification de test sur tous mes appareils. */
  app.post('/push/test', { preHandler: authenticate, config: rl(5) }, async (req) => {
    const userId = requireUser(req);
    const devices = await ctx.db.$count(pushSubscriptions, eq(pushSubscriptions.userId, userId));
    if (devices === 0) throw badRequest('PUSH_NOT_SUBSCRIBED', 'Activez d’abord les notifications sur cet appareil');
    await ctx.db.insert(notificationOutbox).values({ userId, event: 'TEST', transferId: null });
    await ctx.notifier.flush();
    return { devices };
  });
}
