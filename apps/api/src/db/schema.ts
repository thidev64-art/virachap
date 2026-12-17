import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });
const money = (name: string) => bigint(name, { mode: 'number' });
// clock_timestamp(): distinct, ordered timestamps even for several rows written in one transaction.
const createdAt = () => ts('created_at').notNull().default(sql`clock_timestamp()`);

export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  phone: text('phone').notNull().unique(),
  pinHash: text('pin_hash'),
  pinFailedAttempts: integer('pin_failed_attempts').notNull().default(0),
  pinLockedUntil: ts('pin_locked_until'),
  /** Pseudo public (minuscules, unique) : permet de recevoir de l'argent sans communiquer son numéro. */
  username: text('username').unique(),
  displayName: text('display_name'),
  /** Photo de profil (data URL JPEG/PNG/WebP, redimensionnée côté client, ≤ ~150 Ko). */
  avatar: text('avatar'),
  avatarUpdatedAt: ts('avatar_updated_at'),
  createdAt: createdAt(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});

export const otpChallenges = pgTable(
  'otp_challenges',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    phone: text('phone').notNull(),
    codeHash: text('code_hash').notNull(),
    expiresAt: ts('expires_at').notNull(),
    attempts: integer('attempts').notNull().default(0),
    consumedAt: ts('consumed_at'),
    createdAt: createdAt(),
  },
  (t) => [index('otp_phone_created_idx').on(t.phone, t.createdAt)],
);

export const refreshTokens = pgTable(
  'refresh_tokens',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').notNull().references(() => users.id),
    familyId: uuid('family_id').notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    expiresAt: ts('expires_at').notNull(),
    revokedAt: ts('revoked_at'),
    replacedById: uuid('replaced_by_id'),
    createdAt: createdAt(),
  },
  (t) => [index('refresh_family_idx').on(t.familyId)],
);

export const wallets = pgTable(
  'wallets',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').notNull().references(() => users.id),
    network: text('network', { enum: ['TMONEY', 'FLOOZ'] }).notNull(),
    msisdn: text('msisdn').notNull(),
    label: text('label').notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('wallet_user_msisdn_uq').on(t.userId, t.msisdn)],
);

/**
 * Contacts favoris d'un utilisateur : soit un numéro (msisdn + réseau), soit un autre utilisateur (pseudo).
 */
export const favorites = pgTable(
  'favorites',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').notNull().references(() => users.id),
    name: text('name').notNull(),
    msisdn: text('msisdn'),
    network: text('network', { enum: ['TMONEY', 'FLOOZ'] }),
    contactUserId: uuid('contact_user_id').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('favorites_user_msisdn_uq').on(t.userId, t.msisdn).where(sql`${t.msisdn} is not null`),
    uniqueIndex('favorites_user_contact_uq').on(t.userId, t.contactUserId).where(sql`${t.contactUserId} is not null`),
  ],
);

export const merchants = pgTable('merchants', {
  id: uuid('id').primaryKey().defaultRandom(),
  ownerUserId: uuid('owner_user_id').notNull().references(() => users.id),
  name: text('name').notNull(),
  network: text('network', { enum: ['TMONEY', 'FLOOZ'] }).notNull(),
  msisdn: text('msisdn').notNull(),
  active: boolean('active').notNull().default(true),
  createdAt: createdAt(),
});

export const merchantQrNonces = pgTable('merchant_qr_nonces', {
  nonce: text('nonce').primaryKey(),
  merchantId: uuid('merchant_id').notNull().references(() => merchants.id),
  usedAt: ts('used_at').notNull().defaultNow(),
});

export const TRANSFER_TYPES = ['P2P', 'MERCHANT', 'REQUEST'] as const;

export const quotes = pgTable('quotes', {
  id: uuid('id').primaryKey().defaultRandom(),
  /** null : payeur sans compte (lien « Payez-moi »). */
  userId: uuid('user_id').references(() => users.id),
  type: text('type', { enum: TRANSFER_TYPES }).notNull().default('P2P'),
  merchantId: uuid('merchant_id').references(() => merchants.id),
  amount: money('amount').notNull(),
  fee: money('fee').notNull(),
  total: money('total').notNull(),
  receive: money('receive').notNull(),
  fromNetwork: text('from_network', { enum: ['TMONEY', 'FLOOZ'] }).notNull(),
  toNetwork: text('to_network', { enum: ['TMONEY', 'FLOOZ'] }).notNull(),
  recipientMsisdn: text('recipient_msisdn').notNull(),
  /** Compte ViraChap du destinataire (par pseudo, ou numéro de connexion vérifié). */
  recipientUserId: uuid('recipient_user_id').references(() => users.id),
  /** Destinataire choisi par pseudo : son numéro n'est jamais renvoyé à l'expéditeur. */
  recipientByUsername: boolean('recipient_by_username').notNull().default(false),
  expiresAt: ts('expires_at').notNull(),
  usedAt: ts('used_at'),
  createdAt: createdAt(),
});

export const TRANSFER_STATUSES = [
  'PENDING_COLLECTION',
  'COLLECTED',
  'PAYOUT_PENDING',
  'COMPLETED',
  'FAILED',
  'REFUNDING',
  'REFUNDED',
] as const;
export type TransferStatus = (typeof TRANSFER_STATUSES)[number];

export const transfers = pgTable(
  'transfers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** Payeur. null : payeur sans compte ViraChap (lien « Payez-moi »), identifié par sourceMsisdn. */
    userId: uuid('user_id').references(() => users.id),
    quoteId: uuid('quote_id').notNull().unique().references(() => quotes.id),
    type: text('type', { enum: TRANSFER_TYPES }).notNull().default('P2P'),
    /** Demande de paiement réglée par ce transfert. */
    requestId: uuid('request_id').references(() => paymentRequests.id),
    /** Nom donné par un payeur sans compte (facultatif). */
    payerName: text('payer_name'),
    merchantId: uuid('merchant_id').references(() => merchants.id),
    status: text('status', { enum: TRANSFER_STATUSES }).notNull(),
    amount: money('amount').notNull(),
    fee: money('fee').notNull(),
    total: money('total').notNull(),
    receive: money('receive').notNull(),
    fromNetwork: text('from_network', { enum: ['TMONEY', 'FLOOZ'] }).notNull(),
    toNetwork: text('to_network', { enum: ['TMONEY', 'FLOOZ'] }).notNull(),
    sourceMsisdn: text('source_msisdn').notNull(),
    recipientMsisdn: text('recipient_msisdn').notNull(),
    /** Destinataire choisi par pseudo : son numéro n'est jamais montré à l'expéditeur. */
    recipientByUsername: boolean('recipient_by_username').notNull().default(false),
    recipientUserId: uuid('recipient_user_id').references(() => users.id),
    /** Checkout URL returned by the collecting provider, if the customer must confirm there. */
    paymentUrl: text('payment_url'),
    failureReason: text('failure_reason'),
    /** Set when automation cannot safely continue (ambiguous payout, refund impossible...). */
    needsReview: boolean('needs_review').notNull().default(false),
    version: integer('version').notNull().default(0),
    createdAt: createdAt(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [
    index('transfers_user_created_idx').on(t.userId, t.createdAt),
    index('transfers_status_idx').on(t.status, t.updatedAt),
    index('transfers_recipient_user_idx').on(t.recipientUserId, t.createdAt),
    index('transfers_source_created_idx').on(t.sourceMsisdn, t.createdAt),
    // Une demande ne peut avoir qu'un seul paiement en cours ou réussi : jamais payée deux fois.
    uniqueIndex('transfers_request_active_uq').on(t.requestId).where(sql`${t.requestId} is not null and ${t.status} not in ('FAILED', 'REFUNDING', 'REFUNDED')`),
  ],
);

export const transferEvents = pgTable(
  'transfer_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    transferId: uuid('transfer_id').notNull().references(() => transfers.id),
    fromStatus: text('from_status'),
    toStatus: text('to_status').notNull(),
    note: text('note'),
    data: jsonb('data'),
    createdAt: createdAt(),
  },
  (t) => [index('transfer_events_transfer_idx').on(t.transferId, t.createdAt)],
);

export const LEG_KINDS = ['COLLECT', 'PAYOUT', 'REFUND'] as const;
export type LegKind = (typeof LEG_KINDS)[number];
export const LEG_STATUSES = ['PENDING', 'UNKNOWN', 'SUCCEEDED', 'FAILED'] as const;
export type LegStatus = (typeof LEG_STATUSES)[number];

/**
 * One row per attempt to move money with a given provider ("leg").
 * The partial unique index guarantees at most ONE non-failed leg per (transfer, kind):
 * a second payout can never be created while one is pending, ambiguous or succeeded.
 */
export const providerOperations = pgTable(
  'provider_operations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    transferId: uuid('transfer_id').notNull().references(() => transfers.id),
    kind: text('kind', { enum: LEG_KINDS }).notNull(),
    provider: text('provider').notNull(),
    network: text('network', { enum: ['TMONEY', 'FLOOZ'] }).notNull(),
    msisdn: text('msisdn').notNull(),
    amount: money('amount').notNull(),
    status: text('status', { enum: LEG_STATUSES }).notNull(),
    providerRef: text('provider_ref'),
    providerStatus: text('provider_status'),
    error: text('error'),
    lastCheckedAt: ts('last_checked_at'),
    createdAt: createdAt(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('provider_ops_one_active_uq').on(t.transferId, t.kind).where(sql`${t.status} <> 'FAILED'`),
    uniqueIndex('provider_ops_ref_uq').on(t.provider, t.providerRef),
    index('provider_ops_status_idx').on(t.status, t.updatedAt),
  ],
);

export const LEDGER_KINDS = ['COLLECTION', 'PAYOUT', 'FEE', 'REFUND'] as const;

/**
 * Double-entry ledger. Every journal (transfer, kind) has exactly one DEBIT and one CREDIT
 * line of the same amount (enforced in code + unique index forbids double posting).
 */
export const ledgerEntries = pgTable(
  'ledger_entries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    transferId: uuid('transfer_id').notNull().references(() => transfers.id),
    kind: text('kind', { enum: LEDGER_KINDS }).notNull(),
    account: text('account').notNull(),
    direction: text('direction', { enum: ['DEBIT', 'CREDIT'] }).notNull(),
    amount: money('amount').notNull(),
    operationId: uuid('operation_id'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('ledger_once_uq').on(t.transferId, t.kind, t.direction), index('ledger_account_idx').on(t.account)],
);

export const idempotencyKeys = pgTable(
  'idempotency_keys',
  {
    userId: uuid('user_id').notNull().references(() => users.id),
    key: text('key').notNull(),
    scope: text('scope').notNull(),
    requestHash: text('request_hash').notNull(),
    transferId: uuid('transfer_id'),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.scope, t.key] })],
);

export const webhookEvents = pgTable(
  'webhook_events',
  {
    provider: text('provider').notNull(),
    eventId: text('event_id').notNull(),
    receivedAt: ts('received_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.provider, t.eventId] })],
);

/** Abonnements Web Push (un par appareil / navigateur). */
export const pushSubscriptions = pgTable(
  'push_subscriptions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').notNull().references(() => users.id),
    endpoint: text('endpoint').notNull().unique(),
    p256dh: text('p256dh').notNull(),
    auth: text('auth').notNull(),
    userAgent: text('user_agent'),
    lastSuccessAt: ts('last_success_at'),
    failures: integer('failures').notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [index('push_subs_user_idx').on(t.userId)],
);

export const NOTIFICATION_EVENTS = [
  'TRANSFER_COMPLETED',
  'TRANSFER_FAILED',
  'TRANSFER_REFUNDED',
  'MONEY_RECEIVED',
  'MERCHANT_PAYMENT_RECEIVED',
  'REQUEST_PAID',
  'TEST',
] as const;
export type NotificationEvent = (typeof NOTIFICATION_EVENTS)[number];

/**
 * File d'envoi des notifications (outbox) : écrite dans la MÊME transaction que le changement de statut,
 * donc jamais de notification pour un transfert annulé, ni de notification perdue si l'envoi échoue.
 */
export const notificationOutbox = pgTable(
  'notification_outbox',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').notNull().references(() => users.id),
    event: text('event', { enum: NOTIFICATION_EVENTS }).notNull(),
    transferId: uuid('transfer_id').references(() => transfers.id),
    attempts: integer('attempts').notNull().default(0),
    lockedUntil: ts('locked_until'),
    sentAt: ts('sent_at'),
    lastError: text('last_error'),
    createdAt: createdAt(),
  },
  (t) => [
    index('notif_outbox_pending_idx').on(t.createdAt).where(sql`${t.sentAt} is null`),
    uniqueIndex('notif_outbox_once_uq').on(t.userId, t.event, t.transferId),
  ],
);


/**
 * Demande de paiement (« Payez-moi ») : un lien public /p/<code> que n'importe qui peut régler
 * depuis T-Money ou Flooz, sans compte. Usage unique.
 */
export const paymentRequests = pgTable(
  'payment_requests',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** Identifiant public du lien (non devinable). */
    code: text('code').notNull().unique(),
    userId: uuid('user_id').notNull().references(() => users.id),
    amount: money('amount').notNull(),
    note: text('note'),
    /** Numéro du demandeur qui reçoit l'argent. */
    payoutMsisdn: text('payout_msisdn').notNull(),
    payoutNetwork: text('payout_network', { enum: ['TMONEY', 'FLOOZ'] }).notNull(),
    status: text('status', { enum: ['OPEN', 'PAID', 'CANCELLED'] }).notNull().default('OPEN'),
    expiresAt: ts('expires_at').notNull(),
    paidAt: ts('paid_at'),
    paidTransferId: uuid('paid_transfer_id'),
    createdAt: createdAt(),
  },
  (t) => [index('payment_requests_user_idx').on(t.userId, t.createdAt)],
);

export const REPORT_REASONS = ['SCAM', 'FAKE_REFUND', 'IMPERSONATION', 'OTHER'] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

/**
 * Signalement d'un numéro par un utilisateur qui lui a déjà envoyé de l'argent.
 * Un seul par utilisateur et par numéro ; seuls les signalements récents comptent.
 */
export const numberReports = pgTable(
  'number_reports',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    msisdn: text('msisdn').notNull(),
    reporterId: uuid('reporter_id').notNull().references(() => users.id),
    reason: text('reason', { enum: REPORT_REASONS }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('number_reports_once_uq').on(t.msisdn, t.reporterId), index('number_reports_msisdn_idx').on(t.msisdn, t.createdAt)],
);
