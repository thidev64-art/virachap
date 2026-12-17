import { useMemo, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import { ArrowUpRight, AtSign, Bell, Cardholder, History, LinkIcon, Plus, QrCode, ScanLine, X } from '../../design-system/icons';
import { api, isTerminal, type Contact, type Favorite, type Transfer } from '../../api';
import { Page } from '../../app/Page';
import { Avatar, EmptyState, GlassWallet, Sheet, Skeleton, SkeletonRow, TransactionRow } from '../../design-system';
import { formatNumber, formatPhone } from '../../lib/format';
import { haptic } from '../../lib/haptics';
import { useAsync } from '../../lib/hooks';
import { directionOf } from '../../lib/transfer';
import { useAuth, useMyNumbers } from '../../state/auth';
import { usePersistentState } from '../../state/prefs';
import { useSendFlow } from '../../state/sendFlow';
import { AddFavoriteSheet, FavoriteAvatar, useSendToFavorite } from '../favorites/Favorites';
import { TransferDetail } from '../history/TransferDetail';
import { draftForPhone, draftForUser } from '../send/recipient';
import s from './Home.module.css';

function greeting(): string {
  const h = new Date().getHours();
  return h < 12 ? 'Bonjour' : h < 18 ? 'Bon après-midi' : 'Bonsoir';
}

const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];

/** Regroupe les transferts par jour : Aujourd'hui, Hier, Plus tôt. */
function groupByDay(items: Transfer[]): { label: string; items: Transfer[] }[] {
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const today = day(new Date());
  const groups = new Map<string, Transfer[]>();
  for (const t of items) {
    const diff = Math.round((today - day(new Date(t.createdAt))) / 86_400_000);
    const label = diff <= 0 ? "Aujourd'hui" : diff === 1 ? 'Hier' : 'Plus tôt';
    groups.set(label, [...(groups.get(label) ?? []), t]);
  }
  return [...groups].map(([label, list]) => ({ label, items: list }));
}

export function Home() {
  const { me } = useAuth();
  const navigate = useNavigate();
  const { update, reset } = useSendFlow();
  const [hidden, setHidden] = usePersistentState('vc.hideAmounts', false);
  const [detail, setDetail] = useState<Transfer | null>(null);
  const transfers = useAsync(() => api.listTransfers(null, 50), []);
  const contacts = useAsync(() => api.recentContacts(), []);
  const favorites = useAsync(() => api.listFavorites(), []);
  const sendToFavorite = useSendToFavorite();
  const [addingFav, setAddingFav] = useState(false);
  const [nudgeHidden, setNudgeHidden] = usePersistentState('vc.hidePseudoNudge', false);
  const mine = useMyNumbers();
  const items = useMemo(() => transfers.data?.items ?? [], [transfers.data]);

  const monthTotal = useMemo(() => {
    const now = new Date();
    return items
      .filter((t) => {
        const d = new Date(t.createdAt);
        return directionOf(t, mine) === 'OUT' && t.status === 'COMPLETED' && d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
      })
      .reduce((sum, t) => sum + t.amount, 0);
  }, [items, mine]);

  const pending = items.filter((t) => !isTerminal(t.status) || t.needsReview).length;
  const recent = groupByDay(items.slice(0, 6));
  const mask = (n: number) => (hidden ? '••••' : formatNumber(n));
  const firstName = me?.displayName?.trim().split(/\s+/)[0];
  const helloName = firstName || (me?.username ? `@${me.username}` : me ? formatPhone(me.phone, { withCountry: false }) : '…');

  // Envoi rapide : favoris d'abord, puis les contacts récents qui n'en sont pas encore.
  const favs = favorites.data ?? [];
  const favKeys = new Set(favs.map((f) => (f.user ? `@${f.user.username}` : f.msisdn)));
  const extraRecents = (contacts.data ?? []).filter((c) => !favKeys.has(c.user ? `@${c.user.username}` : c.msisdn)).slice(0, Math.max(0, 8 - favs.length));
  const quickLoading = (favorites.loading && !favorites.data) || (contacts.loading && !contacts.data);
  const sendToContact = (c: Contact) => {
    haptic('light');
    reset();
    update(c.user ? draftForUser({ ...c.user, networks: [c.network] }, c.network === 'TMONEY' ? 'FLOOZ' : 'TMONEY') : draftForPhone(c.msisdn, c.network));
    navigate('/envoyer/montant');
  };
  const sendFav = (f: Favorite) => {
    haptic('light');
    reset();
    sendToFavorite(f);
  };

  return (
    <Page
      appBar={
        <>
          <Link to="/profil" className={s.me} aria-label="Mon profil">
            <Avatar name={me?.displayName || me?.username || ''} src={me?.avatarUrl} size={44} />
            <span className={s.hello}>
              <span className={s.helloSmall}>{greeting()}</span>
              <b className={s.helloName}>{helloName}</b>
            </span>
          </Link>
          <div className={s.barActions}>
            <Link to="/payer" className={s.roundBtn} aria-label="Scanner pour payer">
              <ScanLine aria-hidden />
            </Link>
            <Link to="/historique" className={s.roundBtn} aria-label={pending ? `Activité : ${pending} en cours` : 'Activité'}>
              <Bell aria-hidden />
              {pending > 0 && <span className={s.badge}>{pending > 9 ? '9+' : pending}</span>}
            </Link>
          </div>
        </>
      }
    >
      <GlassWallet
        wallets={me?.wallets ?? []}
        loading={!me}
        label={`Envoyé en ${MONTHS[new Date().getMonth()]}`}
        amount={transfers.loading ? '…' : mask(monthTotal)}
        hidden={hidden}
        onToggleHidden={() => setHidden(!hidden)}
        primaryLabel="Envoyer"
        onPrimary={(w) => {
          reset();
          if (w) update({ from: w.network, sourceMsisdn: w.msisdn });
          navigate('/envoyer');
        }}
        secondaryLabel="Recevoir"
        onSecondary={() => navigate('/recevoir')}
      />

      {/* Raccourcis */}
      <nav className={s.tiles} aria-label="Raccourcis">
        <Tile to="/demander/nouvelle" icon={<LinkIcon />} label="Demander" />
        <Tile to="/recevoir" icon={<QrCode />} label="Recevoir" />
        <Tile to="/profil" icon={<Cardholder />} label="Mes numéros" />
        <Tile to="/historique" icon={<History />} label="Historique" />
      </nav>

      {/* Pseudo pas encore créé */}
      {me && !me.username && !nudgeHidden && (
        <section className={s.nudge}>
          <span className={s.nudgeIcon} aria-hidden>
            <AtSign />
          </span>
          <Link to="/profil/modifier" className={s.nudgeText}>
            <b>Créez votre pseudo</b>
            <span>Recevez de l’argent sans donner votre numéro.</span>
          </Link>
          <button type="button" className={s.nudgeClose} aria-label="Masquer" onClick={() => setNudgeHidden(true)}>
            <X aria-hidden />
          </button>
        </section>
      )}

      {/* Envoi rapide : favoris + récents */}
      <section className={s.card} aria-labelledby="quick-title">
        <div className={s.cardHead}>
          <h2 id="quick-title" className={s.cardTitle}>
            Envoi rapide
          </h2>
          <Link to="/favoris" className={s.more}>
            Favoris
          </Link>
        </div>
        <div className={s.contacts} role="list">
          <button type="button" role="listitem" className={s.contact} onClick={() => setAddingFav(true)}>
            <span className={s.addBubble} aria-hidden>
              <Plus />
            </span>
            <span className={s.contactName}>Ajouter</span>
          </button>
          {quickLoading
            ? Array.from({ length: 3 }, (_, i) => (
                <span key={i} className={s.contact}>
                  <Skeleton circle height={52} />
                  <Skeleton width={48} height={10} />
                </span>
              ))
            : (
                <>
                  {favs.map((f) => (
                    <button key={f.id} role="listitem" type="button" className={s.contact} onClick={() => sendFav(f)}>
                      <span className={s.favWrap}>
                        <FavoriteAvatar f={f} size={52} withNetwork />
                      </span>
                      <span className={s.contactName}>{f.user ? f.name.split(' ')[0] : f.name}</span>
                    </button>
                  ))}
                  {extraRecents.map((c) => (
                    <button key={c.user ? `@${c.user.username}` : c.msisdn} role="listitem" type="button" className={s.contact} onClick={() => sendToContact(c)}>
                      <Avatar name={c.user ? c.user.displayName || c.user.username : c.msisdn} src={c.user?.avatarUrl} size={52} network={c.network} />
                      <span className={s.contactName}>
                        {c.user ? c.user.displayName?.split(' ')[0] || `@${c.user.username}` : formatPhone(c.msisdn, { withCountry: false })}
                      </span>
                    </button>
                  ))}
                </>
              )}
        </div>
        {!quickLoading && favs.length === 0 && (
          <p className={s.quickHint}>Ajoutez les personnes à qui vous envoyez souvent : l’envoi se fait ensuite en deux touches.</p>
        )}
      </section>

      {/* Activité récente, groupée par jour */}
      <section className={s.card} aria-labelledby="activity-title">
        <div className={s.cardHead}>
          <h2 id="activity-title" className={s.cardTitle}>
            Activité récente
          </h2>
          {items.length > 0 && (
            <Link to="/historique" className={s.more}>
              Tout voir
            </Link>
          )}
        </div>
        {transfers.loading ? (
          <div className={s.inner}>
            {Array.from({ length: 3 }, (_, i) => (
              <SkeletonRow key={i} />
            ))}
          </div>
        ) : items.length === 0 ? (
          <EmptyState icon={<ArrowUpRight />} title="Aucun transfert" description="Votre premier envoi T-Money ↔ Flooz apparaîtra ici." />
        ) : (
          recent.map((g) => (
            <div key={g.label} className={s.group}>
              <p className={s.dayLabel}>
                <span>{g.label}</span>
              </p>
              <div className={s.inner}>
                {g.items.map((t) => (
                  <TransactionRow key={t.id} transfer={t} mine={mine} onClick={() => setDetail(t)} />
                ))}
              </div>
            </div>
          ))
        )}
      </section>

      <AddFavoriteSheet open={addingFav} onClose={() => setAddingFav(false)} onAdded={() => favorites.reload()} />
      <Sheet open={!!detail} onClose={() => setDetail(null)} title="Détail">
        {detail && <TransferDetail transfer={detail} />}
      </Sheet>
    </Page>
  );
}

function Tile({ to, icon, label }: { to: string; icon: ReactNode; label: string }) {
  return (
    <Link to={to} className={s.tile} onClick={() => haptic('light')}>
      <span className={s.tileIcon} aria-hidden>
        {icon}
      </span>
      {label}
    </Link>
  );
}
