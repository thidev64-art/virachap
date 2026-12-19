/**
 * Centre de contrôle : routes /v1/admin/* (garde admin, journal d'audit dans la même transaction que chaque
 * modification) et routes publiques (état des services, tarifs, annonces).
 */
import { and, count, desc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { PROVIDER_COSTS } from '../../config/fees.js';
import type { AppContext } from '../../context.js';
import { adminAlerts, ALERT_SEVERITIES, ANNOUNCEMENT_TYPES, announcements, PROMO_SCOPES, promoCodes } from '../../db/schema.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { parse } from '../../lib/validation.js';
import { requireUser } from '../auth/routes.js';
import { audit, makeRequireAdmin } from '../admin/common.js';
import { activeAnnouncements, announcementView, listAnnouncements, listPromos, promoBelowCost, promoInUse, promoView } from './growth.js';
import { scanLedger } from './ledgerScan.js';
import { normalizePromoCode, PROMO_CODE_RE } from './promos.js';
import {
  belowCost,
  controlsSchema,
  DEFAULT_FEES,
  DEFAULT_LIMITS,
  feesSchema,
  limitsSchema,
  limitsShape,
  mergeValidated,
  publicPricing,
  saveSetting,
} from './settings.js';
import { publicStatus } from './switches.js';
import { refundToBalance, syncTransaction, transactionDetail } from './support.js';

const idParam = z.object({ id: z.uuid() });
const isoDate = z.iso.datetime({ offset: true });
const nullableDate = z.union([z.null(), isoDate]);
const toDate = (v: string | null | undefined) => (v === undefined ? undefined : v === null ? null : new Date(v));

const switchPatch = z.object({ enabled: z.boolean().optional(), message: z.string().trim().max(280).optional() }).strict();
const controlsPatch = z
  .object({
    maintenance: switchPatch.optional(),
    tmoney: switchPatch.optional(),
    flooz: switchPatch.optional(),
    bridge: switchPatch.optional(),
    recharge: switchPatch.optional(),
    internal: switchPatch.optional(),
    withdrawal: switchPatch.optional(),
    wallet: switchPatch.optional(),
    merchantQr: switchPatch.optional(),
  })
  .strict();

const feePatch = z.object({ bps: z.number().optional(), fixedFee: z.number().optional(), minFee: z.number().optional() }).strict();
const settingsPatch = z
  .object({
    fees: z.object({ bridge: feePatch.optional(), recharge: feePatch.optional(), internal: feePatch.optional(), withdrawal: feePatch.optional(), merchantQr: feePatch.optional() }).strict().optional(),
    limits: z.object(limitsShape).partial().strict().optional(),
    confirmBelowCost: z.boolean().optional(),
  })
  .strict();

const announcementBody = z.object({
  title: z.string().trim().min(1).max(80),
  message: z.string().trim().min(1).max(500),
  type: z.enum(ANNOUNCEMENT_TYPES).default('INFO'),
  isActive: z.boolean().default(true),
  startsAt: nullableDate.optional(),
  endsAt: nullableDate.optional(),
});

const promoBody = z.object({
  code: z
    .string()
    .transform(normalizePromoCode)
    .refine((c) => PROMO_CODE_RE.test(c), 'Code : 3 à 32 caractères (lettres, chiffres, - ou _)'),
  discountPercent: z.number().int().min(1).max(100),
  appliesTo: z.enum(PROMO_SCOPES).default('ALL'),
  maxUses: z.union([z.null(), z.number().int().min(1).max(10_000_000)]).optional(),
  expiresAt: nullableDate.optional(),
  isActive: z.boolean().default(true),
  confirmBelowCost: z.boolean().optional(),
});

function checkWindow(startsAt: Date | null | undefined, endsAt: Date | null | undefined) {
  if (startsAt && endsAt && endsAt.getTime() <= startsAt.getTime()) throw badRequest('INVALID_WINDOW', 'La fin doit être après le début');
}

/** Différences entre deux objets à plat (journal d'audit lisible). */
function diff(before: unknown, after: unknown, prefix = ''): Record<string, { from: unknown; to: unknown }> {
  const out: Record<string, { from: unknown; to: unknown }> = {};
  if (before && after && typeof before === 'object' && typeof after === 'object') {
    for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) {
      Object.assign(out, diff((before as Record<string, unknown>)[k], (after as Record<string, unknown>)[k], prefix ? `${prefix}.${k}` : k));
    }
    return out;
  }
  if (before !== after) out[prefix] = { from: before, to: after };
  return out;
}

export async function controlAdminRoutes(app: FastifyInstance, { ctx }: { ctx: AppContext }) {
  app.addHook('preHandler', makeRequireAdmin(ctx));

  // ---- Module 1 : interrupteurs & maintenance ----

  app.get('/controls', async () => {
    const s = await ctx.settings.get();
    // État des agrégateurs (disjoncteur, échecs consécutifs) : pastille « API & MoneyFusion » de /admin.
    const providers = ctx.router.health().map((p) => ({ ...p, failureStreak: ctx.router.failureStreak(p.name) }));
    return { controls: s.controls, updatedAt: s.updatedAt.controls, status: publicStatus(s), providers };
  });

  app.patch('/controls', async (req) => {
    const adminId = requireUser(req);
    const patch = parse(controlsPatch, req.body);
    if (Object.keys(patch).length === 0) throw badRequest('EMPTY_UPDATE', 'Rien à modifier');
    ctx.settings.invalidate();
    const current = await ctx.settings.get();
    const next = mergeValidated(controlsSchema, current.controls, patch, 'Interrupteurs');
    const changes = diff(current.controls, next);
    // Portefeuille jamais réglé et absent du PATCH : il continue de suivre ENABLE_INTERNAL_BALANCE.
    const { wallet: _wallet, ...withoutWallet } = next;
    const stored = current.walletSwitchSet || patch.wallet ? next : withoutWallet;
    await ctx.db.transaction(async (tx) => {
      await saveSetting(tx, 'controls', stored, adminId);
      await audit(tx, adminId, 'CONTROLS_UPDATE', { changes });
    });
    ctx.settings.invalidate();
    const s = await ctx.settings.get();
    return { controls: s.controls, updatedAt: s.updatedAt.controls, status: publicStatus(s), changes };
  });

  // ---- Module 2 : tarifs & plafonds ----

  const settingsView = async () => {
    const s = await ctx.settings.get();
    return {
      fees: s.fees,
      limits: s.limits,
      defaults: { fees: DEFAULT_FEES, limits: DEFAULT_LIMITS },
      providerCosts: PROVIDER_COSTS,
      belowCost: belowCost(s.fees, s.limits),
      updatedAt: { fees: s.updatedAt.fees, limits: s.updatedAt.limits },
    };
  };

  app.get('/settings', settingsView);

  app.patch('/settings', async (req) => {
    const adminId = requireUser(req);
    const b = parse(settingsPatch, req.body);
    if (!b.fees && !b.limits) throw badRequest('EMPTY_UPDATE', 'Rien à modifier');
    ctx.settings.invalidate();
    const current = await ctx.settings.get();
    const fees = b.fees ? mergeValidated(feesSchema, current.fees, b.fees, 'Tarifs') : current.fees;
    const limits = b.limits ? mergeValidated(limitsSchema, current.limits, b.limits, 'Plafonds') : current.limits;
    // Sous le coût MoneyFusion : confirmation explicite, seulement pour ce qui ne l'était pas déjà.
    const already = new Set(belowCost(current.fees, current.limits).map((x) => x.op));
    const fresh = belowCost(fees, limits).filter((x) => !already.has(x.op));
    if (fresh.length && !b.confirmBelowCost) {
      throw conflict('BELOW_PROVIDER_COST', 'Ces frais ne couvrent pas le coût MoneyFusion : confirmez pour appliquer quand même', { belowCost: fresh });
    }
    const changes = { ...diff({ fees: current.fees }, { fees }), ...diff({ limits: current.limits }, { limits }) };
    await ctx.db.transaction(async (tx) => {
      if (b.fees) await saveSetting(tx, 'fees', fees, adminId);
      if (b.limits) await saveSetting(tx, 'limits', limits, adminId);
      await audit(tx, adminId, 'SETTINGS_UPDATE', { changes, ...(fresh.length ? { confirmedBelowCost: fresh } : {}) });
    });
    ctx.settings.invalidate();
    return { ...(await settingsView()), changes };
  });

  // ---- Module 3 : support ----

  app.get('/transactions/:id', async (req) => transactionDetail(ctx, parse(idParam, req.params).id));

  app.post('/transactions/:id/sync', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req) => {
    const adminId = requireUser(req);
    const { id } = parse(idParam, req.params);
    const sync = await syncTransaction(ctx, id);
    await ctx.db.transaction(async (tx) => audit(tx, adminId, 'TRANSACTION_SYNC', { transferId: id, checked: sync.checked, legs: sync.legs }));
    return { sync, transaction: await transactionDetail(ctx, id) };
  });

  app.post('/transactions/:id/refund-to-balance', async (req) => {
    const adminId = requireUser(req);
    const { id } = parse(idParam, req.params);
    const { note } = parse(z.object({ note: z.string().trim().min(3, 'Note obligatoire (3 caractères minimum)').max(500) }), req.body ?? {});
    const r = await refundToBalance(ctx, adminId, id, note);
    return { refund: r, transaction: await transactionDetail(ctx, id) };
  });

  // ---- Module 4 : radar ----

  app.get('/alerts', async (req) => {
    const q = parse(
      z.object({
        status: z.enum(['open', 'resolved', 'all']).default('open'),
        severity: z.enum(ALERT_SEVERITIES).optional(),
        page: z.coerce.number().int().min(1).default(1),
        limit: z.coerce.number().int().min(1).max(100).default(30),
      }),
      req.query,
    );
    const where = and(
      q.status === 'all' ? undefined : eq(adminAlerts.isResolved, q.status === 'resolved'),
      q.severity ? eq(adminAlerts.severity, q.severity) : undefined,
    );
    const [items, [total], counts] = await Promise.all([
      ctx.db.select().from(adminAlerts).where(where).orderBy(desc(adminAlerts.createdAt)).limit(q.limit).offset((q.page - 1) * q.limit),
      ctx.db.select({ n: count() }).from(adminAlerts).where(where),
      ctx.db
        .select({ severity: adminAlerts.severity, n: count() })
        .from(adminAlerts)
        .where(eq(adminAlerts.isResolved, false))
        .groupBy(adminAlerts.severity),
    ]);
    const open = Object.fromEntries(ALERT_SEVERITIES.map((s) => [s, counts.find((c) => c.severity === s)?.n ?? 0])) as Record<(typeof ALERT_SEVERITIES)[number], number>;
    return {
      items: items.map((a) => ({ ...a, createdAt: a.createdAt.toISOString(), resolvedAt: a.resolvedAt?.toISOString() ?? null })),
      total: total?.n ?? 0,
      page: q.page,
      limit: q.limit,
      open: { ...open, total: open.INFO + open.WARNING + open.CRITICAL },
    };
  });

  app.patch('/alerts/:id/resolve', async (req) => {
    const adminId = requireUser(req);
    const { id } = parse(idParam, req.params);
    const { note } = parse(z.object({ note: z.string().trim().max(500).optional() }), req.body ?? {});
    const row = await ctx.db.transaction(async (tx) => {
      const [a] = await tx.select().from(adminAlerts).where(eq(adminAlerts.id, id)).for('update');
      if (!a) throw notFound('ALERT_NOT_FOUND', 'Alerte introuvable');
      if (a.isResolved) return a; // déjà résolue : réponse identique, rien de réécrit
      const [u] = await tx.update(adminAlerts).set({ isResolved: true, resolvedBy: adminId, resolvedAt: new Date() }).where(eq(adminAlerts.id, id)).returning();
      await audit(tx, adminId, 'ALERT_RESOLVE', { alertId: id, type: a.type, severity: a.severity, ...(note ? { note } : {}) });
      return u!;
    });
    return { ...row, createdAt: row.createdAt.toISOString(), resolvedAt: row.resolvedAt?.toISOString() ?? null };
  });

  /** Contrôle immédiat de la partie double (sinon automatique toutes les 5 min). */
  app.post('/alerts/scan', async () => scanLedger(ctx.db, ctx.alerts));

  // ---- Module 5 : annonces ----

  app.get('/announcements', async () => ({ items: await listAnnouncements(ctx) }));

  app.post('/announcements', async (req, reply) => {
    const adminId = requireUser(req);
    const b = parse(announcementBody, req.body);
    const startsAt = toDate(b.startsAt) ?? null;
    const endsAt = toDate(b.endsAt) ?? null;
    checkWindow(startsAt, endsAt);
    const row = await ctx.db.transaction(async (tx) => {
      const [a] = await tx.insert(announcements).values({ title: b.title, message: b.message, type: b.type, isActive: b.isActive, startsAt, endsAt, createdBy: adminId }).returning();
      await audit(tx, adminId, 'ANNOUNCEMENT_CREATE', { id: a!.id, title: a!.title, type: a!.type });
      return a!;
    });
    reply.code(201);
    return announcementView(row);
  });

  app.patch('/announcements/:id', async (req) => {
    const adminId = requireUser(req);
    const { id } = parse(idParam, req.params);
    const b = parse(announcementBody.partial().strict(), req.body);
    if (Object.keys(b).length === 0) throw badRequest('EMPTY_UPDATE', 'Rien à modifier');
    const row = await ctx.db.transaction(async (tx) => {
      const [cur] = await tx.select().from(announcements).where(eq(announcements.id, id)).for('update');
      if (!cur) throw notFound('ANNOUNCEMENT_NOT_FOUND', 'Annonce introuvable');
      const startsAt = b.startsAt === undefined ? cur.startsAt : toDate(b.startsAt)!;
      const endsAt = b.endsAt === undefined ? cur.endsAt : toDate(b.endsAt)!;
      checkWindow(startsAt, endsAt);
      const { startsAt: _s, endsAt: _e, ...rest } = b;
      const [a] = await tx.update(announcements).set({ ...rest, startsAt, endsAt, updatedAt: new Date() }).where(eq(announcements.id, id)).returning();
      await audit(tx, adminId, 'ANNOUNCEMENT_UPDATE', { id, changes: diff(announcementView(cur), announcementView(a!)) });
      return a!;
    });
    return announcementView(row);
  });

  app.delete('/announcements/:id', async (req, reply) => {
    const adminId = requireUser(req);
    const { id } = parse(idParam, req.params);
    await ctx.db.transaction(async (tx) => {
      const [a] = await tx.delete(announcements).where(eq(announcements.id, id)).returning();
      if (!a) throw notFound('ANNOUNCEMENT_NOT_FOUND', 'Annonce introuvable');
      await audit(tx, adminId, 'ANNOUNCEMENT_DELETE', { id, title: a.title });
    });
    reply.code(204);
  });

  // ---- Module 5 : codes promo ----

  app.get('/promos', async () => ({ items: await listPromos(ctx) }));

  app.post('/promos', async (req, reply) => {
    const adminId = requireUser(req);
    const b = parse(promoBody, req.body);
    const s = await ctx.settings.get();
    const warn = promoBelowCost(s, b.appliesTo, b.discountPercent);
    if (warn.length && !b.confirmBelowCost) {
      throw conflict('BELOW_PROVIDER_COST', 'Avec cette réduction, les frais ne couvrent plus le coût MoneyFusion : confirmez pour créer le code quand même', { belowCost: warn });
    }
    const row = await ctx.db.transaction(async (tx) => {
      const [p] = await tx
        .insert(promoCodes)
        .values({
          code: b.code,
          discountPercent: b.discountPercent,
          appliesTo: b.appliesTo,
          maxUses: b.maxUses ?? null,
          expiresAt: toDate(b.expiresAt) ?? null,
          isActive: b.isActive,
          createdBy: adminId,
        })
        .onConflictDoNothing()
        .returning();
      if (!p) throw conflict('PROMO_CODE_TAKEN', 'Ce code existe déjà');
      await audit(tx, adminId, 'PROMO_CREATE', { id: p.id, code: p.code, discountPercent: p.discountPercent, appliesTo: p.appliesTo, ...(warn.length ? { confirmedBelowCost: warn } : {}) });
      return p;
    });
    reply.code(201);
    return promoView(row, s);
  });

  app.patch('/promos/:id', async (req) => {
    const adminId = requireUser(req);
    const { id } = parse(idParam, req.params);
    const b = parse(promoBody.omit({ code: true }).partial().strict(), req.body);
    const { confirmBelowCost, ...fields } = b;
    if (Object.keys(fields).length === 0) throw badRequest('EMPTY_UPDATE', 'Rien à modifier');
    const s = await ctx.settings.get();
    const row = await ctx.db.transaction(async (tx) => {
      const [cur] = await tx.select().from(promoCodes).where(eq(promoCodes.id, id)).for('update');
      if (!cur) throw notFound('PROMO_NOT_FOUND', 'Code promo introuvable');
      const percent = fields.discountPercent ?? cur.discountPercent;
      const scope = fields.appliesTo ?? cur.appliesTo;
      const warn = promoBelowCost(s, scope, percent);
      const riskier = percent > cur.discountPercent || scope !== cur.appliesTo;
      if (warn.length && riskier && !confirmBelowCost) {
        throw conflict('BELOW_PROVIDER_COST', 'Avec cette réduction, les frais ne couvrent plus le coût MoneyFusion : confirmez pour appliquer quand même', { belowCost: warn });
      }
      if (fields.maxUses !== undefined && fields.maxUses !== null && fields.maxUses < cur.usedCount) {
        throw badRequest('MAX_USES_TOO_LOW', `Déjà ${cur.usedCount} utilisation(s) : le maximum ne peut pas être inférieur`);
      }
      const { expiresAt, ...rest } = fields;
      const [p] = await tx
        .update(promoCodes)
        .set({ ...rest, ...(expiresAt !== undefined ? { expiresAt: toDate(expiresAt) } : {}), updatedAt: new Date() })
        .where(eq(promoCodes.id, id))
        .returning();
      await audit(tx, adminId, 'PROMO_UPDATE', { id, code: cur.code, changes: diff(promoView(cur, s), promoView(p!, s)) });
      return p!;
    });
    return promoView(row, s);
  });

  app.delete('/promos/:id', async (req) => {
    const adminId = requireUser(req);
    const { id } = parse(idParam, req.params);
    return ctx.db.transaction(async (tx) => {
      const [cur] = await tx.select().from(promoCodes).where(eq(promoCodes.id, id)).for('update');
      if (!cur) throw notFound('PROMO_NOT_FOUND', 'Code promo introuvable');
      if (await promoInUse(tx, id)) {
        // Historique conservé (opérations, comptabilité) : le code est seulement désactivé.
        await tx.update(promoCodes).set({ isActive: false, updatedAt: new Date() }).where(eq(promoCodes.id, id));
        await audit(tx, adminId, 'PROMO_DELETE', { id, code: cur.code, deactivatedOnly: true });
        return { deleted: false, deactivated: true };
      }
      await tx.delete(promoCodes).where(eq(promoCodes.id, id));
      await audit(tx, adminId, 'PROMO_DELETE', { id, code: cur.code });
      return { deleted: true, deactivated: false };
    });
  });
}

/** Routes publiques (sans connexion) : l'appli affiche maintenance, tarifs et annonces. */
export async function controlPublicRoutes(app: FastifyInstance, { ctx }: { ctx: AppContext }) {
  app.get('/status', async () => publicStatus(await ctx.settings.get()));
  app.get('/pricing', async () => publicPricing(await ctx.settings.get()));
  app.get('/announcements/active', async () => ({ items: await activeAnnouncements(ctx.db) }));
}

