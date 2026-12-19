/** Suivi des SMS (onglet Système & BDD) : volumes, coût du mois, taux de succès, échecs d'affilée. Jours et mois en UTC. */
import { sql } from 'drizzle-orm';
import type { AppContext } from '../../context.js';
import { SMS_FAILURE_STREAK_ALERT, smsFailureStreak } from '../auth/smsLog.js';
import { num, rows } from './common.js';

type Agg = { sent: number; failed: number; pending: number; cost: number };

async function aggregate(ctx: AppContext, since: Date): Promise<Agg> {
  const [r] = await rows<{ sent: number; failed: number; pending: number; cost: number }>(
    ctx.db,
    sql`select count(*) filter (where status = 'SENT')::float8 as sent,
               count(*) filter (where status = 'FAILED')::float8 as failed,
               count(*) filter (where status = 'PENDING')::float8 as pending,
               coalesce(sum(cost_fcfa) filter (where status = 'SENT'), 0)::float8 as cost
        from sms_logs where created_at >= ${since.toISOString()}`,
  );
  return { sent: num(r?.sent), failed: num(r?.failed), pending: num(r?.pending), cost: num(r?.cost) };
}

const rate = (a: Agg) => (a.sent + a.failed === 0 ? null : Math.round((a.sent / (a.sent + a.failed)) * 1000) / 10);

export async function smsReport(ctx: AppContext) {
  const now = new Date();
  const dayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const [today, month] = await Promise.all([aggregate(ctx, dayStart), aggregate(ctx, monthStart)]);
  const recent = await rows<{
    id: string;
    phone_masked: string;
    provider: string;
    purpose: string;
    status: string;
    error_code: string | null;
    provider_message_id: string | null;
    cost_fcfa: number;
    created_at: string | Date;
  }>(
    ctx.db,
    sql`select id, phone_masked, provider, purpose, status, error_code, provider_message_id, cost_fcfa, created_at
        from sms_logs order by created_at desc limit 20`,
  );
  const provider = ctx.sms.name;
  return {
    provider,
    live: provider !== 'mock',
    costPerSms: ctx.env.SMS_COST_FCFA,
    today: { ...today, successRate: rate(today) },
    month: { ...month, successRate: rate(month) },
    failureStreak: await smsFailureStreak(ctx, provider),
    alertThreshold: SMS_FAILURE_STREAK_ALERT,
    recent: recent.map((r) => ({
      id: r.id,
      phone: r.phone_masked,
      provider: r.provider,
      purpose: r.purpose,
      status: r.status,
      errorCode: r.error_code,
      providerMessageId: r.provider_message_id,
      costFcfa: num(r.cost_fcfa),
      createdAt: new Date(r.created_at).toISOString(),
    })),
  };
}
