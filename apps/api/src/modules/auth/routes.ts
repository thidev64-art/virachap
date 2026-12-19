import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../../context.js';
import { unauthorized } from '../../lib/errors.js';
import { msisdnSchema, parse, pinSchema } from '../../lib/validation.js';
import { requestOtp, setPin, verifyOtp } from './service.js';
import { ACCESS_TTL_SECONDS, REFRESH_COOKIE, REFRESH_TTL_MS } from './tokens.js';

declare module 'fastify' {
  interface FastifyRequest {
    userId?: string;
  }
}

export function makeAuthenticate(ctx: AppContext) {
  return async (req: FastifyRequest) => {
    const h = req.headers.authorization;
    if (!h || !h.startsWith('Bearer ')) throw unauthorized();
    const { userId } = await ctx.tokens.verifyAccess(h.slice(7).trim());
    req.userId = userId;
  };
}

export function requireUser(req: FastifyRequest): string {
  if (!req.userId) throw unauthorized();
  return req.userId;
}

export async function authRoutes(app: FastifyInstance, { ctx }: { ctx: AppContext }) {
  const authenticate = makeAuthenticate(ctx);
  // Route-level limits (ignored when the rate-limit plugin is disabled).
  const rl = (max: number, timeWindow: string) => ({ rateLimit: { max, timeWindow } });

  const setRefreshCookie = (reply: FastifyReply, token: string) =>
    reply.setCookie(REFRESH_COOKIE, token, {
      httpOnly: true,
      secure: ctx.env.COOKIE_SECURE,
      sameSite: 'strict',
      path: '/v1/auth',
      maxAge: Math.floor(REFRESH_TTL_MS / 1000),
    });

  app.post('/auth/otp/request', { config: rl(5, '1 minute') }, async (req) => {
    const body = parse(z.object({ phone: msisdnSchema }), req.body);
    return requestOtp(ctx, body.phone, req.ip);
  });

  app.post('/auth/otp/verify', { config: rl(10, '1 minute') }, async (req, reply) => {
    const body = parse(z.object({ phone: msisdnSchema, code: z.string().regex(/^\d{6}$/, 'Code à 6 chiffres') }), req.body);
    const { user } = await verifyOtp(ctx, body.phone, body.code);
    const accessToken = await ctx.tokens.signAccess(user.id);
    setRefreshCookie(reply, await ctx.tokens.issueRefresh(user.id));
    return { accessToken, expiresIn: ACCESS_TTL_SECONDS, user, needsPin: !user.hasPin };
  });

  app.post('/auth/refresh', { config: rl(30, '1 minute') }, async (req, reply) => {
    const token = req.cookies[REFRESH_COOKIE];
    if (!token) throw unauthorized('NO_REFRESH', 'Session expirée, reconnectez-vous');
    try {
      const r = await ctx.tokens.rotate(token);
      setRefreshCookie(reply, r.refreshToken);
      return { accessToken: r.accessToken, expiresIn: ACCESS_TTL_SECONDS };
    } catch (err) {
      reply.clearCookie(REFRESH_COOKIE, { path: '/v1/auth' });
      throw err;
    }
  });

  app.post('/auth/logout', async (req, reply) => {
    const token = req.cookies[REFRESH_COOKIE];
    if (token) await ctx.tokens.revokeFamilyOf(token);
    reply.clearCookie(REFRESH_COOKIE, { path: '/v1/auth' });
    return { ok: true };
  });

  app.post('/auth/pin', { preHandler: authenticate, config: rl(10, '1 minute') }, async (req) => {
    const body = parse(z.object({ pin: pinSchema, currentPin: pinSchema.optional() }), req.body);
    await setPin(ctx, requireUser(req), body.pin, body.currentPin);
    return { ok: true };
  });
}
