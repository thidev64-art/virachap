import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { ArrowUpRight, Bell, QrCode, ScanLine, Zap } from 'lucide-react';
import { api, type Transfer } from '../../api';
import {
  Avatar,
  Button,
  EmptyState,
  ListGroup,
  SectionHeader,
  Sheet,
  Skeleton,
  SkeletonRow,
  TransactionRow,
  WalletPocket,
} from '../../design-system';
import { formatMonth, formatNumber, formatPhone } from '../../lib/format';
import { useAsync } from '../../lib/hooks';
import { NETWORK_META, toLocalDigits } from '../../lib/network';
import { useAuth, useMyNumbers } from '../../state/auth';
import { directionOf } from '../../lib/transfer';
import { usePersistentState } from '../../state/prefs';
import { useSendFlow } from '../../state/sendFlow';
import { TransferDetail } from '../history/TransferDetail';
import s from './Home.module.css';

function greeting(): string {
  const h = new Date().getHours();
  return h < 12 ? 'Bonjour' : h < 18 ? 'Bon après-midi' : 'Bonsoir';
}

export function Home() {
  const { me } = useAuth();
  const navigate = useNavigate();
  const { update, reset } = useSendFlow();
  const [hidden, setHidden] = usePersistentState('vc.hideAmounts', false);
  const [detail, setDetail] = useState<Transfer | null>(null);
  const transfers = useAsync(() => api.listTransfers(), []);
  const contacts = useAsync(() => api.recentContacts(), []);
  const mine = useMyNumbers();

  const month = useMemo(() => {
    const now = new Date();
    const items = (transfers.data?.items ?? []).filter((t) => {
      const d = new Date(t.createdAt);
      return directionOf(t, mine) === 'OUT' && t.status === 'COMPLETED' && d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
    });
    const by = { TMONEY: 0, FLOOZ: 0 };
    for (const t of items) by[t.from] += t.amount;
    return { total: by.TMONEY + by.FLOOZ, by };
  }, [transfers.data, mine]);

  return (
    <div className={s.page}>
      <header className={s.header}>
        <Link to="/profil" className={s.who} aria-label="Mon profil">
          <Avatar name={me?.phone ?? 'Moi'} size={44} />
          <span>
            <span className={s.hello}>{greeting()},</span>
            <span className={s.name}>{me ? formatPhone(me.phone) : 'bienvenue'}</span>
          </span>
        </Link>
        <Link to="/historique" className={s.bell} aria-label="Notifications et activité">
          <Bell aria-hidden />
          <span className={s.bellDot} />
        </Link>
      </header>

      <WalletPocket
        wallets={me?.wallets ?? []}
        loading={!me}
        total={month.total}
        totalLabel={`Transféré en ${formatMonth(new Date()).split(' ')[0].toLowerCase()}`}
        hidden={hidden}
        onToggleHidden={() => setHidden(!hidden)}
        onWalletClick={(w) => {
          reset();
          update({ from: w.network, sourceMsisdn: w.msisdn });
          navigate('/envoyer');
        }}
        onAdd={() => navigate('/profil')}
        footer={
          (['TMONEY', 'FLOOZ'] as const).map((n) => (
            <span key={n} className={s.split}>
              <i className={n === 'TMONEY' ? s.tm : s.fl} />
              {NETWORK_META[n].label} {hidden ? '•••' : formatNumber(month.by[n])}
            </span>
          ))
        }
      />

      <div className={s.actions}>
        <Button size="lg" icon={<ArrowUpRight />} onClick={() => { reset(); navigate('/envoyer'); }}>
          Envoyer
        </Button>
        <Button size="lg" variant="secondary" icon={<QrCode />} onClick={() => navigate('/recevoir')}>
          Recevoir
        </Button>
        <Button size="lg" variant="secondary" icon={<ScanLine />} aria-label="Payer un marchand" onClick={() => navigate('/payer')} className={s.iconOnly} />
      </div>

      <SectionHeader title="Envoyer à nouveau" />
      <div className={s.contacts} role="list">
        {contacts.loading
          ? Array.from({ length: 5 }, (_, i) => (
              <span key={i} className={s.contact}>
                <Skeleton circle height={58} />
                <Skeleton width={48} height={10} />
              </span>
            ))
          : (contacts.data ?? []).map((c) => (
              <button
                key={c.msisdn}
                role="listitem"
                type="button"
                className={s.contact}
                onClick={() => {
                  reset();
                  update({ recipient: toLocalDigits(c.msisdn), recipientName: null, from: c.network === 'TMONEY' ? 'FLOOZ' : 'TMONEY' });
                  navigate('/envoyer/montant');
                }}
              >
                <Avatar name={c.msisdn} size={58} network={c.network} />
                <span className={s.contactName}>{formatPhone(c.msisdn, { withCountry: false })}</span>
              </button>
            ))}
      </div>

      <div className={s.promo}>
        <div className={s.promoIcon} aria-hidden>
          <Zap />
        </div>
        <div>
          <p className={s.promoTitle}>Frais à partir de 0,8 %</p>
          <p className={s.promoText}>Le montant reçu est garanti avant chaque envoi.</p>
        </div>
      </div>

      <SectionHeader
        title="Activité récente"
        action={
          <Link to="/historique" className={s.more}>
            Tout voir
          </Link>
        }
      />
      {transfers.loading ? (
        <ListGroup>
          {Array.from({ length: 4 }, (_, i) => (
            <SkeletonRow key={i} />
          ))}
        </ListGroup>
      ) : (transfers.data?.items.length ?? 0) === 0 ? (
        <EmptyState icon={<ArrowUpRight />} title="Aucun transfert pour l’instant" description="Votre premier envoi T-Money ↔ Flooz apparaîtra ici." />
      ) : (
        <ListGroup>
          {transfers.data!.items.slice(0, 5).map((t) => (
            <TransactionRow key={t.id} transfer={t} mine={mine} onClick={() => setDetail(t)} />
          ))}
        </ListGroup>
      )}

      <Sheet open={!!detail} onClose={() => setDetail(null)} title="Détail">
        {detail && <TransferDetail transfer={detail} />}
      </Sheet>
    </div>
  );
}
