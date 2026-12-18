import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { ArrowDownLeft, ArrowUpRight, Eye, EyeOff, Plus, Wallet as WalletIcon, Zap } from '../../design-system/icons';
import { api, errorMessage, type WalletTx } from '../../api';
import { Page } from '../../app/Page';
import { BrandMark, Button, EmptyState, ListSection, Sheet, Skeleton, SkeletonRow } from '../../design-system';
import { formatMonth, formatNumber, monthKey } from '../../lib/format';
import { haptic } from '../../lib/haptics';
import { usePersistentState } from '../../state/prefs';
import { useWallet } from './useWallet';
import { WalletTxDetail, WalletTxRow } from './WalletTxRow';
import w from './wallet.module.css';

/** Mon portefeuille ViraChap : solde, Recharger / Envoyer / Retirer, historique du solde. */
export function WalletHome() {
  const navigate = useNavigate();
  const wallet = useWallet();
  const [hidden, setHidden] = usePersistentState('vc.hideAmounts', false);
  const [items, setItems] = useState<WalletTx[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const [detail, setDetail] = useState<WalletTx | null>(null);
  const [params, setParams] = useSearchParams();
  const openId = params.get('tx');

  useEffect(() => {
    if (wallet.data) {
      setItems(wallet.data.transactions);
      setCursor(wallet.data.nextCursor);
    }
  }, [wallet.data]);

  // Une recharge ou un retrait en cours : on rafraîchit jusqu'à ce qu'il soit terminé.
  const pending = items.some((t) => t.status === 'PENDING');
  useEffect(() => {
    if (!pending) return;
    const id = window.setTimeout(wallet.reload, 4000);
    return () => window.clearTimeout(id);
  }, [pending, wallet.data]); // eslint-disable-line react-hooks/exhaustive-deps

  // Notification « Argent reçu » ou retour de paiement : rafraîchir.
  useEffect(() => {
    const sw = navigator.serviceWorker;
    if (!sw) return;
    const onMsg = (e: MessageEvent) => {
      if ((e.data as { type?: string } | null)?.type === 'vc:push') wallet.reload();
    };
    sw.addEventListener('message', onMsg);
    return () => sw.removeEventListener('message', onMsg);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!openId) return;
    let alive = true;
    api.walletTransaction(openId).then((t) => alive && setDetail(t), () => undefined);
    return () => {
      alive = false;
    };
  }, [openId]);

  const loadMore = async () => {
    if (!cursor) return;
    setMore(true);
    try {
      const page = await api.walletTransactions(cursor);
      setItems((xs) => [...xs, ...page.items]);
      setCursor(page.nextCursor);
    } finally {
      setMore(false);
    }
  };

  if (wallet.enabled === false) {
    return (
      <Page title="Portefeuille" back="/">
        <EmptyState icon={<WalletIcon />} title="Bientôt disponible" description="Le portefeuille ViraChap n’est pas encore ouvert. Le transfert direct T-Money ↔ Flooz reste disponible." />
      </Page>
    );
  }

  const balance = wallet.data?.balance ?? 0;
  const frozen = wallet.data?.status === 'FROZEN';
  const groups = new Map<string, { label: string; items: WalletTx[] }>();
  for (const t of items) {
    const k = monthKey(t.createdAt);
    if (!groups.has(k)) groups.set(k, { label: formatMonth(t.createdAt), items: [] });
    groups.get(k)!.items.push(t);
  }

  return (
    <Page title="Portefeuille ViraChap" back="/">
      <section className={w.hero} aria-label="Solde ViraChap">
        <div className={w.heroTop}>
          <span className={w.heroBrand}>
            <BrandMark size={34} />
            <span>
              <b>Solde ViraChap</b>
              <small>Envois instantanés entre comptes ViraChap</small>
            </span>
          </span>
          <button
            type="button"
            className={w.eye}
            aria-label={hidden ? 'Afficher le solde' : 'Masquer le solde'}
            aria-pressed={hidden}
            onClick={() => {
              haptic('light');
              setHidden(!hidden);
            }}
          >
            {hidden ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
          </button>
        </div>
        {wallet.loading && !wallet.data ? (
          <Skeleton width={180} height={44} style={{ opacity: 0.25 }} />
        ) : wallet.error ? (
          <p className={w.heroError}>{errorMessage(wallet.error)}</p>
        ) : (
          <p className={w.balance}>
            <span className="tabular">{hidden ? '••••' : formatNumber(balance)}</span>
            <small>FCFA</small>
          </p>
        )}
        {frozen && <p className={w.heroError}>Solde bloqué : contactez le support.</p>}
        <div className={w.actions}>
          <button type="button" className={w.action} disabled={frozen} onClick={() => navigate('/portefeuille/recharger')}>
            <span><Plus aria-hidden /></span>
            Recharger
          </button>
          <button type="button" className={w.action} disabled={frozen} onClick={() => navigate('/portefeuille/envoyer')}>
            <span><ArrowUpRight aria-hidden /></span>
            Envoyer
          </button>
          <button type="button" className={w.action} disabled={frozen} onClick={() => navigate('/portefeuille/retirer')}>
            <span><ArrowDownLeft aria-hidden /></span>
            Retirer
          </button>
        </div>
      </section>

      <p className={w.pitch}>
        <Zap aria-hidden /> Envoi vers un compte ViraChap : instantané, 1 % de frais.
      </p>

      {wallet.loading && !wallet.data ? (
        <ListSection header="Opérations">
          {Array.from({ length: 4 }, (_, i) => (
            <SkeletonRow key={i} />
          ))}
        </ListSection>
      ) : items.length === 0 ? (
        <EmptyState
          icon={<WalletIcon />}
          title="Aucune opération"
          description="Rechargez votre solde depuis T-Money ou Flooz, puis envoyez instantanément à n’importe quel compte ViraChap."
          action={<Button onClick={() => navigate('/portefeuille/recharger')}>Recharger</Button>}
        />
      ) : (
        [...groups.values()].map((g) => (
          <ListSection key={g.label} header={g.label}>
            {g.items.map((t) => (
              <WalletTxRow key={t.id} tx={t} onClick={() => setDetail(t)} />
            ))}
          </ListSection>
        ))
      )}
      {cursor && (
        <Button variant="secondary" block loading={more} onClick={loadMore} className={w.more}>
          Charger plus
        </Button>
      )}

      <Sheet
        open={!!detail}
        onClose={() => {
          setDetail(null);
          if (openId) setParams({}, { replace: true });
        }}
        title="Détail de l’opération"
      >
        {detail && <WalletTxDetail tx={detail} />}
      </Sheet>
    </Page>
  );
}
