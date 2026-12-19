import { eq, type SQL } from 'drizzle-orm';
import type { FastifyRequest } from 'fastify';
import type { AppContext } from '../../context.js';
import type { Executor, Tx } from '../../db/index.js';
import { adminAuditLogs, users } from '../../db/schema.js';
import { badRequest, forbidden } from '../../lib/errors.js';
import { makeAuthenticate, requireUser } from '../auth/routes.js';

/** Lignes d'une requête SQL brute : PGlite renvoie { rows }, node-postgres aussi (QueryResult). */
export async function rows<T>(db: Executor, query: SQL): Promise<T[]> {
  const res = await db.execute(query);
  return ((res as unknown as { rows?: T[] }).rows ?? (res as unknown as T[])) as T[];
}

/** Les sommes sont demandées en float8 : un nombre JS (node-postgres renvoie les bigint en texte). */
export const num = (v: unknown): number => (v === null || v === undefined ? 0 : Number(v));

const normPhone = (p: string) => p.replace(/[\s.-]/g, '');

export async function isAdmin(ctx: AppContext, userId: string): Promise<boolean> {
  if (ctx.env.ADMIN_USER_IDS.includes(userId)) return true;
  const [u] = await ctx.db.select({ phone: users.phone, role: users.role }).from(users).where(eq(users.id, userId));
  if (!u) return false;
  return u.role === 'ADMIN' || ctx.env.ADMIN_PHONES.map(normPhone).includes(normPhone(u.phone));
}

/** preHandler de toutes les routes /admin : connecté (401 sinon) ET administrateur (403 sinon). */
export function makeRequireAdmin(ctx: AppContext) {
  const authenticate = makeAuthenticate(ctx);
  return async (req: FastifyRequest) => {
    await authenticate(req);
    if (!(await isAdmin(ctx, requireUser(req)))) throw forbidden('ADMIN_ONLY', 'Accès réservé aux administrateurs');
  };
}

export const AUDIT_ACTIONS = [
  'FOUNDER_WITHDRAWAL_CREATE',
  'FOUNDER_WITHDRAWAL_DELETE',
  'EXPENSE_CREATE',
  'EXPENSE_UPDATE',
  'EXPENSE_DELETE',
  'USER_FREEZE',
  'USER_UNFREEZE',
  'CONTROLS_UPDATE',
  'SETTINGS_UPDATE',
  'TRANSACTION_SYNC',
  'TRANSACTION_REFUND_TO_BALANCE',
  'ALERT_RESOLVE',
  'ANNOUNCEMENT_CREATE',
  'ANNOUNCEMENT_UPDATE',
  'ANNOUNCEMENT_DELETE',
  'PROMO_CREATE',
  'PROMO_UPDATE',
  'PROMO_DELETE',
  'ADMIN_PAYOUT_CREATE',
  'ADMIN_PAYOUT_SYNC',
] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

/** Journal d'audit : écrit dans la MÊME transaction que l'action, donc jamais d'action sans trace. */
export async function audit(tx: Tx, adminUserId: string, action: AuditAction, details: Record<string, unknown>) {
  await tx.insert(adminAuditLogs).values({ adminUserId, action, details });
}

export const PERIODS = ['today', '7d', '30d', 'month', 'all'] as const;
export type Period = (typeof PERIODS)[number];

const DAY = 86_400_000;
export const startOfUtcDay = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
export const startOfUtcMonth = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
export const startOfNextUtcMonth = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));

/** Bornes d'une période, en UTC (= heure de Lomé). `from` null : depuis le début. */
export function periodRange(period: Period, now = new Date()): { from: Date | null; to: Date; chartDays: number } {
  switch (period) {
    case 'today':
      return { from: startOfUtcDay(now), to: now, chartDays: 7 };
    case '7d':
      return { from: new Date(startOfUtcDay(now).getTime() - 6 * DAY), to: now, chartDays: 7 };
    case '30d':
      return { from: new Date(startOfUtcDay(now).getTime() - 29 * DAY), to: now, chartDays: 30 };
    case 'month':
      return { from: startOfUtcMonth(now), to: now, chartDays: 30 };
    case 'all':
      return { from: null, to: now, chartDays: 30 };
  }
}

/** Jours (AAAA-MM-JJ, UTC) des `n` derniers jours, aujourd'hui compris. */
export function lastDays(n: number, now = new Date()): string[] {
  const today = startOfUtcDay(now).getTime();
  return Array.from({ length: n }, (_, i) => new Date(today - (n - 1 - i) * DAY).toISOString().slice(0, 10));
}

/** Date ISO (AAAA-MM-JJ ou complète) → Date, ou erreur 400. */
export function parseDate(v: string, field: string): Date {
  const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(v) ? `${v}T00:00:00Z` : v);
  if (Number.isNaN(d.getTime())) throw badRequest('INVALID_DATE', `Date invalide : ${field}`);
  return d;
}

/** Échappe % et _ pour un ILIKE. */
export const likePattern = (q: string) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
