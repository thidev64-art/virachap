import { and, asc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { detectNetwork } from '../../config/networks.js';
import type { AppContext } from '../../context.js';
import { favorites, users } from '../../db/schema.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { msisdnSchema, parse } from '../../lib/validation.js';
import { makeAuthenticate, requireUser } from '../auth/routes.js';
import {
  MAX_AVATAR_BYTES,
  assertUsername,
  findByUsername,
  normalizeUsername,
  parseAvatar,
  profilesById,
  publicProfile,
  receivingNetworks,
  usernameProblem,
} from './service.js';

const MAX_FAVORITES = 50;

const displayNameSchema = z
  .string()
  .trim()
  .min(1, 'Nom vide')
  .max(40, '40 caractères maximum')
  .refine((v) => !/[<>]/.test(v), 'Caractères non autorisés');

// Le nom d'un utilisateur s'affiche avant chaque envoi vers son numéro : personne ne doit pouvoir
// se faire passer pour un opérateur, un service client ou pour ViraChap.
const OFFICIAL = /\b(moov|flooz|t ?money|mixx|yas|togocom|togocel|virachap|bpay|moneyfusion|moneroo|service ?clients?|customer|agents?|support|officiel|official|administrat\w*|securite|security|bceao|banque)\b/;
export const impersonates = (name: string) =>
  OFFICIAL.test(name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z]+/g, ' '));

const usernameQuery = z.object({ username: z.string().min(1).max(40) });

/** Profil public (pseudo, nom, photo) et contacts favoris. */
export async function profileRoutes(app: FastifyInstance, { ctx }: { ctx: AppContext }) {
  const authenticate = makeAuthenticate(ctx);
  const rl = (max: number) => ({ rateLimit: { max, timeWindow: '1 minute' } });

  // ---- Mon profil ----

  app.patch('/me', { preHandler: authenticate, config: rl(20) }, async (req) => {
    const userId = requireUser(req);
    const body = parse(
      z.object({ displayName: displayNameSchema.nullable().optional(), username: z.string().max(40).optional() }),
      req.body,
    );
    const patch: Partial<typeof users.$inferInsert> = { updatedAt: new Date() };
    if (body.displayName && impersonates(body.displayName)) throw badRequest('DISPLAY_NAME_RESERVED', 'Ce nom est réservé (opérateur, service client, agent…)');
    if (body.displayName !== undefined) patch.displayName = body.displayName;
    if (body.username !== undefined) {
      const u = normalizeUsername(body.username);
      assertUsername(u);
      const taken = await findByUsername(ctx.db, u);
      if (taken && taken.id !== userId) throw conflict('USERNAME_TAKEN', 'Ce pseudo est déjà pris');
      patch.username = u;
    }
    try {
      const [u] = await ctx.db.update(users).set(patch).where(eq(users.id, userId)).returning();
      if (!u) throw notFound('USER_NOT_FOUND', 'Utilisateur introuvable');
      return publicProfile(u);
    } catch (e) {
      // Course entre deux inscriptions sur le même pseudo : la contrainte unique tranche.
      if (/users_username_unique|duplicate key/i.test(String((e as Error).message) + String((e as { cause?: Error }).cause?.message))) {
        throw conflict('USERNAME_TAKEN', 'Ce pseudo est déjà pris');
      }
      throw e;
    }
  });

  app.put('/me/avatar', { preHandler: authenticate, config: rl(10), bodyLimit: Math.ceil(MAX_AVATAR_BYTES * 1.4) + 1024 }, async (req) => {
    const userId = requireUser(req);
    const { image } = parse(z.object({ image: z.string().max(Math.ceil(MAX_AVATAR_BYTES * 1.4) + 64) }), req.body);
    if (!parseAvatar(image)) throw badRequest('AVATAR_INVALID', 'Image invalide (JPEG, PNG ou WebP, 150 Ko maximum)');
    const [u] = await ctx.db.update(users).set({ avatar: image, avatarUpdatedAt: new Date(), updatedAt: new Date() }).where(eq(users.id, userId)).returning();
    return publicProfile(u!);
  });

  app.delete('/me/avatar', { preHandler: authenticate }, async (req) => {
    const userId = requireUser(req);
    const [u] = await ctx.db.update(users).set({ avatar: null, avatarUpdatedAt: new Date(), updatedAt: new Date() }).where(eq(users.id, userId)).returning();
    return publicProfile(u!);
  });

  /** Photo publique : l'URL contient un uuid et une version, elle peut être mise en cache longtemps. */
  app.get('/avatars/:id', async (req, reply) => {
    const { id } = parse(z.object({ id: z.uuid() }), req.params);
    const [u] = await ctx.db.select({ avatar: users.avatar }).from(users).where(eq(users.id, id));
    const img = u?.avatar ? parseAvatar(u.avatar) : null;
    if (!img) throw notFound('AVATAR_NOT_FOUND', 'Pas de photo');
    reply.header('content-type', img.mime);
    reply.header('cache-control', 'public, max-age=31536000, immutable');
    reply.header('cross-origin-resource-policy', 'cross-origin');
    return reply.send(img.bytes);
  });

  // ---- Pseudos ----

  app.get('/users/username-available', { preHandler: authenticate, config: rl(60) }, async (req) => {
    const userId = requireUser(req);
    const u = normalizeUsername(parse(usernameQuery, req.query).username);
    const problem = usernameProblem(u);
    if (problem) return { username: u, available: false, reason: problem };
    const taken = await findByUsername(ctx.db, u);
    return taken && taken.id !== userId ? { username: u, available: false, reason: 'Déjà pris' } : { username: u, available: true };
  });

  /** Trouver un destinataire par pseudo. Ne renvoie jamais ses numéros, seulement les réseaux où il reçoit. */
  app.get('/users/lookup', { preHandler: authenticate, config: rl(30) }, async (req) => {
    const userId = requireUser(req);
    const u = await findByUsername(ctx.db, parse(usernameQuery, req.query).username);
    if (!u || !u.username) throw notFound('USER_NOT_FOUND', 'Aucun utilisateur avec ce pseudo');
    return { ...publicProfile(u), isMe: u.id === userId, networks: await receivingNetworks(ctx.db, u.id) };
  });

  // ---- Favoris ----

  async function favoriteViews(userId: string) {
    const rows = await ctx.db.select().from(favorites).where(eq(favorites.userId, userId)).orderBy(asc(favorites.createdAt));
    const profiles = await profilesById(ctx.db, rows.flatMap((f) => (f.contactUserId ? [f.contactUserId] : [])));
    const nets = new Map<string, string[]>();
    for (const f of rows) if (f.contactUserId && !nets.has(f.contactUserId)) nets.set(f.contactUserId, await receivingNetworks(ctx.db, f.contactUserId));
    return rows.map((f) => ({
      id: f.id,
      name: f.name,
      msisdn: f.msisdn,
      network: f.network,
      user: f.contactUserId ? { ...profiles.get(f.contactUserId)!, networks: nets.get(f.contactUserId) ?? [] } : null,
      createdAt: f.createdAt.toISOString(),
    }));
  }

  app.get('/favorites', { preHandler: authenticate }, async (req) => ({ favorites: await favoriteViews(requireUser(req)) }));

  app.post('/favorites', { preHandler: authenticate, config: rl(30) }, async (req, reply) => {
    const userId = requireUser(req);
    const body = parse(
      z
        .object({ name: displayNameSchema.optional(), msisdn: msisdnSchema.optional(), username: z.string().max(40).optional() })
        .refine((b) => !!b.msisdn !== !!b.username, 'Indiquez un numéro ou un pseudo'),
      req.body,
    );
    const count = await ctx.db.$count(favorites, eq(favorites.userId, userId));
    if (count >= MAX_FAVORITES) throw badRequest('TOO_MANY_FAVORITES', `Maximum ${MAX_FAVORITES} favoris`);

    let values: typeof favorites.$inferInsert;
    if (body.username) {
      const u = await findByUsername(ctx.db, body.username);
      if (!u || !u.username) throw notFound('USER_NOT_FOUND', 'Aucun utilisateur avec ce pseudo');
      if (u.id === userId) throw badRequest('SELF_FAVORITE', 'Vous ne pouvez pas vous ajouter vous-même');
      values = { userId, contactUserId: u.id, name: body.name ?? u.displayName ?? `@${u.username}` };
    } else {
      const network = detectNetwork(body.msisdn!);
      if (!network) throw badRequest('UNKNOWN_NETWORK', 'Préfixe non reconnu : ni T-Money ni Flooz');
      values = { userId, msisdn: body.msisdn!, network, name: body.name ?? body.msisdn! };
    }
    const [f] = await ctx.db.insert(favorites).values(values).onConflictDoNothing().returning();
    if (!f) throw conflict('FAVORITE_EXISTS', 'Déjà dans vos favoris');
    reply.code(201);
    return (await favoriteViews(userId)).find((v) => v.id === f.id);
  });

  app.patch('/favorites/:id', { preHandler: authenticate }, async (req) => {
    const userId = requireUser(req);
    const { id } = parse(z.object({ id: z.uuid() }), req.params);
    const { name } = parse(z.object({ name: displayNameSchema }), req.body);
    const up = await ctx.db.update(favorites).set({ name }).where(and(eq(favorites.id, id), eq(favorites.userId, userId))).returning({ id: favorites.id });
    if (up.length === 0) throw notFound('FAVORITE_NOT_FOUND', 'Favori introuvable');
    return (await favoriteViews(userId)).find((v) => v.id === id);
  });

  app.delete('/favorites/:id', { preHandler: authenticate }, async (req) => {
    const userId = requireUser(req);
    const { id } = parse(z.object({ id: z.uuid() }), req.params);
    const del = await ctx.db.delete(favorites).where(and(eq(favorites.id, id), eq(favorites.userId, userId))).returning({ id: favorites.id });
    if (del.length === 0) throw notFound('FAVORITE_NOT_FOUND', 'Favori introuvable');
    return { ok: true };
  });
}
