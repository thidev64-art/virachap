import { useEffect, useState } from 'react';
import { Copy, Share2 } from 'lucide-react';
import { api, isTerminal, type Transfer } from '../../api';
import { AmountDisplay, Badge, Button, NetworkBadge, StatusTimeline, useToast } from '../../design-system';
import { counterpartyLabel } from '../../design-system/components/TransactionRow';
import { formatAmount, formatDateTime, formatPhone } from '../../lib/format';
import { STATUS_META, buildTimeline } from '../../lib/status';
import s from './history.module.css';

/** Contenu de la feuille de détail : montant, statut, chronologie, référence. */
export function TransferDetail({ transfer: initial }: { transfer: Transfer }) {
  const [t, setT] = useState(initial);
  const toast = useToast();

  // Rafraîchit si le transfert est encore en cours
  useEffect(() => {
    setT(initial);
    if (isTerminal(initial.status)) return;
    const id = window.setInterval(async () => {
      try {
        const next = await api.getTransfer(initial.id);
        setT(next);
        if (isTerminal(next.status)) window.clearInterval(id);
      } catch {
        /* ignore */
      }
    }, 1500);
    return () => window.clearInterval(id);
  }, [initial]);

  const status = STATUS_META[t.status];
  const isIn = t.direction === 'IN';
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(t.reference);
      toast.show('Référence copiée', 'success');
    } catch {
      toast.show(t.reference);
    }
  };
  const share = async () => {
    const text = `ViraChap — ${formatAmount(t.amount)} ${isIn ? 'reçus de' : 'envoyés à'} ${counterpartyLabel(t)}. Réf. ${t.reference}`;
    if (navigator.share) await navigator.share({ title: 'Reçu ViraChap', text }).catch(() => {});
    else {
      await navigator.clipboard?.writeText(text).catch(() => {});
      toast.show('Reçu copié', 'success');
    }
  };

  return (
    <div className={s.detail}>
      <div className={s.detailHead}>
        <Badge tone={status.tone}>{status.label}</Badge>
        <AmountDisplay amount={isIn ? t.amount : t.amount} size="lg" />
        <p className={s.detailWho}>
          {t.kind === 'MERCHANT' ? 'Paiement à ' : isIn ? 'Reçu de ' : 'Envoyé à '}
          <b>{counterpartyLabel(t)}</b>
        </p>
        <div className={s.route}>
          <NetworkBadge network={t.from} variant="soft" size="sm" />
          {t.kind !== 'MERCHANT' && (
            <>
              <span aria-hidden>→</span>
              <NetworkBadge network={t.to} variant="soft" size="sm" />
            </>
          )}
        </div>
      </div>

      {t.failureReason && <p className={s.reason}>{t.failureReason}</p>}

      <div className={s.card}>
        <StatusTimeline steps={buildTimeline(t)} />
      </div>

      <dl className={s.rows}>
        <div>
          <dt>Montant</dt>
          <dd>{formatAmount(t.amount)}</dd>
        </div>
        {t.direction === 'OUT' && (
          <div>
            <dt>Frais</dt>
            <dd>{formatAmount(t.fee)}</dd>
          </div>
        )}
        {t.direction === 'OUT' && (
          <div>
            <dt>Total débité</dt>
            <dd>{formatAmount(t.total)}</dd>
          </div>
        )}
        <div>
          <dt>{isIn ? 'Expéditeur' : 'Depuis'}</dt>
          <dd>{formatPhone(t.sourceMsisdn)}</dd>
        </div>
        <div>
          <dt>{t.kind === 'MERCHANT' ? 'Code marchand' : 'Bénéficiaire'}</dt>
          <dd>{t.recipientMsisdn.startsWith('+') ? formatPhone(t.recipientMsisdn) : t.recipientMsisdn}</dd>
        </div>
        <div>
          <dt>Date</dt>
          <dd>{formatDateTime(t.createdAt)}</dd>
        </div>
        <div>
          <dt>Référence</dt>
          <dd>
            <button type="button" className={s.ref} onClick={copy} aria-label={`Copier la référence ${t.reference}`}>
              {t.reference} <Copy aria-hidden />
            </button>
          </dd>
        </div>
      </dl>
      <Button variant="secondary" block icon={<Share2 />} onClick={share}>
        Partager le reçu
      </Button>
    </div>
  );
}
