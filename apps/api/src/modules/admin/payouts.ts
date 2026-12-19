/**
 * Retraits réels depuis /admin : versement MoneyFusion (Flooz / T-Money) du bénéfice du fondateur ou d'une
 * dépense de l'appli. Le versement passe par le moteur de transferts existant (transfert ADMIN_PAYOUT) :
 * même appel agrégateur, même suivi de statut, même réconciliateur. Voir payoutSettle.ts pour le grand livre.
 *
 * Ordre des contrôles : admin (preHandler) → PIN de l'admin → idempotence → numéro / réseau → bénéfice
 * disponible sous verrou → réservation + transfert (une transaction) → lancement du versement.
 */
import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { estimateProviderFee } from '../../config/fees.js';
import { detectNetwork, type Network } from '../../config/networks.js';
import type { AppContext } from '../../context.js';
import { EXPENSE_CATEGORIES, founderWithdrawals, quotes, transferEvents, transfers, WITHDRAWAL_PURPOSES } from '../../db/schema.js';
import { canonicalJson, sha256Hex } from '../../lib/crypto.js';
import { AppError, badRequest, conflict, notFound } from '../../lib/errors.js';
import { msisdnSchema, networkSchema, pinSchema } from '../../lib/validation.js';
import { verifyPin } from '../auth/service.js';
import { type AlertRow, insertAlert } from '../control/alerts.js';
import { fcfa } from '../control/fraud.js';
import { syncTransaction } from '../control/support.js';
import { ACCOUNTS, postJournal } from '../transfers/ledger.js';
import { audit } from './common.js';
import { availableProfit } from './finance.js';
import { payoutSourceAccount } from './payoutSettle.js';

export type WithdrawalRow = typeof founderWithdrawals.$inferSelect;

/** Minimum accepté par MoneyFusion pour un versement. */
export const MIN_PAYOUT = 200;
const MAX_PAYOUT = 10_000_000;
const METHOD_LABEL: Record<Network, string> = { FLOOZ: 'Flooz', TMONEY: 'T-Money' };
/** Émetteur affiché sur le transfert : le compte MoneyFusion de ViraChap, pas un client. */
const TREASURY_SOURCE = 'TRESORERIE';

const amountField = z
  .number()
  .int('Montant entier en FCFA')
  .min(MIN_PAYOUT, `Minimum ${MIN_PAYOUT} FCFA pour un versement MoneyFusion`)
  .max(MAX_PAYOUT);

export const previewSchema = z.object({ amount: amountField });

const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => (v ? v : null));

export const payoutSchema = z
  .object({
    purpose: z.enum(WITHDRAWAL_PURPOSES),
    network: networkSchema,
    recipientPhone: msisdnSchema,
    amount: amountField,
    note: optText(500),
    pin: pinSchema,
    force: z.boolean().default(false),
    createExpense: z.boolean().default(false),
    expenseName: optText(120),
    expenseCategory: z.enum(EXPENSE_CATEGORIES).optional().nullable(),
  })
  .superRefine((b, ctx) => {
    if (b.createExpense && b.purpose !== 'APP_EXPENSE') ctx.addIssue({ code: 'custom', path: ['createExpense'], message: 'Seule une dépense de l’appli peut être ajoutée aux coûts' });
    if (b.createExpense && !b.expenseName) ctx.addIssue({ code: 'custom', path: ['expenseName'], message: 'Nom de la dépense obligatoire' });
    if (b.createExpense && !b.expenseCategory) ctx.addIssue({ code: 'custom', path: ['expenseCategory'], message: 'Catégorie de la dépense obligatoire' });
  });
export type PayoutBody = z.infer<typeof payoutSchema>;

export const withdrawalView = (w: WithdrawalRow) => ({
  id: w.id,
  mode: w.mode,
  purpose: w.purpose,
  status: w.status,
  amount: w.amount,
  providerFee: w.providerFee,
  providerFeeEstimated: w.providerFeeEstimated,
  totalDeducted: w.totalDeducted,
  network: w.network,
  recipientPhone: w.recipientPhone,
  transferId: w.transferId,
  externalProviderRef: w.externalProviderRef,
  linkedExpenseId: w.linkedExpenseId,
  expenseName: w.expenseName,
  expenseCategory: w.expenseCategory,
  withdrawalDate: w.withdrawalDate.toISOString(),
  method: w.method,
  reference: w.reference,
  note: w.note,
  forced: w.forced,
  createdBy: w.createdBy,
  createdAt: w.createdAt.toISOString(),
  completedAt: w.completedAt?.toISOString() ?? null,
});

/** Frais MoneyFusion estimés (versement 2,5 %, arrondi au franc supérieur) et total déduit du bénéfice. */
export function payoutCost(amount: number) {
  const providerFee = estimateProviderFee('PAYOUT', amount);
  return { amount, providerFee, providerFeeEstimated: true, totalDeducted: amount + providerFee };
}

export async function previewPayout(ctx: AppContext, amount: number) {
  const c = payoutCost(amount);
  const { available } = await availableProfit(ctx.db);
  return { ...c, available, availableAfter: available - c.totalDeducted, exceedsAvailable: c.totalDeducted > available, minAmount: MIN_PAYOUT };
}

const requestHashOf = (b: PayoutBody) =>
  sha256Hex(
    canonicalJson({
      purpose: b.purpose,
      network: b.network,
      recipientPhone: b.recipientPhone,
      amount: b.amount,
      note: b.note,
      force: b.force,
      createExpense: b.createExpense,
      expenseName: b.createExpense ? b.expenseName : null,
      expenseCategory: b.createExpense ? (b.expenseCategory ?? null) : null,
    }),
  );

async function findByKey(ctx: AppContext, key: string) {
  const [w] = await ctx.db.select().from(founderWithdrawals).where(eq(founderWithdrawals.idempotencyKey, key));
  return w;
}

function assertSameRequest(w: WithdrawalRow, requestHash: string) {
  if (w.requestHash !== requestHash) throw conflict('IDEMPOTENCY_CONFLICT', 'Cette clé a déjà servi pour un autre versement');
}

export async function createPayout(ctx: AppContext, adminId: string, idempotencyKey: string, body: PayoutBody): Promise<{ row: WithdrawalRow; created: boolean }> {
  // 1. PIN de l'admin connecté, vérifié AVANT tout (5 erreurs : PIN bloqué 30 min).
  await verifyPin(ctx, adminId, body.pin);

  // 2. Idempotence : même clé + même demande = même retrait, sans second versement.
  const key = `admin-payout:${adminId}:${idempotencyKey}`;
  const requestHash = requestHashOf(body);
  const replay = await findByKey(ctx, key);
  if (replay) {
    assertSameRequest(replay, requestHash);
    return { row: replay, created: false };
  }

  // 3. Numéro et réseau.
  if (detectNetwork(body.recipientPhone) !== body.network) throw badRequest('NETWORK_MISMATCH', 'Le numéro ne correspond pas au réseau choisi');
  if (body.force && !body.note) throw badRequest('NOTE_REQUIRED', 'Un versement forcé doit être justifié par une note');

  const cost = payoutCost(body.amount);
  let alert: AlertRow | null = null;
  const out = await ctx.db.transaction(async (tx) => {
    // Le même verrou que les retraits manuels : deux retraits simultanés ne dépassent jamais ensemble le disponible.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('virachap:founder_withdrawals'))`);
    const [again] = await tx.select().from(founderWithdrawals).where(eq(founderWithdrawals.idempotencyKey, key));
    if (again) {
      assertSameRequest(again, requestHash);
      return { row: again, created: false };
    }
    const { available } = await availableProfit(tx);
    const exceeds = cost.totalDeducted > available;
    if (exceeds && !body.force) {
      throw new AppError(409, 'EXCEEDS_AVAILABLE', `Le versement (${fcfa(cost.totalDeducted)} frais compris) dépasse le bénéfice disponible (${fcfa(available)})`, {
        available,
        amount: cost.amount,
        providerFee: cost.providerFee,
        totalDeducted: cost.totalDeducted,
      });
    }

    const now = new Date();
    const [q] = await tx
      .insert(quotes)
      .values({
        userId: null,
        type: 'ADMIN_PAYOUT',
        amount: cost.amount,
        fee: 0,
        total: cost.amount,
        receive: cost.amount,
        fromNetwork: body.network,
        toNetwork: body.network,
        recipientMsisdn: body.recipientPhone,
        expiresAt: now,
        usedAt: now,
      })
      .returning();
    // COLLECTED : l'argent est déjà sur le compte MoneyFusion de ViraChap, il ne reste que le versement.
    const [t] = await tx
      .insert(transfers)
      .values({
        userId: null,
        quoteId: q!.id,
        type: 'ADMIN_PAYOUT',
        status: 'COLLECTED',
        amount: cost.amount,
        fee: 0,
        total: cost.amount,
        receive: cost.amount,
        fromNetwork: body.network,
        toNetwork: body.network,
        sourceMsisdn: TREASURY_SOURCE,
        recipientMsisdn: body.recipientPhone,
      })
      .returning();
    const label = body.purpose === 'APP_EXPENSE' ? 'Dépense de l’appli' : 'Bénéfice du fondateur';
    await tx.insert(transferEvents).values({ transferId: t!.id, fromStatus: null, toStatus: 'COLLECTED', note: `Versement /admin (${label}) : ${cost.amount} FCFA réservés sur le bénéfice` });
    await postJournal(tx, { transferId: t!.id, kind: 'ADMIN_PAYOUT_RESERVE', debit: payoutSourceAccount(body.purpose), credit: ACCOUNTS.adminPayoutsInFlight, amount: cost.amount });

    const [w] = await tx
      .insert(founderWithdrawals)
      .values({
        mode: 'DIRECT_PAYOUT',
        purpose: body.purpose,
        status: 'PENDING',
        amount: cost.amount,
        providerFee: cost.providerFee,
        providerFeeEstimated: true,
        totalDeducted: cost.totalDeducted,
        network: body.network,
        recipientPhone: body.recipientPhone,
        transferId: t!.id,
        idempotencyKey: key,
        requestHash,
        expenseName: body.createExpense ? body.expenseName : null,
        expenseCategory: body.createExpense ? (body.expenseCategory ?? null) : null,
        withdrawalDate: now,
        method: METHOD_LABEL[body.network],
        note: body.note,
        forced: exceeds,
        createdBy: adminId,
      })
      .returning();

    await audit(tx, adminId, 'ADMIN_PAYOUT_CREATE', {
      withdrawalId: w!.id,
      transferId: t!.id,
      purpose: body.purpose,
      network: body.network,
      recipientPhone: body.recipientPhone,
      amount: cost.amount,
      providerFee: cost.providerFee,
      totalDeducted: cost.totalDeducted,
      availableBefore: available,
      forced: exceeds,
      note: body.note,
      createExpense: body.createExpense,
      ...(exceeds ? { severity: 'CRITICAL' } : {}),
    });
    if (exceeds) {
      alert = await insertAlert(
        tx,
        {
          severity: 'CRITICAL',
          type: 'FORCED_ADMIN_PAYOUT',
          title: 'Versement forcé au-delà du bénéfice',
          message: `Un administrateur a forcé un versement de ${fcfa(cost.totalDeducted)} (frais compris) alors que le bénéfice disponible était de ${fcfa(available)}. Motif : ${body.note}`,
          metadata: { withdrawalId: w!.id, transferId: t!.id, adminUserId: adminId, amount: cost.amount, totalDeducted: cost.totalDeducted, available, gap: cost.totalDeducted - available },
        },
        ctx.log,
      );
    }
    return { row: w!, created: true };
  });

  if (alert) ctx.alerts.dispatch(alert);
  if (!out.created) return out;
  try {
    await ctx.processor.startLeg(out.row.transferId!, 'PAYOUT');
  } catch (err) {
    // Le réconciliateur reprendra : le retrait existe et le bénéfice est déjà réservé.
    ctx.log.error({ transferId: out.row.transferId, err: (err as Error).message }, 'admin payout start failed');
  }
  const [fresh] = await ctx.db.select().from(founderWithdrawals).where(eq(founderWithdrawals.id, out.row.id));
  return { row: fresh!, created: true };
}

/** Redemande le statut à MoneyFusion pour un versement resté PENDING (même moteur que la synchro support). */
export async function syncPayout(ctx: AppContext, adminId: string, id: string) {
  const [w] = await ctx.db.select().from(founderWithdrawals).where(eq(founderWithdrawals.id, id));
  if (!w) throw notFound('WITHDRAWAL_NOT_FOUND', 'Retrait introuvable');
  if (w.mode !== 'DIRECT_PAYOUT' || !w.transferId) throw conflict('NOT_DIRECT_PAYOUT', 'Un enregistrement manuel n’a rien à synchroniser');
  const statusBefore = w.status;
  const sync = w.status === 'PENDING' ? await syncTransaction(ctx, w.transferId) : null;
  const [fresh] = await ctx.db.select().from(founderWithdrawals).where(eq(founderWithdrawals.id, id));
  await ctx.db.transaction(async (tx) => {
    await audit(tx, adminId, 'ADMIN_PAYOUT_SYNC', { withdrawalId: id, transferId: w.transferId, statusBefore, statusAfter: fresh!.status, checked: sync?.checked ?? 0 });
  });
  return { withdrawal: fresh!, statusBefore, checked: sync?.checked ?? 0 };
}
