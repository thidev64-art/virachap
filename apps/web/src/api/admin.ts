/** Client typé du tableau de bord administrateur (/v1/admin/*). Réservé aux administrateurs : 403 ADMIN_ONLY sinon. */
import { api } from './index';

export type Period = 'today' | '7d' | '30d' | 'month' | 'all';
export type RevenueSource = 'bridge' | 'recharge' | 'internal' | 'withdrawal' | 'merchantQr';
export type AdminTxType = 'P2P' | 'MERCHANT' | 'REQUEST' | 'RECHARGE' | 'WITHDRAWAL' | 'INTERNAL_TRANSFER';
export type AdminTxStatus = 'COMPLETED' | 'PENDING' | 'FAILED';

export interface RevenueLine {
  gross: number;
  providerCosts: number;
  refundLosses: number;
  net: number;
}

export interface MonthPnl {
  month: string;
  revenueNet: number;
  monthlyCost: number;
  netProfit: number;
  coveragePct: number | null;
  missing: number;
}

export interface Overview {
  period: Period;
  from: string | null;
  to: string;
  revenue: { total: RevenueLine; bySource: Record<RevenueSource, RevenueLine>; providerFeesEstimated: boolean };
  fees: { paidByCustomers: number; takenByProvider: number };
  activity: {
    volume: number;
    counts: { COMPLETED: number; PENDING: number; FAILED: number; total: number };
    successRate: number | null;
    byType: Record<AdminTxType, { COMPLETED: number; PENDING: number; FAILED: number; volume: number }>;
  };
  users: { total: number; newInPeriod: number };
  pnl: MonthPnl;
  series: Array<{ date: string; revenueNet: number; volume: number }>;
  /** Mêmes jours, Pont Direct vs Portefeuille Interne. */
  split: Array<{ date: string; revenueBridge: number; revenueWallet: number; volumeBridge: number; volumeWallet: number }>;
}

export type WithdrawalMode = 'DIRECT_PAYOUT' | 'MANUAL_RECORD';
export type WithdrawalPurpose = 'PROFIT_PAYOUT' | 'APP_EXPENSE';
export type WithdrawalStatus = 'PENDING' | 'COMPLETED' | 'FAILED';

export interface FounderWithdrawal {
  id: string;
  mode: WithdrawalMode;
  purpose: WithdrawalPurpose;
  status: WithdrawalStatus;
  /** Montant net reçu par le destinataire. */
  amount: number;
  /** Frais MoneyFusion (estimés tant que le versement n'a pas confirmé les frais réels). */
  providerFee: number;
  providerFeeEstimated: boolean;
  /** amount + providerFee : ce qui sort du bénéfice. */
  totalDeducted: number;
  network: 'TMONEY' | 'FLOOZ' | null;
  recipientPhone: string | null;
  transferId: string | null;
  externalProviderRef: string | null;
  linkedExpenseId: string | null;
  expenseName: string | null;
  expenseCategory: ExpenseCategory | null;
  completedAt: string | null;
  withdrawalDate: string;
  method: string;
  reference: string | null;
  note: string | null;
  forced: boolean;
  createdBy: string;
  createdAt: string;
}

export interface Treasury {
  clientFunds: number;
  netRevenue: number;
  providerFeesEstimated: boolean;
  founderWithdrawn: number;
  founderWithdrawalsCount: number;
  available: number;
  viraChapShare: number;
  inTransit: number;
  pendingTransfers: { count: number; total: number };
  /** Versements directs lancés, pas encore confirmés (déjà réservés sur le bénéfice). */
  payoutsPending: { count: number; total: number };
  ledger: { balanced: boolean; debits: number; credits: number; gap: number; balanceMismatches: number };
  withdrawals: FounderWithdrawal[];
}

/** Minimum accepté par MoneyFusion pour un versement. */
export const MIN_PAYOUT = 200;

export interface PayoutPreview {
  amount: number;
  providerFee: number;
  providerFeeEstimated: boolean;
  totalDeducted: number;
  available: number;
  availableAfter: number;
  exceedsAvailable: boolean;
  minAmount: number;
}

export interface PayoutInput {
  purpose: WithdrawalPurpose;
  network: 'TMONEY' | 'FLOOZ';
  recipientPhone: string;
  amount: number;
  note?: string | null;
  pin: string;
  force?: boolean;
  createExpense?: boolean;
  expenseName?: string | null;
  expenseCategory?: ExpenseCategory | null;
}

export const EXPENSE_CATEGORIES = ['INFRASTRUCTURE', 'DATABASE', 'DOMAIN', 'THIRD_PARTY_API', 'MARKETING', 'OTHER'] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];
export const BILLING_CYCLES = ['MONTHLY', 'YEARLY', 'ONE_TIME'] as const;
export type BillingCycle = (typeof BILLING_CYCLES)[number];

export interface Expense {
  id: string;
  name: string;
  category: ExpenseCategory;
  billingCycle: BillingCycle;
  amountFcfa: number;
  isActive: boolean;
  nextBillingDate: string | null;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ExpenseInput {
  name: string;
  category: ExpenseCategory;
  billingCycle: BillingCycle;
  amountFcfa: number;
  isActive: boolean;
  nextBillingDate: string | null;
  notes: string | null;
}

export interface ExpensesReport {
  expenses: Expense[];
  burnRate: { monthly: number; yearly: number; yearlyMonthly: number; oneTime: number; total: number; byCategory: Partial<Record<ExpenseCategory, number>> };
  pnl: MonthPnl;
  renewals: Array<{ id: string; name: string; amountFcfa: number; nextBillingDate: string; daysLeft: number; overdue: boolean }>;
}

export interface FeeSummary {
  percent: number;
  fixed: number;
  min: number;
  max: number | null;
}

export interface SystemReport {
  database: { kind: 'postgres' | 'pglite'; sizeBytes: number | null; rows: Record<string, number> };
  server: { uptimeSeconds: number; memory: { rss: number; heapUsed: number; heapTotal: number; external: number }; nodeVersion: string; environment: string; platform: string };
  config: {
    internalBalance: boolean;
    providers: string[];
    fees: Record<'bridge' | 'recharge' | 'internal' | 'withdrawal', FeeSummary>;
    providerCosts: { collectPercent: number; payoutPercent: number };
    limits: { minAmount: number; maxPerTransaction: number; maxPerDay: number };
  };
  payments: { stuckAfterMinutes: number; stuck: number; stuckByStatus: Record<string, number>; failedLast24h: number; needsReview: number; notificationsQueued: number };
}

export interface SmsPeriod {
  sent: number;
  failed: number;
  pending: number;
  cost: number;
  successRate: number | null;
}

export interface SmsReport {
  provider: string;
  live: boolean;
  costPerSms: number;
  today: SmsPeriod;
  month: SmsPeriod;
  failureStreak: number;
  alertThreshold: number;
  recent: Array<{ id: string; phone: string; provider: string; purpose: string; status: 'PENDING' | 'SENT' | 'FAILED'; errorCode: string | null; providerMessageId: string | null; costFcfa: number; createdAt: string }>;
}

export interface AdminUser {
  id: string;
  phone: string;
  displayName: string | null;
  username: string | null;
  role: 'USER' | 'ADMIN';
  createdAt: string;
  balance: number;
  status: 'active' | 'frozen';
  txCount: number;
  volume: number;
}

export interface AdminTx {
  id: string;
  source: 'TRANSFER' | 'WALLET';
  type: AdminTxType;
  status: AdminTxStatus;
  rawStatus: string;
  reference: string;
  amount: number;
  fee: number;
  total: number;
  providerFee: number;
  fromNetwork: 'TMONEY' | 'FLOOZ' | null;
  toNetwork: 'TMONEY' | 'FLOOZ' | null;
  payer: string | null;
  recipient: string | null;
  failureReason: string | null;
  needsReview: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface TxFilter {
  type?: AdminTxType | '';
  status?: AdminTxStatus | '';
  period?: Period | '';
  from?: string;
  to?: string;
  q?: string;
}

export interface AuditLog {
  id: string;
  action: string;
  details: Record<string, unknown> | null;
  createdAt: string;
  adminUserId: string;
  adminPhone: string | null;
}

// ---- Centre de contrôle ----

export type SwitchKey = 'maintenance' | 'tmoney' | 'flooz' | 'bridge' | 'recharge' | 'internal' | 'withdrawal' | 'wallet' | 'merchantQr';
export interface SwitchState {
  enabled: boolean;
  message: string;
}
export type Controls = Record<SwitchKey, SwitchState>;
export interface ProviderHealth {
  name: string;
  state: 'closed' | 'open' | 'half-open';
  failures: number;
  failureStreak: number;
}
export interface ControlsReport {
  controls: Controls;
  updatedAt: string | null;
  providers: ProviderHealth[];
  changes?: Record<string, { from: unknown; to: unknown }>;
}

export type FeeOp = 'bridge' | 'recharge' | 'internal' | 'withdrawal' | 'merchantQr';
export interface FeeSetting {
  bps: number;
  fixedFee: number;
  minFee: number;
}
export interface Limits {
  minAmount: number;
  maxPerTransaction: number;
  maxPerDay: number;
  rechargeMin: number;
  internalMin: number;
  withdrawalMin: number;
  newAccountWithdrawalAlert: number;
}
export interface BelowCost {
  op: FeeOp;
  amount: number;
  fee: number;
  providerCost: number;
}
export interface SettingsReport {
  fees: Record<FeeOp, FeeSetting>;
  limits: Limits;
  defaults: { fees: Record<FeeOp, FeeSetting>; limits: Limits };
  providerCosts: { collectBps: number; payoutBps: number };
  belowCost: BelowCost[];
  updatedAt: { fees: string | null; limits: string | null };
}

export interface UserSummary {
  id: string;
  phone: string;
  username: string | null;
  displayName: string | null;
  createdAt: string;
  balance: number;
  status: 'active' | 'frozen';
}
export interface TimelineItem {
  at: string;
  kind: 'CREATED' | 'STATUS' | 'NOTE' | 'PROVIDER_CALL' | 'PROVIDER_CHECK' | 'PROVIDER_RESULT' | 'LEDGER';
  title: string;
  detail?: Record<string, unknown> | null;
}
export interface TxLeg {
  id: string;
  kind: 'COLLECT' | 'PAYOUT' | 'REFUND';
  provider: string;
  status: 'PENDING' | 'UNKNOWN' | 'SUCCEEDED' | 'FAILED';
  providerStatus: string | null;
  providerRef: string | null;
  network: string;
  msisdn: string;
  amount: number;
  providerFee: number | null;
  providerFeeEstimated: boolean | null;
  error: string | null;
  createdAt: string;
  updatedAt: string;
}
export interface TxDetail {
  kind: 'transfer' | 'internal';
  id: string;
  reference: string | null;
  type: string;
  status: string;
  needsReview?: boolean;
  failureReason?: string | null;
  amount: number;
  fee: number;
  total: number;
  fromNetwork?: 'TMONEY' | 'FLOOZ';
  toNetwork?: 'TMONEY' | 'FLOOZ';
  sourceMsisdn?: string;
  recipientMsisdn?: string;
  payerName?: string | null;
  note?: string | null;
  createdAt: string;
  payer: UserSummary | null;
  recipient: UserSummary | null;
  promo?: { code: string; discountPercent: number; discount: number } | null;
  fees: { charged: number; promoDiscount: number; earned: number; provider: number; providerReal: number; providerEstimated: number; net: number };
  legs: TxLeg[];
  timeline: TimelineItem[];
  actions: { canSync: boolean; canRefundToBalance: boolean; refundBlockedReason: string | null; refundBlockedCode: string | null };
}

export type Severity = 'INFO' | 'WARNING' | 'CRITICAL';
export interface AdminAlert {
  id: string;
  severity: Severity;
  type: string;
  title: string;
  message: string;
  metadata: Record<string, unknown> | null;
  isResolved: boolean;
  resolvedBy: string | null;
  resolvedAt: string | null;
  createdAt: string;
}
export interface AlertsPage {
  items: AdminAlert[];
  total: number;
  page: number;
  limit: number;
  open: Record<Severity, number> & { total: number };
}

export type AnnouncementType = 'INFO' | 'WARNING' | 'PROMO';
export interface Announcement {
  id: string;
  title: string;
  message: string;
  type: AnnouncementType;
  isActive: boolean;
  startsAt: string | null;
  endsAt: string | null;
  live: boolean;
  createdAt: string;
}
export interface AnnouncementInput {
  title: string;
  message: string;
  type: AnnouncementType;
  isActive: boolean;
  startsAt: string | null;
  endsAt: string | null;
}

export type PromoScope = 'ALL' | 'INTERNAL_TRANSFER';
export interface Promo {
  id: string;
  code: string;
  discountPercent: number;
  appliesTo: PromoScope;
  maxUses: number | null;
  usedCount: number;
  remaining: number | null;
  expiresAt: string | null;
  isActive: boolean;
  state: 'ACTIVE' | 'INACTIVE' | 'EXPIRED' | 'EXHAUSTED';
  belowCost: BelowCost[];
  totalDiscount: number;
  createdAt: string;
}
export interface PromoInput {
  code: string;
  discountPercent: number;
  appliesTo: PromoScope;
  maxUses: number | null;
  expiresAt: string | null;
  isActive: boolean;
  confirmBelowCost?: boolean;
}

const qs = (o: Record<string, string | number | undefined | null>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
};

const enc = encodeURIComponent;

export const adminApi = {
  me: () => api.adminRequest<{ admin: true; userId: string }>('GET', '/me'),
  overview: (period: Period) => api.adminRequest<Overview>('GET', `/overview${qs({ period })}`),
  treasury: () => api.adminRequest<Treasury>('GET', '/treasury'),
  addWithdrawal: (input: { amount: number; method: string; withdrawalDate?: string; reference?: string | null; note?: string | null; force?: boolean }) =>
    api.adminRequest<{ withdrawal: FounderWithdrawal }>('POST', '/treasury/withdrawals', input),
  payoutPreview: (amount: number) => api.adminRequest<PayoutPreview>('POST', '/treasury/payout/preview', { amount }),
  payout: (input: PayoutInput, idempotencyKey: string) =>
    api.adminRequest<{ withdrawal: FounderWithdrawal; replayed: boolean }>('POST', '/treasury/payout', input, { 'Idempotency-Key': idempotencyKey }),
  syncPayout: (id: string) => api.adminRequest<{ withdrawal: FounderWithdrawal; statusBefore: WithdrawalStatus; checked: number }>('POST', `/treasury/payout/${enc(id)}/sync`, {}),
  deleteWithdrawal: (id: string) => api.adminRequest<{ ok: true }>('DELETE', `/treasury/withdrawals/${enc(id)}`),
  expenses: () => api.adminRequest<ExpensesReport>('GET', '/expenses'),
  addExpense: (input: ExpenseInput) => api.adminRequest<{ expense: Expense }>('POST', '/expenses', input),
  updateExpense: (id: string, input: Partial<ExpenseInput>) => api.adminRequest<{ expense: Expense }>('PATCH', `/expenses/${enc(id)}`, input),
  deleteExpense: (id: string) => api.adminRequest<{ ok: true }>('DELETE', `/expenses/${enc(id)}`),
  system: () => api.adminRequest<SystemReport>('GET', '/system'),
  sms: () => api.adminRequest<SmsReport>('GET', '/system/sms'),
  users: (q: string, page: number, limit = 25) =>
    api.adminRequest<{ users: AdminUser[]; total: number; page: number; limit: number }>('GET', `/users${qs({ q, page, limit })}`),
  setUserStatus: (id: string, status: 'active' | 'frozen', reason?: string) =>
    api.adminRequest<{ user: { id: string; status: 'active' | 'frozen'; balance: number } }>('PATCH', `/users/${enc(id)}/status`, { status, ...(reason ? { reason } : {}) }),
  transactions: (f: TxFilter, page: number, limit = 25) =>
    api.adminRequest<{ transactions: AdminTx[]; total: number; page: number; limit: number }>('GET', `/transactions${qs({ ...f, page, limit })}`),
  exportCsv: (f: TxFilter) => api.adminDownload(`/transactions/export.csv${qs({ ...f })}`),
  // Centre de contrôle
  controls: () => api.adminRequest<ControlsReport>('GET', '/controls'),
  updateControls: (patch: Partial<Record<SwitchKey, Partial<SwitchState>>>) => api.adminRequest<ControlsReport>('PATCH', '/controls', patch),
  settings: () => api.adminRequest<SettingsReport>('GET', '/settings'),
  updateSettings: (patch: { fees?: Partial<Record<FeeOp, Partial<FeeSetting>>>; limits?: Partial<Limits>; confirmBelowCost?: boolean }) =>
    api.adminRequest<SettingsReport>('PATCH', '/settings', patch),
  txDetail: (id: string) => api.adminRequest<TxDetail>('GET', `/transactions/${enc(id)}`),
  syncTx: (id: string) =>
    api.adminRequest<{ sync: { checked: number; legs: Array<{ kind: string; before: string; after: string; error?: string }> }; transaction: TxDetail }>('POST', `/transactions/${enc(id)}/sync`, {}),
  refundTx: (id: string, note: string) =>
    api.adminRequest<{ refund: { replayed: boolean; amount: number }; transaction: TxDetail }>('POST', `/transactions/${enc(id)}/refund-to-balance`, { note }),
  alerts: (f: { status?: 'open' | 'resolved' | 'all'; severity?: Severity | ''; page?: number; limit?: number }) => api.adminRequest<AlertsPage>('GET', `/alerts${qs({ ...f })}`),
  resolveAlert: (id: string, note?: string) => api.adminRequest<AdminAlert>('PATCH', `/alerts/${enc(id)}/resolve`, note ? { note } : {}),
  scanLedger: () => api.adminRequest<{ balanced: boolean; gap: number; balanceMismatches: number }>('POST', '/alerts/scan', {}),
  announcements: () => api.adminRequest<{ items: Announcement[] }>('GET', '/announcements'),
  addAnnouncement: (input: AnnouncementInput) => api.adminRequest<Announcement>('POST', '/announcements', input),
  updateAnnouncement: (id: string, input: Partial<AnnouncementInput>) => api.adminRequest<Announcement>('PATCH', `/announcements/${enc(id)}`, input),
  deleteAnnouncement: (id: string) => api.adminRequest<void>('DELETE', `/announcements/${enc(id)}`),
  promos: () => api.adminRequest<{ items: Promo[] }>('GET', '/promos'),
  addPromo: (input: PromoInput) => api.adminRequest<Promo>('POST', '/promos', input),
  updatePromo: (id: string, input: Partial<Omit<PromoInput, 'code'>>) => api.adminRequest<Promo>('PATCH', `/promos/${enc(id)}`, input),
  deletePromo: (id: string) => api.adminRequest<{ deleted: boolean; deactivated: boolean }>('DELETE', `/promos/${enc(id)}`),
  audit: (page: number, limit = 30) => api.adminRequest<{ logs: AuditLog[]; page: number; limit: number }>('GET', `/audit${qs({ page, limit })}`),
};

// ---- Libellés ----

export const SOURCE_LABEL: Record<RevenueSource, string> = {
  bridge: 'Pont Direct',
  recharge: 'Recharges',
  internal: 'Transferts internes',
  withdrawal: 'Retraits',
  merchantQr: 'Paiement QR',
};

export const TX_TYPE_LABEL: Record<AdminTxType, string> = {
  P2P: 'Pont Direct',
  MERCHANT: 'Marchand',
  REQUEST: 'Payez-moi',
  RECHARGE: 'Recharge',
  WITHDRAWAL: 'Retrait',
  INTERNAL_TRANSFER: 'Transfert interne',
};

export const TX_STATUS_LABEL: Record<AdminTxStatus, string> = { COMPLETED: 'Réussie', PENDING: 'En cours', FAILED: 'Échouée' };

export const CATEGORY_LABEL: Record<ExpenseCategory, string> = {
  INFRASTRUCTURE: 'Hébergement',
  DATABASE: 'Base de données',
  DOMAIN: 'Nom de domaine',
  THIRD_PARTY_API: 'Services tiers',
  MARKETING: 'Publicité',
  OTHER: 'Autre',
};

export const CYCLE_LABEL: Record<BillingCycle, string> = { MONTHLY: 'Mensuel', YEARLY: 'Annuel', ONE_TIME: 'Ponctuel' };

export const PERIOD_LABEL: Record<Period, string> = { today: 'Aujourd’hui', '7d': '7 jours', '30d': '30 jours', month: 'Ce mois', all: 'Tout' };

export const AUDIT_LABEL: Record<string, string> = {
  FOUNDER_WITHDRAWAL_CREATE: 'Retrait fondateur enregistré',
  FOUNDER_WITHDRAWAL_DELETE: 'Retrait fondateur supprimé',
  EXPENSE_CREATE: 'Dépense ajoutée',
  EXPENSE_UPDATE: 'Dépense modifiée',
  EXPENSE_DELETE: 'Dépense supprimée',
  USER_FREEZE: 'Compte gelé',
  USER_UNFREEZE: 'Compte dégelé',
  CONTROLS_UPDATE: 'Interrupteurs modifiés',
  SETTINGS_UPDATE: 'Tarifs / plafonds modifiés',
  TRANSACTION_SYNC: 'Synchronisation MoneyFusion',
  TRANSACTION_REFUND_TO_BALANCE: 'Remboursement sur le solde',
  ALERT_RESOLVE: 'Alerte résolue',
  ANNOUNCEMENT_CREATE: 'Annonce créée',
  ANNOUNCEMENT_UPDATE: 'Annonce modifiée',
  ANNOUNCEMENT_DELETE: 'Annonce supprimée',
  PROMO_CREATE: 'Code promo créé',
  PROMO_UPDATE: 'Code promo modifié',
  PROMO_DELETE: 'Code promo supprimé',
};

export const SWITCH_LABEL: Record<SwitchKey, { title: string; hint: string }> = {
  maintenance: { title: 'Mode maintenance', hint: 'Bloque toutes les nouvelles opérations. Connexion et /admin restent accessibles.' },
  tmoney: { title: 'T-Money (Mixx by Yas)', hint: 'Encaissements et versements T-Money.' },
  flooz: { title: 'Flooz (Moov Africa)', hint: 'Encaissements et versements Flooz.' },
  bridge: { title: 'Pont Direct', hint: 'Transferts entre opérateurs et liens « Payez-moi ».' },
  merchantQr: { title: 'Paiement QR', hint: 'Paiement d’un marchand en scannant son QR code.' },
  wallet: { title: 'Portefeuille Interne (Solde ViraChap)', hint: 'Coupé : la carte ViraChap, la recharge, les envois internes et les retraits disparaissent de l’appli. Les soldes ne sont jamais modifiés.' },
  recharge: { title: 'Recharge du solde', hint: 'Mobile Money → solde ViraChap.' },
  internal: { title: 'Envois internes', hint: 'Entre comptes ViraChap, instantanés.' },
  withdrawal: { title: 'Retraits', hint: 'Solde ViraChap → Mobile Money.' },
};

export const FEE_OP_LABEL: Record<FeeOp, string> = { bridge: 'Pont Direct', merchantQr: 'Paiement QR', recharge: 'Recharge', internal: 'Envoi interne', withdrawal: 'Retrait' };
export const SEVERITY_LABEL: Record<Severity, string> = { INFO: 'Info', WARNING: 'Attention', CRITICAL: 'Critique' };
export const ANNOUNCEMENT_TYPE_LABEL: Record<AnnouncementType, string> = { INFO: 'Information', WARNING: 'Avertissement', PROMO: 'Promotion' };
export const PROMO_STATE_LABEL: Record<Promo['state'], string> = { ACTIVE: 'Actif', INACTIVE: 'Désactivé', EXPIRED: 'Expiré', EXHAUSTED: 'Épuisé' };
