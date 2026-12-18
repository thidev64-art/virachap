/**
 * Codes promo : réduction en % des frais ViraChap (jamais du montant envoyé).
 *
 * - Une utilisation par utilisateur (index unique partiel) en plus du plafond global max_uses.
 * - L'utilisation est comptée à la création de l'opération, par un UPDATE atomique (jamais au-delà de max_uses
 *   même avec des requêtes simultanées), et rendue si l'opération échoue avant tout encaissement.
 * - applies_to = INTERNAL_TRANSFER : réservé aux envois internes, qui ne coûtent rien chez l'agrégateur.
 */
import { and, eq, sql } from 'drizzle-orm';
import type { Executor, Tx } from '../../db/index.js';
import { promoCodes, promoRedemptions, transfers } from '../../db/schema.js';
import { AppError, conflict } from '../../lib/errors.js';

export type PromoOp = 'bridge' | 'recharge' | 'internal' | 'withdrawal';
export type PromoRow = typeof promoCodes.$inferSelect;

export const PROMO_CODE_RE = /^[A-Z0-9_-]{3,32}$/;
export const normalizePromoCode = (code: string) => code.trim().toUpperCase();

const invalid = (code: string, message: string) => new AppError(422, code, message);

export const discountOf = (fee: number, percent: number) => Math.floor((fee * percent) / 100);

/** Code utilisable par cet utilisateur pour cette opération (sinon 422 avec la raison). */
export async function findUsablePromo(db: Executor, rawCode: string, userId: string | null, op: PromoOp): Promise<PromoRow> {
  const code = normalizePromoCode(rawCode);
  if (!userId) throw invalid('PROMO_LOGIN_REQUIRED', 'Connectez-vous pour utiliser un code promo');
  if (!PROMO_CODE_RE.test(code)) throw invalid('PROMO_INVALID', 'Code promo invalide');
  const [p] = await db.select().from(promoCodes).where(eq(promoCodes.code, code));
  if (!p || !p.isActive) throw invalid('PROMO_INVALID', 'Code promo invalide');
  if (p.expiresAt && p.expiresAt.getTime() <= Date.now()) throw invalid('PROMO_EXPIRED', 'Ce code promo a expiré');
  if (p.maxUses !== null && p.usedCount >= p.maxUses) throw invalid('PROMO_EXHAUSTED', 'Ce code promo a atteint son nombre maximum d’utilisations');
  if (p.appliesTo === 'INTERNAL_TRANSFER' && op !== 'internal') {
    throw invalid('PROMO_NOT_APPLICABLE', 'Ce code promo est réservé aux envois entre comptes ViraChap');
  }
  const [used] = await db
    .select({ id: promoRedemptions.id })
    .from(promoRedemptions)
    .where(and(eq(promoRedemptions.promoCodeId, p.id), eq(promoRedemptions.userId, userId), eq(promoRedemptions.status, 'ACTIVE')));
  if (used) throw invalid('PROMO_ALREADY_USED', 'Vous avez déjà utilisé ce code promo');
  return p;
}

/** Frais après réduction, pour un aperçu ou un devis. */
export async function priceWithPromo(db: Executor, fee: number, code: string | undefined, userId: string | null, op: PromoOp) {
  if (!code) return { fee, discount: 0, promo: null };
  const p = await findUsablePromo(db, code, userId, op);
  const discount = discountOf(fee, p.discountPercent);
  return { fee: fee - discount, discount, promo: p };
}

export const promoView = (p: PromoRow | null, discount: number) => (p ? { code: p.code, discountPercent: p.discountPercent, discount } : null);

/**
 * Compte une utilisation, dans la transaction qui crée l'opération. Le plafond global est vérifié par l'UPDATE
 * lui-même ; l'index unique partiel interdit une seconde utilisation active par le même utilisateur.
 */
export async function redeemPromo(
  tx: Tx,
  a: { promoCodeId: string; userId: string; discount: number; transferId?: string | null; balanceTxId?: string | null },
) {
  const bumped = await tx
    .update(promoCodes)
    .set({ usedCount: sql`${promoCodes.usedCount} + 1`, updatedAt: new Date() })
    .where(
      and(
        eq(promoCodes.id, a.promoCodeId),
        eq(promoCodes.isActive, true),
        sql`(${promoCodes.maxUses} is null or ${promoCodes.usedCount} < ${promoCodes.maxUses})`,
        sql`(${promoCodes.expiresAt} is null or ${promoCodes.expiresAt} > now())`,
      ),
    )
    .returning({ id: promoCodes.id });
  if (bumped.length === 0) throw conflict('PROMO_EXHAUSTED', 'Ce code promo n’est plus disponible');
  const ins = await tx
    .insert(promoRedemptions)
    .values({ promoCodeId: a.promoCodeId, userId: a.userId, discount: a.discount, transferId: a.transferId ?? null, balanceTxId: a.balanceTxId ?? null })
    .onConflictDoNothing()
    .returning({ id: promoRedemptions.id });
  if (ins.length === 0) throw conflict('PROMO_ALREADY_USED', 'Vous avez déjà utilisé ce code promo');
}

type TransferRow = typeof transfers.$inferSelect;

/**
 * Appelé à chaque changement de statut : l'utilisation est rendue si l'opération échoue avant encaissement
 * (encaissement refusé ou expiré), ou si un retrait n'aboutit pas (tout le débit revient sur le solde).
 */
export async function onPromoTransition(tx: Tx, before: TransferRow, after: TransferRow) {
  if (!after.promoCodeId) return;
  const failedBeforeCollection = before.status === 'PENDING_COLLECTION' && after.status === 'FAILED';
  const withdrawalUndone = after.type === 'WITHDRAWAL' && after.status === 'REFUNDED';
  if (!failedBeforeCollection && !withdrawalUndone) return;
  const released = await tx
    .update(promoRedemptions)
    .set({ status: 'RELEASED', updatedAt: new Date() })
    .where(and(eq(promoRedemptions.transferId, after.id), eq(promoRedemptions.status, 'ACTIVE')))
    .returning({ promoCodeId: promoRedemptions.promoCodeId });
  for (const r of released) {
    await tx
      .update(promoCodes)
      .set({ usedCount: sql`greatest(${promoCodes.usedCount} - 1, 0)`, updatedAt: new Date() })
      .where(eq(promoCodes.id, r.promoCodeId));
  }
}
