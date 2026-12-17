/**
 * Fee schedule and limits (XOF, integer amounts). Business values: TO VALIDATE with finance.
 * Fees are charged to the sender on top of the amount: total = amount + fee, receive = amount.
 */
export interface FeeTier {
  /** Inclusive upper bound of the amount for this tier. */
  upTo: number;
  /** Fee rate in basis points (100 bps = 1%). */
  bps: number;
}

export const FEE_SCHEDULE = {
  tiers: [
    { upTo: 5_000, bps: 150 },
    { upTo: 50_000, bps: 120 },
    { upTo: 200_000, bps: 100 },
    { upTo: Number.MAX_SAFE_INTEGER, bps: 80 },
  ] satisfies FeeTier[],
  minFee: 25,
  maxFee: 5_000,
};

/** Merchant payments: payer pays no fee in phase 2 scaffold (merchant commission TBD). */
export const MERCHANT_FEE_SCHEDULE = { tiers: [{ upTo: Number.MAX_SAFE_INTEGER, bps: 0 }] satisfies FeeTier[], minFee: 0, maxFee: 0 };

export const LIMITS = {
  // Minimum accepté par MoneyFusion (constaté le 2026-12-17).
  minAmount: 200,
  maxPerTransaction: 500_000,
  /** Sum of `total` of non-failed transfers created by a user since 00:00 Africa/Lome (= UTC). */
  maxPerDay: 2_000_000,
};

export const QUOTE_TTL_MS = 5 * 60 * 1000;

export function computeFee(amount: number, schedule: { tiers: FeeTier[]; minFee: number; maxFee: number } = FEE_SCHEDULE): number {
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error('amount must be a positive integer');
  const tier = schedule.tiers.find((t) => amount <= t.upTo) ?? schedule.tiers[schedule.tiers.length - 1]!;
  // Integer arithmetic, rounded up to the next franc.
  const raw = Math.ceil((amount * tier.bps) / 10_000);
  return Math.min(schedule.maxFee, Math.max(schedule.minFee, raw));
}
