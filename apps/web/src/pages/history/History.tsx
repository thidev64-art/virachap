import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { History as HistoryIcon } from '../../design-system/icons';
import { useMyNumbers } from '../../state/auth';
import { directionOf } from '../../lib/transfer';
import { api, errorMessage, type Transfer } from '../../api';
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

function matches(t: Transfer, f: Filter, mine: ReadonlySet<string>): boolean {
  if (f === 'all') return true;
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
  const mine = useMyNumbers();
  const [params, setParams] = useSearchParams();
  const openId = params.get('t');

  const load = async (c: string | null) => {
    c ? setMore(true) : setLoading(true);
    setError(null);
    try {
      const page = await api.listTransfers(c);
      setItems((xs) => (c ? [...xs, ...page.items] : page.items));
      setCursor(page.nextCursor);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoading(false);
      setMore(false);
    }
  };

  useEffect(() => {
    load(null);
  }, []);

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
      if ((e.data as { type?: string } | null)?.type === 'vc:push') load(null);
    };
    sw.addEventListener('message', onMsg);
    return () => sw.removeEventListener('message', onMsg);
  }, []);

  const closeDetail = () => {
    setDetail(null);
    if (openId) setParams({}, { replace: true });
  };

  const groups = useMemo(() => {
    const map = new Map<string, { label: string; items: Transfer[] }>();
    for (const t of items.filter((x) => matches(x, filter, mine))) {
      const k = monthKey(t.createdAt);
      if (!map.has(k)) map.set(k, { label: formatMonth(t.createdAt), items: [] });
      map.get(k)!.items.push(t);
    }
    return [...map.values()];
  }, [items, filter, mine]);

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
        <EmptyState icon={<HistoryIcon />} title="Impossible de charger" description={error} action={<Button onClick={() => load(null)}>Réessayer</Button>} />
      ) : groups.length === 0 ? (
        <EmptyState icon={<HistoryIcon />} title="Rien à afficher" description="Aucune opération ne correspond à ce filtre." />
      ) : (
        groups.map((g) => (
          <ListSection key={g.label} header={g.label} className={s.group}>
            {g.items.map((t) => (
              <TransactionRow key={t.id} transfer={t} mine={mine} onClick={() => setDetail(t)} />
            ))}
          </ListSection>
        ))
      )}
      {!loading && cursor && (
        <Button variant="secondary" block loading={more} onClick={() => load(cursor)} className={s.moreBtn}>
          Charger plus
        </Button>
      )}
      <Sheet open={!!detail} onClose={closeDetail} title="Détail de l’opération">
        {detail && <TransferDetail transfer={detail} />}
      </Sheet>
    </Page>
  );
}
