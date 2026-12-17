/**
 * Deterministic in-memory provider for dev and tests.
 * - Behaviour per operation can be switched at runtime (ok / down / reject / timeout_before / timeout_after).
 * - Operations stay PENDING until settled, either automatically after `autoSettleMs` (dev: the mock
 *   then calls our own webhook endpoint, signed, like a real aggregator) or manually via `settle()` (tests).
 */
import { randomUUID } from 'node:crypto';
import type { Network } from '../config/networks.js';
import { hmacSha256, safeEqual } from '../lib/crypto.js';
import {
  type MoneyRequest,
  type OperationKind,
  type ParsedWebhook,
  type PaymentProvider,
  type ProviderAcceptance,
  ProviderError,
  type ProviderOpStatus,
  type StatusQuery,
  type StatusResult,
  type WebhookInput,
  ProviderTemporarilyDown,
  TEMPORARY_DOWN_RE,
} from './types.js';

export type MockBehavior = 'ok' | 'down' | 'maintenance' | 'reject' | 'timeout_before' | 'timeout_after';

export interface MockOperation {
  providerRef: string;
  op: 'collect' | 'payout';
  request: MoneyRequest;
  status: ProviderOpStatus;
}

export interface MockWebhook {
  payload: string;
  headers: Record<string, string>;
}

export interface MockOptions {
  name: string;
  webhookSecret: string;
  /** < 0 disables auto-settlement. */
  autoSettleMs: number;
}

export class MockProvider implements PaymentProvider {
  readonly name: string;
  behavior: { collect: MockBehavior; payout: MockBehavior; status: 'ok' | 'down' } = { collect: 'ok', payout: 'ok', status: 'ok' };
  /** Outcome used by auto-settlement. */
  outcome: { collect: ProviderOpStatus; payout: ProviderOpStatus } = { collect: 'SUCCEEDED', payout: 'SUCCEEDED' };
  /** Networks this mock refuses (simulates partial coverage). */
  unsupported: Partial<Record<'collect' | 'payout', Network[]>> = {};
  readonly operations = new Map<string, MockOperation>();
  readonly calls = { collect: 0, payout: 0 };
  /** Set by the app: delivers a webhook to POST /v1/webhooks/:name. */
  deliver?: (hook: MockWebhook) => Promise<void>;
  private timers = new Set<NodeJS.Timeout>();

  constructor(private readonly opts: MockOptions) {
    this.name = opts.name;
  }

  supports(kind: OperationKind, network: Network): boolean {
    const op = kind === 'COLLECT' ? 'collect' : 'payout';
    return !(this.unsupported[op] ?? []).includes(network);
  }

  private async run(op: 'collect' | 'payout', req: MoneyRequest): Promise<ProviderAcceptance> {
    this.calls[op]++;
    const b = this.behavior[op];
    if (b === 'down') throw new ProviderError('UNAVAILABLE', `${this.name}: connection refused`, true);
    if (b === 'timeout_before') throw new ProviderError('UNAVAILABLE', `${this.name}: connect timeout`, true);
    if (b === 'maintenance') throw new ProviderTemporarilyDown(`${this.name}: service momentanément indisponible, réessayer plus tard`);
    if (b === 'reject') throw new ProviderError('REJECTED', `${this.name}: rejected`);
    const providerRef = `${this.name}_${op}_${randomUUID()}`;
    this.operations.set(providerRef, { providerRef, op, request: req, status: 'PENDING' });
    if (b === 'timeout_after') {
      // Accepted by the provider but we never got the answer.
      throw new ProviderError('AMBIGUOUS', `${this.name}: read timeout after send`);
    }
    this.scheduleAutoSettle(providerRef, op);
    return {
      providerRef,
      status: 'PENDING',
      ...(op === 'collect' ? { checkoutUrl: `https://mock.invalid/checkout/${providerRef}` } : {}),
    };
  }

  collect(req: MoneyRequest): Promise<ProviderAcceptance> {
    return this.run('collect', req);
  }
  payout(req: MoneyRequest): Promise<ProviderAcceptance> {
    return this.run('payout', req);
  }

  async getStatus(q: StatusQuery): Promise<StatusResult> {
    if (this.behavior.status === 'down') throw new ProviderError('UNAVAILABLE', `${this.name}: status down`, true);
    const op =
      (q.providerRef ? this.operations.get(q.providerRef) : undefined) ??
      [...this.operations.values()].find((o) => o.request.reference === q.reference);
    if (!op) return { status: 'UNKNOWN' };
    return { status: op.status, providerRef: op.providerRef, providerStatus: op.status.toLowerCase(), amount: op.request.amount };
  }

  verifyWebhook(input: WebhookInput): boolean {
    const sig = header(input.headers, 'x-mock-signature');
    const ts = header(input.headers, 'x-mock-timestamp');
    if (!sig || !ts) return false;
    const expected = hmacSha256(this.opts.webhookSecret, `${ts}.${input.rawBody.toString('utf8')}`, 'hex');
    return safeEqual(expected, sig);
  }

  parseWebhook(input: WebhookInput): ParsedWebhook {
    const body = JSON.parse(input.rawBody.toString('utf8')) as { id: string; providerRef: string; reference: string; type: string };
    const ts = Number(header(input.headers, 'x-mock-timestamp'));
    return { eventId: body.id, providerRef: body.providerRef, reference: body.reference, type: body.type, timestamp: ts };
  }

  // ---- test / dev helpers -------------------------------------------------

  /** Builds a signed webhook for an operation (optionally with a custom timestamp). */
  buildWebhook(providerRef: string, opts: { timestamp?: number; eventId?: string } = {}): MockWebhook {
    const op = this.operations.get(providerRef);
    if (!op) throw new Error(`unknown mock op ${providerRef}`);
    const ts = String(opts.timestamp ?? Date.now());
    const payload = JSON.stringify({
      id: opts.eventId ?? randomUUID(),
      type: `${op.op}.${op.status.toLowerCase()}`,
      providerRef,
      reference: op.request.reference,
      // Deliberately include a status: the API must IGNORE it and re-fetch via getStatus.
      status: op.status,
    });
    return { payload, headers: { 'content-type': 'application/json', 'x-mock-timestamp': ts, 'x-mock-signature': hmacSha256(this.opts.webhookSecret, `${ts}.${payload}`, 'hex') } };
  }

  /** Sets the final status of an operation and returns the signed webhook to deliver. */
  settle(providerRef: string, status: ProviderOpStatus): MockWebhook {
    const op = this.operations.get(providerRef);
    if (!op) throw new Error(`unknown mock op ${providerRef}`);
    op.status = status;
    return this.buildWebhook(providerRef);
  }

  findByTransfer(transferId: string, op?: 'collect' | 'payout'): MockOperation[] {
    return [...this.operations.values()].filter((o) => o.request.transferId === transferId && (!op || o.op === op));
  }

  private scheduleAutoSettle(providerRef: string, op: 'collect' | 'payout') {
    if (this.opts.autoSettleMs < 0) return;
    const t = setTimeout(() => {
      this.timers.delete(t);
      const hook = this.settle(providerRef, this.outcome[op]);
      this.deliver?.(hook).catch(() => undefined);
    }, this.opts.autoSettleMs);
    t.unref();
    this.timers.add(t);
  }

  dispose() {
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
  }
}

function header(h: WebhookInput['headers'], name: string): string | undefined {
  const v = h[name];
  return Array.isArray(v) ? v[0] : v;
}
