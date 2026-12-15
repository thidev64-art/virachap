import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../../context.js';

export async function healthRoutes(app: FastifyInstance, { ctx }: { ctx: AppContext }) {
  app.get('/health', { config: { rateLimit: false } }, async (_req, reply) => {
    let db: 'up' | 'down' = 'up';
    try {
      await ctx.database.ping();
    } catch {
      db = 'down';
    }
    const providers = ctx.router.health();
    const status = db === 'up' ? (providers.some((p) => p.state !== 'open') ? 'ok' : 'degraded') : 'down';
    reply.code(db === 'up' ? 200 : 503);
    return { status, db: { status: db, kind: ctx.database.kind }, providers, time: new Date().toISOString() };
  });
}
