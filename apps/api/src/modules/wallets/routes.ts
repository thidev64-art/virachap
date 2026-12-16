import { and, asc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { detectNetwork, NETWORK_INFO, NETWORKS } from '../../config/networks.js';
import type { AppContext } from '../../context.js';
import { users, wallets } from '../../db/schema.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { msisdnSchema, networkSchema, parse } from '../../lib/validation.js';
import { makeAuthenticate, requireUser } from '../auth/routes.js';
import { avatarUrl } from '../profiles/service.js';
import { recentContacts } from '../transfers/service.js';

const MAX_WALLETS = 10;

const walletView = (w: typeof wallets.$inferSelect) => ({ id: w.id, network: w.network, msisdn: w.msisdn, label: w.label });

export async function walletRoutes(app: FastifyInstance, { ctx }: { ctx: AppContext }) {
  const authenticate = makeAuthenticate(ctx);

  /** Public: network list and prefixes (lets the client pre-detect the network). */
  app.get('/networks', async () => ({
    networks: NETWORKS.map((n) => ({ id: n, label: NETWORK_INFO[n].label, prefixes: NETWORK_INFO[n].prefixes })),
  }));

  app.get('/me', { preHandler: authenticate }, async (req) => {
    const userId = requireUser(req);
    const [u] = await ctx.db.select().from(users).where(eq(users.id, userId));
    if (!u) throw notFound('USER_NOT_FOUND', 'Utilisateur introuvable');
    const ws = await ctx.db.select().from(wallets).where(eq(wallets.userId, userId)).orderBy(asc(wallets.createdAt));
    return {
      id: u.id,
      phone: u.phone,
      hasPin: !!u.pinHash,
      username: u.username,
      displayName: u.displayName,
      avatarUrl: avatarUrl(u),
      createdAt: u.createdAt.toISOString(),
      wallets: ws.map(walletView),
    };
  });

  app.post('/wallets', { preHandler: authenticate }, async (req, reply) => {
    const userId = requireUser(req);
    const body = parse(
      z.object({ network: networkSchema, msisdn: msisdnSchema, label: z.string().trim().min(1).max(40).optional() }),
      req.body,
    );
    if (detectNetwork(body.msisdn) !== body.network) throw badRequest('NETWORK_MISMATCH', 'Ce numéro n’appartient pas au réseau choisi');
    const existing = await ctx.db.select({ id: wallets.id }).from(wallets).where(eq(wallets.userId, userId));
    if (existing.length >= MAX_WALLETS) throw badRequest('TOO_MANY_WALLETS', `Maximum ${MAX_WALLETS} numéros`);
    // TODO: prove ownership of the number (OTP to that number) before allowing it as a payout source.
    // Today every debit still requires the holder to confirm on their own phone (provider checkout / USSD).
    const [w] = await ctx.db
      .insert(wallets)
      .values({ userId, network: body.network, msisdn: body.msisdn, label: body.label ?? NETWORK_INFO[body.network].label })
      .onConflictDoNothing()
      .returning();
    if (!w) throw conflict('WALLET_EXISTS', 'Numéro déjà lié');
    reply.code(201);
    return walletView(w);
  });

  app.delete('/wallets/:id', { preHandler: authenticate }, async (req) => {
    const userId = requireUser(req);
    const { id } = parse(z.object({ id: z.uuid() }), req.params);
    const del = await ctx.db.delete(wallets).where(and(eq(wallets.id, id), eq(wallets.userId, userId))).returning({ id: wallets.id });
    if (del.length === 0) throw notFound('WALLET_NOT_FOUND', 'Numéro introuvable');
    return { ok: true };
  });

  app.get('/contacts/recent', { preHandler: authenticate }, async (req) => ({ contacts: await recentContacts(ctx, requireUser(req)) }));
}
