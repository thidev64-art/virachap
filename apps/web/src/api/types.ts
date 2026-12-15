/** Types partagés de l'API ViraChap (cf. docs/architecture.md, préfixe /v1). */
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

export interface Wallet {
  id: string;
  network: Network;
  msisdn: string;
  label: string;
}

export interface Limits {
  perTransaction: number;
  daily: number;
  usedToday: number;
}

export interface User {
  id: string;
  phone: string;
  displayName?: string | null;
  hasPin?: boolean;
}

/** GET /me → profil + numéros liés */
export interface Me extends User {
  wallets: Wallet[];
  limits?: Limits;
}

export interface Contact {
  msisdn: string;
  network: Network;
  name?: string | null;
  lastAt?: string;
}

export interface Quote {
  quoteId: string;
  amount: number;
  fee: number;
  total: number;
  receive: number;
  expiresAt: string;
}

export interface QuoteRequest {
  amount: number;
  from: Network;
  to: Network;
  recipientMsisdn: string;
}

export interface TransferEvent {
  status: TransferStatus;
  at: string;
}

export type TransferKind = 'TRANSFER' | 'MERCHANT';
export type TransferDirection = 'OUT' | 'IN';

export interface Transfer {
  id: string;
  reference: string;
  status: TransferStatus;
  kind: TransferKind;
  direction: TransferDirection;
  amount: number;
  fee: number;
  total: number;
  receive: number;
  from: Network;
  to: Network;
  sourceMsisdn: string;
  recipientMsisdn: string;
  /** Nom affiché de la contrepartie (destinataire, expéditeur ou marchand) */
  counterpartyName?: string | null;
  failureReason?: string | null;
  createdAt: string;
  updatedAt: string;
  events: TransferEvent[];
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

export interface VerifyOtpResponse {
  accessToken: string;
  user: User;
  needsPin: boolean;
}

export interface MerchantQr {
  merchantId: string;
  name: string;
  /** Contenu à encoder dans le QR */
  payload: string;
}

export interface MerchantPayRequest {
  merchantCode: string;
  amount: number;
  sourceMsisdn: string;
  pin: string;
}

export interface ApiErrorBody {
  code: string;
  message: string;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

/** Interface unique implémentée par le client HTTP et par l'API simulée. */
export interface ApiClient {
  readonly isMock: boolean;
  requestOtp(phone: string): Promise<{ sent: true }>;
  verifyOtp(phone: string, code: string): Promise<VerifyOtpResponse>;
  setPin(pin: string, currentPin?: string): Promise<void>;
  /** Tente de restaurer la session via le cookie de refresh. Renvoie false si aucune session. */
  refresh(): Promise<boolean>;
  logout(): Promise<void>;
  me(): Promise<Me>;
  addWallet(input: { network: Network; msisdn: string; label: string }): Promise<Wallet>;
  removeWallet(id: string): Promise<void>;
  recentContacts(): Promise<Contact[]>;
  quote(input: QuoteRequest): Promise<Quote>;
  createTransfer(input: CreateTransferRequest, idempotencyKey: string): Promise<Transfer>;
  listTransfers(cursor?: string | null): Promise<Page<Transfer>>;
  getTransfer(id: string): Promise<Transfer>;
  merchantQr(): Promise<MerchantQr>;
  merchantPay(input: MerchantPayRequest, idempotencyKey: string): Promise<Transfer>;
}

export function isTerminal(status: TransferStatus): boolean {
  return TERMINAL_STATUSES.includes(status);
}
