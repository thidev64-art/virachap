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

/** Profil public d'un utilisateur (pseudo, nom, photo). Jamais de numéro. */
export interface PublicProfile {
  username: string;
  displayName: string | null;
  /** URL absolue (ou relative à l'origine) de la photo ; null si aucune */
  avatarUrl: string | null;
}

/** GET /users/lookup */
export interface UserLookup extends PublicProfile {
  isMe: boolean;
  /** Réseaux sur lesquels il peut recevoir */
  networks: Network[];
}

/** GET /users/username-available */
export interface UsernameAvailability {
  username: string;
  available: boolean;
  reason?: string;
}

/** Élément de GET /favorites → { favorites } : un numéro, ou un utilisateur (pseudo). */
export interface Favorite {
  id: string;
  name: string;
  msisdn: string | null;
  network: Network | null;
  user: (PublicProfile & { networks: Network[] }) | null;
  createdAt: string;
}

/** GET /me */
export interface Me {
  id: string;
  phone: string;
  hasPin: boolean;
  username: string | null;
  displayName: string | null;
  avatarUrl: string | null;
  createdAt: string;
  wallets: Wallet[];
}

/** Élément de GET /contacts/recent → { contacts } */
export interface Contact {
  /** Masqué (« +228 •• •• 50 87 ») quand le contact est un utilisateur désigné par pseudo */
  msisdn: string;
  network: Network;
  user: PublicProfile | null;
  lastAt: string;
  count: number;
}

/** Un numéro OU un pseudo. */
export type QuoteRequest = { amount: number; from: Network; to: Network } & (
  | { recipientMsisdn: string; recipientUsername?: never }
  | { recipientUsername: string; recipientMsisdn?: never }
);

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
  recipientUser?: PublicProfile | null;
  currency: 'XOF';
  expiresAt: string;
}

export interface TransferEvent {
  status: TransferStatus;
  from: TransferStatus | null;
  note: string | null;
  at: string;
}

export type TransferType = 'P2P' | 'MERCHANT' | 'REQUEST' | 'RECHARGE' | 'WITHDRAWAL';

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
  /** Destinataire désigné par pseudo (son numéro est alors masqué) */
  recipientUser?: PublicProfile | null;
  merchant: { id: string; name: string } | null;
  /** Paiement reçu sur une de mes demandes « Payez-moi » */
  incoming?: boolean;
  requestId?: string | null;
  /** Qui m'a payé (paiement reçu uniquement) */
  payer?: { name: string | null; user: PublicProfile | null } | null;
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

/** Statut d'une demande « Payez-moi » : PENDING = un paiement est en cours de confirmation. */
export type RequestStatus = 'OPEN' | 'PENDING' | 'PAID' | 'CANCELLED' | 'EXPIRED';

/** Ma demande de paiement (vue du demandeur). */
export interface PaymentRequest {
  id: string;
  code: string;
  url: string;
  amount: number;
  note: string | null;
  status: RequestStatus;
  network: Network;
  payoutMsisdn: string;
  expiresAt: string;
  createdAt: string;
  paidAt: string | null;
  payment: { transferId: string; status: TransferStatus; payerName: string | null; payerMsisdn: string; payerNetwork: Network } | null;
}

/** Ce que voit le payeur sur /p/<code> : jamais le numéro complet du demandeur. */
export interface PublicRequest {
  code: string;
  url: string;
  amount: number;
  note: string | null;
  status: RequestStatus;
  requester: { displayName: string | null; username: string | null; avatarUrl: string | null; phone: string };
  network: Network;
  fee: number;
  total: number;
  currency: 'XOF';
  expiresAt: string;
}

export interface PayAttempt {
  id: string;
  status: TransferStatus;
  amount: number;
  fee: number;
  total: number;
  from: Network;
  to: Network;
  payerMsisdn: string;
  paymentUrl: string | null;
  failureReason: string | null;
  createdAt: string;
}

export type ReportReason = 'SCAM' | 'FAKE_REFUND' | 'IMPERSONATION' | 'OTHER';

/** Ce que l'appli sait d'un numéro avant d'y envoyer de l'argent (anti-arnaque). */
export interface RecipientCheck {
  msisdn: string;
  network: Network | null;
  self: boolean;
  /** Déjà payé avec succès, ou en favori. */
  known: boolean;
  sentCount: number;
  lastSentAt: string | null;
  /** Titulaire ViraChap (numéro de connexion vérifié par SMS). Nom choisi par lui. */
  user: (PublicProfile & { username: string | null; memberSince: string }) | null;
  /** Utilisateurs distincts qui l'ont signalé (0 sous le seuil d'affichage). */
  reports: number;
  reportReasons: ReportReason[];
  myReport: ReportReason | null;
  canReport: boolean;
}

// ---------- Portefeuille ViraChap (solde interne) ----------

export type WalletOp = 'recharge' | 'internal' | 'withdrawal';
/** SUPPORT_REFUND : remboursement décidé par le support ViraChap, crédité sur le solde. */
export type WalletTxType = 'RECHARGE' | 'INTERNAL_TRANSFER' | 'WITHDRAWAL' | 'SUPPORT_REFUND';
export type WalletTxStatus = 'PENDING' | 'COMPLETED' | 'FAILED';

/** Opération du solde ViraChap (vue de l'utilisateur connecté). */
export interface WalletTx {
  id: string;
  /** VC-AAMMJJ-XXXXXX */
  reference: string;
  type: WalletTxType;
  status: WalletTxStatus;
  /** IN : ajouté au solde (recharge, envoi reçu). OUT : sorti (envoi, retrait). */
  direction: 'IN' | 'OUT';
  amount: number;
  /** 0 pour le bénéficiaire d'un envoi interne */
  fee: number;
  total: number;
  currency: 'XOF';
  /** Recharge : numéro débité. Retrait : numéro crédité. */
  network: Network | null;
  msisdn: string | null;
  counterparty: PublicProfile | null;
  note: string | null;
  /** Recharge / retrait : transfert MoneyFusion associé (suivi détaillé) */
  transferId: string | null;
  externalProviderRef: string | null;
  /** Recharge en attente : page de paiement de l'agrégateur */
  paymentUrl: string | null;
  /** Remboursement support : référence courte de l'opération remboursée. */
  refundedReference?: string | null;
  createdAt: string;
  updatedAt: string;
}

/** GET /wallet */
export interface WalletOverview {
  balance: number;
  currency: 'XOF';
  status: 'ACTIVE' | 'FROZEN';
  transactions: WalletTx[];
  nextCursor: string | null;
}

/** POST /wallet/{recharge,transfer,withdraw}/preview */
export interface WalletPreview {
  operation: WalletOp;
  amount: number;
  fee: number;
  total: number;
  receive: number;
  currency: 'XOF';
}

/** GET /wallet/recipients/lookup */
export type WalletRecipient = { found: false } | { found: true; self: boolean; user: PublicProfile; phone: string };

export type WalletRechargeResult = { transaction: WalletTx | null; transfer: Transfer };
export type WalletTransferResult = { transaction: WalletTx; balance: number };
export type WalletWithdrawResult = { transaction: WalletTx; transfer: Transfer | null; balance: number };

/** Interface unique implémentée par le client HTTP et par l'API simulée. */
// ---------- Plateforme (public, sans connexion) ----------

export interface ServiceSwitch {
  enabled: boolean;
  message: string | null;
}
export type PlatformService = 'bridge' | 'recharge' | 'internal' | 'withdrawal' | 'merchantQr' | 'wallet';

/** GET /v1/status : maintenance, opérateurs et services coupés depuis /admin. */
export interface PlatformStatus {
  maintenance: ServiceSwitch;
  networks: Record<Network, ServiceSwitch>;
  services: Partial<Record<PlatformService, ServiceSwitch>>;
  /** Portefeuille interne (solde ViraChap) disponible. */
  internalBalanceEnabled: boolean;
}

export interface FeeRate {
  /** Points de base (700 = 7 %). */
  bps: number;
  fixedFee: number;
  minFee: number;
}
export type PricedOp = 'bridge' | 'recharge' | 'internal' | 'withdrawal' | 'merchantQr';

/** GET /v1/pricing : tarifs et plafonds en vigueur (réglés dans /admin). */
export interface Pricing {
  currency: 'XOF';
  fees: Record<PricedOp, FeeRate>;
  limits: { minAmount: number; maxPerTransaction: number; maxPerDay: number; rechargeMin: number; internalMin: number; withdrawalMin: number };
}

export interface Announcement {
  id: string;
  title: string;
  message: string;
  type: 'INFO' | 'WARNING' | 'PROMO';
  startsAt: string | null;
  endsAt: string | null;
}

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
  updateProfile(input: { displayName?: string | null; username?: string }): Promise<PublicProfile>;
  /** data URL JPEG/PNG/WebP (≤ 150 Ko) */
  setAvatar(image: string): Promise<PublicProfile>;
  removeAvatar(): Promise<PublicProfile>;
  usernameAvailable(username: string): Promise<UsernameAvailability>;
  lookupUser(username: string): Promise<UserLookup>;
  listFavorites(): Promise<Favorite[]>;
  addFavorite(input: { name?: string; msisdn?: string; username?: string }): Promise<Favorite>;
  renameFavorite(id: string, name: string): Promise<Favorite>;
  removeFavorite(id: string): Promise<void>;
  /** Clé publique VAPID du serveur ; null si l'API ne peut pas envoyer de push (mode démo). */
  pushKey(): Promise<string | null>;
  /** Enregistre l'abonnement push de cet appareil (PushSubscription.toJSON()). */
  subscribePush(sub: PushSubscriptionJSON): Promise<void>;
  unsubscribePush(endpoint: string): Promise<void>;
  /** Envoie une notification de test sur tous mes appareils. */
  testPush(): Promise<{ devices: number }>;
  createRequest(input: { amount: number; note?: string | null; walletId: string }): Promise<PaymentRequest>;
  listRequests(): Promise<PaymentRequest[]>;
  getRequest(id: string): Promise<PaymentRequest>;
  cancelRequest(id: string): Promise<PaymentRequest>;
  /** Public : page du lien /p/<code> */
  getPublicRequest(code: string): Promise<PublicRequest>;
  payRequest(code: string, input: { msisdn: string; payerName?: string | null }): Promise<{ attempt: PayAttempt; token: string }>;
  getPayAttempt(code: string, id: string, token: string): Promise<PayAttempt>;
  checkRecipient(msisdn: string): Promise<RecipientCheck>;
  reportNumber(msisdn: string, reason: ReportReason): Promise<RecipientCheck>;
  withdrawReport(msisdn: string): Promise<RecipientCheck>;
  quote(input: QuoteRequest): Promise<Quote>;
  createTransfer(input: CreateTransferRequest, idempotencyKey: string): Promise<Transfer>;
  listTransfers(cursor?: string | null, limit?: number): Promise<Page<Transfer>>;
  getTransfer(id: string): Promise<Transfer>;
  listMerchants(): Promise<Merchant[]>;
  createMerchant(input: { name: string; network: Network; msisdn: string }): Promise<Merchant>;
  merchantQr(input?: { amount?: number; ttl?: number; merchantId?: string }): Promise<MerchantQr>;
  merchantPay(input: MerchantPayRequest, idempotencyKey: string): Promise<Transfer>;
  /** Fonctions activées sur le serveur */
  features(): Promise<{ internalBalance: boolean }>;
  platformStatus(): Promise<PlatformStatus>;
  pricing(): Promise<Pricing>;
  activeAnnouncements(): Promise<{ items: Announcement[] }>;
  wallet(): Promise<WalletOverview>;
  walletTransactions(cursor?: string | null, limit?: number): Promise<Page<WalletTx>>;
  walletTransaction(id: string): Promise<WalletTx>;
  walletLookup(query: string): Promise<WalletRecipient>;
  walletPreview(op: WalletOp, amount: number): Promise<WalletPreview>;
  walletRecharge(input: { amount: number; network: Network; sourceMsisdn: string }, idempotencyKey: string): Promise<WalletRechargeResult>;
  walletTransfer(input: { amount: number; recipient: string; pin: string; note?: string }, idempotencyKey: string): Promise<WalletTransferResult>;
  walletWithdraw(input: { amount: number; network: Network; msisdn: string; pin: string }, idempotencyKey: string): Promise<WalletWithdrawResult>;
  /** Tableau de bord /admin (réservé aux administrateurs : 403 ADMIN_ONLY sinon). Typé dans api/admin.ts. */
  adminRequest<T>(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, body?: unknown, headers?: Record<string, string>): Promise<T>;
  /** Fichier renvoyé par une route /admin (export CSV). */
  adminDownload(path: string): Promise<{ blob: Blob; filename: string | null }>;
}
