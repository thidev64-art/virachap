import { useEffect, useState } from 'react';
import { Copy, ExternalLink, Share2, ShieldAlert } from '../../design-system/icons';
import { api, isTerminal, type Transfer } from '../../api';
import { AmountDisplay, Badge, Button, NetworkBadge, StatusTimeline, useToast } from '../../design-system';
import { formatAmount, formatDateTime, formatPhone } from '../../lib/format';
import { STATUS_META, buildTimeline } from '../../lib/status';
import { counterpartyLabel, directionOf, shortRef } from '../../lib/transfer';
import { useMyNumbers } from '../../state/auth';
import { useRecipientCheck } from '../../lib/trust';
import { ReportNumber } from '../send/Trust';
import s from './history.module.css';

/** Contenu de la feuille de détail : montant, statut, chronologie, référence. */
export function TransferDetail({ transfer: initial }: { transfer: Transfer }) {
  const [t, setT] = useState(initial);
  const toast = useToast();
  const mine = useMyNumbers();
  // Signalable : un envoi de ma part vers un numéro saisi (pas un pseudo, pas un marchand, pas un de mes numéros).
  // Un envoi par pseudo a un numéro masqué (•) : on ne peut pas le signaler.
  const hiddenNumber = t.recipientMsisdn.includes('•');
  const reportable = !t.incoming && t.type === 'P2P' && !hiddenNumber && !mine.has(t.recipientMsisdn);
  const trust = useRecipientCheck(reportable ? t.recipientMsisdn : null);

  // La liste ne contient pas les événements : on charge le détail, puis on suit s'il est en cours.
  useEffect(() => {
    setT(initial);
    let alive = true;
    let timer: number | undefined;
    const load = async () => {
      try {
        const next = await api.getTransfer(initial.id);
        if (!alive) return;
        setT(next);
        if (!isTerminal(next.status)) timer = window.setTimeout(load, 1500);
      } catch {
        /* garde la version de la liste */
      }
    };
    load();
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [initial]);

  const status = STATUS_META[t.status];
  const isIn = directionOf(t, mine) === 'IN';
  const who = counterpartyLabel(t, mine);
  const ref = shortRef(t);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(t.id);
      toast.show('Référence copiée', 'success');
    } catch {
      toast.show(t.id);
    }
  };
  const share = async () => {
    const text = `ViraChap — ${formatAmount(t.amount)} ${isIn ? 'reçus de' : 'envoyés à'} ${who}. Réf. ${ref}`;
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
        <AmountDisplay amount={t.amount} size="lg" />
        <p className={s.detailWho}>
          {t.type === 'MERCHANT' ? 'Paiement à ' : isIn ? 'Reçu de ' : 'Envoyé à '}
          <b>{who}</b>
        </p>
        <div className={s.route}>
          <NetworkBadge network={t.from} variant="soft" size="sm" />
          <span aria-hidden>→</span>
          <NetworkBadge network={t.to} variant="soft" size="sm" />
        </div>
      </div>

      {t.needsReview && (
        <p className={s.reason}>
          <ShieldAlert aria-hidden className={s.inlineIcon} /> Opération en vérification manuelle par notre équipe. Aucune action n’est requise de votre part.
        </p>
      )}
      {t.failureReason && <p className={s.reason}>{t.failureReason}</p>}
      {t.status === 'PENDING_COLLECTION' && t.paymentUrl && (
        <Button variant="accent" block icon={<ExternalLink />} onClick={() => window.open(t.paymentUrl!, '_blank', 'noopener')}>
          Confirmer le paiement
        </Button>
      )}

      <div className={s.card}>
        <StatusTimeline steps={buildTimeline(t)} />
      </div>

      <dl className={s.rows}>
        <div>
          <dt>Montant</dt>
          <dd>{formatAmount(t.amount)}</dd>
        </div>
        {!isIn && (
          <>
            <div>
              <dt>Frais</dt>
              <dd>{formatAmount(t.fee)}</dd>
            </div>
            <div>
              <dt>Total débité</dt>
              <dd>{formatAmount(t.total)}</dd>
            </div>
          </>
        )}
        <div>
          <dt>{isIn ? 'Expéditeur' : 'Depuis'}</dt>
          <dd>{t.incoming && t.payer?.name ? `${t.payer.name} · ${formatPhone(t.sourceMsisdn)}` : formatPhone(t.sourceMsisdn)}</dd>
        </div>
        <div>
          <dt>{t.type === 'MERCHANT' ? 'Marchand' : t.incoming ? 'Reçu sur' : 'Bénéficiaire'}</dt>
          <dd>{t.merchant ? t.merchant.name : t.incoming ? formatPhone(t.recipientMsisdn) : t.recipientUser ? (hiddenNumber ? `@${t.recipientUser.username}` : `@${t.recipientUser.username} · ${formatPhone(t.recipientMsisdn)}`) : formatPhone(t.recipientMsisdn)}</dd>
        </div>
        <div>
          <dt>Date</dt>
          <dd>{formatDateTime(t.createdAt)}</dd>
        </div>
        <div>
          <dt>Référence</dt>
          <dd>
            <button type="button" className={s.ref} onClick={copy} aria-label={`Copier la référence ${ref}`}>
              {ref} <Copy aria-hidden />
            </button>
          </dd>
        </div>
      </dl>
      <Button variant="secondary" block icon={<Share2 />} onClick={share}>
        Partager le reçu
      </Button>
      {trust.check && <ReportNumber check={trust.check} onChange={trust.update} />}
    </div>
  );
}
