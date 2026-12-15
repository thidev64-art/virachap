import { ArrowDownLeft, ArrowUpRight, Store } from 'lucide-react';
import type { Transfer } from '../../api/types';
import { cx } from '../../lib/cx';
import { formatAmount, formatPhone, formatRelativeDate } from '../../lib/format';
import { NETWORK_META } from '../../lib/network';
import { STATUS_META } from '../../lib/status';
import { Avatar } from './Avatar';
import { Badge } from './Badge';
import { ListItem } from './ListItem';
import s from './TransactionRow.module.css';

export function counterpartyLabel(t: Transfer): string {
  if (t.counterpartyName) return t.counterpartyName;
  const msisdn = t.direction === 'IN' ? t.sourceMsisdn : t.recipientMsisdn;
  return msisdn.startsWith('+') ? formatPhone(msisdn) : msisdn;
}

export function TransactionRow({ transfer: t, onClick }: { transfer: Transfer; onClick?: () => void }) {
  const isIn = t.direction === 'IN';
  const isMerchant = t.kind === 'MERCHANT';
  const name = counterpartyLabel(t);
  const route = isMerchant ? `Marchand · ${NETWORK_META[t.from].label}` : `${NETWORK_META[t.from].label} → ${NETWORK_META[t.to].label}`;
  const status = STATUS_META[t.status];
  const failed = t.status === 'FAILED' || t.status === 'REFUNDED';
  return (
    <ListItem
      onClick={onClick}
      leading={
        <span className={s.leading}>
          {isMerchant ? (
            <span className={s.merchant}>
              <Store aria-hidden />
            </span>
          ) : (
            <Avatar name={name} size={44} />
          )}
          <span className={cx(s.dir, isIn ? s.in : s.out)} aria-hidden>
            {isIn ? <ArrowDownLeft /> : <ArrowUpRight />}
          </span>
        </span>
      }
      title={name}
      subtitle={formatRelativeDate(t.createdAt)}
      trailing={
        <>
          <span className={cx(s.amount, 'tabular', isIn && s.amountIn, failed && s.amountFailed)}>
            {formatAmount(isIn ? t.amount : -t.amount, { signed: true })}
          </span>
          {t.status !== 'COMPLETED' ? <Badge tone={status.tone}>{status.short}</Badge> : <span className={s.route}>{route}</span>}
        </>
      }
    />
  );
}
