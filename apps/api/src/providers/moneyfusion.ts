/**
 * MoneyFusion (FusionPay) adapter. Docs (read 2026-12):
 *  - Intro / prerequisites: https://docs.moneyfusion.net/ (IP whitelist, payin API URL from dashboard)
 *  - Payin (Web API):        https://docs.moneyfusion.net/fr/webapi
 *      POST <payin URL from dashboard> { totalPrice, article[], numeroSend, nomclient, personal_Info[], return_url, webhook_url }
 *      -> { statut, token, message, url }
 *      GET https://pay.moneyfusion.net/paiementNotif/{token} -> data.statut: pending | failure | no paid | paid
 *      webhook events: payin.session.pending | payin.session.completed | payin.session.cancelled
 *  - Payout:                 https://docs.moneyfusion.net/fr/payout
 *      POST https://pay.moneyfusion.net/api/v1/withdraw  header moneyfusion-private-key
 *        { countryCode, phone, amount, withdraw_mode, webhook_url } -> { tokenPay, statut, message }
 *      GET  https://pay.moneyfusion.net/api/v1/payout/check-status/{token} -> data.status: pending | success | failed
 *      GET  https://pay.moneyfusion.net/api/v1/withdraw/methods (valid countryCode / withdraw_mode keys)
 *      webhook events: payout.session.completed | payout.session.cancelled
 *
 * NOT DOCUMENTED (guessed, see TODOs): Togo support & withdraw_mode keys, phone format for Togo,
 * any webhook signature (none documented). Because webhooks are unsigned we put a per-operation
 * HMAC token in our webhook_url and ALWAYS re-fetch the status from the API before acting.
 */
import type { Network } from '../config/networks.js';
import { toLocalDigits } from '../config/networks.js';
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

export interface MoneyFusionConfig {
  /** Payin endpoint generated in the MoneyFusion dashboard ("API link"). */
  payinUrl: string;
  baseUrl: string;
  privateKey: string;
  /** Our own secret used to sign webhook URLs (MoneyFusion has no webhook signature). */
  webhookSecret: string;
  publicApiUrl: string;
  returnUrl: string;
  withdrawModes: Record<Network, string>;
}

function mapPayin(s: string | undefined): ProviderOpStatus {
  if (s === 'paid') return 'SUCCEEDED';
  if (s === 'failure' || s === 'no paid') return 'FAILED';
  return 'PENDING';
}
function mapPayout(s: string | undefined): ProviderOpStatus {
  if (s === 'success') return 'SUCCEEDED';
  if (s === 'failed') return 'FAILED';
  return 'PENDING';
}

export class MoneyFusionProvider implements PaymentProvider {
  readonly name = 'moneyfusion';
  constructor(private readonly cfg: MoneyFusionConfig) {}

  supports(_kind: OperationKind, _network: Network): boolean {
    // TODO(moneyfusion): Togo coverage (payin and payout, T-Money/Yas and Flooz) is not documented.
    // Check https://moneyfusion.net/countries and GET /api/v1/withdraw/methods with a live key.
    return true;
  }

  /** webhook_url carrying ref + HMAC(ref) so an unsigned callback can at least be authenticated. */
  webhookUrl(reference: string): string {
    const sig = hmacSha256(this.cfg.webhookSecret, `moneyfusion:${reference}`, 'hex');
    return `${this.cfg.publicApiUrl}/v1/webhooks/moneyfusion?ref=${encodeURIComponent(reference)}&sig=${sig}`;
  }

  async collect(req: MoneyRequest, signal: AbortSignal): Promise<ProviderAcceptance> {
    const res = await requestJson(
      this.cfg.payinUrl,
      {
        method: 'POST',
        mutating: true,
        headers: {},
        body: {
          totalPrice: req.amount,
          article: [{ transfert: req.amount }],
          // TODO(moneyfusion): confirm expected numeroSend format for Togo (local 8 digits assumed).
          numeroSend: toLocalDigits(req.msisdn),
          nomclient: 'Client ViraChap',
          personal_Info: [{ reference: req.reference, transferId: req.transferId }],
          return_url: `${this.cfg.returnUrl}?transferId=${encodeURIComponent(req.transferId)}`,
          webhook_url: this.webhookUrl(req.reference),
        },
      },
      signal,
    );
    const body = asRecord(res.body);
    if (res.status >= 400 || body.statut === false) {
      throw new ProviderError('REJECTED', `moneyfusion payin rejected: ${asString(body.message) ?? res.status}`);
    }
    const token = asString(body.token);
    if (!token) throw new ProviderError('AMBIGUOUS', 'moneyfusion: payin 2xx without token');
    const url = asString(body.url);
    return { providerRef: token, status: 'PENDING', ...(url ? { checkoutUrl: url } : {}) };
  }

  async payout(req: MoneyRequest, signal: AbortSignal): Promise<ProviderAcceptance> {
    const res = await requestJson(
      `${this.cfg.baseUrl}/api/v1/withdraw`,
      {
        method: 'POST',
        mutating: true,
        headers: { 'moneyfusion-private-key': this.cfg.privateKey },
        body: {
          countryCode: 'tg', // TODO(moneyfusion): confirm "tg" via GET /api/v1/withdraw/methods
          phone: toLocalDigits(req.msisdn), // TODO(moneyfusion): confirm phone format (local vs 228...)
          amount: req.amount,
          withdraw_mode: this.cfg.withdrawModes[req.network], // TODO(moneyfusion): keys guessed, configurable via env
          webhook_url: this.webhookUrl(req.reference),
        },
      },
      signal,
    );
    const body = asRecord(res.body);
    if (res.status >= 400 || body.statut === false) {
      throw new ProviderError('REJECTED', `moneyfusion payout rejected: ${asString(body.message) ?? res.status}`);
    }
    const token = asString(body.tokenPay);
    if (!token) throw new ProviderError('AMBIGUOUS', 'moneyfusion: withdraw 2xx without tokenPay');
    return { providerRef: token, status: 'PENDING' };
  }

  async getStatus(q: StatusQuery, signal: AbortSignal): Promise<StatusResult> {
    if (!q.providerRef) return { status: 'UNKNOWN' }; // no documented lookup by our reference
    const ref = encodeURIComponent(q.providerRef);
    if (q.kind === 'COLLECT') {
      const res = await requestJson(`${this.cfg.baseUrl}/paiementNotif/${ref}`, { method: 'GET', mutating: false, headers: {} }, signal);
      if (res.status >= 400) throw new ProviderError('UNAVAILABLE', `moneyfusion status HTTP ${res.status}`, true);
      const body = asRecord(res.body);
      if (body.statut === false) return { status: 'UNKNOWN' };
      const data = asRecord(body.data);
      const s = asString(data.statut);
      const amount = typeof data.Montant === 'number' ? data.Montant : undefined;
      return { status: mapPayin(s), providerRef: q.providerRef, ...(s ? { providerStatus: s } : {}), ...(amount !== undefined ? { amount } : {}) };
    }
    const res = await requestJson(
      `${this.cfg.baseUrl}/api/v1/payout/check-status/${ref}`,
      { method: 'GET', mutating: false, headers: { 'moneyfusion-private-key': this.cfg.privateKey } },
      signal,
    );
    if (res.status === 404) return { status: 'UNKNOWN' };
    if (res.status >= 400) throw new ProviderError('UNAVAILABLE', `moneyfusion payout status HTTP ${res.status}`, true);
    const body = asRecord(res.body);
    if (body.success === false) return { status: 'UNKNOWN' }; // "Withdrawal not found"
    const data = asRecord(body.data);
    const s = asString(data.status);
    const amount = typeof data.amount === 'number' ? data.amount : undefined;
    return { status: mapPayout(s), providerRef: q.providerRef, ...(s ? { providerStatus: s } : {}), ...(amount !== undefined ? { amount } : {}) };
  }

  verifyWebhook(input: WebhookInput): boolean {
    const ref = input.query.ref;
    const sig = input.query.sig;
    if (!ref || !sig || !this.cfg.webhookSecret) return false;
    return safeEqual(hmacSha256(this.cfg.webhookSecret, `moneyfusion:${ref}`, 'hex'), sig.toLowerCase());
  }

  parseWebhook(input: WebhookInput): ParsedWebhook {
    const body = asRecord(JSON.parse(input.rawBody.toString('utf8')));
    const providerRef = asString(body.tokenPay);
    const type = asString(body.event);
    const reference = input.query.ref;
    return {
      eventId: sha256Hex(input.rawBody),
      ...(providerRef ? { providerRef } : {}),
      ...(reference ? { reference } : {}),
      ...(type ? { type } : {}),
    };
  }
}
