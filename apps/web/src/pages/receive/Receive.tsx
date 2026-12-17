import { useState } from 'react';
import { ChevronRight, Copy, LinkIcon, Share2 } from '../../design-system/icons';
import { Page } from '../../app/Page';
import { Button, EmptyState, IconButton, ListGroup, ListItem, NetworkBadge, QrCode, SegmentedControl, useToast, NetworkLogo } from '../../design-system';
import { formatPhone } from '../../lib/format';
import { NETWORK_META } from '../../lib/network';
import { useAuth } from '../../state/auth';
import { useNavigate } from 'react-router';
import s from './receive.module.css';

export function Receive() {
  const { me } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const wallets = me?.wallets ?? [];
  const [selected, setSelected] = useState(wallets[0]?.id ?? '');
  const w = wallets.find((x) => x.id === selected) ?? wallets[0];

  if (!w) {
    return (
      <Page title="Recevoir" back="/">
        <EmptyState title="Aucun numéro lié" description="Liez un numéro T-Money ou Flooz pour recevoir de l’argent." action={<Button onClick={() => navigate('/profil')}>Lier un numéro</Button>} />
      </Page>
    );
  }

  const payload = `virachap://send?to=${encodeURIComponent(w.msisdn)}&n=${w.network}`;
  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.show('Numéro copié', 'success');
    } catch {
      toast.show(text);
    }
  };
  const share = async () => {
    const text = `Envoyez-moi de l’argent sur mon ${NETWORK_META[w.network].label} : ${formatPhone(w.msisdn)} (via ViraChap)`;
    if (navigator.share) await navigator.share({ title: 'Mon numéro ViraChap', text }).catch(() => {});
    else copy(text);
  };

  return (
    <Page title="Recevoir" back="/">
      <button type="button" className={s.askCard} onClick={() => navigate('/demander/nouvelle')}>
        <span className={s.askIcon} aria-hidden>
          <LinkIcon />
        </span>
        <span className={s.askText}>
          <b>Demander un montant</b>
          <span>Un lien « Payez-moi » à envoyer sur WhatsApp. On vous paie même sans ViraChap.</span>
        </span>
        <ChevronRight className={s.askChevron} aria-hidden />
      </button>
      <button type="button" className={s.askLink} onClick={() => navigate('/demander')}>
        Mes demandes <ChevronRight aria-hidden />
      </button>
      {wallets.length > 1 && (
        <SegmentedControl
          label="Numéro à partager"
          options={wallets.slice(0, 3).map((x) => ({ value: x.id, label: `${NETWORK_META[x.network].label}${wallets.filter((y) => y.network === x.network).length > 1 ? ` · ${x.label}` : ''}` }))}
          value={w.id}
          onChange={setSelected}
        />
      )}
      <div className={`${s.qrCard} ${w.network === 'TMONEY' ? s.tm : s.fl}`}>
        <div className={s.qrHead}>
          <NetworkBadge network={w.network} variant="outline" withBrand />
        </div>
        <div className={s.qrInner}>
          <QrCode value={payload} size={208} label={`QR code pour recevoir sur ${formatPhone(w.msisdn)}`} />
        </div>
        <p className={s.qrName}>{w.label}</p>
        <p className={s.qrNum}>{formatPhone(w.msisdn)}</p>
      </div>
      <p className={s.help}>Faites scanner ce code depuis ViraChap, ou partagez votre numéro.</p>
      <div className={s.row}>
        <Button variant="secondary" size="lg" icon={<Copy />} onClick={() => copy(w.msisdn)}>
          Copier
        </Button>
        <Button size="lg" icon={<Share2 />} onClick={share}>
          Partager
        </Button>
      </div>
      <h2 className={s.h2}>Tous mes numéros</h2>
      <ListGroup>
        {wallets.map((x) => (
          <ListItem
            key={x.id}
            leading={<NetworkLogo network={x.network} size={40} />}
            title={x.label}
            subtitle={formatPhone(x.msisdn)}
            trailing={<IconButton size="sm" variant="ghost" label={`Copier ${formatPhone(x.msisdn)}`} icon={<Copy />} onClick={() => copy(x.msisdn)} />}
          />
        ))}
      </ListGroup>
    </Page>
  );
}
