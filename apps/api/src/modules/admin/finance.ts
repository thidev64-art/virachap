/**
 * Chiffres du tableau de bord admin : revenus nets, compte de résultat, trésorerie MoneyFusion.
 *
 * Revenu brut = frais facturés aux clients, tels que le grand livre les a reconnus (compte revenue:fees,
 * écrit seulement quand l'opération réussit). Coût agrégateur = provider_operations.provider_fee des
 * opérations réussies (réel quand MoneyFusion le donne, sinon estimé). Un transfert remboursé ou échoué ne
 * rapporte rien mais a coûté ses frais d'encaissement et de remboursement : « pertes sur remboursements ».
 */
import { and, eq, lt, sql } from 'drizzle-orm';
import type { Executor } from '../../db/index.js';
import { balances, operatingExpenses, users } from '../../db/schema.js';
import { ACCOUNTS } from '../transfers/ledger.js';
import { lastDays, num, rows, startOfNextUtcMonth, startOfUtcMonth } from './common.js';

export const REVENUE_SOURCES = ['bridge', 'recharge', 'internal', 'withdrawal', 'merchantQr'] as const;
export type RevenueSource = (typeof REVENUE_SOURCES)[number];

export interface RevenueLine {
  /** Frais payés par les clients. */
  gross: number;
  /** Frais de l'agrégateur sur les opérations réussies. */
  providerCosts: number;
  /** Frais de l'agrégateur perdus sur les transferts échoués ou remboursés. */
  refundLosses: number;
  net: number;
}

const zero = (): RevenueLine => ({ gross: 0, providerCosts: 0, refundLosses: 0, net: 0 });

const sourceOf = (type: string | null): RevenueSource =>
  type === 'RECHARGE'
    ? 'recharge'
    : type === 'WITHDRAWAL'
      ? 'withdrawal'
      : type === null || type === 'INTERNAL'
        ? 'internal'
        : type === 'MERCHANT'
          ? 'merchantQr'
          : 'bridge';
/** Opérations qui passent par le pont (encaissement + versement) : P2P, Payez-moi et paiement QR. */
const viaBridge = (s: RevenueSource) => s === 'bridge' || s === 'merchantQr';

const range = (col: ReturnType<typeof sql.raw>, from: Date | null, to: Date) =>
  from ? sql`${col} >= ${from.toISOString()}::timestamptz and ${col} < ${to.toISOString()}::timestamptz` : sql`${col} < ${to.toISOString()}::timestamptz`;

const dayOf = (col: string) => sql.raw(`to_char(${col} at time zone 'UTC', 'YYYY-MM-DD')`);

export interface RevenueResult {
  total: RevenueLine;
  bySource: Record<RevenueSource, RevenueLine>;
  /** Au moins un coût agrégateur est une estimation. */
  providerFeesEstimated: boolean;
  /** Revenu net par jour (AAAA-MM-JJ). */
  byDay: Record<string, number>;
  /** Part du Pont Direct (P2P, marchand, Payez-moi) dans le revenu net par jour ; le reste vient du portefeuille. */
  bridgeByDay: Record<string, number>;
}

export async function computeRevenue(db: Executor, from: Date | null, to: Date): Promise<RevenueResult> {
  const fees = await rows<{ type: string | null; day: string; amt: number }>(
    db,
    sql`select t.type as type, ${dayOf('l.created_at')} as day, sum(l.amount)::float8 as amt
        from ledger_entries l left join transfers t on t.id = l.transfer_id
        where l.account = ${ACCOUNTS.feeRevenue} and l.direction = 'CREDIT' and ${range(sql.raw('l.created_at'), from, to)}
        group by 1, 2`,
  );
  const costs = await rows<{ type: string; loss: boolean; day: string; amt: number; estimated: boolean }>(
    db,
    sql`select t.type as type, (o.kind = 'REFUND' or t.status in ('FAILED', 'REFUNDING', 'REFUNDED')) as loss,
               ${dayOf('o.updated_at')} as day, sum(o.provider_fee)::float8 as amt, bool_or(coalesce(o.provider_fee_estimated, true)) as estimated
        from provider_operations o join transfers t on t.id = o.transfer_id
        where o.status = 'SUCCEEDED' and o.provider_fee is not null and t.type <> 'ADMIN_PAYOUT' and ${range(sql.raw('o.updated_at'), from, to)}
        group by 1, 2, 3`,
  );
  const bySource = Object.fromEntries(REVENUE_SOURCES.map((s) => [s, zero()])) as Record<RevenueSource, RevenueLine>;
  const byDay: Record<string, number> = {};
  const bridgeByDay: Record<string, number> = {};
  let estimated = false;
  for (const r of fees) {
    const v = num(r.amt);
    bySource[sourceOf(r.type)].gross += v;
    byDay[r.day] = (byDay[r.day] ?? 0) + v;
    if (viaBridge(sourceOf(r.type))) bridgeByDay[r.day] = (bridgeByDay[r.day] ?? 0) + v;
  }
  for (const r of costs) {
    const v = num(r.amt);
    const line = bySource[sourceOf(r.type)];
    if (r.loss) line.refundLosses += v;
    else line.providerCosts += v;
    byDay[r.day] = (byDay[r.day] ?? 0) - v;
    if (viaBridge(sourceOf(r.type))) bridgeByDay[r.day] = (bridgeByDay[r.day] ?? 0) - v;
    if (r.estimated) estimated = true;
  }
  const total = zero();
  for (const s of REVENUE_SOURCES) {
    const l = bySource[s];
    l.net = l.gross - l.providerCosts - l.refundLosses;
    total.gross += l.gross;
    total.providerCosts += l.providerCosts;
    total.refundLosses += l.refundLosses;
    total.net += l.net;
  }
  return { total, bySource, providerFeesEstimated: estimated, byDay, bridgeByDay };
}

export const ACTIVITY_TYPES = ['P2P', 'MERCHANT', 'REQUEST', 'RECHARGE', 'WITHDRAWAL', 'INTERNAL_TRANSFER'] as const;
type Counts = { COMPLETED: number; PENDING: number; FAILED: number };

/** Volume (opérations réussies) et nombre d'opérations par type et statut, sur les opérations créées dans la période. */
export async function computeActivity(db: Executor, from: Date | null, to: Date) {
  const r = await rows<{ type: string; status: keyof Counts; day: string; n: number; volume: number }>(
    db,
    sql`select type, status, day, count(*)::float8 as n, coalesce(sum(amount) filter (where status = 'COMPLETED'), 0)::float8 as volume from (
          select t.type as type,
                 case when t.status = 'COMPLETED' then 'COMPLETED' when t.status in ('FAILED', 'REFUNDED') then 'FAILED' else 'PENDING' end as status,
                 ${dayOf('t.created_at')} as day, t.amount as amount
          from transfers t where ${range(sql.raw('t.created_at'), from, to)}
          union all
          select 'INTERNAL_TRANSFER', b.status, ${dayOf('b.created_at')}, b.amount
          from balance_transactions b where b.type = 'INTERNAL_TRANSFER' and ${range(sql.raw('b.created_at'), from, to)}
        ) x group by 1, 2, 3`,
  );
  const byType = Object.fromEntries(ACTIVITY_TYPES.map((t) => [t, { COMPLETED: 0, PENDING: 0, FAILED: 0, volume: 0 }])) as Record<
    (typeof ACTIVITY_TYPES)[number],
    Counts & { volume: number }
  >;
  const totals = { COMPLETED: 0, PENDING: 0, FAILED: 0 };
  const volumeByDay: Record<string, number> = {};
  const bridgeVolumeByDay: Record<string, number> = {};
  let volume = 0;
  for (const x of r) {
    const t = byType[x.type as (typeof ACTIVITY_TYPES)[number]];
    if (!t) continue;
    t[x.status] += num(x.n);
    t.volume += num(x.volume);
    totals[x.status] += num(x.n);
    volume += num(x.volume);
    volumeByDay[x.day] = (volumeByDay[x.day] ?? 0) + num(x.volume);
    if (x.type === 'P2P' || x.type === 'MERCHANT' || x.type === 'REQUEST') bridgeVolumeByDay[x.day] = (bridgeVolumeByDay[x.day] ?? 0) + num(x.volume);
  }
  const finished = totals.COMPLETED + totals.FAILED;
  return {
    volume,
    counts: { ...totals, total: totals.COMPLETED + totals.PENDING + totals.FAILED },
    successRate: finished ? Math.round((totals.COMPLETED / finished) * 1000) / 10 : null,
    byType,
    volumeByDay,
    bridgeVolumeByDay,
  };
}

/** Coût mensuel lissé du mois de `now` : MENSUEL actifs + ANNUEL actifs / 12 + PONCTUEL actifs datés de ce mois. */
export async function computeBurnRate(db: Executor, now = new Date()) {
  const list = await db.select().from(operatingExpenses).where(eq(operatingExpenses.isActive, true));
  const monthStart = startOfUtcMonth(now);
  const monthEnd = startOfNextUtcMonth(now);
  let monthly = 0;
  let yearly = 0;
  let oneTime = 0;
  const byCategory: Record<string, number> = {};
  const add = (cat: string, v: number) => (byCategory[cat] = (byCategory[cat] ?? 0) + v);
  for (const e of list) {
    if (e.billingCycle === 'MONTHLY') {
      monthly += e.amountFcfa;
      add(e.category, e.amountFcfa);
    } else if (e.billingCycle === 'YEARLY') {
      yearly += e.amountFcfa;
      add(e.category, e.amountFcfa / 12);
    } else {
      const when = e.nextBillingDate ?? e.createdAt;
      if (when >= monthStart && when < monthEnd) {
        oneTime += e.amountFcfa;
        add(e.category, e.amountFcfa);
      }
    }
  }
  const yearlyMonthly = Math.round(yearly / 12);
  for (const k of Object.keys(byCategory)) byCategory[k] = Math.round(byCategory[k]!);
  return { monthly, yearly, yearlyMonthly, oneTime, total: monthly + yearlyMonthly + oneTime, byCategory };
}

/** Compte de résultat du mois en cours : revenus nets − coût mensuel lissé, et seuil de rentabilité. */
export async function computeMonthPnl(db: Executor, now = new Date()) {
  const revenue = await computeRevenue(db, startOfUtcMonth(now), now);
  const burn = await computeBurnRate(db, now);
  const net = revenue.total.net;
  const profit = net - burn.total;
  return {
    month: now.toISOString().slice(0, 7),
    revenueNet: net,
    monthlyCost: burn.total,
    netProfit: profit,
    /** % des coûts du mois déjà couverts par les revenus (null : aucun coût). */
    coveragePct: burn.total > 0 ? Math.round((Math.max(0, net) / burn.total) * 1000) / 10 : null,
    /** FCFA qu'il manque pour couvrir les coûts (0 si rentable). */
    missing: Math.max(0, -profit),
  };
}

export const RENEWAL_ALERT_DAYS = 7;

export async function renewalAlerts(db: Executor, now = new Date()) {
  const limit = new Date(now.getTime() + RENEWAL_ALERT_DAYS * 86_400_000);
  const list = await db.select().from(operatingExpenses).where(and(eq(operatingExpenses.isActive, true), lt(operatingExpenses.nextBillingDate, limit)));
  return list
    .filter((e) => e.billingCycle !== 'ONE_TIME' && e.nextBillingDate)
    .sort((a, b) => a.nextBillingDate!.getTime() - b.nextBillingDate!.getTime())
    .map((e) => ({
      id: e.id,
      name: e.name,
      amountFcfa: e.amountFcfa,
      nextBillingDate: e.nextBillingDate!.toISOString(),
      daysLeft: Math.ceil((e.nextBillingDate!.getTime() - now.getTime()) / 86_400_000),
      overdue: e.nextBillingDate! < now,
    }));
}

/**
 * Ce qui est déjà sorti (ou réservé) du bénéfice : total déduit (montant + frais MoneyFusion) des retraits
 * non échoués. Un versement direct PENDING réserve déjà sa part ; FAILED la libère.
 */
export async function withdrawnTotals(db: Executor) {
  const [r] = await rows<{ v: number; n: number; pending: number; pending_n: number }>(
    db,
    sql`select coalesce(sum(total_deducted) filter (where status <> 'FAILED'), 0)::float8 as v,
               (count(*) filter (where status <> 'FAILED'))::float8 as n,
               coalesce(sum(total_deducted) filter (where status = 'PENDING'), 0)::float8 as pending,
               (count(*) filter (where status = 'PENDING'))::float8 as pending_n
        from founder_withdrawals`,
  );
  return { withdrawn: num(r?.v), count: num(r?.n), pending: num(r?.pending), pendingCount: num(r?.pending_n) };
}

/** Bénéfice net disponible = revenus nets cumulés − retraits (réservés ou faits). */
export async function availableProfit(db: Executor, now = new Date()) {
  const net = (await computeRevenue(db, null, now)).total.net;
  const w = await withdrawnTotals(db);
  return { netRevenue: net, withdrawn: w.withdrawn, available: net - w.withdrawn };
}

/** Contrôle de partie double : débits = crédits, et chaque solde = son compte au grand livre. */
export async function ledgerCheck(db: Executor) {
  const [t] = await rows<{ debits: number; credits: number }>(
    db,
    sql`select coalesce(sum(amount) filter (where direction = 'DEBIT'), 0)::float8 as debits,
               coalesce(sum(amount) filter (where direction = 'CREDIT'), 0)::float8 as credits from ledger_entries`,
  );
  const mism = await rows<{ user_id: string; balance: number; ledger: number }>(
    db,
    sql`select b.user_id, b.balance::float8 as balance, coalesce(l.ledger, 0)::float8 as ledger
        from balances b left join (
          select account, sum(case when direction = 'CREDIT' then amount else -amount end) as ledger
          from ledger_entries where account like 'liability:balance:%' group by account
        ) l on l.account = 'liability:balance:' || b.user_id::text
        where b.balance <> coalesce(l.ledger, 0)`,
  );
  const debits = num(t?.debits);
  const credits = num(t?.credits);
  const balanceGap = mism.reduce((s, m) => s + Math.abs(num(m.balance) - num(m.ledger)), 0);
  const gap = Math.abs(debits - credits) + balanceGap;
  return { balanced: gap === 0, debits, credits, gap, balanceMismatches: mism.length };
}

/**
 * Trésorerie : la part de ViraChap sur le compte MoneyFusion partagé.
 *  (1) argent des clients = Σ soldes ; (2) revenus nets cumulés ; (3) retraits fondateur ;
 *  (4) disponible = (2) − (3) ; (5) part ViraChap = (1) + (4). En plus : l'argent de clients en cours de transfert.
 */
export async function computeTreasury(db: Executor, now = new Date()) {
  const [cf] = await db.select({ v: sql<number>`coalesce(sum(${balances.balance}), 0)::float8` }).from(balances);
  const revenue = await computeRevenue(db, null, now);
  const fw = await withdrawnTotals(db);
  const [transit] = await rows<{ v: number }>(
    db,
    sql`select coalesce(sum(case when direction = 'CREDIT' then amount else -amount end), 0)::float8 as v
        from ledger_entries where account = ${ACCOUNTS.customerFunds}`,
  );
  const [pending] = await rows<{ n: number; total: number }>(
    db,
    sql`select count(*)::float8 as n, coalesce(sum(total), 0)::float8 as total from transfers
        where status in ('PENDING_COLLECTION', 'COLLECTED', 'PAYOUT_PENDING', 'REFUNDING') and type <> 'ADMIN_PAYOUT'`,
  );
  const clientFunds = num(cf?.v);
  const netRevenue = revenue.total.net;
  const withdrawn = fw.withdrawn;
  const available = netRevenue - withdrawn;
  return {
    clientFunds,
    netRevenue,
    providerFeesEstimated: revenue.providerFeesEstimated,
    founderWithdrawn: withdrawn,
    founderWithdrawalsCount: fw.count,
    /** Versements directs lancés, pas encore confirmés par MoneyFusion (déjà réservés). */
    payoutsPending: { count: fw.pendingCount, total: fw.pending },
    available,
    viraChapShare: clientFunds + available,
    /** Argent de clients encaissé mais pas encore versé ni remboursé (transferts en cours). */
    inTransit: num(transit?.v),
    pendingTransfers: { count: num(pending?.n), total: num(pending?.total) },
    ledger: await ledgerCheck(db),
  };
}

export async function userCounts(db: Executor, from: Date | null, to: Date) {
  const [r] = await db
    .select({
      total: sql<number>`count(*)::float8`,
      newInPeriod: from ? sql<number>`(count(*) filter (where ${users.createdAt} >= ${from.toISOString()}::timestamptz))::float8` : sql<number>`count(*)::float8`,
    })
    .from(users)
    .where(lt(users.createdAt, to));
  return { total: num(r?.total), newInPeriod: num(r?.newInPeriod) };
}

/** Séries des `n` derniers jours (revenu net et volume), jours sans activité à 0. */
export async function dailySeries(db: Executor, days: number, now = new Date()) {
  const keys = lastDays(days, now);
  const from = new Date(`${keys[0]}T00:00:00Z`);
  const [rev, act] = await Promise.all([computeRevenue(db, from, now), computeActivity(db, from, now)]);
  return keys.map((d) => ({ date: d, revenueNet: rev.byDay[d] ?? 0, volume: act.volumeByDay[d] ?? 0 }));
}

/** Même découpage par jour, séparé entre Pont Direct (P2P, marchand, Payez-moi) et Portefeuille Interne. */
export async function dailySplit(db: Executor, days: number, now = new Date()) {
  const keys = lastDays(days, now);
  const from = new Date(`${keys[0]}T00:00:00Z`);
  const [rev, act] = await Promise.all([computeRevenue(db, from, now), computeActivity(db, from, now)]);
  return keys.map((d) => {
    const revenueNet = rev.byDay[d] ?? 0;
    const volume = act.volumeByDay[d] ?? 0;
    const revenueBridge = rev.bridgeByDay[d] ?? 0;
    const volumeBridge = act.bridgeVolumeByDay[d] ?? 0;
    return { date: d, revenueBridge, revenueWallet: revenueNet - revenueBridge, volumeBridge, volumeWallet: volume - volumeBridge };
  });
}
