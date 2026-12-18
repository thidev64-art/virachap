import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { History as HistoryIcon } from '../../design-system/icons';
import { useMyNumbers } from '../../state/auth';
import { directionOf } from '../../lib/transfer';
import { api, errorMessage, type Transfer, type WalletTx } from '../../api';
import { mergeActivity, type Activity } from '../../lib/activity';
import { useInternalBalance } from '../../state/features';
import { WalletTxDetail, WalletTxRow } from '../wallet/WalletTxRow';
import { Page } from '../../app/Page';
import { Button, EmptyState, ListGroup, ListSection, SegmentedControl, Sheet, SkeletonRow, TransactionRow } from '../../design-system';
import { formatMonth, monthKey } from '../../lib/format';
import { TransferDetail } from './TransferDetail';
import s from './history.module.css';

type Filter = 'all' | 'out' | 'in' | 'merchant';

const FILTERS: { value: Filter; label: string }[] = [
  { value: 'all', label: 'Tous' },
  { value: 'out', label: 'Envoyés' },
  { value: 'in', label: 'Reçus' },
  { value: 'merchant', label: 'Marchand' },
];

function matches(a: Activity, f: Filter, mine: ReadonlySet<string>): boolean {
  if (f === 'all') return true;
  if (a.kind === 'wallet') return f === 'in' ? a.w.direction === 'IN' : f === 'out' ? a.w.direction === 'OUT' : false;
  const t = a.t;
  if (f === 'merchant') return t.type === 'MERCHANT';
  if (f === 'in') return directionOf(t, mine) === 'IN';
  return directionOf(t, mine) === 'OUT' && t.type === 'P2P';
}

export function History() {
  const [items, setItems] = useState<Transfer[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [more, setMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [detail, setDetail] = useState<Transfer | null>(null);
  const [walletItems, setWalletItems] = useState<WalletTx[]>([]);
  const [walletCursor, setWalletCursor] = useState<string | null>(null);
  const [walletDetail, setWalletDetail] = useState<WalletTx | null>(null);
  const vcOn = useInternalBalance();
  const mine = useMyNumbers();
  const [params, setParams] = useSearchParams();
  const openId = params.get('t');

  /** next = page suivante des deux listes (pont + solde ViraChap), sinon rechargement complet. */
  const load = async (next: boolean) => {
    next ? setMore(true) : setLoading(true);
    setError(null);
    try {
      const [page, wpage] = await Promise.all([
        !next || cursor ? api.listTransfers(next ? cursor : null) : Promise.resolve(null),
        vcOn && (!next || walletCursor) ? api.walletTransactions(next ? walletCursor : null, 50).catch(() => null) : Promise.resolve(null),
      ]);
      if (page) {
        setItems((xs) => (next ? [...xs, ...page.items] : page.items));
        setCursor(page.nextCursor);
      } else if (next) setCursor(null);
      if (wpage) {
        setWalletItems((xs) => (next ? [...xs, ...wpage.items] : wpage.items));
        setWalletCursor(wpage.nextCursor);
      }
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoading(false);
      setMore(false);
    }
  };

  useEffect(() => {
    if (vcOn === undefined) return;
    load(false);
  }, [vcOn]); // eslint-disable-line react-hooks/exhaustive-deps

  // Ouvert depuis une notification : /historique?t=<id> affiche directement le détail.
  useEffect(() => {
    if (!openId) return;
    let alive = true;
    api.getTransfer(openId).then((t) => alive && setDetail(t), () => undefined);
    return () => {
      alive = false;
    };
  }, [openId]);

  // Notification reçue pendant que l'appli est ouverte : on rafraîchit la liste.
  useEffect(() => {
    const sw = navigator.serviceWorker;
    if (!sw) return;
    const onMsg = (e: MessageEvent) => {
      if ((e.data as { type?: string } | null)?.type === 'vc:push') load(false);
    };
    sw.addEventListener('message', onMsg);
    return () => sw.removeEventListener('message', onMsg);
  }, []);

  const closeDetail = () => {
    setDetail(null);
    if (openId) setParams({}, { replace: true });
  };

  const groups = useMemo(() => {
    const map = new Map<string, { label: string; items: Activity[] }>();
    for (const a of mergeActivity(items, vcOn ? walletItems : null).filter((x) => matches(x, filter, mine))) {
      const k = monthKey(a.at);
      if (!map.has(k)) map.set(k, { label: formatMonth(a.at), items: [] });
      map.get(k)!.items.push(a);
    }
    return [...map.values()];
  }, [items, walletItems, vcOn, filter, mine]);

  return (
    <Page largeTitle="Historique">
      <SegmentedControl label="Filtrer les opérations" options={FILTERS} value={filter} onChange={setFilter} />
      {loading ? (
        <ListGroup>
          {Array.from({ length: 6 }, (_, i) => (
            <SkeletonRow key={i} />
          ))}
        </ListGroup>
      ) : error ? (
        <EmptyState icon={<HistoryIcon />} title="Impossible de charger" description={error} action={<Button onClick={() => load(false)}>Réessayer</Button>} />
      ) : groups.length === 0 ? (
        <EmptyState icon={<HistoryIcon />} title="Rien à afficher" description="Aucune opération ne correspond à ce filtre." />
      ) : (
        groups.map((g) => (
          <ListSection key={g.label} header={g.label} className={s.group}>
            {g.items.map((a) =>
              a.kind === 'wallet' ? (
                <WalletTxRow key={a.id} tx={a.w} onClick={() => setWalletDetail(a.w)} />
              ) : (
                <TransactionRow key={a.id} transfer={a.t} mine={mine} onClick={() => setDetail(a.t)} />
              ),
            )}
          </ListSection>
        ))
      )}
      {!loading && (cursor || walletCursor) && (
        <Button variant="secondary" block loading={more} onClick={() => load(true)} className={s.moreBtn}>
          Charger plus
        </Button>
      )}
      <Sheet open={!!detail} onClose={closeDetail} title="Détail de l’opération">
        {detail && <TransferDetail transfer={detail} />}
      </Sheet>
      <Sheet open={!!walletDetail} onClose={() => setWalletDetail(null)} title="Détail de l’opération">
        {walletDetail && <WalletTxDetail tx={walletDetail} />}
      </Sheet>
    </Page>
  );
}
