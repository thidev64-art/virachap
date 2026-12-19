/** Consommation technique et santé : base de données, processus Node, configuration active, paiements bloqués. */
import { sql } from 'drizzle-orm';
import type { AppContext } from '../../context.js';
import { FEES_CONFIG, LIMITS, PROVIDER_COSTS, type FeeSchedule } from '../../config/fees.js';
import { num, rows } from './common.js';

export const COUNTED_TABLES = ['users', 'transfers', 'balances', 'balance_transactions', 'ledger_entries', 'provider_operations', 'notification_outbox'] as const;
export const STUCK_AFTER_MINUTES = 15;

const feeSummary = (s: FeeSchedule) => ({
  percent: (s.tiers[0]?.bps ?? 0) / 100,
  fixed: s.fixedFee,
  min: s.minFee,
  max: s.maxFee >= Number.MAX_SAFE_INTEGER ? null : s.maxFee,
});

export async function systemReport(ctx: AppContext) {
  const db = ctx.db;
  let databaseSize: number | null = null;
  try {
    const [r] = await rows<{ size: number }>(db, sql`select pg_database_size(current_database())::float8 as size`);
    databaseSize = num(r?.size);
  } catch {
    databaseSize = null;
  }
  const counts: Record<string, number> = {};
  for (const t of COUNTED_TABLES) {
    const [r] = await rows<{ n: number }>(db, sql`select count(*)::float8 as n from ${sql.identifier(t)}`);
    counts[t] = num(r?.n);
  }
  const stuck = await rows<{ status: string; n: number }>(
    db,
    sql`select status, count(*)::float8 as n from transfers
        where status in ('PENDING_COLLECTION', 'COLLECTED', 'PAYOUT_PENDING', 'REFUNDING')
          and created_at < now() - make_interval(mins => ${STUCK_AFTER_MINUTES})
        group by status`,
  );
  const [failed] = await rows<{ n: number }>(
    db,
    sql`select ((select count(*) from transfers where status in ('FAILED', 'REFUNDED') and updated_at >= now() - interval '24 hours')
              + (select count(*) from balance_transactions where type = 'INTERNAL_TRANSFER' and status = 'FAILED' and updated_at >= now() - interval '24 hours'))::float8 as n`,
  );
  const [review] = await rows<{ n: number }>(db, sql`select count(*)::float8 as n from transfers where needs_review`);
  const [outbox] = await rows<{ n: number }>(db, sql`select count(*)::float8 as n from notification_outbox where sent_at is null`);
  const mem = process.memoryUsage();
  const byStatus = Object.fromEntries(stuck.map((s) => [s.status, num(s.n)]));
  return {
    database: { kind: ctx.database.kind, sizeBytes: databaseSize, rows: counts },
    server: {
      uptimeSeconds: Math.round(process.uptime()),
      memory: { rss: mem.rss, heapUsed: mem.heapUsed, heapTotal: mem.heapTotal, external: mem.external },
      nodeVersion: process.version,
      environment: ctx.env.NODE_ENV,
      platform: process.platform,
    },
    config: {
      internalBalance: (await ctx.settings.get()).controls.wallet.enabled,
      providers: ctx.env.PROVIDERS,
      fees: {
        bridge: feeSummary(FEES_CONFIG.bridge),
        recharge: feeSummary(FEES_CONFIG.recharge),
        internal: feeSummary(FEES_CONFIG.internal),
        withdrawal: feeSummary(FEES_CONFIG.withdrawal),
      },
      providerCosts: { collectPercent: PROVIDER_COSTS.collectBps / 100, payoutPercent: PROVIDER_COSTS.payoutBps / 100 },
      limits: LIMITS,
    },
    payments: {
      stuckAfterMinutes: STUCK_AFTER_MINUTES,
      stuck: Object.values(byStatus).reduce((a, b) => a + b, 0),
      stuckByStatus: byStatus,
      failedLast24h: num(failed?.n),
      needsReview: num(review?.n),
      notificationsQueued: num(outbox?.n),
    },
  };
}
