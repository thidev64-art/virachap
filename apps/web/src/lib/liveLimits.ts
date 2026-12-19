/**
 * Derniers plafonds connus (GET /v1/pricing), lisibles hors React sans dépendre du client API :
 * les messages d'erreur affichent ainsi le plafond en vigueur. Mis à jour par state/platform.ts.
 */
export const liveLimits = { minAmount: 200, maxPerTransaction: 500_000, maxPerDay: 2_000_000 };

export function setLiveLimits(l: { minAmount: number; maxPerTransaction: number; maxPerDay: number }) {
  liveLimits.minAmount = l.minAmount;
  liveLimits.maxPerTransaction = l.maxPerTransaction;
  liveLimits.maxPerDay = l.maxPerDay;
}
