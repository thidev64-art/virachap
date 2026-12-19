/**
 * Tableau de bord administrateur : /v1/admin/*. Chaque route exige un administrateur (403 sinon), voir common.ts.
 * Toute action qui modifie quelque chose est tracée dans admin_audit_logs, dans la même transaction.
 */
import { desc, eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../../context.js';
import { adminAuditLogs, balances, BILLING_CYCLES, EXPENSE_CATEGORIES, founderWithdrawals, operatingExpenses, users } from '../../db/schema.js';
import { AppError, badRequest, conflict, notFound } from '../../lib/errors.js';
import { parse } from '../../lib/validation.js';
import { requireUser } from '../auth/routes.js';
import { lockBalances } from '../balance/settle.js';
import { audit, makeRequireAdmin, num, parseDate, PERIODS, periodRange } from './common.js';
import { exportTransactionsCsv, listTransactions, listUsers, TX_STATUSES, TX_TYPES } from './explorer.js';
import {
  computeActivity,
  computeBurnRate,
  computeMonthPnl,
  computeRevenue,
  availableProfit,
  computeTreasury,
  dailySeries,
  dailySplit,
  renewalAlerts,
  userCounts,
} from './finance.js';
import { createPayout, payoutSchema, previewPayout, previewSchema, syncPayout, withdrawalView } from './payouts.js';
import { systemReport } from './system.js';
import { smsReport } from './sms.js';
import { idempotencyKeyOf } from '../transfers/routes.js';

const MAX_MONEY = 10_000_000_000;
const idParam = z.object({ id: z.string().uuid() });
const pageQuery = {
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  limit: z.coerce.number().int().min(1).max(200).default(50),
};
const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => (v ? v : null));
const dateField = z.string().min(1).max(40);

type ExpenseRow = typeof operatingExpenses.$inferSelect;
const expenseView = (e: ExpenseRow) => ({
  id: e.id,
  name: e.name,
  category: e.category,
  billingCycle: e.billingCycle,
  amountFcfa: e.amountFcfa,
  isActive: e.isActive,
  nextBillingDate: e.nextBillingDate?.toISOString() ?? null,
  notes: e.notes,
  createdAt: e.createdAt.toISOString(),
  updatedAt: e.updatedAt.toISOString(),
});


const txFilterSchema = z.object({
  type: z.enum(TX_TYPES).optional(),
  status: z.enum(TX_STATUSES).optional(),
  period: z.enum(PERIODS).optional(),
  from: dateField.optional(),
  to: dateField.optional(),
  q: z.string().trim().max(80).optional(),
});

function txFilter(f: z.infer<typeof txFilterSchema>) {
  const p = f.period ? periodRange(f.period) : null;
  const from = f.from ? parseDate(f.from, 'from') : (p?.from ?? undefined);
  // « to » en date seule : la journée entière est incluse.
  const to = f.to ? new Date(parseDate(f.to, 'to').getTime() + (/^\d{4}-\d{2}-\d{2}$/.test(f.to) ? 86_400_000 : 0)) : undefined;
  return { type: f.type, status: f.status, from, to, q: f.q || undefined };
}

export async function adminRoutes(app: FastifyInstance, { ctx }: { ctx: AppContext }) {
  app.addHook('preHandler', makeRequireAdmin(ctx));
  const db = ctx.db;

  app.get('/me', async (req) => ({ admin: true, userId: requireUser(req) }));

  // ---- Module 1 : revenus & activité ----
  app.get('/overview', async (req) => {
    const { period } = parse(z.object({ period: z.enum(PERIODS).default('30d') }), req.query);
    const { from, to, chartDays } = periodRange(period);
    const [revenue, activity, usersCount, pnl, series, split] = await Promise.all([
      computeRevenue(db, from, to),
      computeActivity(db, from, to),
      userCounts(db, from, to),
      computeMonthPnl(db, to),
      dailySeries(db, chartDays, to),
      dailySplit(db, chartDays, to),
    ]);
    const { byDay: _r, bridgeByDay: _rb, ...rev } = revenue;
    const { volumeByDay: _v, bridgeVolumeByDay: _vb, ...act } = activity;
    return {
      period,
      from: from?.toISOString() ?? null,
      to: to.toISOString(),
      revenue: rev,
      fees: { paidByCustomers: revenue.total.gross, takenByProvider: revenue.total.providerCosts + revenue.total.refundLosses },
      activity: act,
      users: usersCount,
      pnl,
      series,
      split,
    };
  });

  // ---- Module 2 : trésorerie MoneyFusion & retraits fondateur ----
  app.get('/treasury', async () => {
    const [treasury, list] = await Promise.all([
      computeTreasury(db),
      db.select().from(founderWithdrawals).orderBy(desc(founderWithdrawals.withdrawalDate), desc(founderWithdrawals.createdAt)).limit(200),
    ]);
    return { ...treasury, withdrawals: list.map(withdrawalView) };
  });

  app.post('/treasury/withdrawals', async (req, reply) => {
    const adminId = requireUser(req);
    const body = parse(
      z.object({
        amount: z.number().int().positive().max(MAX_MONEY),
        withdrawalDate: dateField.optional(),
        method: z.string().trim().min(1).max(60),
        reference: optText(120),
        note: optText(500),
        force: z.boolean().default(false),
      }),
      req.body,
    );
    const withdrawalDate = body.withdrawalDate ? parseDate(body.withdrawalDate, 'withdrawalDate') : new Date();
    if (body.force && !body.note) throw badRequest('NOTE_REQUIRED', 'Un retrait forcé doit être justifié par une note');
    const row = await db.transaction(async (tx) => {
      // Deux retraits simultanés ne peuvent pas dépasser ensemble le bénéfice disponible.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('virachap:founder_withdrawals'))`);
      const { available } = await availableProfit(tx);
      const exceeds = body.amount > available;
      if (exceeds && !body.force) {
        throw new AppError(409, 'EXCEEDS_AVAILABLE', `Le retrait dépasse le bénéfice disponible (${available} FCFA)`, { available, amount: body.amount });
      }
      const [created] = await tx
        .insert(founderWithdrawals)
        .values({
          mode: 'MANUAL_RECORD',
          status: 'COMPLETED',
          amount: body.amount,
          totalDeducted: body.amount,
          withdrawalDate,
          method: body.method,
          reference: body.reference,
          note: body.note,
          forced: exceeds,
          createdBy: adminId,
        })
        .returning();
      await audit(tx, adminId, 'FOUNDER_WITHDRAWAL_CREATE', {
        withdrawalId: created!.id,
        amount: body.amount,
        method: body.method,
        reference: body.reference,
        note: body.note,
        availableBefore: available,
        forced: exceeds,
      });
      return created!;
    });
    reply.code(201);
    return { withdrawal: withdrawalView(row) };
  });

  app.delete('/treasury/withdrawals/:id', async (req) => {
    const adminId = requireUser(req);
    const { id } = parse(idParam, req.params);
    await db.transaction(async (tx) => {
      const [existing] = await tx.select().from(founderWithdrawals).where(eq(founderWithdrawals.id, id)).for('update');
      if (!existing) throw notFound('WITHDRAWAL_NOT_FOUND', 'Retrait introuvable');
      // Un versement réel a fait sortir de l'argent : il reste dans l'historique, seul un enregistrement manuel s'efface.
      if (existing.mode === 'DIRECT_PAYOUT') throw conflict('DIRECT_PAYOUT_NOT_DELETABLE', 'Un versement MoneyFusion ne peut pas être supprimé');
      const [w] = await tx.delete(founderWithdrawals).where(eq(founderWithdrawals.id, id)).returning();
      await audit(tx, adminId, 'FOUNDER_WITHDRAWAL_DELETE', { withdrawal: withdrawalView(w!) });
    });
    return { ok: true };
  });

  // ---- Retraits réels (versement MoneyFusion) ----
  app.post('/treasury/payout/preview', async (req) => {
    const { amount } = parse(previewSchema, req.body);
    return previewPayout(ctx, amount);
  });

  app.post('/treasury/payout', async (req, reply) => {
    const adminId = requireUser(req);
    const key = idempotencyKeyOf(req);
    const body = parse(payoutSchema, req.body);
    const r = await createPayout(ctx, adminId, key, body);
    reply.code(r.created ? 201 : 200);
    return { withdrawal: withdrawalView(r.row), replayed: !r.created };
  });

  app.post('/treasury/payout/:id/sync', async (req) => {
    const adminId = requireUser(req);
    const { id } = parse(idParam, req.params);
    const r = await syncPayout(ctx, adminId, id);
    return { withdrawal: withdrawalView(r.withdrawal), statusBefore: r.statusBefore, checked: r.checked };
  });

  // ---- Module 3 : coûts d'exploitation & rentabilité ----
  app.get('/expenses', async () => {
    const [list, burnRate, pnl, renewals] = await Promise.all([
      db.select().from(operatingExpenses).orderBy(desc(operatingExpenses.isActive), operatingExpenses.name),
      computeBurnRate(db),
      computeMonthPnl(db),
      renewalAlerts(db),
    ]);
    return { expenses: list.map(expenseView), burnRate, pnl, renewals };
  });

  const expenseFields = {
    name: z.string().trim().min(1).max(120),
    category: z.enum(EXPENSE_CATEGORIES),
    billingCycle: z.enum(BILLING_CYCLES),
    amountFcfa: z.number().int().min(0).max(MAX_MONEY),
    isActive: z.boolean(),
    nextBillingDate: dateField.nullable(),
    notes: optText(1000),
  };

  app.post('/expenses', async (req, reply) => {
    const adminId = requireUser(req);
    const b = parse(z.object({ ...expenseFields, isActive: expenseFields.isActive.default(true), nextBillingDate: expenseFields.nextBillingDate.optional() }), req.body);
    const row = await db.transaction(async (tx) => {
      const [e] = await tx
        .insert(operatingExpenses)
        .values({
          name: b.name,
          category: b.category,
          billingCycle: b.billingCycle,
          amountFcfa: b.amountFcfa,
          isActive: b.isActive,
          nextBillingDate: b.nextBillingDate ? parseDate(b.nextBillingDate, 'nextBillingDate') : null,
          notes: b.notes,
        })
        .returning();
      await audit(tx, adminId, 'EXPENSE_CREATE', { expense: expenseView(e!) });
      return e!;
    });
    reply.code(201);
    return { expense: expenseView(row) };
  });

  app.patch('/expenses/:id', async (req) => {
    const adminId = requireUser(req);
    const { id } = parse(idParam, req.params);
    const b = parse(z.object(expenseFields).partial(), req.body);
    if (Object.keys(b).length === 0) throw badRequest('EMPTY_UPDATE', 'Rien à modifier');
    const row = await db.transaction(async (tx) => {
      const [before] = await tx.select().from(operatingExpenses).where(eq(operatingExpenses.id, id)).for('update');
      if (!before) throw notFound('EXPENSE_NOT_FOUND', 'Dépense introuvable');
      const { nextBillingDate, ...rest } = b;
      const [after] = await tx
        .update(operatingExpenses)
        .set({
          ...rest,
          ...(nextBillingDate !== undefined ? { nextBillingDate: nextBillingDate ? parseDate(nextBillingDate, 'nextBillingDate') : null } : {}),
          updatedAt: new Date(),
        })
        .where(eq(operatingExpenses.id, id))
        .returning();
      await audit(tx, adminId, 'EXPENSE_UPDATE', { expenseId: id, before: expenseView(before), after: expenseView(after!) });
      return after!;
    });
    return { expense: expenseView(row) };
  });

  app.delete('/expenses/:id', async (req) => {
    const adminId = requireUser(req);
    const { id } = parse(idParam, req.params);
    await db.transaction(async (tx) => {
      const [e] = await tx.delete(operatingExpenses).where(eq(operatingExpenses.id, id)).returning();
      if (!e) throw notFound('EXPENSE_NOT_FOUND', 'Dépense introuvable');
      await audit(tx, adminId, 'EXPENSE_DELETE', { expense: expenseView(e) });
    });
    return { ok: true };
  });

  // ---- Module 4 : système ----
  app.get('/system', async () => systemReport(ctx));
  app.get('/system/sms', async () => smsReport(ctx));

  // ---- Module 5 : utilisateurs & transactions ----
  app.get('/users', async (req) => {
    const q = parse(z.object({ ...pageQuery, q: z.string().trim().max(80).optional() }), req.query);
    return listUsers(db, { q: q.q || undefined, page: q.page, limit: q.limit });
  });

  app.patch('/users/:id/status', async (req) => {
    const adminId = requireUser(req);
    const { id } = parse(idParam, req.params);
    const b = parse(
      z.object({
        status: z
          .string()
          .transform((s) => s.toLowerCase())
          .pipe(z.enum(['active', 'frozen'])),
        reason: optText(500),
      }),
      req.body,
    );
    const next = b.status === 'frozen' ? ('FROZEN' as const) : ('ACTIVE' as const);
    const result = await db.transaction(async (tx) => {
      const [u] = await tx.select({ id: users.id, phone: users.phone }).from(users).where(eq(users.id, id));
      if (!u) throw notFound('USER_NOT_FOUND', 'Utilisateur introuvable');
      // Même verrou que les opérations du portefeuille : le gel ne croise jamais un envoi en cours.
      const b0 = (await lockBalances(tx, [id])).get(id)!;
      if (b0.status !== next) await tx.update(balances).set({ status: next, updatedAt: new Date() }).where(eq(balances.id, b0.id));
      await audit(tx, adminId, next === 'FROZEN' ? 'USER_FREEZE' : 'USER_UNFREEZE', {
        userId: id,
        phone: u.phone,
        previous: b0.status,
        balance: b0.balance,
        reason: b.reason,
      });
      return { id, status: b.status, balance: b0.balance };
    });
    return { user: result };
  });

  app.get('/transactions', async (req) => {
    const q = parse(txFilterSchema.extend(pageQuery), req.query);
    return listTransactions(db, { ...txFilter(q), page: q.page, limit: q.limit });
  });

  app.get('/transactions/export.csv', async (req, reply) => {
    const q = parse(txFilterSchema, req.query);
    const csv = await exportTransactionsCsv(db, txFilter(q));
    const stamp = new Date().toISOString().slice(0, 10);
    reply.header('content-type', 'text/csv; charset=utf-8');
    reply.header('content-disposition', `attachment; filename="virachap-transactions-${stamp}.csv"`);
    reply.header('cache-control', 'no-store');
    return csv;
  });

  app.get('/audit', async (req) => {
    const q = parse(z.object(pageQuery), req.query);
    const list = await db
      .select({ id: adminAuditLogs.id, action: adminAuditLogs.action, details: adminAuditLogs.details, createdAt: adminAuditLogs.createdAt, adminUserId: adminAuditLogs.adminUserId, adminPhone: users.phone })
      .from(adminAuditLogs)
      .leftJoin(users, eq(users.id, adminAuditLogs.adminUserId))
      .orderBy(desc(adminAuditLogs.createdAt))
      .limit(q.limit)
      .offset((q.page - 1) * q.limit);
    return { logs: list.map((l) => ({ ...l, createdAt: l.createdAt.toISOString() })), page: q.page, limit: q.limit };
  });
}
