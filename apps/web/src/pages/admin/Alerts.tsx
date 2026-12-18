import { useState } from 'react';
import { errorMessage } from '../../api';
import { adminApi, SEVERITY_LABEL, type Severity } from '../../api/admin';
import { useToast } from '../../design-system';
import { Pills } from './Pills';
import { ShieldCheck } from '../../design-system/icons';
import { cx } from '../../lib/cx';
import { formatAmount, formatNumber } from '../../lib/format';
import s from './admin.module.css';
import { useAdminLive } from './live';
import { formatDateTime, Header, Loading, Pager, Panel, Pill, useLoad } from './ui';

type Status = 'open' | 'resolved' | 'all';
const TONE: Record<Severity, 'danger' | 'warning' | undefined> = { CRITICAL: 'danger', WARNING: 'warning', INFO: undefined };
const TYPE_LABEL: Record<string, string> = {
  LEDGER_GAP: 'Partie double',
  PROVIDER_FAILURE_STREAK: 'MoneyFusion',
  USER_FAILURES: 'Échecs répétés',
  NEW_ACCOUNT_WITHDRAWAL: 'Retrait compte récent',
};

export function AdminAlerts() {
  const live = useAdminLive();
  const toast = useToast();
  const [status, setStatus] = useState<Status>('open');
  const [severity, setSeverity] = useState<Severity | ''>('');
  const [page, setPage] = useState(1);
  const [scanning, setScanning] = useState(false);
  const { data, error, reload } = useLoad(() => adminApi.alerts({ status, severity, page, limit: 25 }), [status, severity, page, live.version]);

  async function scan() {
    setScanning(true);
    try {
      const r = await adminApi.scanLedger();
      toast.show(r.balanced && r.balanceMismatches === 0 ? 'Partie double équilibrée : 0 écart' : `Écart détecté : ${formatAmount(r.gap)} — alerte critique créée`, r.balanced ? 'success' : 'error');
      live.refresh();
      live.bump();
    } catch (e) {
      toast.show(errorMessage(e), 'error');
    } finally {
      setScanning(false);
    }
  }

  const open = data?.open;
  return (
    <>
      <Header title="Alertes & fraude" subtitle="Radar automatique : échecs répétés, retraits élevés sur comptes récents, MoneyFusion, partie double (contrôle toutes les 5 min).">
        <button type="button" className={cx(s.pillBtn, s.pillBtnDark)} disabled={scanning} onClick={() => void scan()}>
          <ShieldCheck /> {scanning ? 'Vérification…' : 'Vérifier la partie double'}
        </button>
      </Header>

      <div className={s.grid4}>
        {(['CRITICAL', 'WARNING', 'INFO'] as const).map((k) => (
          <button key={k} type="button" className={cx(s.panel, s.miniKpi, k === 'CRITICAL' && (open?.CRITICAL ?? 0) > 0 && s['danger-zone'])} style={{ minHeight: 110, border: 0, textAlign: 'left', font: 'inherit', color: 'inherit', cursor: 'pointer' }} onClick={() => { setSeverity(severity === k ? '' : k); setStatus('open'); setPage(1); }} aria-pressed={severity === k}>
            <span className={s.kpiLabel}>{SEVERITY_LABEL[k]} · ouvertes</span>
            <span className={s.miniValue}>{open ? formatNumber(open[k]) : '—'}</span>
          </button>
        ))}
        <div className={cx(s.panel, s.miniKpi, s['tone-ink'])} style={{ minHeight: 110 }}>
          <span className={s.kpiLabel}>Total ouvertes</span>
          <span className={s.miniValue}>{open ? formatNumber(open.total) : '—'}</span>
        </div>
      </div>

      <Panel
        title="Journal des alertes"
        hint="Cliquez une alerte pour la détailler et la résoudre"
        action={
          <Pills
            label="Statut"
            size="sm"
            value={status}
            onChange={(v) => {
              setStatus(v);
              setPage(1);
            }}
            options={[
              { value: 'open', label: 'Ouvertes' },
              { value: 'resolved', label: 'Résolues' },
              { value: 'all', label: 'Toutes' },
            ]}
          />
        }
      >
        {severity && (
          <p className={s.note} style={{ marginTop: 0 }}>
            Filtre : {SEVERITY_LABEL[severity]} ·{' '}
            <button type="button" className={s.linkBtn} onClick={() => setSeverity('')}>
              retirer
            </button>
          </p>
        )}
        {!data ? (
          <Loading error={error} onRetry={reload} />
        ) : data.items.length === 0 ? (
          <p className={s.empty}>{status === 'open' ? 'Aucune alerte ouverte. Tout va bien.' : 'Aucune alerte.'}</p>
        ) : (
          <>
            <div className={s.tableWrap}>
              <table className={s.table}>
                <thead>
                  <tr>
                    <th>Gravité</th>
                    <th>Alerte</th>
                    <th>Type</th>
                    <th>Date (UTC)</th>
                    <th>Statut</th>
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((a) => (
                    <tr
                      key={a.id}
                      className={cx(s.clickRow, a.severity === 'CRITICAL' && !a.isResolved && s.rowDanger, a.isResolved && s.rowOff)}
                      tabIndex={0}
                      onClick={() => live.openDrawer({ kind: 'alert', alert: a })}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          live.openDrawer({ kind: 'alert', alert: a });
                        }
                      }}
                    >
                      <td>
                        <Pill tone={TONE[a.severity]}>{SEVERITY_LABEL[a.severity]}</Pill>
                      </td>
                      <td>
                        <div className={s.cellMain}>
                          <div>
                            <strong>{a.title}</strong>
                            <small>{a.message}</small>
                          </div>
                        </div>
                      </td>
                      <td className={s.muted}>{TYPE_LABEL[a.type] ?? a.type}</td>
                      <td className={cx(s.num, s.muted)}>{formatDateTime(a.createdAt)}</td>
                      <td>{a.isResolved ? <Pill tone="success">Résolue</Pill> : <Pill>Ouverte</Pill>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pager page={data.page} limit={data.limit} total={data.total} onPage={setPage} />
          </>
        )}
      </Panel>
    </>
  );
}
