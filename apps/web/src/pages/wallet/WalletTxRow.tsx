import { Link } from 'react-router';
import { ArrowDownLeft, ArrowUpRight, ExternalLink } from '../../design-system/icons';
import type { WalletTx } from '../../api';
import { Avatar, Badge, BrandMark, Button, ListItem } from '../../design-system';
import { cx } from '../../lib/cx';
import { formatAmount, formatDateTime, formatPhone, formatRelativeDate } from '../../lib/format';
import { NETWORK_META } from '../../lib/network';
import { WALLET_STATUS, walletTxKind, walletTxTitle } from '../../lib/wallet';
import row from '../../design-system/components/TransactionRow.module.css';
import s from '../send/send.module.css';
import w from './wallet.module.css';

/** Ligne d'historique d'une opération du solde ViraChap (+ vert pour l'argent entrant, − pour le sortant). */
export function WalletTxRow({ tx, onClick }: { tx: WalletTx; onClick?: () => void }) {
  const isIn = tx.direction === 'IN';
  const failed = tx.status === 'FAILED';
  const st = WALLET_STATUS[tx.status];
  const sub =
    tx.type === 'SUPPORT_REFUND'
      ? 'Crédité par le support'
      : tx.type === 'INTERNAL_TRANSFER'
      ? `${isIn ? 'Reçu' : 'Envoyé'} · ViraChap`
      : tx.network
        ? `${tx.type === 'RECHARGE' ? 'Depuis' : 'Vers'} ${NETWORK_META[tx.network].label}`
        : 'ViraChap';
  return (
    <ListItem
      onClick={onClick}
      leading={
        <span className={row.leading}>
          {tx.counterparty ? (
            <Avatar name={tx.counterparty.displayName || tx.counterparty.username} src={tx.counterparty.avatarUrl} size={40} />
          ) : (
            <BrandMark size={40} />
          )}
          <span className={cx(row.dir, isIn ? row.in : row.out)} aria-hidden>
            {isIn ? <ArrowDownLeft /> : <ArrowUpRight />}
          </span>
        </span>
      }
      title={walletTxTitle(tx)}
      subtitle={formatRelativeDate(tx.createdAt)}
      trailing={
        <>
          <span className={cx(row.amount, 'tabular', isIn && row.amountIn, failed && row.amountFailed)}>
            {formatAmount(isIn ? tx.amount : -tx.total, { signed: true })}
          </span>
          {tx.status !== 'COMPLETED' ? <Badge tone={st.tone}>{st.label}</Badge> : <span className={row.route}>{sub}</span>}
        </>
      }
    />
  );
}

/** Détail d'une opération du solde : récapitulatif transparent. */
export function WalletTxDetail({ tx }: { tx: WalletTx }) {
  const isIn = tx.direction === 'IN';
  const st = WALLET_STATUS[tx.status];
  const who = tx.counterparty ? `${tx.counterparty.displayName ? `${tx.counterparty.displayName} · ` : ''}@${tx.counterparty.username}` : null;
  return (
    <div className={w.detail}>
      <div className={s.recapHero}>
        <span className={s.recapLabel}>{walletTxKind(tx)}</span>
        <span className={cx(w.detailAmount, isIn && w.in)}>{formatAmount(isIn ? tx.amount : -tx.total, { signed: true })}</span>
        <Badge tone={st.tone}>{st.label}</Badge>
      </div>
      <dl className={s.recap}>
        {who && <div><dt>{isIn ? 'De' : 'À'}</dt><dd>{who}</dd></div>}
        {tx.network && tx.msisdn && (
          <div>
            <dt>{tx.type === 'RECHARGE' ? 'Débité de' : 'Crédité sur'}</dt>
            <dd>{NETWORK_META[tx.network].label} {formatPhone(tx.msisdn)}</dd>
          </div>
        )}
        <div><dt>Montant</dt><dd>{formatAmount(tx.amount)}</dd></div>
        {(!isIn || tx.type === 'RECHARGE') && <div><dt>Frais ViraChap</dt><dd>{formatAmount(tx.fee)}</dd></div>}
        {(!isIn || tx.type === 'RECHARGE') && <div className={s.recapTotal}><dt>Total</dt><dd>{formatAmount(tx.total)}</dd></div>}
        <div><dt>{tx.type === 'WITHDRAWAL' ? 'Montant reçu' : isIn ? 'Ajouté au solde' : 'Montant reçu'}</dt><dd className={w.received}>{formatAmount(tx.amount)}</dd></div>
        {tx.type === 'SUPPORT_REFUND' && (
          <div><dt>Motif</dt><dd>Remboursement d’une opération non aboutie{tx.refundedReference ? ` (${tx.refundedReference})` : ''}</dd></div>
        )}
        {tx.note && <div><dt>Note</dt><dd>{tx.note}</dd></div>}
        <div><dt>Date</dt><dd>{formatDateTime(tx.createdAt)}</dd></div>
        <div><dt>Référence</dt><dd className="tabular">{tx.reference}</dd></div>
      </dl>
      {tx.paymentUrl && (
        <Button variant="accent" block icon={<ExternalLink />} onClick={() => window.open(tx.paymentUrl!, '_blank', 'noopener')}>
          Confirmer le paiement
        </Button>
      )}
      {tx.transferId && tx.type !== 'SUPPORT_REFUND' && (
        <Link to={`/portefeuille/suivi/${tx.transferId}`} className={w.trackLink}>
          Voir le suivi détaillé
        </Link>
      )}
    </div>
  );
}
