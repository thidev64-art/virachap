/**
 * Fee schedule and limits (XOF, integer amounts). Business values: TO VALIDATE with finance.
 * Fees are charged to the sender on top of the amount: total = amount + fee, receive = amount.
 *
 * Tarif ViraChap (2026-12-17) : 7 % du montant + 50 FCFA fixes, sans plafond.
 * MoneyFusion prend 3,1 % de ce que paie l'expéditeur et 2,5 % du versement, soit ~5,8 % du montant :
 * les 7 % couvrent MoneyFusion, les 50 FCFA sont la part ViraChap. Un plafond ferait perdre de l'argent sur les gros envois.
 */
export interface FeeTier {
  /** Inclusive upper bound of the amount for this tier. */
  upTo: number;
  /** Fee rate in basis points (100 bps = 1%). */
  bps: number;
}

export interface FeeSchedule {
  tiers: FeeTier[];
  /** Part fixe ajoutée au pourcentage. */
  fixedFee: number;
  minFee: number;
  maxFee: number;
}

export const FEE_SCHEDULE: FeeSchedule = {
  tiers: [{ upTo: Number.MAX_SAFE_INTEGER, bps: 700 }],
  fixedFee: 50,
  minFee: 0,
  maxFee: Number.MAX_SAFE_INTEGER,
};

/**
 * Paiement marchand par QR : 7 % + 50 FCFA payés par le client (le marchand reçoit le montant exact).
 * Valeur par défaut seulement : le tarif en vigueur se règle dans /admin (platform_settings, fees.merchantQr).
 */
export const MERCHANT_FEE_SCHEDULE: FeeSchedule = {
  tiers: [{ upTo: Number.MAX_SAFE_INTEGER, bps: 700 }],
  fixedFee: 50,
  minFee: 0,
  maxFee: Number.MAX_SAFE_INTEGER,
};

export const LIMITS = {
  // Minimum accepté par MoneyFusion (constaté le 2026-12-17).
  minAmount: 200,
  maxPerTransaction: 500_000,
  /** Sum of `total` of non-failed transfers created by a user since 00:00 Africa/Lome (= UTC). */
  maxPerDay: 2_000_000,
};

export const QUOTE_TTL_MS = 5 * 60 * 1000;

/**
 * Portefeuille interne ViraChap (solde en FCFA). Coûts MoneyFusion : 3,1 % de ce que paie le client à
 * l'encaissement, 2,5 % du montant versé. Le retrait coûte 3,5 % + 50 FCFA pour que « recharger puis retirer »
 * ne revienne pas moins cher que le pont direct (7 % + 50 FCFA).
 */
export const RECHARGE_FEE_SCHEDULE: FeeSchedule = { tiers: [{ upTo: Number.MAX_SAFE_INTEGER, bps: 350 }], fixedFee: 0, minFee: 25, maxFee: Number.MAX_SAFE_INTEGER };
export const INTERNAL_FEE_SCHEDULE: FeeSchedule = { tiers: [{ upTo: Number.MAX_SAFE_INTEGER, bps: 100 }], fixedFee: 0, minFee: 25, maxFee: Number.MAX_SAFE_INTEGER };
export const WITHDRAWAL_FEE_SCHEDULE: FeeSchedule = { tiers: [{ upTo: Number.MAX_SAFE_INTEGER, bps: 350 }], fixedFee: 50, minFee: 0, maxFee: Number.MAX_SAFE_INTEGER };

/** Montants minimum / maximum par opération du portefeuille (FCFA). */
export const BALANCE_LIMITS = {
  /** Minimum d'encaissement MoneyFusion. */
  recharge: { min: 200, max: LIMITS.maxPerTransaction },
  internal: { min: 100, max: LIMITS.maxPerTransaction },
  withdrawal: { min: 200, max: LIMITS.maxPerTransaction },
};

/**
 * Coût de l'agrégateur, quand il ne donne pas ses frais réels (MoneyFusion ne les donne qu'à l'encaissement) :
 * en points de base du montant de l'opération (encaissement : ce que paie le client ; versement : le montant versé).
 */
export const PROVIDER_COSTS = { collectBps: 310, payoutBps: 250 } as const;

export function estimateProviderFee(kind: 'COLLECT' | 'PAYOUT' | 'REFUND', amount: number): number {
  const bps = kind === 'COLLECT' ? PROVIDER_COSTS.collectBps : PROVIDER_COSTS.payoutBps;
  return Math.ceil((amount * bps) / 10_000);
}

/** Toute la tarification au même endroit. */
export const FEES_CONFIG = {
  bridge: FEE_SCHEDULE,
  merchant: MERCHANT_FEE_SCHEDULE,
  recharge: RECHARGE_FEE_SCHEDULE,
  internal: INTERNAL_FEE_SCHEDULE,
  withdrawal: WITHDRAWAL_FEE_SCHEDULE,
} as const;

export function computeFee(amount: number, schedule: FeeSchedule = FEE_SCHEDULE): number {
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error('amount must be a positive integer');
  const tier = schedule.tiers.find((t) => amount <= t.upTo) ?? schedule.tiers[schedule.tiers.length - 1]!;
  // Integer arithmetic, rounded up to the next franc.
  const raw = Math.ceil((amount * tier.bps) / 10_000) + schedule.fixedFee;
  return Math.min(schedule.maxFee, Math.max(schedule.minFee, raw));
}
