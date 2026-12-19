/**
 * Money-movement orchestration: collection -> payout -> (refund), with provider failover.
 *
 * Safety invariants:
 *  1. All state changes happen in DB transactions holding a row lock on the transfer (SELECT ... FOR UPDATE).
 *  2. At most one non-FAILED provider operation ("leg") per (transfer, kind) — partial unique index.
 *     A new attempt on another provider is only created once every previous leg of that kind is FAILED.
 *  3. Ambiguous outcomes (timeout after send) mark the leg UNKNOWN and NEVER fail over; the reconciler
 *     asks the provider (getStatus) and only a confirmed failure allows another attempt.
 *  4. Network calls are never made while holding DB locks.
 *  5. Webhook payloads are never trusted for state: status always comes from provider.getStatus.
 */
import { and, eq, inArray, lt, or, sql } from 'drizzle-orm';
import type { FastifyBaseLogger } from 'fastify';
import type { Network } from '../../config/networks.js';
import type { DB, Tx } from '../../db/index.js';
import { type LegKind, providerOperations, transfers } from '../../db/schema.js';
import type { ProviderRouter } from '../../providers/router.js';
import { type PaymentProvider, ProviderError, type ProviderOpStatus, ProviderTemporarilyDown } from '../../providers/types.js';
import { creditRecharge, refundWithdrawal } from '../balance/settle.js';
import { releaseAdminPayout } from '../admin/payoutSettle.js';
import { estimateProviderFee } from '../../config/fees.js';
import { ACCOUNTS, postJournal } from './ledger.js';
import { note, type TransferRow, transition } from './state.js';

export type LegRow = typeof providerOperations.$inferSelect;

export interface ProcessorOptions {
  /** Ambiguous legs with no provider record after this delay: collections fail, payouts go to manual review. */
  ambiguousTimeoutMs: number;
  /** Pending collections (customer never confirmed) expire after this delay. */
  collectionTimeoutMs: number;
}

const EXPIRED_LOCALLY = 'EXPIRED_LOCALLY';
/** Échec « fournisseur en maintenance » : rien n'a bougé, on pourra réessayer chez lui. */
const TEMPORARY = 'TEMPORARY';
/** Délai avant de réessayer un fournisseur en maintenance. */
const TEMP_RETRY_AFTER_MS = 2 * 60_000;
/** Au-delà, on arrête d'attendre : versement abandonné (remboursement), ou revue manuelle pour un remboursement. */
const TEMP_RETRY_WINDOW_MS = 12 * 60 * 60_000;
const isTemporary = (l: LegRow) => l.status === 'FAILED' && !!l.error?.startsWith(TEMPORARY);

function legTarget(t: TransferRow, kind: LegKind): { network: Network; msisdn: string; amount: number } {
  if (kind === 'COLLECT') return { network: t.fromNetwork, msisdn: t.sourceMsisdn, amount: t.total };
  if (kind === 'PAYOUT') return { network: t.toNetwork, msisdn: t.recipientMsisdn, amount: t.receive };
  return { network: t.fromNetwork, msisdn: t.sourceMsisdn, amount: t.total }; // REFUND: full amount incl. fee
}

const expectedStatus: Record<LegKind, TransferRow['status']> = {
  COLLECT: 'PENDING_COLLECTION',
  PAYOUT: 'PAYOUT_PENDING',
  REFUND: 'REFUNDING',
};

export class TransferProcessor {
  /** In-process guard against launching the same leg twice concurrently (the DB index is the real guard). */
  private readonly inflight = new Set<string>();

  constructor(
    private readonly db: DB,
    private readonly router: ProviderRouter,
    private readonly log: FastifyBaseLogger,
    private readonly opts: ProcessorOptions,
  ) {}

  private async lockTransfer(tx: Tx, id: string): Promise<TransferRow | undefined> {
    const [t] = await tx.select().from(transfers).where(eq(transfers.id, id)).for('update');
    return t;
  }

  /**
   * Starts (or continues after a confirmed failure) a leg, trying providers in priority order.
   * No-op if the transfer is not in the expected state or a leg of this kind is already active.
   */
  async startLeg(transferId: string, kind: LegKind): Promise<void> {
    const key = `${transferId}:${kind}`;
    if (this.inflight.has(key)) return;
    this.inflight.add(key);
    try {
      await this.runLeg(transferId, kind);
    } finally {
      this.inflight.delete(key);
    }
  }

  private async runLeg(transferId: string, kind: LegKind): Promise<void> {
    for (let guard = 0; guard < 10; guard++) {
      const plan = await this.db.transaction(async (tx) => {
        let t = await this.lockTransfer(tx, transferId);
        if (!t) return null;
        if (kind === 'PAYOUT' && t.type === 'RECHARGE') return null; // une recharge n'a pas de versement
        if (kind === 'PAYOUT' && t.status === 'COLLECTED') t = await transition(tx, t, 'PAYOUT_PENDING', 'Paiement du destinataire lancé');
        if (t.status !== expectedStatus[kind] || t.needsReview) return null;
        const legs = await tx
          .select()
          .from(providerOperations)
          .where(and(eq(providerOperations.transferId, transferId), eq(providerOperations.kind, kind)));
        if (legs.some((l) => l.status !== 'FAILED')) return null; // already in progress or done
        // Un fournisseur en maintenance redevient candidat après un délai ; les autres échecs l'excluent.
        const retryFrom = Date.now() - TEMP_RETRY_AFTER_MS;
        const failedProviders = legs.filter((l) => !isTemporary(l) || l.updatedAt.getTime() > retryFrom).map((l) => l.provider);
        const target = legTarget(t, kind);
        const [provider] = this.router.candidates(kind, target.network, failedProviders);
        if (!provider) {
          return { exhausted: true as const, t, waitForProviders: this.router.anyCapable(kind, target.network, failedProviders) };
        }
        const [leg] = await tx
          .insert(providerOperations)
          .values({ transferId, kind, provider: provider.name, network: target.network, msisdn: target.msisdn, amount: target.amount, status: 'PENDING' })
          .returning();
        if (legs.length > 0) await note(tx, t, `Bascule ${kind} vers ${provider.name}`, { provider: provider.name, previous: failedProviders });
        return { exhausted: false as const, t, leg: leg!, provider };
      });
      if (!plan) return;
      if (plan.exhausted) {
        await this.onExhausted(transferId, kind, plan.waitForProviders);
        return;
      }
      const done = await this.callProvider(plan.t, plan.leg, plan.provider);
      if (done) return;
      // else: definitive non-acceptance on this provider -> loop to the next one
    }
  }

  /** Returns true when the leg was accepted or is ambiguous (stop), false when it may fail over. */
  private async callProvider(t: TransferRow, leg: LegRow, provider: PaymentProvider): Promise<boolean> {
    const req = {
      reference: leg.id,
      transferId: t.id,
      network: leg.network,
      msisdn: leg.msisdn,
      amount: leg.amount,
      currency: 'XOF' as const,
      description:
        leg.kind === 'COLLECT' ? `ViraChap transfert ${t.id.slice(0, 8)}` : leg.kind === 'PAYOUT' ? `ViraChap reception ${t.id.slice(0, 8)}` : `ViraChap remboursement ${t.id.slice(0, 8)}`,
    };
    try {
      const acc = await this.router.execute(provider, leg.kind, req);
      await this.db.transaction(async (tx) => {
        const [l] = await tx.select().from(providerOperations).where(eq(providerOperations.id, leg.id)).for('update');
        if (!l) return;
        await tx
          .update(providerOperations)
          .set({ providerRef: l.providerRef ?? acc.providerRef, providerStatus: acc.status.toLowerCase(), updatedAt: new Date() })
          .where(eq(providerOperations.id, leg.id));
        if (leg.kind === 'COLLECT' && acc.checkoutUrl) {
          await tx.update(transfers).set({ paymentUrl: acc.checkoutUrl, updatedAt: new Date() }).where(eq(transfers.id, t.id));
        }
      });
      this.log.info({ transferId: t.id, legId: leg.id, provider: provider.name, kind: leg.kind }, 'provider accepted operation');
      if (acc.status !== 'PENDING') await this.applyLegOutcome(leg.id, acc.status);
      return true;
    } catch (err) {
      const pe = err instanceof ProviderError ? err : new ProviderError('AMBIGUOUS', String(err));
      if (pe.kind === 'AMBIGUOUS') {
        await this.db.transaction(async (tx) => {
          const tt = await this.lockTransfer(tx, t.id);
          await tx
            .update(providerOperations)
            .set({ status: 'UNKNOWN', error: pe.message.slice(0, 500), updatedAt: new Date() })
            .where(and(eq(providerOperations.id, leg.id), eq(providerOperations.status, 'PENDING')));
          if (tt) await note(tx, tt, `Résultat incertain chez ${provider.name} (${leg.kind}) : vérification en cours, aucune bascule`, { legId: leg.id });
        });
        this.log.warn({ transferId: t.id, legId: leg.id, provider: provider.name, err: pe.message }, 'ambiguous provider outcome; will reconcile');
        return true;
      }
      // UNAVAILABLE or REJECTED: the provider did not accept this movement. Safe to try the next one.
      const temporary = pe instanceof ProviderTemporarilyDown;
      await this.db
        .update(providerOperations)
        .set({ status: 'FAILED', error: `${temporary ? TEMPORARY : pe.kind}: ${pe.message}`.slice(0, 500), updatedAt: new Date() })
        .where(and(eq(providerOperations.id, leg.id), eq(providerOperations.status, 'PENDING')));
      this.log.warn({ transferId: t.id, legId: leg.id, provider: provider.name, kind: pe.kind, err: pe.message }, 'provider did not accept; failing over');
      return false;
    }
  }

  private async onExhausted(transferId: string, kind: LegKind, waitForProviders: boolean): Promise<void> {
    let next: LegKind | null = null;
    await this.db.transaction(async (tx) => {
      const t = await this.lockTransfer(tx, transferId);
      if (!t || t.status !== expectedStatus[kind]) return;
      if (kind !== 'COLLECT') {
        // Fournisseur en maintenance : l'argent est déjà encaissé, on patiente et le réconciliateur réessaie.
        const legs = await tx.select().from(providerOperations).where(and(eq(providerOperations.transferId, transferId), eq(providerOperations.kind, kind)));
        const temps = legs.filter(isTemporary);
        const first = Math.min(...temps.map((l) => l.createdAt.getTime()));
        if (temps.length > 0 && Date.now() - first < TEMP_RETRY_WINDOW_MS) {
          if (temps.length === 1) await note(tx, t, `${kind === 'PAYOUT' ? 'Versement' : 'Remboursement'} en attente : agrégateur momentanément indisponible, nouvel essai automatique`);
          await tx.update(transfers).set({ updatedAt: new Date() }).where(eq(transfers.id, t.id));
          return;
        }
      }
      if (kind === 'COLLECT') {
        await transition(tx, t, 'FAILED', 'Aucun agrégateur disponible pour l’encaissement', { failureReason: 'PROVIDERS_UNAVAILABLE' });
      } else if (waitForProviders) {
        // Capable providers exist but their circuits are open: the reconciler retries later.
        await note(tx, t, `${kind} en attente : agrégateurs temporairement indisponibles`);
      } else if (kind === 'PAYOUT' && t.type === 'WITHDRAWAL') {
        // Retrait du solde : rien à rembourser chez un agrégateur, l'argent revient sur le solde ViraChap.
        const r = await transition(tx, t, 'REFUNDING', 'Retrait impossible sur tous les agrégateurs : solde recrédité', { failureReason: 'PAYOUT_FAILED' });
        await refundWithdrawal(tx, r);
        await transition(tx, r, 'REFUNDED', `Solde ViraChap recrédité de ${t.total} FCFA`);
      } else if (kind === 'PAYOUT' && t.type === 'ADMIN_PAYOUT') {
        // Versement /admin : personne à rembourser, la réservation revient au bénéfice disponible.
        const r = await transition(tx, t, 'REFUNDING', 'Versement impossible sur tous les agrégateurs : réservation libérée', { failureReason: 'PAYOUT_FAILED' });
        await releaseAdminPayout(tx, r);
        await transition(tx, r, 'REFUNDED', `${t.receive} FCFA rendus au bénéfice disponible`);
      } else if (kind === 'PAYOUT') {
        await transition(tx, t, 'REFUNDING', 'Paiement impossible sur tous les agrégateurs : remboursement', { failureReason: 'PAYOUT_FAILED' });
        next = 'REFUND';
      } else {
        await tx.update(transfers).set({ needsReview: true, updatedAt: new Date() }).where(eq(transfers.id, t.id));
        await note(tx, t, 'Remboursement impossible automatiquement : revue manuelle requise');
        this.log.error({ transferId }, 'refund failed on all providers: manual review');
      }
    });
    if (next) await this.startLeg(transferId, next);
  }

  /**
   * Applies a CONFIRMED provider outcome (from getStatus or a synchronous provider answer) to a leg and
   * advances the transfer. Idempotent: terminal legs are never changed again (except a locally expired
   * collection later confirmed paid, which triggers a refund).
   */
  async applyLegOutcome(legId: string, status: Exclude<ProviderOpStatus, 'PENDING'>, info: { amount?: number; providerStatus?: string; fee?: number } = {}): Promise<void> {
    let next: LegKind | null = null;
    let transferId = '';
    await this.db.transaction(async (tx) => {
      const [legPeek] = await tx.select().from(providerOperations).where(eq(providerOperations.id, legId));
      if (!legPeek) return;
      transferId = legPeek.transferId;
      // Lock order: transfer then leg (same everywhere) to avoid deadlocks.
      let t = await this.lockTransfer(tx, legPeek.transferId);
      const [leg] = await tx.select().from(providerOperations).where(eq(providerOperations.id, legId)).for('update');
      if (!t || !leg) return;

      const lateCollection = leg.kind === 'COLLECT' && leg.status === 'FAILED' && leg.error === EXPIRED_LOCALLY && status === 'SUCCEEDED';
      if ((leg.status === 'SUCCEEDED' || leg.status === 'FAILED') && !lateCollection) return; // already applied

      if (status === 'SUCCEEDED' && info.amount !== undefined && info.amount < leg.amount) {
        await tx.update(transfers).set({ needsReview: true, updatedAt: new Date() }).where(eq(transfers.id, t.id));
        await note(tx, t, 'Montant confirmé inférieur au montant attendu : revue manuelle', { expected: leg.amount, got: info.amount, legId });
        return;
      }

      await tx
        .update(providerOperations)
        .set({
          status,
          providerStatus: info.providerStatus ?? status.toLowerCase(),
          updatedAt: new Date(),
          ...(lateCollection ? { error: null } : {}),
          // Frais de l'agrégateur : réels s'il les donne, sinon estimés (tableau de bord admin, trésorerie).
          ...(status === 'SUCCEEDED' ? { providerFee: info.fee ?? estimateProviderFee(leg.kind, leg.amount), providerFeeEstimated: info.fee === undefined } : {}),
        })
        .where(eq(providerOperations.id, leg.id));

      const clearing = ACCOUNTS.providerClearing(leg.provider);
      switch (leg.kind) {
        case 'COLLECT':
          if (status === 'SUCCEEDED') {
            await postJournal(tx, { transferId: t.id, kind: 'COLLECTION', debit: clearing, credit: ACCOUNTS.customerFunds, amount: t.total, operationId: leg.id });
            if (t.status === 'PENDING_COLLECTION' && t.type === 'RECHARGE') {
              t = await transition(tx, t, 'COLLECTED', `Encaissement confirmé (${leg.provider})`, { paymentUrl: null, data: { provider: leg.provider } });
              await creditRecharge(tx, t, leg.id);
              await transition(tx, t, 'COMPLETED', `Solde ViraChap crédité de ${t.receive} FCFA`);
            } else if (t.status === 'PENDING_COLLECTION') {
              t = await transition(tx, t, 'COLLECTED', `Encaissement confirmé (${leg.provider})`, { paymentUrl: null, data: { provider: leg.provider } });
              next = 'PAYOUT';
            } else if (t.status === 'FAILED') {
              t = await transition(tx, t, 'REFUNDING', 'Paiement reçu après expiration : remboursement', { data: { provider: leg.provider } });
              next = 'REFUND';
            } else {
              await tx.update(transfers).set({ needsReview: true }).where(eq(transfers.id, t.id));
              await note(tx, t, 'Encaissement inattendu : revue manuelle', { legId });
            }
          } else if (t.status === 'PENDING_COLLECTION') {
            await transition(tx, t, 'FAILED', `Encaissement échoué ou annulé (${leg.provider})`, { failureReason: 'COLLECTION_FAILED', paymentUrl: null });
          }
          break;
        case 'PAYOUT':
          if (status === 'SUCCEEDED') {
            // Versement /admin : l'argent sort des versements réservés, pas de l'argent des clients.
            const payFrom = t.type === 'ADMIN_PAYOUT' ? ACCOUNTS.adminPayoutsInFlight : ACCOUNTS.customerFunds;
            await postJournal(tx, { transferId: t.id, kind: 'PAYOUT', debit: payFrom, credit: clearing, amount: t.receive, operationId: leg.id });
            await postJournal(tx, { transferId: t.id, kind: 'FEE', debit: ACCOUNTS.customerFunds, credit: ACCOUNTS.feeRevenue, amount: t.fee, operationId: leg.id });
            if (t.status === 'PAYOUT_PENDING') await transition(tx, t, 'COMPLETED', `Destinataire payé (${leg.provider})`, { data: { provider: leg.provider } });
            else await note(tx, t, 'Paiement confirmé dans un état inattendu', { legId });
          } else {
            await note(tx, t, `Paiement échoué chez ${leg.provider}`, { legId });
            next = 'PAYOUT'; // next provider, or refund when exhausted
          }
          break;
        case 'REFUND':
          if (status === 'SUCCEEDED') {
            await postJournal(tx, { transferId: t.id, kind: 'REFUND', debit: ACCOUNTS.customerFunds, credit: clearing, amount: t.total, operationId: leg.id });
            if (t.status === 'REFUNDING') await transition(tx, t, 'REFUNDED', `Remboursé (${leg.provider})`, { data: { provider: leg.provider } });
          } else {
            await note(tx, t, `Remboursement échoué chez ${leg.provider}`, { legId });
            next = 'REFUND';
          }
          break;
      }
    });
    if (next && transferId) await this.startLeg(transferId, next);
  }

  /** Asks the provider for the truth about one leg and applies it. Used by webhooks and the reconciler. */
  async reconcileLeg(legId: string): Promise<void> {
    const [leg] = await this.db.select().from(providerOperations).where(eq(providerOperations.id, legId));
    if (!leg) return;
    const provider = this.router.get(leg.provider);
    if (!provider) {
      this.log.error({ legId, provider: leg.provider }, 'leg provider is not configured anymore');
      return;
    }
    const st = await this.router.status(provider, { kind: leg.kind, reference: leg.id, providerRef: leg.providerRef });
    await this.db
      .update(providerOperations)
      .set({
        lastCheckedAt: new Date(),
        ...(st.providerStatus ? { providerStatus: st.providerStatus } : {}),
        ...(!leg.providerRef && st.providerRef ? { providerRef: st.providerRef } : {}),
        // An ambiguous leg found PENDING at the provider is in fact accepted.
        ...(leg.status === 'UNKNOWN' && st.status === 'PENDING' ? { status: 'PENDING' as const } : {}),
      })
      .where(eq(providerOperations.id, leg.id));

    if (st.status === 'SUCCEEDED' || st.status === 'FAILED') {
      await this.applyLegOutcome(leg.id, st.status, { ...(st.amount !== undefined ? { amount: st.amount } : {}), ...(st.providerStatus ? { providerStatus: st.providerStatus } : {}), ...(st.fee !== undefined ? { fee: st.fee } : {}) });
      return;
    }
    const age = Date.now() - leg.createdAt.getTime();
    if (st.status === 'UNKNOWN' && leg.status === 'UNKNOWN' && age > this.opts.ambiguousTimeoutMs) {
      if (leg.kind === 'COLLECT') {
        // No provider record: the payer never got a checkout -> nothing collected.
        await this.applyLegOutcome(leg.id, 'FAILED', { providerStatus: 'not_found' });
      } else {
        await this.flagReview(leg.transferId, `Opération ${leg.kind} introuvable chez ${leg.provider} : revue manuelle (aucune nouvelle tentative)`);
      }
      return;
    }
    if (leg.kind === 'COLLECT' && leg.status === 'PENDING' && st.status === 'PENDING' && age > this.opts.collectionTimeoutMs) {
      await this.expireCollection(leg.id);
    }
  }

  private async expireCollection(legId: string) {
    await this.db.transaction(async (tx) => {
      const [peek] = await tx.select().from(providerOperations).where(eq(providerOperations.id, legId));
      if (!peek) return;
      const t = await this.lockTransfer(tx, peek.transferId);
      const [leg] = await tx.select().from(providerOperations).where(eq(providerOperations.id, legId)).for('update');
      if (!t || !leg || leg.status !== 'PENDING' || t.status !== 'PENDING_COLLECTION') return;
      await tx.update(providerOperations).set({ status: 'FAILED', error: EXPIRED_LOCALLY, updatedAt: new Date() }).where(eq(providerOperations.id, legId));
      await transition(tx, t, 'FAILED', 'Paiement non confirmé à temps', { failureReason: 'COLLECTION_EXPIRED', paymentUrl: null });
    });
  }

  private async flagReview(transferId: string, text: string) {
    await this.db.transaction(async (tx) => {
      const t = await this.lockTransfer(tx, transferId);
      if (!t || t.needsReview) return;
      await tx.update(transfers).set({ needsReview: true, updatedAt: new Date() }).where(eq(transfers.id, transferId));
      await note(tx, t, text);
    });
    this.log.error({ transferId }, text);
  }

  /**
   * Reconciler pass: re-checks pending/ambiguous legs and resumes transfers stuck between steps
   * (crash, open circuits). Safe to run concurrently with webhooks.
   */
  async reconcileAll(minAgeMs = 60_000, limit = 100): Promise<{ legs: number; resumed: number }> {
    const cutoff = new Date(Date.now() - minAgeMs);
    const legs = await this.db
      .select({ id: providerOperations.id })
      .from(providerOperations)
      .where(
        and(
          inArray(providerOperations.status, ['PENDING', 'UNKNOWN']),
          or(sql`${providerOperations.lastCheckedAt} is null`, lt(providerOperations.lastCheckedAt, cutoff)),
          lt(providerOperations.createdAt, cutoff),
        ),
      )
      .limit(limit);
    for (const l of legs) {
      try {
        await this.reconcileLeg(l.id);
      } catch (err) {
        this.log.warn({ legId: l.id, err: (err as Error).message }, 'reconcile leg failed');
      }
    }
    const stuck = await this.db
      .select({ id: transfers.id, status: transfers.status })
      .from(transfers)
      .where(and(inArray(transfers.status, ['COLLECTED', 'PAYOUT_PENDING', 'REFUNDING']), eq(transfers.needsReview, false), lt(transfers.updatedAt, cutoff)))
      .limit(limit);
    let resumed = 0;
    for (const t of stuck) {
      const kind: LegKind = t.status === 'REFUNDING' ? 'REFUND' : 'PAYOUT';
      try {
        await this.startLeg(t.id, kind); // no-op if a leg is already active
        resumed++;
      } catch (err) {
        this.log.warn({ transferId: t.id, err: (err as Error).message }, 'resume transfer failed');
      }
    }
    return { legs: legs.length, resumed };
  }
}
