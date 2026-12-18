/** Annonces (bandeau de l'accueil) et codes promo : gestion depuis /admin. */
import { and, desc, eq, gt, isNull, lte, or, sql } from 'drizzle-orm';
import type { AppContext } from '../../context.js';
import type { Executor } from '../../db/index.js';
import { announcements, promoCodes, promoRedemptions, quotes } from '../../db/schema.js';
import { type FeeOp, belowCost, type PlatformSettings } from './settings.js';

export type AnnouncementRow = typeof announcements.$inferSelect;
export type PromoRow = typeof promoCodes.$inferSelect;

export const announcementView = (a: AnnouncementRow) => ({
  id: a.id,
  title: a.title,
  message: a.message,
  type: a.type,
  isActive: a.isActive,
  startsAt: a.startsAt?.toISOString() ?? null,
  endsAt: a.endsAt?.toISOString() ?? null,
  createdAt: a.createdAt.toISOString(),
  updatedAt: a.updatedAt.toISOString(),
});

/** Annonces visibles maintenant (actives, dans leur fenêtre de diffusion). */
export async function activeAnnouncements(db: Executor, now = new Date()) {
  const rows = await db
    .select()
    .from(announcements)
    .where(
      and(
        eq(announcements.isActive, true),
        or(isNull(announcements.startsAt), lte(announcements.startsAt, now)),
        or(isNull(announcements.endsAt), gt(announcements.endsAt, now)),
      ),
    )
    .orderBy(desc(announcements.createdAt))
    .limit(5);
  return rows.map((a) => ({ id: a.id, title: a.title, message: a.message, type: a.type, startsAt: a.startsAt?.toISOString() ?? null, endsAt: a.endsAt?.toISOString() ?? null }));
}

export async function listAnnouncements(ctx: AppContext) {
  const rows = await ctx.db.select().from(announcements).orderBy(desc(announcements.createdAt)).limit(200);
  const now = Date.now();
  return rows.map((a) => ({
    ...announcementView(a),
    live: a.isActive && (!a.startsAt || a.startsAt.getTime() <= now) && (!a.endsAt || a.endsAt.getTime() > now),
  }));
}

// ---------- Codes promo ----------

/** Opérations où le code ferait passer les frais sous le coût MoneyFusion (et qui ne l'étaient pas déjà). */
export function promoBelowCost(s: PlatformSettings, appliesTo: PromoRow['appliesTo'], discountPercent: number) {
  if (appliesTo === 'INTERNAL_TRANSFER') return [];
  const ops: FeeOp[] = ['bridge', 'recharge', 'withdrawal'];
  const already = new Set(belowCost(s.fees, s.limits, ops).map((b) => b.op));
  return belowCost(s.fees, s.limits, ops, discountPercent).filter((b) => !already.has(b.op));
}

export function promoView(p: PromoRow, s: PlatformSettings) {
  const expired = !!p.expiresAt && p.expiresAt.getTime() <= Date.now();
  const exhausted = p.maxUses !== null && p.usedCount >= p.maxUses;
  return {
    id: p.id,
    code: p.code,
    discountPercent: p.discountPercent,
    appliesTo: p.appliesTo,
    maxUses: p.maxUses,
    usedCount: p.usedCount,
    remaining: p.maxUses === null ? null : Math.max(0, p.maxUses - p.usedCount),
    expiresAt: p.expiresAt?.toISOString() ?? null,
    isActive: p.isActive,
    state: !p.isActive ? 'INACTIVE' : expired ? 'EXPIRED' : exhausted ? 'EXHAUSTED' : 'ACTIVE',
    belowCost: promoBelowCost(s, p.appliesTo, p.discountPercent),
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
  };
}

export async function listPromos(ctx: AppContext) {
  const s = await ctx.settings.get();
  const rows = await ctx.db.select().from(promoCodes).orderBy(desc(promoCodes.createdAt)).limit(500);
  const totals = await ctx.db
    .select({ id: promoRedemptions.promoCodeId, discount: sql<number>`coalesce(sum(${promoRedemptions.discount}), 0)::float8` })
    .from(promoRedemptions)
    .where(eq(promoRedemptions.status, 'ACTIVE'))
    .groupBy(promoRedemptions.promoCodeId);
  const given = new Map(totals.map((t) => [t.id, Number(t.discount)]));
  return rows.map((p) => ({ ...promoView(p, s), totalDiscount: given.get(p.id) ?? 0 }));
}

/** Un code déjà utilisé (ou cité par un devis) ne peut pas être effacé : il est seulement désactivé. */
export async function promoInUse(db: Executor, id: string) {
  const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(promoRedemptions).where(eq(promoRedemptions.promoCodeId, id));
  const [q] = await db.select({ n: sql<number>`count(*)::int` }).from(quotes).where(eq(quotes.promoCodeId, id));
  return Number(r?.n ?? 0) + Number(q?.n ?? 0) > 0;
}
