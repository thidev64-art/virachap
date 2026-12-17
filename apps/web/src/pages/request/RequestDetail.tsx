import { useEffect, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router';
import { api, errorMessage, type PaymentRequest } from '../../api';
import { Page } from '../../app/Page';
import { AmountDisplay, Avatar, Badge, Button, EmptyState, NetworkLogo, QrCode, Sheet, Skeleton, useToast } from '../../design-system';
import { CircleCheck, Copy, HandCoins, Share2, WhatsApp } from '../../design-system/icons';
import { formatDateTime, formatPhone, maskPhone } from '../../lib/format';
import { haptic } from '../../lib/haptics';
import { NETWORK_META } from '../../lib/network';
import { shareMessage, shareRequest, STATUS_LABEL, STATUS_TONE, whatsappUrl } from '../../lib/requests';
import { useAuth } from '../../state/auth';
import s from './request.module.css';

const live = (r: PaymentRequest | null) => !r || r.status === 'OPEN' || r.status === 'PENDING';

export function RequestDetail() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const fresh = !!(useLocation().state as { fresh?: boolean } | null)?.fresh;
  const { me } = useAuth();
  const toast = useToast();
  const [r, setR] = useState<PaymentRequest | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [busy, setBusy] = useState(false);

  // Suivi en direct tant que la demande peut encore être payée.
  useEffect(() => {
    let alive = true;
    let timer: number | undefined;
    let prev: string | null = null;
    const tick = async () => {
      try {
        const next = await api.getRequest(id);
        if (!alive) return;
        if (prev && prev !== 'PAID' && next.status === 'PAID') haptic('success');
        prev = next.status;
        setR(next);
        if (live(next)) timer = window.setTimeout(tick, document.visibilityState === 'visible' ? 3000 : 10000);
      } catch (e) {
        if (alive) setError(errorMessage(e));
      }
    };
    tick();
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [id]);

  if (error) {
    return (
      <Page title="Demande" back="/demander">
        <EmptyState icon={<HandCoins />} title="Demande introuvable" description={error} action={<Button onClick={() => navigate('/demander')}>Mes demandes</Button>} />
      </Page>
    );
  }

  if (!r) {
    return (
      <Page title="Demande" back="/demander">
        <div className={s.detail}>
          <Skeleton width="100%" height={420} radius={32} />
          <Skeleton width="100%" height={56} radius={28} />
        </div>
      </Page>
    );
  }

  const text = shareMessage(r, me);
  const open = r.status === 'OPEN';
  const name = me?.displayName || (me?.username ? `@${me.username}` : 'Moi');

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(r.url);
      haptic('light');
      toast.show('Lien copié', 'success');
    } catch {
      toast.show(r.url);
    }
  };
  const share = async () => {
    const res = await shareRequest(text, r.url).catch(() => 'cancelled' as const);
    if (res === 'copied') toast.show('Lien copié', 'success');
  };
  const cancel = async () => {
    setBusy(true);
    try {
      setR(await api.cancelRequest(r.id));
      setConfirmCancel(false);
      toast.show('Demande annulée', 'success');
    } catch (e) {
      toast.show(errorMessage(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Page title={fresh && open ? 'Lien prêt' : 'Demande'} back="/demander">
      <div className={s.detail}>
        <section className={s.ticket} aria-label="Demande de paiement">
          <div className={s.ticketHead}>
            <Avatar name={name} src={me?.avatarUrl} size={44} />
            <div className={s.ticketWho}>
              <b>{name}</b>
              <span>demande</span>
            </div>
            <Badge tone={STATUS_TONE[r.status]}>{STATUS_LABEL[r.status]}</Badge>
          </div>
          <AmountDisplay amount={r.amount} size="lg" className={s.ticketAmount} />
          {r.note && <p className={s.ticketNote}>« {r.note} »</p>}

          {r.status === 'PAID' && r.payment ? (
            <div className={s.paid}>
              <CircleCheck className={s.paidIcon} aria-hidden />
              <p>
                <b>Payée par {r.payment.payerName || formatPhone(r.payment.payerMsisdn)}</b>
                <span>
                  {r.paidAt ? formatDateTime(r.paidAt) : ''} · reçu sur {NETWORK_META[r.network].label}
                </span>
              </p>
            </div>
          ) : r.status === 'PENDING' && r.payment ? (
            <div className={s.pending}>
              <span className={s.pulse} aria-hidden />
              <p>
                <b>Paiement en cours</b>
                <span>
                  {r.payment.payerName ? `${r.payment.payerName} · ` : ''}
                  {maskPhone(r.payment.payerMsisdn)} confirme sur son téléphone
                </span>
              </p>
            </div>
          ) : open ? (
            <div className={s.qrBox}>
              <QrCode value={r.url} size={184} label="QR code du lien de paiement" />
            </div>
          ) : null}

          <p className={s.ticketFoot}>
            <NetworkLogo network={r.network} size={18} /> Reçu sur {maskPhone(r.payoutMsisdn)}
            {open && <> · expire le {new Date(r.expiresAt).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })}</>}
          </p>
        </section>

        {open && (
          <>
            <a className={s.whatsapp} href={whatsappUrl(text)} target="_blank" rel="noopener noreferrer" onClick={() => haptic('light')}>
              <WhatsApp aria-hidden /> Envoyer sur WhatsApp
            </a>
            <div className={s.actions}>
              <Button variant="secondary" size="lg" icon={<Share2 />} onClick={share}>
                Partager
              </Button>
              <Button variant="secondary" size="lg" icon={<Copy />} onClick={copy}>
                Copier le lien
              </Button>
            </div>
            <p className={s.hint}>Celui qui paie n’a pas besoin de ViraChap : il paie depuis son T-Money ou son Flooz, et confirme avec son code secret habituel.</p>
            <Button variant="ghost" block className={s.cancelBtn} onClick={() => setConfirmCancel(true)}>
              Annuler la demande
            </Button>
          </>
        )}
        {!live(r) && (
          <Button size="lg" block onClick={() => navigate('/demander/nouvelle')}>
            Nouvelle demande
          </Button>
        )}
      </div>

      <Sheet open={confirmCancel} onClose={() => !busy && setConfirmCancel(false)} title="Annuler cette demande ?" locked={busy}>
        <p className={s.hintCenter}>Le lien ne fonctionnera plus. Personne ne pourra le payer.</p>
        <Button variant="danger" size="lg" block loading={busy} onClick={cancel}>
          Annuler la demande
        </Button>
        <Button variant="ghost" block onClick={() => setConfirmCancel(false)} disabled={busy}>
          Garder
        </Button>
      </Sheet>
    </Page>
  );
}
