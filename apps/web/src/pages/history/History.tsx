import { useEffect, useMemo, useState } from 'react';
import { History as HistoryIcon } from '../../design-system/icons';
import { useMyNumbers } from '../../state/auth';
import { directionOf } from '../../lib/transfer';
import { api, errorMessage, type Transfer } from '../../api';
import { Page } from '../../app/Page';
import { Button, EmptyState, ListGroup, SegmentedControl, Sheet, SkeletonRow, TransactionRow } from '../../design-system';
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
      <SegmentedControl label="Filtrer les opérations" options={FILTERS} value={filter} onChange={setFilter} className={s.filters} />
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
          <section key={g.label} className={s.group} aria-label={g.label}>
            <h2 className={s.month}>{g.label}</h2>
            <ListGroup>
              {g.items.map((t) => (
                <TransactionRow key={t.id} transfer={t} mine={mine} onClick={() => setDetail(t)} />
              ))}
            </ListGroup>
          </section>
        ))
      )}
      {!loading && cursor && (
        <Button variant="pill" block loading={more} onClick={() => load(cursor)} className={s.moreBtn}>
          Charger plus
        </Button>
      )}
      <Sheet open={!!detail} onClose={() => setDetail(null)} title="Détail de l’opération">
        {detail && <TransferDetail transfer={detail} />}
      </Sheet>
    </Page>
  );
}
