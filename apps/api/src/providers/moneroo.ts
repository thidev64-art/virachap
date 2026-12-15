/**
 * Moneroo adapter. Docs (read 2026-12):
 *  - Payments initialize: https://docs.moneroo.io/payments/standard-integration  (POST /v1/payments/initialize)
 *  - Payment verify:      https://docs.moneroo.io/payments/transaction-verification (GET /v1/payments/{id}/verify)
 *  - Payment statuses:    https://docs.moneroo.io/payments/status (initiated, pending, cancelled, failed, success)
 *  - Payout initialize:   https://docs.moneroo.io/payouts/initialize-payout (POST /v1/payouts/initialize)
 *  - Payout methods:      https://docs.moneroo.io/payouts/available-methods (moov_tg, togocel; recipient.msisdn 228XXXXXXXX)
 *  - Payout retrieve:     https://docs.moneroo.io/payouts/retrieve-payout (GET /v1/payouts/{id})
 *  - Webhooks:            https://docs.moneroo.io/introduction/webhooks (X-Moneroo-Signature = HMAC-SHA256(secret, payload), hex)
 */
import type { Network } from '../config/networks.js';
import { toInternationalDigits } from '../config/networks.js';
import { hmacSha256, safeEqual, sha256Hex } from '../lib/crypto.js';
import { asRecord, asString, requestJson } from './http.js';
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
} from './types.js';

export interface MonerooConfig {
  baseUrl: string;
  secretKey: string;
  webhookSecret: string;
  returnUrl: string;
}

const METHOD: Record<Network, string> = { TMONEY: 'togocel', FLOOZ: 'moov_tg' };

function mapStatus(s: string | undefined): ProviderOpStatus {
  switch (s) {
    case 'success':
      return 'SUCCEEDED';
    case 'failed':
    case 'cancelled':
      return 'FAILED';
    default:
      // initiated, pending, and any status we don't know: keep waiting (never assume success).
      return 'PENDING';
  }
}

export class MonerooProvider implements PaymentProvider {
  readonly name = 'moneroo';
  constructor(private readonly cfg: MonerooConfig) {}

  supports(_kind: OperationKind, network: Network): boolean {
    return network in METHOD;
  }

  private headers() {
    return { Authorization: `Bearer ${this.cfg.secretKey}` };
  }

  private customer(req: MoneyRequest) {
    // email / first_name / last_name are REQUIRED by Moneroo. We do not collect them.
    // TODO(moneroo): confirm with Moneroo that a placeholder e-mail is acceptable, or collect real KYC data.
    return {
      email: `u${toInternationalDigits(req.msisdn)}@customers.virachap.invalid`,
      first_name: 'Client',
      last_name: 'ViraChap',
      phone: Number(toInternationalDigits(req.msisdn)),
      country: 'TG',
    };
  }

  private handleHttpError(status: number, body: unknown): never {
    const msg = asString(asRecord(body).message) ?? `HTTP ${status}`;
    // 4xx: definitive rejection of this request (validation, auth, insufficient balance...).
    // TODO(moneroo): documented error codes are not published; if Moneroo returns a specific
    // "service unavailable" business code with 4xx, map it to UNAVAILABLE here.
    throw new ProviderError('REJECTED', `moneroo rejected: ${msg}`);
  }

  async collect(req: MoneyRequest, signal: AbortSignal): Promise<ProviderAcceptance> {
    const res = await requestJson(
      `${this.cfg.baseUrl}/v1/payments/initialize`,
      {
        method: 'POST',
        mutating: true,
        headers: this.headers(),
        body: {
          amount: req.amount,
          currency: req.currency,
          description: req.description,
          return_url: `${this.cfg.returnUrl}?transferId=${encodeURIComponent(req.transferId)}`,
          customer: this.customer(req),
          methods: [METHOD[req.network]],
          // Lock the checkout to the payer's number. TODO(moneroo): confirm "number" format (local 8 digits assumed).
          restricted_phone: { number: toInternationalDigits(req.msisdn).slice(3), country_code: 'TG' },
          metadata: { reference: req.reference, transfer_id: req.transferId },
        },
      },
      signal,
    );
    if (res.status >= 400) this.handleHttpError(res.status, res.body);
    const root = asRecord(res.body);
    const data = asRecord(root.data);
    const id = asString(data.id);
    // Some samples read checkout_url at the top level; accept both.
    const checkoutUrl = asString(data.checkout_url) ?? asString(root.checkout_url);
    if (!id) throw new ProviderError('AMBIGUOUS', 'moneroo: 2xx without payment id');
    return { providerRef: id, status: 'PENDING', ...(checkoutUrl ? { checkoutUrl } : {}) };
  }

  async payout(req: MoneyRequest, signal: AbortSignal): Promise<ProviderAcceptance> {
    const res = await requestJson(
      `${this.cfg.baseUrl}/v1/payouts/initialize`,
      {
        method: 'POST',
        mutating: true,
        headers: this.headers(),
        body: {
          amount: req.amount,
          currency: req.currency,
          description: req.description,
          method: METHOD[req.network],
          customer: this.customer(req),
          // Docs: msisdn is an integer in international format (228XXXXXXXX).
          recipient: { msisdn: Number(toInternationalDigits(req.msisdn)) },
          metadata: { reference: req.reference, transfer_id: req.transferId },
        },
      },
      signal,
    );
    if (res.status >= 400) this.handleHttpError(res.status, res.body);
    const id = asString(asRecord(asRecord(res.body).data).id);
    if (!id) throw new ProviderError('AMBIGUOUS', 'moneroo: 2xx without payout id');
    return { providerRef: id, status: 'PENDING' };
  }

  async getStatus(q: StatusQuery, signal: AbortSignal): Promise<StatusResult> {
    // TODO(moneroo): no documented lookup by our own reference/metadata. Without providerRef
    // (ambiguous initialize) the operation cannot be found automatically -> UNKNOWN (manual review).
    if (!q.providerRef) return { status: 'UNKNOWN' };
    const ref = encodeURIComponent(q.providerRef);
    const url =
      q.kind === 'COLLECT' ? `${this.cfg.baseUrl}/v1/payments/${ref}/verify` : `${this.cfg.baseUrl}/v1/payouts/${ref}`;
    const res = await requestJson(url, { method: 'GET', mutating: false, headers: this.headers() }, signal);
    if (res.status === 404) return { status: 'UNKNOWN' };
    if (res.status >= 400) throw new ProviderError('UNAVAILABLE', `moneroo status HTTP ${res.status}`, true);
    const data = asRecord(asRecord(res.body).data);
    const providerStatus = asString(data.status);
    // TODO(moneroo): payout status list is not documented (only "success" shown); we assume it mirrors payments.
    const amount = typeof data.amount === 'number' ? data.amount : undefined;
    return {
      status: mapStatus(providerStatus),
      providerRef: q.providerRef,
      ...(providerStatus ? { providerStatus } : {}),
      ...(amount !== undefined ? { amount } : {}),
    };
  }

  verifyWebhook(input: WebhookInput): boolean {
    const header = input.headers['x-moneroo-signature'];
    const sig = Array.isArray(header) ? header[0] : header;
    if (!sig || !this.cfg.webhookSecret) return false;
    const expected = hmacSha256(this.cfg.webhookSecret, input.rawBody, 'hex');
    return safeEqual(expected, sig.trim().toLowerCase());
  }

  parseWebhook(input: WebhookInput): ParsedWebhook {
    const body = asRecord(JSON.parse(input.rawBody.toString('utf8')));
    const data = asRecord(body.data);
    const meta = asRecord(data.metadata);
    const providerRef = asString(data.id);
    const reference = asString(meta.reference);
    const type = asString(body.event);
    // Moneroo sends no event id and no signed timestamp: the body hash is the replay key.
    return {
      eventId: sha256Hex(input.rawBody),
      ...(providerRef ? { providerRef } : {}),
      ...(reference ? { reference } : {}),
      ...(type ? { type } : {}),
    };
  }
}
