import type { Network } from '../config/networks.js';

export type OperationKind = 'COLLECT' | 'PAYOUT' | 'REFUND';
export type ProviderOpStatus = 'PENDING' | 'SUCCEEDED' | 'FAILED';

export interface MoneyRequest {
  /** Our unique reference for this money movement (provider_operations.id). Sent to the provider. */
  reference: string;
  transferId: string;
  network: Network;
  /** Canonical +228XXXXXXXX. */
  msisdn: string;
  amount: number;
  currency: 'XOF';
  description: string;
}

export interface ProviderAcceptance {
  providerRef: string;
  status: ProviderOpStatus;
  /** Hosted checkout the payer must open to confirm (collections). */
  checkoutUrl?: string;
  raw?: string;
}

export interface StatusQuery {
  kind: OperationKind;
  reference: string;
  providerRef?: string | null;
}

export interface StatusResult {
  /** UNKNOWN = the provider has no record we can find (e.g. ambiguous call without a ref). */
  status: ProviderOpStatus | 'UNKNOWN';
  providerRef?: string;
  providerStatus?: string;
  amount?: number;
  /** Frais pris par l'agrégateur, quand il les donne (FCFA). */
  fee?: number;
}

export interface WebhookInput {
  rawBody: Buffer;
  headers: Record<string, string | string[] | undefined>;
  query: Record<string, string | undefined>;
}

export interface ParsedWebhook {
  /** Unique id used for replay protection. */
  eventId: string;
  providerRef?: string;
  /** Our reference (provider_operations.id) when the provider echoes it. */
  reference?: string;
  /** Unix ms of the event, when signed by the provider (used for timestamp tolerance). */
  timestamp?: number;
  type?: string;
}

export interface PaymentProvider {
  readonly name: string;
  /** Networks the provider can collect from / pay out to. */
  supports(kind: OperationKind, network: Network): boolean;
  collect(req: MoneyRequest, signal: AbortSignal): Promise<ProviderAcceptance>;
  payout(req: MoneyRequest, signal: AbortSignal): Promise<ProviderAcceptance>;
  getStatus(q: StatusQuery, signal: AbortSignal): Promise<StatusResult>;
  /** Must use the RAW body and constant-time comparison. */
  verifyWebhook(input: WebhookInput): boolean;
  parseWebhook(input: WebhookInput): ParsedWebhook;
}

/**
 * Error classification drives failover:
 * - UNAVAILABLE: request certainly not accepted (connection refused/DNS, connect timeout, 5xx, explicit
 *   "unavailable"). Safe to fail over to the next provider.
 * - REJECTED: provider definitively refused this operation (4xx business error). Nothing moved.
 *   Next provider may be tried, breaker not penalised.
 * - AMBIGUOUS: the request may have been accepted (timeout / socket reset after the request was sent).
 *   NEVER fail over: reconcile with getStatus first.
 */
export type ProviderErrorKind = 'UNAVAILABLE' | 'REJECTED' | 'AMBIGUOUS';

export class ProviderError extends Error {
  constructor(
    public readonly kind: ProviderErrorKind,
    message: string,
    public readonly retryable = false,
    public readonly providerRef?: string,
  ) {
    super(message);
    this.name = 'ProviderError';
  }
}

/**
 * Le fournisseur est en maintenance ou « momentanément indisponible » : il n'a rien fait, et il faut
 * réessayer plus tard. Pour un versement (déjà encaissé), on attend au lieu de rembourser tout de suite.
 */
export class ProviderTemporarilyDown extends ProviderError {
  constructor(message: string) {
    super('UNAVAILABLE', message, true);
    this.name = 'ProviderTemporarilyDown';
  }
}

/** Messages d'indisponibilité temporaire renvoyés par les agrégateurs (MoneyFusion la nuit, etc.). */
export const TEMPORARY_DOWN_RE = /momentan[ée]ment indisponible|r[ée]essayer plus tard|maintenance|temporarily unavailable|try again later/i;
