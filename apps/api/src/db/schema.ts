import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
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
  /** ADMIN : accès au tableau de bord /admin (aussi accordé par ADMIN_PHONES / ADMIN_USER_IDS). */
  role: text('role', { enum: ['USER', 'ADMIN'] }).notNull().default('USER'),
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

/**
 * RECHARGE : encaissement crédité sur le solde ViraChap. WITHDRAWAL : solde ViraChap versé sur T-Money / Flooz.
 * ADMIN_PAYOUT : versement réel décidé depuis /admin (bénéfice du fondateur ou dépense de l'appli), sans client.
 */
export const TRANSFER_TYPES = ['P2P', 'MERCHANT', 'REQUEST', 'RECHARGE', 'WITHDRAWAL', 'ADMIN_PAYOUT'] as const;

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
  /** Code promo appliqué au devis (réduction sur les frais ViraChap). */
  promoCodeId: uuid('promo_code_id').references((): AnyPgColumn => promoCodes.id),
  promoDiscount: money('promo_discount').notNull().default(0),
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
    promoCodeId: uuid('promo_code_id').references((): AnyPgColumn => promoCodes.id),
    promoDiscount: money('promo_discount').notNull().default(0),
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
    /** Frais pris par l'agrégateur sur cette opération réussie (FCFA). Réel quand il le donne, sinon estimé. */
    providerFee: money('provider_fee'),
    providerFeeEstimated: boolean('provider_fee_estimated'),
    createdAt: createdAt(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('provider_ops_one_active_uq').on(t.transferId, t.kind).where(sql`${t.status} <> 'FAILED'`),
    uniqueIndex('provider_ops_ref_uq').on(t.provider, t.providerRef),
    index('provider_ops_status_idx').on(t.status, t.updatedAt),
  ],
);

export const LEDGER_KINDS = [
  'COLLECTION',
  'PAYOUT',
  'FEE',
  'REFUND',
  // Portefeuille interne
  'WALLET_CREDIT',
  'WALLET_DEBIT',
  'WALLET_REFUND',
  'INTERNAL_TRANSFER',
  'INTERNAL_FEE',
  // Versements réels depuis /admin : réservation à la création, libération si le versement échoue.
  'ADMIN_PAYOUT_RESERVE',
  'ADMIN_PAYOUT_RELEASE',
] as const;

/**
 * Double-entry ledger. Every journal (transfer, kind) has exactly one DEBIT and one CREDIT
 * line of the same amount (enforced in code + unique index forbids double posting).
 */
export const ledgerEntries = pgTable(
  'ledger_entries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** Journal d'un transfert, ou d'une opération du portefeuille sans agrégateur (envoi interne) : l'un ou l'autre. */
    transferId: uuid('transfer_id').references(() => transfers.id),
    balanceTxId: uuid('balance_tx_id').references((): AnyPgColumn => balanceTransactions.id),
    kind: text('kind', { enum: LEDGER_KINDS }).notNull(),
    account: text('account').notNull(),
    direction: text('direction', { enum: ['DEBIT', 'CREDIT'] }).notNull(),
    amount: money('amount').notNull(),
    operationId: uuid('operation_id'),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('ledger_once_uq').on(t.transferId, t.kind, t.direction),
    uniqueIndex('ledger_balance_tx_once_uq').on(t.balanceTxId, t.kind, t.direction),
    index('ledger_account_idx').on(t.account),
    check('ledger_one_owner_ck', sql`(${t.transferId} is null) <> (${t.balanceTxId} is null)`),
  ],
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
  /** Argent reçu sur le solde ViraChap (envoi interne). */
  'BALANCE_RECEIVED',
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
    balanceTxId: uuid('balance_tx_id').references((): AnyPgColumn => balanceTransactions.id),
    attempts: integer('attempts').notNull().default(0),
    lockedUntil: ts('locked_until'),
    sentAt: ts('sent_at'),
    lastError: text('last_error'),
    createdAt: createdAt(),
  },
  (t) => [
    index('notif_outbox_pending_idx').on(t.createdAt).where(sql`${t.sentAt} is null`),
    uniqueIndex('notif_outbox_once_uq').on(t.userId, t.event, t.transferId),
    uniqueIndex('notif_outbox_balance_once_uq').on(t.userId, t.event, t.balanceTxId),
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

/**
 * Portefeuille interne : un solde en FCFA par utilisateur. Le solde est une valeur en cache du grand livre
 * (compte `liability:balance:<userId>`) : il n'est jamais modifié sans l'écriture comptable correspondante,
 * dans la même transaction, la ligne verrouillée (SELECT ... FOR UPDATE).
 */
export const balances = pgTable(
  'balances',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').notNull().unique().references(() => users.id),
    balance: money('balance').notNull().default(0),
    currency: text('currency', { enum: ['XOF'] }).notNull().default('XOF'),
    status: text('status', { enum: ['ACTIVE', 'FROZEN'] }).notNull().default('ACTIVE'),
    createdAt: createdAt(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [check('balances_non_negative_ck', sql`${t.balance} >= 0`)],
);

/** SUPPORT_REFUND : remboursement décidé par le support, crédité sur le solde (ligne visible dans l'historique). */
export const BALANCE_TX_TYPES = ['RECHARGE', 'INTERNAL_TRANSFER', 'WITHDRAWAL', 'SUPPORT_REFUND'] as const;
export const BALANCE_TX_STATUSES = ['PENDING', 'COMPLETED', 'FAILED'] as const;

/**
 * Opérations du portefeuille, telles que l'utilisateur les voit. Une recharge et un retrait passent par un
 * agrégateur : ils sont liés à un transfert (transferId), dont ils suivent le statut. Un envoi interne n'a
 * pas de transfert : il est exécuté en une seule transaction.
 */
export const balanceTransactions = pgTable(
  'balance_transactions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** Référence lisible, donnée au client (VC-...). */
    reference: text('reference').notNull().unique(),
    type: text('type', { enum: BALANCE_TX_TYPES }).notNull(),
    status: text('status', { enum: BALANCE_TX_STATUSES }).notNull(),
    /** Celui qui a lancé l'opération (porte la clé d'idempotence). */
    initiatorUserId: uuid('initiator_user_id').notNull().references(() => users.id),
    senderBalanceId: uuid('sender_balance_id').references(() => balances.id),
    receiverBalanceId: uuid('receiver_balance_id').references(() => balances.id),
    amount: money('amount').notNull(),
    fee: money('fee').notNull(),
    totalAmount: money('total_amount').notNull(),
    transferId: uuid('transfer_id').unique().references(() => transfers.id),
    externalProviderRef: text('external_provider_ref'),
    promoCodeId: uuid('promo_code_id').references((): AnyPgColumn => promoCodes.id),
    promoDiscount: money('promo_discount').notNull().default(0),
    idempotencyKey: text('idempotency_key').notNull(),
    requestHash: text('request_hash').notNull(),
    metadata: jsonb('metadata'),
    createdAt: createdAt(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('balance_tx_idempotency_uq').on(t.initiatorUserId, t.idempotencyKey),
    index('balance_tx_sender_idx').on(t.senderBalanceId, t.createdAt),
    index('balance_tx_receiver_idx').on(t.receiverBalanceId, t.createdAt),
    check('balance_tx_amounts_ck', sql`${t.amount} > 0 and ${t.fee} >= 0 and ${t.totalAmount} = ${t.amount} + ${t.fee}`),
  ],
);

export const WITHDRAWAL_MODES = ['DIRECT_PAYOUT', 'MANUAL_RECORD'] as const;
export const WITHDRAWAL_PURPOSES = ['PROFIT_PAYOUT', 'APP_EXPENSE'] as const;
export const WITHDRAWAL_STATUSES = ['PENDING', 'COMPLETED', 'FAILED'] as const;

/**
 * Retraits du fondateur : la part de ViraChap sortie du compte MoneyFusion partagé.
 * MANUAL_RECORD : retrait fait hors appli, simplement enregistré. DIRECT_PAYOUT : versement MoneyFusion lancé
 * depuis /admin (transfert ADMIN_PAYOUT lié). Un retrait non FAILED réserve total_deducted sur le bénéfice disponible.
 */
export const founderWithdrawals = pgTable(
  'founder_withdrawals',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    mode: text('mode', { enum: WITHDRAWAL_MODES }).notNull().default('MANUAL_RECORD'),
    purpose: text('purpose', { enum: WITHDRAWAL_PURPOSES }).notNull().default('PROFIT_PAYOUT'),
    status: text('status', { enum: WITHDRAWAL_STATUSES }).notNull().default('COMPLETED'),
    /** Montant net reçu par le destinataire. */
    amount: money('amount').notNull(),
    /** Frais MoneyFusion : réels s'ils sont connus, sinon estimés (versement 2,5 %). 0 pour un enregistrement manuel. */
    providerFee: money('provider_fee').notNull().default(0),
    providerFeeEstimated: boolean('provider_fee_estimated').notNull().default(false),
    /** amount + provider_fee : ce qui sort réellement du bénéfice disponible. */
    totalDeducted: money('total_deducted').notNull(),
    network: text('network', { enum: ['TMONEY', 'FLOOZ'] }),
    recipientPhone: text('recipient_phone'),
    transferId: uuid('transfer_id').references(() => transfers.id),
    externalProviderRef: text('external_provider_ref'),
    idempotencyKey: text('idempotency_key'),
    requestHash: text('request_hash'),
    /** Dépense à créer dans les coûts d'exploitation quand le versement réussit (APP_EXPENSE). */
    expenseName: text('expense_name'),
    expenseCategory: text('expense_category', { enum: ['INFRASTRUCTURE', 'DATABASE', 'DOMAIN', 'THIRD_PARTY_API', 'MARKETING', 'OTHER'] }),
    linkedExpenseId: uuid('linked_expense_id'),
    completedAt: ts('completed_at'),
    withdrawalDate: ts('withdrawal_date').notNull(),
    method: text('method').notNull(),
    reference: text('reference'),
    note: text('note'),
    /** Retrait au-delà du bénéfice disponible, accepté explicitement. */
    forced: boolean('forced').notNull().default(false),
    createdBy: uuid('created_by').notNull().references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    check('founder_withdrawals_amount_ck', sql`${t.amount} > 0`),
    check('founder_withdrawals_total_ck', sql`${t.providerFee} >= 0 and ${t.totalDeducted} = ${t.amount} + ${t.providerFee}`),
    index('founder_withdrawals_date_idx').on(t.withdrawalDate),
    uniqueIndex('founder_withdrawals_idempotency_uq').on(t.idempotencyKey),
    uniqueIndex('founder_withdrawals_transfer_uq').on(t.transferId),
  ],
);

export const EXPENSE_CATEGORIES = ['INFRASTRUCTURE', 'DATABASE', 'DOMAIN', 'THIRD_PARTY_API', 'MARKETING', 'OTHER'] as const;
export const BILLING_CYCLES = ['MONTHLY', 'YEARLY', 'ONE_TIME'] as const;

/** Coûts d'exploitation (abonnements, hébergement, publicité...) : le compte de résultat. */
export const operatingExpenses = pgTable(
  'operating_expenses',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: text('name').notNull(),
    category: text('category', { enum: EXPENSE_CATEGORIES }).notNull(),
    billingCycle: text('billing_cycle', { enum: BILLING_CYCLES }).notNull(),
    amountFcfa: money('amount_fcfa').notNull(),
    isActive: boolean('is_active').notNull().default(true),
    /** Prochain renouvellement ; pour une dépense ponctuelle, la date de la dépense. */
    nextBillingDate: ts('next_billing_date'),
    notes: text('notes'),
    createdAt: createdAt(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [check('operating_expenses_amount_ck', sql`${t.amountFcfa} >= 0`)],
);

/** Journal des actions sensibles des administrateurs (jamais modifié ni effacé par l'application). */
export const adminAuditLogs = pgTable(
  'admin_audit_logs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    adminUserId: uuid('admin_user_id').notNull().references(() => users.id),
    action: text('action').notNull(),
    details: jsonb('details'),
    createdAt: createdAt(),
  },
  (t) => [index('admin_audit_created_idx').on(t.createdAt)],
);

// ---------- Centre de contrôle (interrupteurs, tarifs, alertes, annonces, codes promo) ----------

/** Réglages modifiables depuis /admin (interrupteurs, tarifs, plafonds) : une ligne JSON par clé. */
export const platformSettings = pgTable('platform_settings', {
  key: text('key').primaryKey(),
  value: jsonb('value').notNull(),
  updatedBy: uuid('updated_by').references(() => users.id),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});

export const ALERT_SEVERITIES = ['INFO', 'WARNING', 'CRITICAL'] as const;

/** Radar de fraude et d'incidents. Une alerte non résolue de même dedupe_key n'est jamais créée deux fois. */
export const adminAlerts = pgTable(
  'admin_alerts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    severity: text('severity', { enum: ALERT_SEVERITIES }).notNull(),
    type: text('type').notNull(),
    title: text('title').notNull(),
    message: text('message').notNull(),
    metadata: jsonb('metadata'),
    dedupeKey: text('dedupe_key'),
    isResolved: boolean('is_resolved').notNull().default(false),
    resolvedBy: uuid('resolved_by').references(() => users.id),
    resolvedAt: ts('resolved_at'),
    createdAt: createdAt(),
  },
  (t) => [
    index('admin_alerts_open_idx').on(t.isResolved, t.createdAt),
    uniqueIndex('admin_alerts_dedupe_open_uq').on(t.dedupeKey).where(sql`${t.dedupeKey} is not null and ${t.isResolved} = false`),
  ],
);

export const ANNOUNCEMENT_TYPES = ['INFO', 'WARNING', 'PROMO'] as const;

/** Bandeau d'information affiché sur l'accueil de l'appli. */
export const announcements = pgTable(
  'announcements',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    title: text('title').notNull(),
    message: text('message').notNull(),
    type: text('type', { enum: ANNOUNCEMENT_TYPES }).notNull().default('INFO'),
    isActive: boolean('is_active').notNull().default(true),
    startsAt: ts('starts_at'),
    endsAt: ts('ends_at'),
    createdBy: uuid('created_by').notNull().references(() => users.id),
    createdAt: createdAt(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [index('announcements_active_idx').on(t.isActive, t.startsAt)],
);

export const PROMO_SCOPES = ['ALL', 'INTERNAL_TRANSFER'] as const;

/** Codes promo : réduction en % des frais ViraChap. */
export const promoCodes = pgTable(
  'promo_codes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    code: text('code').notNull().unique(),
    discountPercent: integer('discount_percent').notNull(),
    /** ALL : toutes les opérations ; INTERNAL_TRANSFER : envois internes seulement (aucun coût agrégateur). */
    appliesTo: text('applies_to', { enum: PROMO_SCOPES }).notNull().default('ALL'),
    /** null : illimité. */
    maxUses: integer('max_uses'),
    usedCount: integer('used_count').notNull().default(0),
    expiresAt: ts('expires_at'),
    isActive: boolean('is_active').notNull().default(true),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [
    check('promo_codes_percent_ck', sql`${t.discountPercent} between 1 and 100`),
    check('promo_codes_uses_ck', sql`${t.usedCount} >= 0 and (${t.maxUses} is null or ${t.usedCount} <= ${t.maxUses})`),
  ],
);

/** Utilisations d'un code : une seule active par utilisateur ; RELEASED si l'opération échoue avant encaissement. */
export const promoRedemptions = pgTable(
  'promo_redemptions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    promoCodeId: uuid('promo_code_id').notNull().references(() => promoCodes.id),
    userId: uuid('user_id').notNull().references(() => users.id),
    transferId: uuid('transfer_id').references(() => transfers.id),
    balanceTxId: uuid('balance_tx_id').references(() => balanceTransactions.id),
    discount: money('discount').notNull(),
    status: text('status', { enum: ['ACTIVE', 'RELEASED'] }).notNull().default('ACTIVE'),
    createdAt: createdAt(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('promo_redemptions_user_uq').on(t.promoCodeId, t.userId).where(sql`${t.status} = 'ACTIVE'`),
    index('promo_redemptions_transfer_idx').on(t.transferId),
  ],
);

export const SMS_STATUSES = ['PENDING', 'SENT', 'FAILED'] as const;
export type SmsStatus = (typeof SMS_STATUSES)[number];

/** Journal des SMS envoyés (coûts, taux de succès, limite par IP). Numéro masqué + empreinte, jamais en clair. */
export const smsLogs = pgTable(
  'sms_logs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    phoneMasked: text('phone_masked').notNull(),
    phoneHash: text('phone_hash').notNull(),
    ipHash: text('ip_hash'),
    provider: text('provider').notNull(),
    purpose: text('purpose').notNull().default('OTP'),
    status: text('status', { enum: SMS_STATUSES }).notNull().default('PENDING'),
    errorCode: text('error_code'),
    providerMessageId: text('provider_message_id'),
    segments: integer('segments').notNull().default(1),
    costFcfa: integer('cost_fcfa').notNull().default(0),
    createdAt: createdAt(),
    completedAt: ts('completed_at'),
  },
  (t) => [
    index('sms_logs_created_idx').on(t.createdAt),
    index('sms_logs_ip_created_idx').on(t.ipHash, t.createdAt),
    index('sms_logs_provider_created_idx').on(t.provider, t.createdAt),
    check('sms_logs_cost_ck', sql`${t.costFcfa} >= 0 and ${t.segments} >= 1`),
  ],
);
