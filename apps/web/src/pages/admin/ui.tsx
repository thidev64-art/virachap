/** Briques communes du tableau de bord admin. */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { errorMessage } from '../../api';
import type { AdminTxStatus } from '../../api/admin';
import { Spinner } from '../../design-system';
import { cx } from '../../lib/cx';
import { formatAmount, formatNumber } from '../../lib/format';
import s from './admin.module.css';

/**
 * Dernières réponses connues, par requête : en revenant sur un onglet (ou une période), on réaffiche
 * aussitôt ces données pendant le rafraîchissement — ni écran blanc, ni saut de hauteur.
 */
const lastData = new Map<string, unknown>();
const CACHE_MAX = 80;
function remember(key: string, value: unknown) {
  lastData.delete(key);
  lastData.set(key, value);
  if (lastData.size > CACHE_MAX) lastData.delete(lastData.keys().next().value!);
}

/** Charge des données ; `reload` relance sans effacer l'affichage. */
export function useLoad<T>(load: () => Promise<T>, deps: unknown[]) {
  // Clé = requête (source de la fonction) + ses paramètres.
  const key = load.toString() + JSON.stringify(deps);
  const [data, setData] = useState<T | null>(() => (lastData.get(key) as T | undefined) ?? null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const seq = useRef(0);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const run = useCallback(load, deps);
  const reload = useCallback(async () => {
    const id = ++seq.current;
    setLoading(true);
    const cached = lastData.get(key) as T | undefined;
    if (cached !== undefined) setData(cached);
    try {
      const d = await run();
      if (id === seq.current) {
        remember(key, d);
        setData(d);
        setError(null);
      }
    } catch (e) {
      if (id === seq.current) setError(errorMessage(e));
    } finally {
      if (id === seq.current) setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [run]);
  useEffect(() => {
    void reload();
  }, [reload]);
  return { data, error, loading, reload };
}

export function Header({ title, subtitle, children }: { title: string; subtitle?: ReactNode; children?: ReactNode }) {
  return (
    <div className={s.head}>
      <div>
        <h1 className={s.title}>{title}</h1>
        {subtitle && <p className={s.subtitle}>{subtitle}</p>}
      </div>
      {children && <div className={s.toolbar}>{children}</div>}
    </div>
  );
}

export function Panel({ title, hint, action, tone, className, children }: { title?: ReactNode; hint?: ReactNode; action?: ReactNode; tone?: 'ink' | 'lime' | 'coffee'; className?: string; children: ReactNode }) {
  return (
    <section className={cx(s.panel, tone && s[`tone-${tone}`], className)}>
      {(title || action) && (
        <div className={s.panelHead}>
          <div>
            {title && <h2 className={s.panelTitle}>{title}</h2>}
            {hint && <p className={s.panelHint}>{hint}</p>}
          </div>
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

export function Kpi({ label, value, sub, big, signed }: { label: ReactNode; value: number | string; sub?: ReactNode; big?: boolean; signed?: boolean }) {
  return (
    <div className={cx(s.kpi, big && s.big)}>
      <span className={s.kpiLabel}>{label}</span>
      <span className={cx(s.kpiValue, signed && typeof value === 'number' && value < 0 && s.neg)}>{typeof value === 'number' ? formatAmount(value) : value}</span>
      {sub && <span className={s.kpiSub}>{sub}</span>}
    </div>
  );
}

export function Money({ value, signed, colored }: { value: number; signed?: boolean; colored?: boolean }) {
  return <span className={cx(s.num, colored && (value > 0 ? s.pos : value < 0 ? s.neg : undefined))}>{formatAmount(value, { signed })}</span>;
}

export function Pill({ tone, icon, children }: { tone?: 'success' | 'danger' | 'warning' | 'ink'; icon?: ReactNode; children: ReactNode }) {
  return (
    <span className={cx(s.pill, tone && s[`pill-${tone}`])}>
      {icon}
      {children}
    </span>
  );
}

export const STATUS_TONE: Record<AdminTxStatus, 'success' | 'warning' | 'danger'> = { COMPLETED: 'success', PENDING: 'warning', FAILED: 'danger' };

export function Progress({ pct, warn, label }: { pct: number; warn?: boolean; label: string }) {
  const w = Math.max(0, Math.min(100, pct));
  return (
    <div className={s.progress} role="progressbar" aria-valuenow={Math.round(w)} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
      <div className={cx(s.progressBar, warn && s.progressBarWarn)} style={{ width: `${w}%` }} />
    </div>
  );
}

export function Loading({ error, onRetry }: { error?: string | null; onRetry?: () => void }) {
  if (error)
    return (
      <div className={s.errorBox} role="alert">
        {error}{' '}
        {onRetry && (
          <button type="button" className={s.iconBtn} style={{ width: 'auto', padding: '0 8px', color: 'inherit', textDecoration: 'underline' }} onClick={onRetry}>
            Réessayer
          </button>
        )}
      </div>
    );
  return (
    <div className={s.empty} role="status" style={{ minHeight: 120, display: 'grid', placeItems: 'center' }}>
      <Spinner size={22} />
    </div>
  );
}

export function Pager({ page, total, limit, onPage }: { page: number; total: number; limit: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / limit));
  return (
    <div className={s.pager}>
      <span>
        {formatNumber(total)} résultat{total > 1 ? 's' : ''} · page {page} / {pages}
      </span>
      <div>
        <button type="button" className={s.pageBtn} disabled={page <= 1} onClick={() => onPage(page - 1)}>
          Précédent
        </button>
        <button type="button" className={s.pageBtn} disabled={page >= pages} onClick={() => onPage(page + 1)}>
          Suivant
        </button>
      </div>
    </div>
  );
}

/**
 * Barres verticales par jour (SVG, sans bibliothèque). Valeurs négatives sous l'axe.
 * Les barres s'adaptent à la largeur : viewBox fixe, largeur 100 %.
 */
export function BarChart({ data, color = 'var(--c-text)', label, format = (v: number) => formatAmount(v) }: { data: Array<{ date: string; value: number }>; color?: string; label: string; format?: (v: number) => string }) {
  const W = 640;
  const H = 180;
  const pad = { top: 12, bottom: 22, left: 4, right: 4 };
  const max = Math.max(0, ...data.map((d) => d.value));
  const min = Math.min(0, ...data.map((d) => d.value));
  const span = max - min || 1;
  const innerH = H - pad.top - pad.bottom;
  const y = (v: number) => pad.top + ((max - v) / span) * innerH;
  const step = (W - pad.left - pad.right) / Math.max(1, data.length);
  const bw = Math.max(2, step * 0.62);
  const every = data.length > 14 ? 5 : 1;
  return (
    <svg className={s.chart} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label}>
      <line x1={pad.left} x2={W - pad.right} y1={y(0)} y2={y(0)} stroke="var(--c-separator)" />
      {data.map((d, i) => {
        const x = pad.left + i * step + (step - bw) / 2;
        const top = y(Math.max(0, d.value));
        const h = Math.max(d.value === 0 ? 0 : 1.5, Math.abs(y(d.value) - y(0)));
        return (
          <g key={d.date}>
            <rect x={x} y={top} width={bw} height={h} rx={Math.min(3, bw / 2)} fill={d.value < 0 ? 'var(--c-danger)' : color}>
              <title>{`${formatDay(d.date)} : ${format(d.value)}`}</title>
            </rect>
            {(i % every === 0 || i === data.length - 1) && (
              <text x={x + bw / 2} y={H - 6} textAnchor="middle" fontSize="11" fill="var(--c-text-2)">
                {d.date.slice(8, 10)}/{d.date.slice(5, 7)}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}

// ---- Formats ----

const dateFmt = new Intl.DateTimeFormat('fr-FR', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
const dateTimeFmt = new Intl.DateTimeFormat('fr-FR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' });
const dayFmt = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });

export const formatDate = (iso: string) => dateFmt.format(new Date(iso));
export const formatDateTime = (iso: string) => dateTimeFmt.format(new Date(iso));
export const formatDay = (ymd: string) => dayFmt.format(new Date(`${ymd}T00:00:00Z`));

export function formatBytes(n: number | null): string {
  if (n === null) return '—';
  const u = ['o', 'Ko', 'Mo', 'Go', 'To'];
  let v = n;
  let i = 0;
  while (v >= 1024 && i < u.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toLocaleString('fr-FR', { maximumFractionDigits: v < 10 && i > 0 ? 1 : 0 })} ${u[i]}`;
}

export function formatDuration(sec: number): string {
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (d) return `${d} j ${h} h`;
  if (h) return `${h} h ${m} min`;
  return `${m} min ${sec % 60} s`;
}

export const pct = (v: number | null) => (v === null ? '—' : `${v.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} %`);
