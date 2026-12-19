/** Explorateur admin : utilisateurs (solde, activité, gel) et vue unifiée des transactions (pont + portefeuille). */
import { type SQL, sql } from 'drizzle-orm';
import type { Executor } from '../../db/index.js';
import { likePattern, num, rows } from './common.js';

export interface UserFilter {
  q?: string | undefined;
  page: number;
  limit: number;
}

export async function listUsers(db: Executor, f: UserFilter) {
  const where = f.q ? sql`(u.phone ilike ${likePattern(f.q)} or u.display_name ilike ${likePattern(f.q)} or u.username ilike ${likePattern(f.q.replace(/^@/, ''))})` : sql`true`;
  const list = await rows<{
    id: string;
    phone: string;
    display_name: string | null;
    username: string | null;
    role: string;
    created_at: Date | string;
    balance: number;
    balance_status: string;
    tx_count: number;
    volume: number;
  }>(
    db,
    sql`select u.id, u.phone, u.display_name, u.username, u.role, u.created_at,
               coalesce(b.balance, 0)::float8 as balance, coalesce(b.status, 'ACTIVE') as balance_status,
               ((select count(*) from transfers t where t.user_id = u.id)
                + (select count(*) from balance_transactions bt where bt.initiator_user_id = u.id and bt.type = 'INTERNAL_TRANSFER'))::float8 as tx_count,
               ((select coalesce(sum(t.amount), 0) from transfers t where t.user_id = u.id and t.status = 'COMPLETED')
                + (select coalesce(sum(bt.amount), 0) from balance_transactions bt where bt.initiator_user_id = u.id and bt.type = 'INTERNAL_TRANSFER' and bt.status = 'COMPLETED'))::float8 as volume
        from users u left join balances b on b.user_id = u.id
        where ${where}
        order by u.created_at desc
        limit ${f.limit} offset ${(f.page - 1) * f.limit}`,
  );
  const [c] = await rows<{ n: number }>(db, sql`select count(*)::float8 as n from users u where ${where}`);
  return {
    users: list.map((u) => ({
      id: u.id,
      phone: u.phone,
      displayName: u.display_name,
      username: u.username,
      role: u.role,
      createdAt: new Date(u.created_at).toISOString(),
      balance: num(u.balance),
      status: u.balance_status === 'FROZEN' ? ('frozen' as const) : ('active' as const),
      txCount: num(u.tx_count),
      volume: num(u.volume),
    })),
    total: num(c?.n),
    page: f.page,
    limit: f.limit,
  };
}

export const TX_TYPES = ['P2P', 'MERCHANT', 'REQUEST', 'RECHARGE', 'WITHDRAWAL', 'INTERNAL_TRANSFER'] as const;
export const TX_STATUSES = ['COMPLETED', 'PENDING', 'FAILED'] as const;

export interface TxFilter {
  type?: (typeof TX_TYPES)[number] | undefined;
  status?: (typeof TX_STATUSES)[number] | undefined;
  from?: Date | undefined;
  to?: Date | undefined;
  q?: string | undefined;
}

/** Toutes les opérations, une ligne chacune : les recharges / retraits viennent de leur transfert (avec la référence VC-). */
const UNIFIED = sql`(
  select t.id::text as id, 'TRANSFER' as source, t.type as type,
         case when t.status = 'COMPLETED' then 'COMPLETED' when t.status in ('FAILED', 'REFUNDED') then 'FAILED' else 'PENDING' end as status,
         t.status as raw_status, coalesce(bt.reference, t.id::text) as reference,
         t.amount::float8 as amount, t.fee::float8 as fee, t.total::float8 as total,
         (select coalesce(sum(o.provider_fee), 0) from provider_operations o where o.transfer_id = t.id and o.status = 'SUCCEEDED')::float8 as provider_fee,
         t.from_network as from_network, t.to_network as to_network,
         coalesce(pu.phone, t.source_msisdn) as payer, t.recipient_msisdn as recipient,
         t.failure_reason as failure_reason, t.needs_review as needs_review, t.created_at as created_at, t.updated_at as updated_at
  from transfers t
  left join users pu on pu.id = t.user_id
  left join balance_transactions bt on bt.transfer_id = t.id
  where t.type <> 'ADMIN_PAYOUT'
  union all
  select b.id::text, 'WALLET', 'INTERNAL_TRANSFER', b.status, b.status, b.reference,
         b.amount::float8, b.fee::float8, b.total_amount::float8, 0::float8,
         null, null, su.phone, ru.phone, null, false, b.created_at, b.updated_at
  from balance_transactions b
  left join balances sb on sb.id = b.sender_balance_id left join users su on su.id = sb.user_id
  left join balances rb on rb.id = b.receiver_balance_id left join users ru on ru.id = rb.user_id
  where b.type = 'INTERNAL_TRANSFER'
)`;

function txWhere(f: TxFilter): SQL {
  const c: SQL[] = [sql`true`];
  if (f.type) c.push(sql`x.type = ${f.type}`);
  if (f.status) c.push(sql`x.status = ${f.status}`);
  if (f.from) c.push(sql`x.created_at >= ${f.from.toISOString()}::timestamptz`);
  if (f.to) c.push(sql`x.created_at < ${f.to.toISOString()}::timestamptz`);
  if (f.q) {
    const p = likePattern(f.q);
    c.push(sql`(x.reference ilike ${p} or x.id ilike ${p} or x.payer ilike ${p} or x.recipient ilike ${p})`);
  }
  return sql.join(c, sql` and `);
}

type TxRow = {
  id: string;
  source: string;
  type: string;
  status: string;
  raw_status: string;
  reference: string;
  amount: number;
  fee: number;
  total: number;
  provider_fee: number;
  from_network: string | null;
  to_network: string | null;
  payer: string | null;
  recipient: string | null;
  failure_reason: string | null;
  needs_review: boolean;
  created_at: Date | string;
  updated_at: Date | string;
};

const txView = (r: TxRow) => ({
  id: r.id,
  source: r.source,
  type: r.type,
  status: r.status,
  rawStatus: r.raw_status,
  reference: r.reference,
  amount: num(r.amount),
  fee: num(r.fee),
  total: num(r.total),
  providerFee: num(r.provider_fee),
  fromNetwork: r.from_network,
  toNetwork: r.to_network,
  payer: r.payer,
  recipient: r.recipient,
  failureReason: r.failure_reason,
  needsReview: !!r.needs_review,
  createdAt: new Date(r.created_at).toISOString(),
  updatedAt: new Date(r.updated_at).toISOString(),
});
export type AdminTx = ReturnType<typeof txView>;

export async function listTransactions(db: Executor, f: TxFilter & { page: number; limit: number }) {
  const where = txWhere(f);
  const list = await rows<TxRow>(db, sql`select * from ${UNIFIED} x where ${where} order by x.created_at desc limit ${f.limit} offset ${(f.page - 1) * f.limit}`);
  const [c] = await rows<{ n: number }>(db, sql`select count(*)::float8 as n from ${UNIFIED} x where ${where}`);
  return { transactions: list.map(txView), total: num(c?.n), page: f.page, limit: f.limit };
}

export const CSV_MAX_ROWS = 50_000;

const TYPE_LABEL: Record<string, string> = {
  P2P: 'Pont Direct',
  MERCHANT: 'Paiement marchand',
  REQUEST: 'Lien Payez-moi',
  RECHARGE: 'Recharge portefeuille',
  WITHDRAWAL: 'Retrait portefeuille',
  INTERNAL_TRANSFER: 'Transfert interne',
};

/** Cellule CSV : guillemets doublés, et pas de formule exécutée par le tableur (=, +, -, @ suivis d'autre chose qu'un chiffre). */
function cell(v: unknown): string {
  let s = v === null || v === undefined ? '' : String(v);
  if (/^[=@]/.test(s) || /^[+-][^\d]/.test(s)) s = `'${s}`;
  return /[";\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}

/** Export comptable (séparateur « ; » et BOM UTF-8 : s'ouvre tel quel dans Excel en français). */
export async function exportTransactionsCsv(db: Executor, f: TxFilter): Promise<string> {
  const list = (await rows<TxRow>(db, sql`select * from ${UNIFIED} x where ${txWhere(f)} order by x.created_at asc limit ${CSV_MAX_ROWS}`)).map(txView);
  const head = ['Date (UTC)', 'Référence', 'Type', 'Statut', 'Statut détaillé', 'Montant', 'Frais client', 'Total payé', 'Frais MoneyFusion', 'Net ViraChap', 'Réseau source', 'Réseau destination', 'Payeur', 'Destinataire', 'Motif échec', 'Identifiant'];
  const lines = list.map((t) =>
    [
      t.createdAt,
      t.reference,
      TYPE_LABEL[t.type] ?? t.type,
      t.status,
      t.rawStatus,
      t.amount,
      t.fee,
      t.total,
      t.providerFee,
      t.status === 'COMPLETED' ? t.fee - t.providerFee : -t.providerFee,
      t.fromNetwork,
      t.toNetwork,
      t.payer,
      t.recipient,
      t.failureReason,
      t.id,
    ]
      .map(cell)
      .join(';'),
  );
  return `﻿${[head.join(';'), ...lines].join('\r\n')}\r\n`;
}
