/**
 * Réglages de la plateforme modifiables depuis /admin : interrupteurs (maintenance, opérateurs, services),
 * tarifs et plafonds. Stockés dans platform_settings (une ligne JSON par clé), avec les valeurs du code
 * (config/fees.ts) par défaut : sans aucune ligne en base, le comportement est exactement celui d'avant.
 *
 * Cache en mémoire de quelques secondes, vidé à chaque modification : une autre instance de l'API voit le
 * changement au plus tard après CACHE_TTL_MS.
 */
import { inArray } from 'drizzle-orm';
import { z } from 'zod';
import {
  BALANCE_LIMITS,
  type FeeSchedule,
  FEE_SCHEDULE,
  INTERNAL_FEE_SCHEDULE,
  LIMITS,
  RECHARGE_FEE_SCHEDULE,
  WITHDRAWAL_FEE_SCHEDULE,
  MERCHANT_FEE_SCHEDULE,
  computeFee,
  estimateProviderFee,
} from '../../config/fees.js';
import type { Executor, Tx } from '../../db/index.js';
import { platformSettings } from '../../db/schema.js';
import { badRequest, conflict } from '../../lib/errors.js';

const CACHE_TTL_MS = 5_000;

// ---------- Interrupteurs ----------

export const switchSchema = z.object({ enabled: z.boolean(), message: z.string().trim().max(280).default('') });
export type Switch = z.infer<typeof switchSchema>;

export const controlsSchema = z.object({
  maintenance: switchSchema,
  tmoney: switchSchema,
  flooz: switchSchema,
  bridge: switchSchema,
  recharge: switchSchema,
  internal: switchSchema,
  withdrawal: switchSchema,
  /** Contrôle maître du portefeuille interne (solde ViraChap). Valeur de départ : ENABLE_INTERNAL_BALANCE. */
  wallet: switchSchema,
  /** Paiement marchand par QR code. */
  merchantQr: switchSchema,
});
export type Controls = z.infer<typeof controlsSchema>;

const on = (): Switch => ({ enabled: true, message: '' });
export const DEFAULT_CONTROLS: Controls = {
  maintenance: { enabled: false, message: '' },
  tmoney: on(),
  flooz: on(),
  bridge: on(),
  recharge: on(),
  internal: on(),
  withdrawal: on(),
  wallet: { enabled: false, message: '' },
  merchantQr: on(),
};

// ---------- Tarifs et plafonds ----------

const int = (min: number, max: number) => z.number().int().min(min).max(max);
export const feeSchema = z.object({
  /** Pourcentage en points de base (700 = 7 %). */
  bps: int(0, 5_000),
  fixedFee: int(0, 100_000),
  minFee: int(0, 100_000),
});
export type FeeSetting = z.infer<typeof feeSchema>;

export const feesSchema = z.object({ bridge: feeSchema, recharge: feeSchema, internal: feeSchema, withdrawal: feeSchema, merchantQr: feeSchema });
export type Fees = z.infer<typeof feesSchema>;

export const limitsShape = {
  minAmount: int(1, 1_000_000),
  maxPerTransaction: int(1, 100_000_000),
  maxPerDay: int(1, 1_000_000_000),
  rechargeMin: int(1, 1_000_000),
  internalMin: int(1, 1_000_000),
  withdrawalMin: int(1, 1_000_000),
  /** Radar : retrait à partir de ce montant sur un compte de moins de 24 h. */
  newAccountWithdrawalAlert: int(0, 100_000_000),
};
export const limitsSchema = z
  .object(limitsShape)
  .refine((l) => l.maxPerTransaction >= Math.max(l.minAmount, l.rechargeMin, l.internalMin, l.withdrawalMin), {
    message: 'Le maximum par transaction doit être supérieur aux minimums',
    path: ['maxPerTransaction'],
  })
  .refine((l) => l.maxPerDay >= l.maxPerTransaction, { message: 'Le plafond journalier doit être ≥ au maximum par transaction', path: ['maxPerDay'] });
export type Limits = z.infer<typeof limitsSchema>;

const fromSchedule = (s: FeeSchedule): FeeSetting => ({ bps: s.tiers[0]!.bps, fixedFee: s.fixedFee, minFee: s.minFee });
export const DEFAULT_FEES: Fees = {
  bridge: fromSchedule(FEE_SCHEDULE),
  recharge: fromSchedule(RECHARGE_FEE_SCHEDULE),
  internal: fromSchedule(INTERNAL_FEE_SCHEDULE),
  withdrawal: fromSchedule(WITHDRAWAL_FEE_SCHEDULE),
  merchantQr: fromSchedule(MERCHANT_FEE_SCHEDULE),
};
export const DEFAULT_LIMITS: Limits = {
  minAmount: LIMITS.minAmount,
  maxPerTransaction: LIMITS.maxPerTransaction,
  maxPerDay: LIMITS.maxPerDay,
  rechargeMin: BALANCE_LIMITS.recharge.min,
  internalMin: BALANCE_LIMITS.internal.min,
  withdrawalMin: BALANCE_LIMITS.withdrawal.min,
  newAccountWithdrawalAlert: 50_000,
};

export interface PlatformSettings {
  controls: Controls;
  /** L'interrupteur du portefeuille a-t-il déjà été réglé depuis /admin ? (sinon : valeur de ENABLE_INTERNAL_BALANCE) */
  walletSwitchSet: boolean;
  fees: Fees;
  limits: Limits;
  updatedAt: Record<SettingKey, string | null>;
}
export const DEFAULT_SETTINGS: PlatformSettings = {
  controls: DEFAULT_CONTROLS,
  walletSwitchSet: false,
  fees: DEFAULT_FEES,
  limits: DEFAULT_LIMITS,
  updatedAt: { controls: null, fees: null, limits: null },
};

const KEYS = ['controls', 'fees', 'limits'] as const;
export type SettingKey = (typeof KEYS)[number];

export const scheduleOf = (f: FeeSetting): FeeSchedule => ({
  tiers: [{ upTo: Number.MAX_SAFE_INTEGER, bps: f.bps }],
  fixedFee: f.fixedFee,
  minFee: f.minFee,
  maxFee: Number.MAX_SAFE_INTEGER,
});

/** Fusion profonde (objets seulement) : un PATCH ne change que ce qu'il nomme. */
export function deepMerge<T>(base: T, patch: unknown): T {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return (patch === undefined ? base : patch) as T;
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  for (const [k, v] of Object.entries(patch as Record<string, unknown>)) {
    if (v === undefined) continue;
    const cur = out[k];
    out[k] = cur && typeof cur === 'object' && !Array.isArray(cur) && v && typeof v === 'object' && !Array.isArray(v) ? deepMerge(cur, v) : v;
  }
  return out as T;
}

/** Valeur stockée illisible (schéma changé...) : on retombe sur les valeurs par défaut, champ par champ. */
function readStored<T>(schema: z.ZodType<T>, defaults: T, stored: unknown): T {
  const r = schema.safeParse(deepMerge(defaults, stored));
  return r.success ? r.data : defaults;
}

export class SettingsStore {
  private cache: { at: number; value: PlatformSettings } | null = null;

  constructor(
    private readonly db: Executor,
    /** Valeur de départ de l'interrupteur du portefeuille (ENABLE_INTERNAL_BALANCE). */
    private readonly walletDefault = false,
  ) {}

  async get(): Promise<PlatformSettings> {
    if (this.cache && Date.now() - this.cache.at < CACHE_TTL_MS) return this.cache.value;
    const value = await loadSettings(this.db, this.walletDefault);
    this.cache = { at: Date.now(), value };
    return value;
  }

  invalidate() {
    this.cache = null;
  }
}

export async function loadSettings(db: Executor, walletDefault = false): Promise<PlatformSettings> {
  const rows = await db.select().from(platformSettings).where(inArray(platformSettings.key, [...KEYS]));
  const by = new Map(rows.map((r) => [r.key, r]));
  const storedControls = by.get('controls')?.value as Record<string, unknown> | undefined;
  const controlDefaults: Controls = { ...DEFAULT_CONTROLS, wallet: { enabled: walletDefault, message: '' } };
  return {
    controls: readStored(controlsSchema, controlDefaults, storedControls),
    walletSwitchSet: !!storedControls && typeof storedControls === 'object' && 'wallet' in storedControls,
    fees: readStored(feesSchema, DEFAULT_FEES, by.get('fees')?.value),
    limits: readStored(limitsSchema, DEFAULT_LIMITS, by.get('limits')?.value),
    updatedAt: {
      controls: by.get('controls')?.updatedAt.toISOString() ?? null,
      fees: by.get('fees')?.updatedAt.toISOString() ?? null,
      limits: by.get('limits')?.updatedAt.toISOString() ?? null,
    },
  };
}

/** Écrit une clé (dans la transaction de l'appelant, qui écrit aussi le journal d'audit). */
export async function saveSetting(tx: Tx, key: SettingKey, value: unknown, adminId: string) {
  const now = new Date();
  await tx
    .insert(platformSettings)
    .values({ key, value, updatedBy: adminId, updatedAt: now })
    .onConflictDoUpdate({ target: platformSettings.key, set: { value, updatedBy: adminId, updatedAt: now } });
}

/** Fusionne un PATCH partiel et le valide (400 avec le détail des champs refusés). */
export function mergeValidated<T>(schema: z.ZodType<T>, current: T, patch: unknown, what: string): T {
  const r = schema.safeParse(deepMerge(current, patch));
  if (!r.success) {
    throw badRequest('INVALID_SETTINGS', `${what} invalides`, { issues: r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) });
  }
  return r.data;
}

// ---------- Garde-fou : tarif sous le coût MoneyFusion ----------

export type FeeOp = keyof Fees;

/** Coût agrégateur estimé d'une opération (le pont paie un encaissement ET un versement). */
export function providerCostOf(op: FeeOp, amount: number, fee: number): number {
  switch (op) {
    case 'bridge':
    case 'merchantQr':
      // Le paiement QR suit le même chemin que le pont : encaissement du payeur, versement au marchand.
      return estimateProviderFee('COLLECT', amount + fee) + estimateProviderFee('PAYOUT', amount);
    case 'recharge':
      return estimateProviderFee('COLLECT', amount + fee);
    case 'withdrawal':
      return estimateProviderFee('PAYOUT', amount);
    case 'internal':
      return 0;
  }
}

/** Montants témoins : du minimum au maximum par transaction. */
export function sampleAmounts(limits: Limits, op: FeeOp): number[] {
  const min = op === 'bridge' || op === 'merchantQr' ? limits.minAmount : op === 'recharge' ? limits.rechargeMin : op === 'internal' ? limits.internalMin : limits.withdrawalMin;
  return [...new Set([min, 1_000, 5_000, 10_000, 50_000, 100_000, limits.maxPerTransaction].filter((a) => a >= min && a <= limits.maxPerTransaction))];
}

export interface BelowCost {
  op: FeeOp;
  amount: number;
  fee: number;
  providerCost: number;
}

/** Opérations où les frais (après réduction éventuelle de `discountPercent` %) ne couvrent pas MoneyFusion. */
export function belowCost(fees: Fees, limits: Limits, ops: FeeOp[] = ['bridge', 'recharge', 'withdrawal', 'internal', 'merchantQr'], discountPercent = 0): BelowCost[] {
  const out: BelowCost[] = [];
  for (const op of ops) {
    for (const amount of sampleAmounts(limits, op)) {
      const full = computeFee(amount, scheduleOf(fees[op]));
      const fee = full - Math.floor((full * discountPercent) / 100);
      const providerCost = providerCostOf(op, amount, fee);
      if (fee < providerCost) {
        out.push({ op, amount, fee, providerCost });
        break; // un exemple par opération suffit
      }
    }
  }
  return out;
}

export function assertCoversCost(fees: Fees, limits: Limits, confirmed: boolean, ops?: FeeOp[], discountPercent = 0): BelowCost[] {
  const issues = belowCost(fees, limits, ops, discountPercent);
  if (issues.length && !confirmed) {
    throw conflict('BELOW_PROVIDER_COST', 'Ces frais ne couvrent pas le coût MoneyFusion : confirmez pour appliquer quand même', { belowCost: issues });
  }
  return issues;
}

// ---------- Vue publique ----------

/** Ce que l'appli peut afficher : tarifs et plafonds en vigueur. */
export function publicPricing(s: PlatformSettings) {
  return {
    currency: 'XOF' as const,
    fees: s.fees,
    limits: {
      minAmount: s.limits.minAmount,
      maxPerTransaction: s.limits.maxPerTransaction,
      maxPerDay: s.limits.maxPerDay,
      rechargeMin: s.limits.rechargeMin,
      internalMin: s.limits.internalMin,
      withdrawalMin: s.limits.withdrawalMin,
    },
  };
}
