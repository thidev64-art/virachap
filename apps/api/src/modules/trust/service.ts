import { and, count, eq, gt } from 'drizzle-orm';
import { detectNetwork, type Network } from '../../config/networks.js';
import type { AppContext } from '../../context.js';
import { favorites, numberReports, transfers, users, wallets, type ReportReason } from '../../db/schema.js';
import { badRequest, conflict } from '../../lib/errors.js';
import { avatarUrl } from '../profiles/service.js';

/** Signalements affichés à partir de ce nombre d'utilisateurs distincts (un seul signalement ne suffit pas). */
export const REPORT_THRESHOLD = 3;
/** Un signalement s'efface au bout de 6 mois : un numéro recyclé par l'opérateur repart de zéro. */
export const REPORT_TTL_MS = 180 * 24 * 60 * 60 * 1000;

export interface RecipientCheck {
  msisdn: string;
  network: Network | null;
  /** Moi-même (un de mes numéros). */
  self: boolean;
  /** Déjà payé avec succès, ou enregistré en favori. */
  known: boolean;
  sentCount: number;
  lastSentAt: string | null;
  /**
   * Titulaire ViraChap : seulement si ce numéro est son numéro de connexion (vérifié par SMS).
   * Les numéros liés au compte ne sont pas encore prouvés : on n'y attache jamais un nom.
   */
  user: { username: string | null; displayName: string | null; avatarUrl: string | null; memberSince: string } | null;
  /** Nombre d'utilisateurs distincts qui ont signalé ce numéro (0 sous le seuil). */
  reports: number;
  reportReasons: ReportReason[];
  myReport: ReportReason | null;
  /** Je peux le signaler : je lui ai déjà envoyé de l'argent. */
  canReport: boolean;
}

const since = () => new Date(Date.now() - REPORT_TTL_MS);

async function sentStats(ctx: AppContext, userId: string, msisdn: string) {
  const rows = await ctx.db
    .select({ status: transfers.status, createdAt: transfers.createdAt })
    .from(transfers)
    .where(and(eq(transfers.userId, userId), eq(transfers.recipientMsisdn, msisdn)));
  const done = rows.filter((r) => r.status === 'COMPLETED');
  const last = done.reduce<Date | null>((m, r) => (!m || r.createdAt > m ? r.createdAt : m), null);
  return { attempts: rows.length, sentCount: done.length, lastSentAt: last };
}

export async function reportSummary(ctx: AppContext, msisdn: string) {
  const rows = await ctx.db
    .select({ reason: numberReports.reason, n: count() })
    .from(numberReports)
    .where(and(eq(numberReports.msisdn, msisdn), gt(numberReports.createdAt, since())))
    .groupBy(numberReports.reason);
  const total = rows.reduce((s, r) => s + Number(r.n), 0);
  if (total < REPORT_THRESHOLD) return { reports: 0, reportReasons: [] as ReportReason[] };
  return { reports: total, reportReasons: rows.sort((a, b) => Number(b.n) - Number(a.n)).map((r) => r.reason) };
}

export async function checkRecipient(ctx: AppContext, userId: string, msisdn: string): Promise<RecipientCheck> {
  const [me] = await ctx.db.select({ phone: users.phone }).from(users).where(eq(users.id, userId));
  const own = await ctx.db.select({ id: wallets.id }).from(wallets).where(and(eq(wallets.userId, userId), eq(wallets.msisdn, msisdn)));
  const self = me?.phone === msisdn || own.length > 0;

  const stats = await sentStats(ctx, userId, msisdn);
  const fav = await ctx.db.select({ id: favorites.id }).from(favorites).where(and(eq(favorites.userId, userId), eq(favorites.msisdn, msisdn)));
  const [holder] = self ? [] : await ctx.db.select().from(users).where(eq(users.phone, msisdn));
  const [mine] = await ctx.db
    .select({ reason: numberReports.reason })
    .from(numberReports)
    .where(and(eq(numberReports.msisdn, msisdn), eq(numberReports.reporterId, userId), gt(numberReports.createdAt, since())));

  return {
    msisdn,
    network: detectNetwork(msisdn),
    self,
    known: self || stats.sentCount > 0 || fav.length > 0,
    sentCount: stats.sentCount,
    lastSentAt: stats.lastSentAt?.toISOString() ?? null,
    user: holder
      ? { username: holder.username, displayName: holder.displayName, avatarUrl: avatarUrl(holder), memberSince: holder.createdAt.toISOString() }
      : null,
    ...(await reportSummary(ctx, msisdn)),
    myReport: mine?.reason ?? null,
    canReport: !self && stats.attempts > 0,
  };
}

export async function reportNumber(ctx: AppContext, userId: string, msisdn: string, reason: ReportReason) {
  const check = await checkRecipient(ctx, userId, msisdn);
  if (check.self) throw badRequest('SELF_REPORT', 'Vous ne pouvez pas signaler votre propre numéro');
  if (!check.canReport) throw badRequest('REPORT_NOT_ALLOWED', 'Vous pouvez signaler un numéro seulement après lui avoir envoyé de l’argent');
  // Un ancien signalement expiré est remplacé : on repart d'une date fraîche.
  await ctx.db.delete(numberReports).where(and(eq(numberReports.msisdn, msisdn), eq(numberReports.reporterId, userId)));
  const [r] = await ctx.db.insert(numberReports).values({ msisdn, reporterId: userId, reason }).onConflictDoNothing().returning();
  if (!r) throw conflict('ALREADY_REPORTED', 'Vous avez déjà signalé ce numéro');
  return checkRecipient(ctx, userId, msisdn);
}

export async function withdrawReport(ctx: AppContext, userId: string, msisdn: string) {
  await ctx.db.delete(numberReports).where(and(eq(numberReports.msisdn, msisdn), eq(numberReports.reporterId, userId)));
  return checkRecipient(ctx, userId, msisdn);
}
