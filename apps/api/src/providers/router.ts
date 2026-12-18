import type { Network } from '../config/networks.js';
import {
  type MoneyRequest,
  type OperationKind,
  type PaymentProvider,
  type ProviderAcceptance,
  ProviderError,
  type StatusQuery,
  type StatusResult,
} from './types.js';

export type BreakerState = 'closed' | 'open' | 'half-open';

export class CircuitBreaker {
  private state: BreakerState = 'closed';
  private failures = 0;
  private openedAt = 0;
  private trialInFlight = false;

  constructor(
    private readonly threshold: number,
    private readonly resetMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  /** Returns true if a call may go through (and reserves the half-open trial slot). */
  tryAcquire(): boolean {
    if (this.state === 'closed') return true;
    if (this.state === 'open') {
      if (this.now() - this.openedAt < this.resetMs) return false;
      this.state = 'half-open';
      this.trialInFlight = false;
    }
    if (this.trialInFlight) return false;
    this.trialInFlight = true;
    return true;
  }

  /** Non-reserving check (for listing candidates). */
  canAttempt(): boolean {
    if (this.state === 'closed') return true;
    if (this.state === 'open') return this.now() - this.openedAt >= this.resetMs;
    return !this.trialInFlight;
  }

  onSuccess() {
    this.state = 'closed';
    this.failures = 0;
    this.trialInFlight = false;
  }

  onFailure() {
    this.trialInFlight = false;
    if (this.state === 'half-open') {
      this.trip();
      return;
    }
    this.failures++;
    if (this.failures >= this.threshold) this.trip();
  }

  private trip() {
    this.state = 'open';
    this.openedAt = this.now();
  }

  snapshot() {
    // Report "half-open" when the cool-down elapsed even if no call happened yet.
    const state: BreakerState = this.state === 'open' && this.now() - this.openedAt >= this.resetMs ? 'half-open' : this.state;
    return { state, failures: this.failures };
  }
}

export interface RouterOptions {
  timeoutMs: number;
  failureThreshold: number;
  resetMs: number;
  /** Extra attempts on the SAME provider, only for errors proven pre-send (retryable UNAVAILABLE). */
  retries?: number;
  backoffMs?: number;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class ProviderRouter {
  private readonly breakers = new Map<string, CircuitBreaker>();
  private readonly byName = new Map<string, PaymentProvider>();
  /** Échecs techniques consécutifs par agrégateur (remis à zéro dès qu'il répond). */
  private readonly streaks = new Map<string, number>();
  /** Radar : appelé à chaque échec au-delà de `streakAlertAfter` échecs consécutifs. */
  onFailureStreak: ((provider: string, streak: number) => void) | null = null;
  streakAlertAfter = 3;

  constructor(
    /** Priority order. */
    readonly providers: PaymentProvider[],
    private readonly opts: RouterOptions,
  ) {
    for (const p of providers) {
      this.byName.set(p.name, p);
      this.breakers.set(p.name, new CircuitBreaker(opts.failureThreshold, opts.resetMs));
    }
  }

  get(name: string): PaymentProvider | undefined {
    return this.byName.get(name);
  }

  breaker(name: string): CircuitBreaker {
    const b = this.breakers.get(name);
    if (!b) throw new Error(`unknown provider ${name}`);
    return b;
  }

  /** Providers able to perform `kind` on `network`, in priority order, excluding `exclude`. Open breakers skipped. */
  candidates(kind: OperationKind, network: Network, exclude: Iterable<string> = []): PaymentProvider[] {
    const ex = new Set(exclude);
    return this.providers.filter((p) => !ex.has(p.name) && p.supports(kind, network) && this.breaker(p.name).canAttempt());
  }

  /** Any provider (ignoring breakers) able to do it at all — distinguishes "temporarily down" from "impossible". */
  anyCapable(kind: OperationKind, network: Network, exclude: Iterable<string> = []): boolean {
    const ex = new Set(exclude);
    return this.providers.some((p) => !ex.has(p.name) && p.supports(kind, network));
  }

  /**
   * Executes one money movement on ONE provider: timeout, breaker, retries only when the error proves the
   * request never left (retryable UNAVAILABLE). Throws ProviderError; never switches provider itself —
   * failover decisions belong to the caller, which records each attempt in provider_operations.
   */
  async execute(provider: PaymentProvider, kind: OperationKind, req: MoneyRequest): Promise<ProviderAcceptance> {
    const breaker = this.breaker(provider.name);
    const retries = this.opts.retries ?? 2;
    for (let attempt = 0; ; attempt++) {
      if (!breaker.tryAcquire()) throw new ProviderError('UNAVAILABLE', `${provider.name}: circuit open`);
      try {
        const signal = AbortSignal.timeout(this.opts.timeoutMs);
        const res = await withTimeout(
          kind === 'COLLECT' ? provider.collect(req, signal) : provider.payout(req, signal),
          this.opts.timeoutMs,
          () => new ProviderError('AMBIGUOUS', `${provider.name}: timeout after send`),
        );
        breaker.onSuccess();
        this.streaks.set(provider.name, 0);
        return res;
      } catch (err) {
        const pe =
          err instanceof ProviderError
            ? err
            : new ProviderError('AMBIGUOUS', `${provider.name}: unexpected error ${(err as Error)?.message ?? err}`);
        if (pe.kind === 'REJECTED') {
          breaker.onSuccess(); // the provider is up, it just said no
          this.streaks.set(provider.name, 0);
          throw pe;
        }
        breaker.onFailure();
        this.recordFailure(provider.name);
        if (pe.kind === 'UNAVAILABLE' && pe.retryable && attempt < retries) {
          await sleep((this.opts.backoffMs ?? 200) * 2 ** attempt);
          continue;
        }
        throw pe;
      }
    }
  }

  /** Status lookup (read-only, safe to retry). */
  async status(provider: PaymentProvider, q: StatusQuery): Promise<StatusResult> {
    const retries = this.opts.retries ?? 2;
    for (let attempt = 0; ; attempt++) {
      try {
        const signal = AbortSignal.timeout(this.opts.timeoutMs);
        return await withTimeout(provider.getStatus(q, signal), this.opts.timeoutMs, () => new ProviderError('UNAVAILABLE', 'status timeout', true));
      } catch (err) {
        const retryable = err instanceof ProviderError ? err.retryable || err.kind === 'UNAVAILABLE' : false;
        if (retryable && attempt < retries) {
          await sleep((this.opts.backoffMs ?? 200) * 2 ** attempt);
          continue;
        }
        throw err;
      }
    }
  }

  private recordFailure(name: string) {
    const streak = (this.streaks.get(name) ?? 0) + 1;
    this.streaks.set(name, streak);
    if (streak > this.streakAlertAfter && this.onFailureStreak) {
      try {
        this.onFailureStreak(name, streak);
      } catch {
        // le radar ne doit jamais gêner un paiement
      }
    }
  }

  failureStreak(name: string) {
    return this.streaks.get(name) ?? 0;
  }

  health() {
    return this.providers.map((p) => ({ name: p.name, ...this.breaker(p.name).snapshot() }));
  }
}

function withTimeout<T>(p: Promise<T>, ms: number, onTimeout: () => Error): Promise<T> {
  let timer: NodeJS.Timeout;
  return Promise.race([
    p,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(onTimeout()), ms);
      timer.unref();
    }),
  ]).finally(() => clearTimeout(timer));
}
