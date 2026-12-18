import { useEffect, useState } from 'react';
import { errorMessage } from '../../api';
import { adminApi, PERIOD_LABEL, TX_STATUS_LABEL, TX_TYPE_LABEL, type AdminTxStatus, type AdminTxType, type Period, type TxFilter } from '../../api/admin';
import { Button, useToast } from '../../design-system';
import { DownloadSimple, Search } from '../../design-system/icons';
import { cx } from '../../lib/cx';
import { useDebounced } from '../../lib/hooks';
import { formatPhone } from '../../lib/format';
import s from './admin.module.css';
import { useAdminLive } from './live';
import { formatDateTime, Header, Loading, Money, Pager, Panel, Pill, STATUS_TONE, useLoad } from './ui';

const TYPES = Object.keys(TX_TYPE_LABEL) as AdminTxType[];
const STATUSES = Object.keys(TX_STATUS_LABEL) as AdminTxStatus[];
const PERIODS = Object.keys(PERIOD_LABEL) as Period[];

const phone = (v: string | null) => (v ? (v.startsWith('+228') ? formatPhone(v) : v) : '—');

export function AdminTransactions() {
  const toast = useToast();
  const [type, setType] = useState<AdminTxType | ''>('');
  const [status, setStatus] = useState<AdminTxStatus | ''>('');
  const [period, setPeriod] = useState<Period | ''>('30d');
  const [q, setQ] = useState('');
  const query = useDebounced(q.trim(), 350);
  const [page, setPage] = useState(1);
  const live = useAdminLive();
  const [exporting, setExporting] = useState(false);
  const filter: TxFilter = { type, status, period, q: query };

  useEffect(() => setPage(1), [type, status, period, query]);
  const { data, error, reload, loading } = useLoad(() => adminApi.transactions(filter, page), [type, status, period, query, page, live.version]);

  async function exportCsv() {
    setExporting(true);
    try {
      const { blob, filename } = await adminApi.exportCsv(filter);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename ?? 'virachap-transactions.csv';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      toast.show(errorMessage(e), 'error');
    } finally {
      setExporting(false);
    }
  }

  return (
    <>
      <Header title="Transactions" subtitle="Pont Direct et portefeuille, en une seule liste. Les opérations en cours et échouées sont surlignées.">
        <Button size="sm" variant="secondary" icon={<DownloadSimple />} loading={exporting} onClick={() => void exportCsv()}>
          Exporter en CSV
        </Button>
      </Header>

      <Panel>
        <div className={s.toolbar} style={{ marginBottom: 14 }}>
          <input className={s.search} type="search" placeholder="Référence, identifiant ou téléphone" aria-label="Rechercher" value={q} onChange={(e) => setQ(e.target.value)} />
          <select className={s.select} aria-label="Type" value={type} onChange={(e) => setType(e.target.value as AdminTxType | '')}>
            <option value="">Tous les types</option>
            {TYPES.map((t) => (
              <option key={t} value={t}>
                {TX_TYPE_LABEL[t]}
              </option>
            ))}
          </select>
          <select className={s.select} aria-label="Statut" value={status} onChange={(e) => setStatus(e.target.value as AdminTxStatus | '')}>
            <option value="">Tous les statuts</option>
            {STATUSES.map((t) => (
              <option key={t} value={t}>
                {TX_STATUS_LABEL[t]}
              </option>
            ))}
          </select>
          <select className={s.select} aria-label="Période" value={period} onChange={(e) => setPeriod(e.target.value as Period | '')}>
            {PERIODS.map((p) => (
              <option key={p} value={p}>
                {PERIOD_LABEL[p]}
              </option>
            ))}
          </select>
        </div>

        {!data ? (
          <Loading error={error} onRetry={reload} />
        ) : data.transactions.length === 0 ? (
          <p className={s.empty}>
            <Search aria-hidden /> Aucune transaction pour ces filtres.
          </p>
        ) : (
          <>
            <div className={s.tableWrap} style={{ opacity: loading ? 0.6 : 1 }}>
              <table className={s.table}>
                <thead>
                  <tr>
                    <th>Date (UTC)</th>
                    <th>Référence</th>
                    <th>Type</th>
                    <th>Statut</th>
                    <th className={s.right}>Montant</th>
                    <th className={s.right}>Frais</th>
                    <th className={s.right}>MoneyFusion</th>
                    <th>Payeur</th>
                    <th>Destinataire</th>
                  </tr>
                </thead>
                <tbody>
                  {data.transactions.map((t) => (
                    <tr key={t.id} className={cx(s.clickRow, t.status === 'PENDING' && s.rowWarn, t.status === 'FAILED' && s.rowDanger)} tabIndex={0} onClick={() => live.openDrawer({ kind: 'tx', id: t.id })} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); live.openDrawer({ kind: 'tx', id: t.id }); } }}>
                      <td className={s.num}>{formatDateTime(t.createdAt)}</td>
                      <td className={s.ref}>{t.reference.length > 20 ? `${t.reference.slice(0, 8)}…` : t.reference}</td>
                      <td>{TX_TYPE_LABEL[t.type]}</td>
                      <td>
                        <Pill tone={STATUS_TONE[t.status]}>{TX_STATUS_LABEL[t.status]}</Pill> {t.needsReview && <Pill tone="danger">À vérifier</Pill>}
                      </td>
                      <td className={s.right}>
                        <Money value={t.amount} />
                      </td>
                      <td className={s.right}>
                        <Money value={t.fee} />
                      </td>
                      <td className={cx(s.right, s.muted)}>{t.providerFee ? <Money value={-t.providerFee} /> : '—'}</td>
                      <td className={s.num}>{phone(t.payer)}</td>
                      <td className={s.num}>{phone(t.recipient)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pager page={data.page} total={data.total} limit={data.limit} onPage={setPage} />
          </>
        )}
      </Panel>

    </>
  );
}
