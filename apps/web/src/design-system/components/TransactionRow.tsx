import { ArrowDownLeft, ArrowUpRight, ShieldAlert, Store } from '../icons';
import type { Transfer } from '../../api/types';
import { cx } from '../../lib/cx';
import { formatAmount, formatRelativeDate } from '../../lib/format';
import { NETWORK_META } from '../../lib/network';
import { STATUS_META } from '../../lib/status';
import { counterpartyLabel, directionOf } from '../../lib/transfer';
import { Avatar } from './Avatar';
import { Badge } from './Badge';
import { ListItem } from './ListItem';
import s from './TransactionRow.module.css';

export interface TransactionRowProps {
  transfer: Transfer;
  /** Mes numéros liés : sert à distinguer envoyé / reçu */
  mine?: ReadonlySet<string>;
  onClick?: () => void;
}

export function TransactionRow({ transfer: t, mine = new Set(), onClick }: TransactionRowProps) {
  const isIn = directionOf(t, mine) === 'IN';
  const isMerchant = t.type === 'MERCHANT';
  const name = counterpartyLabel(t, mine);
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
            <Avatar name={name} src={isIn ? (t.payer?.user?.avatarUrl ?? null) : t.recipientUser?.avatarUrl} size={40} />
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
          {t.needsReview ? (
            <Badge tone="warning" icon={<ShieldAlert />}>Vérification</Badge>
          ) : t.status !== 'COMPLETED' ? (
            <Badge tone={status.tone}>{status.short}</Badge>
          ) : (
            <span className={s.route}>{route}</span>
          )}
        </>
      }
    />
  );
}
