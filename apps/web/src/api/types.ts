/** Types de l'API ViraChap — contrat exact de docs/architecture.md (préfixe /v1). */
import type { Network } from '../lib/network';
export type { Network };

export type TransferStatus =
  | 'PENDING_COLLECTION'
  | 'COLLECTED'
  | 'PAYOUT_PENDING'
  | 'COMPLETED'
  | 'FAILED'
  | 'REFUNDING'
  | 'REFUNDED';

export const TERMINAL_STATUSES: readonly TransferStatus[] = ['COMPLETED', 'FAILED', 'REFUNDED'];

export function isTerminal(status: TransferStatus): boolean {
  return TERMINAL_STATUSES.includes(status);
}

export interface Wallet {
  id: string;
  network: Network;
  msisdn: string;
  label: string;
}

/** GET /me */
export interface Me {
  id: string;
  phone: string;
  hasPin: boolean;
  createdAt: string;
  wallets: Wallet[];
}

/** Élément de GET /contacts/recent → { contacts } */
export interface Contact {
  msisdn: string;
  network: Network;
  lastAt: string;
  count: number;
}

export interface QuoteRequest {
  amount: number;
  from: Network;
  to: Network;
  recipientMsisdn: string;
}

/** POST /quotes (201) */
export interface Quote {
  quoteId: string;
  amount: number;
  fee: number;
  total: number;
  receive: number;
  from: Network;
  to: Network;
  recipientMsisdn: string;
  currency: 'XOF';
  expiresAt: string;
}

export interface TransferEvent {
  status: TransferStatus;
  from: TransferStatus | null;
  note: string | null;
  at: string;
}

export type TransferType = 'P2P' | 'MERCHANT';

export interface Transfer {
  id: string;
  type: TransferType;
  status: TransferStatus;
  amount: number;
  fee: number;
  total: number;
  receive: number;
  currency: 'XOF';
  from: Network;
  to: Network;
  sourceMsisdn: string;
  recipientMsisdn: string;
  merchant: { id: string; name: string } | null;
  /** Page de confirmation de l'agrégateur, tant que PENDING_COLLECTION */
  paymentUrl: string | null;
  failureReason: string | null;
  needsReview: boolean;
  createdAt: string;
  updatedAt: string;
  /** Présent sur GET /transfers/:id uniquement */
  events?: TransferEvent[];
}

export interface CreateTransferRequest {
  quoteId: string;
  sourceMsisdn: string;
  pin: string;
}

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

export interface OtpRequestResponse {
  sent: true;
  expiresIn: number;
  /** Uniquement hors production */
  devCode?: string;
}

export interface VerifyOtpResponse {
  accessToken: string;
  expiresIn: number;
  user: { id: string; phone: string; hasPin: boolean };
  needsPin: boolean;
}

export interface Merchant {
  id: string;
  name: string;
  network: Network;
  msisdn: string;
  active: boolean;
}

/** GET /merchant/qr */
export interface MerchantQr {
  /** `VC1.<payload>.<hmac>` */
  qr: string;
  merchant: { id: string; name: string };
  amount: number | null;
  expiresAt: string;
  nonce: string;
}

export interface MerchantPayRequest {
  qr: string;
  amount?: number;
  sourceMsisdn: string;
  pin: string;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: Record<string, unknown> | undefined;
  constructor(status: number, code: string, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/** Interface unique implémentée par le client HTTP et par l'API simulée. */
export interface ApiClient {
  readonly isMock: boolean;
  requestOtp(phone: string): Promise<OtpRequestResponse>;
  verifyOtp(phone: string, code: string): Promise<VerifyOtpResponse>;
  setPin(pin: string, currentPin?: string): Promise<void>;
  /** Restaure la session via le cookie de refresh. false si aucune session. */
  refresh(): Promise<boolean>;
  logout(): Promise<void>;
  me(): Promise<Me>;
  addWallet(input: { network: Network; msisdn: string; label?: string }): Promise<Wallet>;
  removeWallet(id: string): Promise<void>;
  recentContacts(): Promise<Contact[]>;
  quote(input: QuoteRequest): Promise<Quote>;
  createTransfer(input: CreateTransferRequest, idempotencyKey: string): Promise<Transfer>;
  listTransfers(cursor?: string | null, limit?: number): Promise<Page<Transfer>>;
  getTransfer(id: string): Promise<Transfer>;
  listMerchants(): Promise<Merchant[]>;
  createMerchant(input: { name: string; network: Network; msisdn: string }): Promise<Merchant>;
  merchantQr(input?: { amount?: number; ttl?: number; merchantId?: string }): Promise<MerchantQr>;
  merchantPay(input: MerchantPayRequest, idempotencyKey: string): Promise<Transfer>;
}
