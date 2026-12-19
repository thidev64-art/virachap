import { useId, useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import {
  adminApi,
  AUDIT_LABEL,
  SEVERITY_LABEL,
  SOURCE_LABEL,
  TX_TYPE_LABEL,
  type AdminAlert,
  type AdminTx,
  type AdminTxType,
  type AuditLog,
  type Overview,
  type Period,
  type RevenueSource,
  type SystemReport,
  type Treasury,
} from '../../api/admin';
import { Pills } from './Pills';
import { ArrowDownUp, ArrowUpRight, ClipboardText, Database, HardDrives, Power, Pulse, RefreshCw, Siren, Vault, Wallet, Zap } from '../../design-system/icons';
import { cx } from '../../lib/cx';
import { useDebounced } from '../../lib/hooks';
import { formatAmount, formatNumber } from '../../lib/format';
import { useAuth } from '../../state/auth';
import s from './admin.module.css';
import { RAW_STATUS } from './Drawer';
import { useAdminLive } from './live';
import { formatBytes, formatDateTime, formatDay, Loading, Money, Panel, pct, Pill, useLoad } from './ui';

const PERIODS: Array<{ value: Period; label: string }> = [
  { value: 'today', label: 'Aujourd’hui' },
  { value: '7d', label: '7j' },
  { value: '30d', label: '30j' },
  { value: 'all', label: 'Tout' },
];
const SOURCES: RevenueSource[] = ['bridge', 'merchantQr', 'recharge', 'internal', 'withdrawal'];
const TYPES: AdminTxType[] = ['P2P', 'REQUEST', 'MERCHANT', 'RECHARGE', 'INTERNAL_TRANSFER', 'WITHDRAWAL'];
const BRIDGE_TYPES = new Set<AdminTxType>(['P2P', 'MERCHANT', 'REQUEST']);
const SERVICE_KEYS = ['tmoney', 'flooz', 'bridge', 'recharge', 'internal', 'withdrawal'] as const;

export function AdminOverview() {
  const { me } = useAuth();
  const live = useAdminLive();
  const [period, setPeriod] = useState<Period>('30d');
  const ov = useLoad(() => adminApi.overview(period), [period, live.version]);
  const tr = useLoad(() => adminApi.treasury(), [live.version]);
  const sys = useLoad(() => adminApi.system(), [live.version]);
  const name = me?.displayName?.split(/\s+/)[0] ?? (me?.username ? `@${me.username}` : 'Admin');

  const o = ov.data;
  const t = tr.data;
  return (
    <>
      <div className={s.head}>
        <div>
          <h1 className={s.title}>Bonjour, {name}</h1>
          <p className={s.subtitle}>Voici l’état de ViraChap. Heures en UTC (heure de Lomé).</p>
        </div>
        <div className={s.toolbar}>
          <Pills label="Période" size="sm" value={period} onChange={setPeriod} options={PERIODS} />
          <button
            type="button"
            className={s.roundBtn}
            aria-label="Actualiser"
            onClick={() => {
              live.bump();
              live.refresh();
            }}
          >
            <RefreshCw />
          </button>
        </div>
      </div>

      {!o || !t ? (
        <Loading error={ov.error ?? tr.error} onRetry={() => (ov.error ? ov.reload() : tr.reload())} />
      ) : (
        <>
          <div className={s.bentoRow1}>
            <TreasuryCard o={o} t={t} />
            <div className={s.kpiGrid}>
              <section className={cx(s.panel, s['tone-coffee'], s.miniKpi)}>
                <div className={s.miniKpiTop}>
                  <span className={s.kpiLabel}>Revenus nets</span>
                  <span className={s.miniIcon}>
                    <Zap />
                  </span>
                </div>
                <div>
                  <div className={s.miniValue}>{formatAmount(o.revenue.total.net)}</div>
                  <span className={s.kpiSub}>{formatNumber(o.activity.counts.COMPLETED)} transactions réussies</span>
                </div>
              </section>
              <ServicesCard />
              <section className={cx(s.panel, s.miniKpi)}>
                <div className={s.miniKpiTop}>
                  <span className={s.kpiLabel}>Volume transité</span>
                  <span className={s.miniIcon}>
                    <ArrowDownUp />
                  </span>
                </div>
                <div>
                  <div className={s.miniValue}>{formatAmount(o.activity.volume)}</div>
                  <span className={s.kpiSub}>
                    {formatNumber(o.users.total)} utilisateurs{o.period !== 'all' && ` · +${formatNumber(o.users.newInPeriod)}`}
                  </span>
                </div>
              </section>
              <Link to="/admin/tresorerie" className={cx(s.panel, s.miniKpi)}>
                <div className={s.miniKpiTop}>
                  <span className={s.kpiLabel}>En attente & partie double</span>
                  <span className={s.miniIcon}>
                    <ClipboardText />
                  </span>
                </div>
                <div>
                  <div className={s.miniValue}>
                    {formatNumber(t.pendingTransfers.count)} <span className={s.kpiSub}>en cours</span>
                  </div>
                  {t.ledger.balanced ? <Pill tone="success">0 écart</Pill> : <Pill tone="danger">Écart {formatAmount(t.ledger.gap)}</Pill>}
                </div>
              </Link>
            </div>
            <RevenueChart o={o} />
          </div>

          <div className={s.bentoRow2}>
            <div className={s.stack}>
              <BreakEven o={o} />
              <SystemCard report={sys.data} />
            </div>
            <RecentActivity />
          </div>

          <div className={s.grid2Wide}>
            <SourcesTable o={o} />
            <ActivityTable o={o} />
          </div>
        </>
      )}
    </>
  );
}

// ---------- Rangée 1 ----------

function TreasuryCard({ o, t }: { o: Overview; t: Treasury }) {
  // Tendance : seconde moitié de la période affichée contre la première.
  const half = Math.floor(o.series.length / 2);
  const a = o.series.slice(0, half).reduce((x, d) => x + d.revenueNet, 0);
  const b = o.series.slice(half).reduce((x, d) => x + d.revenueNet, 0);
  const trend = a > 0 ? Math.round(((b - a) / a) * 100) : null;
  return (
    <section className={cx(s.panel, s.treasury)}>
      <div className={s.treasuryTop}>
        <div>
          <span className={s.kpiLabel}>Bénéfice net disponible</span>
          <div className={s.bigMoney} style={{ marginTop: 8 }}>
            <span className={cx(t.available < 0 && s.neg)}>{formatNumber(t.available)}</span>
            <span className={s.currency}>XOF</span>
          </div>
        </div>
        {trend !== null && (
          <span className={cx(s.trend, trend >= 0 ? s.trendUp : s.trendDown)} title="Revenus nets : 2ᵉ moitié de la période contre la 1ʳᵉ">
            {trend >= 0 ? '↗ +' : '↘ '}
            {trend} %
          </span>
        )}
      </div>
      <div className={s.btnRow}>
        <Link to="/admin/tresorerie?retrait=1" className={cx(s.pillBtn, s.pillBtnDark)}>
          <Vault /> Retrait fondateur
        </Link>
        <Link to="/admin/transactions" className={s.pillBtn}>
          Transactions <ArrowUpRight />
        </Link>
      </div>
      <div className={s.miniCols}>
        <div className={s.miniCol}>
          <span>Soldes clients</span>
          <strong>{formatAmount(t.clientFunds)}</strong>
        </div>
        <div className={s.miniCol}>
          <span>Part totale ViraChap</span>
          <strong>{formatAmount(t.viraChapShare)}</strong>
        </div>
        <div className={s.miniCol}>
          <span>Bénéfice net du mois</span>
          <strong className={cx(o.pnl.netProfit < 0 && s.neg)}>{formatAmount(o.pnl.netProfit)}</strong>
        </div>
      </div>
    </section>
  );
}

function ServicesCard() {
  const { controls } = useAdminLive();
  const c = controls?.controls;
  const on = c ? SERVICE_KEYS.filter((k) => c[k].enabled).length : null;
  const maintenance = c?.maintenance.enabled;
  const providerDown = controls?.providers.some((p) => p.state === 'open');
  const nominal = !!c && on === SERVICE_KEYS.length && !maintenance && !providerDown;
  return (
    <Link to="/admin/controles" className={cx(s.panel, s.miniKpi)}>
      <div className={s.miniKpiTop}>
        <span className={s.kpiLabel}>Services & opérateurs</span>
        <span className={s.miniIcon}>
          <Power />
        </span>
      </div>
      <div>
        <div className={s.miniValue}>
          {on === null ? '—' : `${on}/${SERVICE_KEYS.length}`} <span className={s.kpiSub}>actifs</span>
        </div>
        {c && (maintenance ? <Pill tone="danger">Maintenance</Pill> : nominal ? <Pill tone="success">Nominal</Pill> : <Pill tone="warning">Dégradé</Pill>)}
      </div>
    </Link>
  );
}

function RevenueChart({ o }: { o: Overview }) {
  const [mode, setMode] = useState<'revenue' | 'volume'>('revenue');
  const data = o.split.map((d) =>
    mode === 'revenue' ? { date: d.date, a: d.revenueBridge, b: d.revenueWallet } : { date: d.date, a: d.volumeBridge, b: d.volumeWallet },
  );
  const totalA = data.reduce((x, d) => x + d.a, 0);
  const totalB = data.reduce((x, d) => x + d.b, 0);
  return (
    <Panel
      title="Revenus & volumes"
      hint={`${o.split.length} derniers jours`}
      action={
        <Pills
          label="Mesure"
          size="sm"
          value={mode}
          onChange={setMode}
          options={[
            { value: 'revenue', label: 'Revenus' },
            { value: 'volume', label: 'Volumes' },
          ]}
        />
      }
    >
      <StackedBars data={data} label={mode === 'revenue' ? 'Revenus nets par jour' : 'Volume par jour'} />
      <div className={s.chartLegend}>
        <span>
          <span className={s.dot} style={{ background: 'var(--a-bridge)' }} />
          Pont Direct · {formatAmount(totalA)}
        </span>
        <span>
          <span className={cx(s.dot, s.dotHatch)} />
          Portefeuille Interne · {formatAmount(totalB)}
        </span>
      </div>
    </Panel>
  );
}

/** Barres empilées : Pont Direct plein, Portefeuille hachuré. Pertes sous l'axe, en rouge. */
function StackedBars({ data, label }: { data: Array<{ date: string; a: number; b: number }>; label: string }) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, '');
  const W = 420;
  const H = 210;
  const pad = { top: 10, bottom: 22, left: 2, right: 2 };
  const pos = (d: { a: number; b: number }) => Math.max(0, d.a) + Math.max(0, d.b);
  const neg = (d: { a: number; b: number }) => Math.min(0, d.a) + Math.min(0, d.b);
  const max = Math.max(1, ...data.map(pos));
  const min = Math.min(0, ...data.map(neg));
  const span = max - min || 1;
  const innerH = H - pad.top - pad.bottom;
  const y = (v: number) => pad.top + ((max - v) / span) * innerH;
  const step = (W - pad.left - pad.right) / Math.max(1, data.length);
  const bw = Math.max(3, step * 0.64);
  const every = data.length > 14 ? 6 : 1;
  const r = Math.min(6, bw / 2);
  return (
    <svg className={s.chart} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label}>
      <defs>
        <pattern id={`h${id}`} patternUnits="userSpaceOnUse" width="6" height="6" patternTransform="rotate(45)">
          <rect width="6" height="6" fill="var(--a-wallet)" opacity="0.22" />
          <rect width="2.4" height="6" fill="var(--a-wallet)" />
        </pattern>
      </defs>
      {data.map((d, i) => {
        const x = pad.left + i * step + (step - bw) / 2;
        const a = Math.max(0, d.a);
        const b = Math.max(0, d.b);
        const lossH = Math.abs(y(neg(d)) - y(0));
        return (
          <g key={d.date}>
            <title>{`${formatDay(d.date)} — Pont Direct : ${formatAmount(d.a)} · Portefeuille : ${formatAmount(d.b)}`}</title>
            <rect x={x} y={pad.top} width={bw} height={innerH} rx={r} fill="var(--a-card-2)" />
            {a > 0 && <rect x={x} y={y(a)} width={bw} height={Math.max(1.5, y(0) - y(a))} rx={r} fill="var(--a-bridge)" />}
            {b > 0 && <rect x={x} y={y(a + b)} width={bw} height={Math.max(1.5, y(a) - y(a + b))} rx={r} fill={`url(#h${id})`} />}
            {lossH > 0 && <rect x={x} y={y(0)} width={bw} height={Math.max(1.5, lossH)} rx={r} fill="var(--c-danger)" opacity="0.8" />}
            {(i % every === 0 || i === data.length - 1) && (
              <text x={x + bw / 2} y={H - 6} textAnchor="middle" fontSize="11" fill="var(--a-text-2)">
                {d.date.slice(8, 10)}/{d.date.slice(5, 7)}
              </text>
            )}
          </g>
        );
      })}
      {min < 0 && <line x1={pad.left} x2={W - pad.right} y1={y(0)} y2={y(0)} stroke="var(--a-text-2)" strokeDasharray="3 3" />}
    </svg>
  );
}

// ---------- Rangée 2 ----------

function BreakEven({ o }: { o: Overview }) {
  const p = o.pnl;
  const cover = p.coveragePct ?? (p.revenueNet > 0 ? 100 : 0);
  const w = Math.max(0, Math.min(100, cover));
  const good = p.netProfit >= 0 && p.revenueNet > 0;
  return (
    <Panel title="Seuil de rentabilité" hint={`Charges de ${monthLabel(p.month)} couvertes par les revenus nets`} action={<span className={cx(s.bePct, good && s.good)}>{pct(w)}</span>}>
      <div className={s.hatchTrack} role="progressbar" aria-valuenow={Math.round(w)} aria-valuemin={0} aria-valuemax={100} aria-label="Couverture des charges">
        <div className={cx(s.hatchFill, good && s.good)} style={{ width: `${w}%` }} />
      </div>
      <div className={s.hatchLegend}>
        <span>
          Revenus nets <strong className={cx(s.num, p.revenueNet < 0 && s.neg)}>{formatAmount(p.revenueNet)}</strong>
        </span>
        <span>
          Charges <strong className={s.num}>{formatAmount(p.monthlyCost)}</strong>
        </span>
      </div>
      <p className={s.note}>
        {p.monthlyCost === 0
          ? 'Aucune charge enregistrée ce mois-ci : ajoutez vos abonnements dans « Coûts & Abonnements ».'
          : good
            ? `Charges couvertes. Bénéfice du mois : ${formatAmount(p.netProfit)}.`
            : `Il manque ${formatAmount(p.missing)} pour couvrir les charges du mois.`}
      </p>
    </Panel>
  );
}

function SystemCard({ report }: { report: SystemReport | null }) {
  const { controls, health } = useAdminLive();
  const mf = controls?.providers ?? [];
  const mfDown = mf.some((p) => p.state === 'open');
  const row = (icon: ReactNode, label: string, ok: boolean | null, value: ReactNode) => (
    <div className={s.sysRow}>
      <span className={s.sysName}>
        <span className={cx(s.liveDot, ok === false && s.down, ok === null && s.warn)} aria-hidden />
        {icon}
        {label}
      </span>
      <span className={cx(s.muted, s.num)}>{value}</span>
    </div>
  );
  return (
    <Panel
      title="Système"
      action={
        <Link to="/admin/systeme" className={cx(s.pillBtn, s.pillBtnSm)}>
          Gérer <ArrowUpRight />
        </Link>
      }
    >
      {row(<Database aria-hidden />, report?.database.kind === 'pglite' ? 'PGlite (dev)' : 'PostgreSQL', report ? true : null, report ? formatBytes(report.database.sizeBytes) : '…')}
      {row(<HardDrives aria-hidden />, 'API', health === 'down' ? false : report ? true : null, report ? `RAM ${formatBytes(report.server.memory.rss)}` : '…')}
      {row(<Pulse aria-hidden />, 'MoneyFusion', mf.length ? !mfDown : null, mf.length ? (mfDown ? 'Disjoncteur ouvert' : mf.map((p) => p.name).join(', ')) : '…')}
      {report && report.payments.stuck > 0 && (
        <p className={s.note}>
          {report.payments.stuck} paiement(s) bloqué(s) depuis plus de {report.payments.stuckAfterMinutes} min.
        </p>
      )}
    </Panel>
  );
}

type Filter = 'all' | 'bridge' | 'wallet' | 'alerts' | 'audit';
interface Row {
  key: string;
  at: string;
  icon: ReactNode;
  title: string;
  sub: string;
  amount: ReactNode;
  status: ReactNode;
  kind: Exclude<Filter, 'all'>;
  open?: () => void;
}

function RecentActivity() {
  const live = useAdminLive();
  const { openDrawer } = live;
  const [filter, setFilter] = useState<Filter>('all');
  const [q, setQ] = useState('');
  const query = useDebounced(q.trim(), 350);
  const txs = useLoad(() => adminApi.transactions({ period: 'all', q: query }, 1, 15), [query, live.version]);
  const alerts = useLoad(() => adminApi.alerts({ status: 'all', limit: 10 }), [live.version]);
  const audit = useLoad(() => adminApi.audit(1, 10), [live.version]);

  const rows = useMemo(() => {
    const needle = query.toLowerCase();
    const match = (...xs: Array<string | null | undefined>) => !needle || xs.some((x) => x?.toLowerCase().includes(needle));
    const out: Row[] = [];
    for (const t of txs.data?.transactions ?? []) out.push(txRow(t, () => openDrawer({ kind: 'tx', id: t.id })));
    for (const a of alerts.data?.items ?? []) if (match(a.title, a.message, a.type)) out.push(alertRow(a, () => openDrawer({ kind: 'alert', alert: a })));
    for (const l of audit.data?.logs ?? []) if (match(AUDIT_LABEL[l.action], l.action, l.adminPhone)) out.push(auditRow(l));
    return out
      .filter((r) => filter === 'all' || r.kind === filter)
      .sort((a, b) => b.at.localeCompare(a.at))
      .slice(0, 14);
  }, [txs.data, alerts.data, audit.data, filter, query, openDrawer]);

  return (
    <Panel title="Activités récentes" hint="Cliquez une ligne pour ouvrir le détail">
      <div className={s.toolbar} style={{ marginBottom: 12 }}>
        <input className={s.search} type="search" placeholder="Référence, téléphone, alerte…" aria-label="Rechercher dans l’activité" value={q} onChange={(e) => setQ(e.target.value)} />
        <Pills
          label="Filtrer"
          size="sm"
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'all', label: 'Tout' },
            { value: 'bridge', label: 'Pont' },
            { value: 'wallet', label: 'Wallet' },
            { value: 'alerts', label: 'Alertes' },
            { value: 'audit', label: 'Audit' },
          ]}
        />
      </div>
      {!txs.data ? (
        <Loading error={txs.error} onRetry={txs.reload} />
      ) : rows.length === 0 ? (
        <p className={s.empty}>Rien à afficher.</p>
      ) : (
        <div className={s.tableWrap}>
          <table className={s.table}>
            <thead>
              <tr>
                <th>Activité</th>
                <th>Date (UTC)</th>
                <th>Statut</th>
                <th className={s.right}>Montant</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr
                  key={r.key}
                  className={cx(r.open && s.clickRow)}
                  tabIndex={r.open ? 0 : undefined}
                  onClick={r.open}
                  onKeyDown={(e) => {
                    if (r.open && (e.key === 'Enter' || e.key === ' ')) {
                      e.preventDefault();
                      r.open();
                    }
                  }}
                >
                  <td>
                    <div className={s.cellMain}>
                      <span className={s.typeIcon}>{r.icon}</span>
                      <div>
                        {r.title}
                        <small>{r.sub}</small>
                      </div>
                    </div>
                  </td>
                  <td className={cx(s.num, s.muted)}>{formatDateTime(r.at)}</td>
                  <td>{r.status}</td>
                  <td className={s.right}>{r.amount}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

function txRow(t: AdminTx, open: () => void): Row {
  const bridge = BRIDGE_TYPES.has(t.type);
  const st = RAW_STATUS[t.rawStatus] ?? { label: t.rawStatus };
  return {
    key: `t-${t.id}`,
    at: t.createdAt,
    icon: bridge ? <ArrowDownUp /> : <Wallet />,
    title: TX_TYPE_LABEL[t.type],
    sub: [t.reference.length > 20 ? `${t.reference.slice(0, 8)}…` : t.reference, t.payer].filter(Boolean).join(' · '),
    amount: <Money value={t.amount} />,
    status: (
      <span className={s.toolbar} style={{ gap: 4 }}>
        <Pill tone={st.tone}>{st.label}</Pill>
        {t.needsReview && <Pill tone="danger">À vérifier</Pill>}
      </span>
    ),
    kind: bridge ? 'bridge' : 'wallet',
    open,
  };
}

function alertRow(a: AdminAlert, open: () => void): Row {
  return {
    key: `a-${a.id}`,
    at: a.createdAt,
    icon: <Siren />,
    title: a.title,
    sub: a.message,
    amount: <span className={s.muted}>—</span>,
    status: a.isResolved ? <Pill tone="success">Résolue</Pill> : <Pill tone={a.severity === 'CRITICAL' ? 'danger' : a.severity === 'WARNING' ? 'warning' : undefined}>{SEVERITY_LABEL[a.severity]}</Pill>,
    kind: 'alerts',
    open,
  };
}

function auditRow(l: AuditLog): Row {
  return {
    key: `l-${l.id}`,
    at: l.createdAt,
    icon: <ClipboardText />,
    title: AUDIT_LABEL[l.action] ?? l.action,
    sub: l.adminPhone ?? 'Administrateur',
    amount: <span className={s.muted}>—</span>,
    status: <Pill>Audit</Pill>,
    kind: 'audit',
  };
}

// ---------- Détails ----------

function SourcesTable({ o }: { o: Overview }) {
  return (
    <Panel title="Revenus par source" hint="Frais clients − coûts MoneyFusion − pertes de remboursement">
      <div className={s.tableWrap}>
        <table className={s.table}>
          <thead>
            <tr>
              <th>Source</th>
              <th className={s.right}>Frais clients</th>
              <th className={s.right}>MoneyFusion</th>
              <th className={s.right}>Pertes remb.</th>
              <th className={s.right}>Net</th>
            </tr>
          </thead>
          <tbody>
            {SOURCES.map((k) => {
              const l = o.revenue.bySource[k];
              return (
                <tr key={k}>
                  <td>{SOURCE_LABEL[k]}</td>
                  <td className={s.right}>
                    <Money value={l.gross} />
                  </td>
                  <td className={cx(s.right, s.muted)}>
                    <Money value={-l.providerCosts} />
                  </td>
                  <td className={cx(s.right, s.muted)}>
                    <Money value={-l.refundLosses} />
                  </td>
                  <td className={s.right}>
                    <strong>
                      <Money value={l.net} colored />
                    </strong>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {o.revenue.providerFeesEstimated && <p className={s.note}>Une partie des frais MoneyFusion est estimée (3,1 % encaissement, 2,5 % versement).</p>}
    </Panel>
  );
}

function ActivityTable({ o }: { o: Overview }) {
  return (
    <Panel title="Activité par type" hint={`Taux de succès : ${pct(o.activity.successRate)} (hors opérations en cours)`}>
      <div className={s.tableWrap}>
        <table className={s.table}>
          <thead>
            <tr>
              <th>Type</th>
              <th className={s.right}>Réussies</th>
              <th className={s.right}>En cours</th>
              <th className={s.right}>Échouées</th>
              <th className={s.right}>Volume</th>
            </tr>
          </thead>
          <tbody>
            {TYPES.map((t) => {
              const c = o.activity.byType[t];
              return (
                <tr key={t}>
                  <td>{TX_TYPE_LABEL[t]}</td>
                  <td className={cx(s.right, s.num)}>{formatNumber(c.COMPLETED)}</td>
                  <td className={cx(s.right, s.num)}>{formatNumber(c.PENDING)}</td>
                  <td className={cx(s.right, s.num, c.FAILED > 0 && s.neg)}>{formatNumber(c.FAILED)}</td>
                  <td className={s.right}>
                    <Money value={c.volume} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}

const monthFmt = new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' });
export const monthLabel = (ym: string) => monthFmt.format(new Date(`${ym}-01T00:00:00Z`));
