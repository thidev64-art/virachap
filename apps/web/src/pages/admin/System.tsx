import { useEffect, useState } from 'react';
import { adminApi, AUDIT_LABEL, type FeeSummary, type SmsReport } from '../../api/admin';
import { Button } from '../../design-system';
import { CircleAlert, CircleCheck, RefreshCw } from '../../design-system/icons';
import { cx } from '../../lib/cx';
import { formatAmount, formatNumber, formatPhone } from '../../lib/format';
import s from './admin.module.css';
import { formatBytes, formatDateTime, formatDuration, Header, Loading, Panel, pct, Pill, useLoad } from './ui';

const TABLE_LABEL: Record<string, string> = {
  users: 'Utilisateurs',
  transfers: 'Transferts',
  balances: 'Soldes',
  balance_transactions: 'Opérations portefeuille',
  ledger_entries: 'Écritures du grand livre',
  provider_operations: 'Opérations MoneyFusion',
  notification_outbox: 'Notifications',
};
const STATUS_LABEL: Record<string, string> = {
  PENDING_COLLECTION: 'Attente du paiement client',
  COLLECTED: 'Encaissé, versement à lancer',
  PAYOUT_PENDING: 'Versement en cours',
  REFUNDING: 'Remboursement en cours',
};

const fee = (f: FeeSummary) =>
  [f.percent ? `${f.percent.toLocaleString('fr-FR')} %` : null, f.fixed ? `+ ${formatAmount(f.fixed)}` : null, f.min ? `min. ${formatAmount(f.min)}` : null, f.max !== null ? `max. ${formatAmount(f.max)}` : null]
    .filter(Boolean)
    .join(' ') || 'Gratuit';

export function AdminSystem() {
  const { data: r, error, reload, loading } = useLoad(() => adminApi.system(), []);
  const sms = useLoad(() => adminApi.sms(), []);
  const reloadSms = sms.reload;
  // Rafraîchi toutes les 30 s (mémoire, uptime, paiements bloqués, SMS).
  useEffect(() => {
    const id = window.setInterval(() => {
      void reload();
      void reloadSms();
    }, 30_000);
    return () => window.clearInterval(id);
  }, [reload, reloadSms]);

  return (
    <>
      <Header title="Système & ressources" subtitle="Consommation réelle de la base et du serveur, santé des paiements, configuration active.">
        <Button size="sm" variant="secondary" icon={<RefreshCw />} loading={loading} onClick={() => {
            void reload();
            void sms.reload();
          }}>
          Actualiser
        </Button>
      </Header>
      {!r ? (
        <Loading error={error} onRetry={reload} />
      ) : (
        <>
          <Panel
            title="Santé des paiements"
            action={
              r.payments.stuck + r.payments.needsReview === 0 ? (
                <Pill tone="success" icon={<CircleCheck />}>
                  Rien de bloqué
                </Pill>
              ) : (
                <Pill tone="danger" icon={<CircleAlert />}>
                  À surveiller
                </Pill>
              )
            }
          >
            <div className={s.grid4}>
              <Metric label={`Bloqués depuis + de ${r.payments.stuckAfterMinutes} min`} value={formatNumber(r.payments.stuck)} bad={r.payments.stuck > 0} />
              <Metric label="Échecs sur 24 h" value={formatNumber(r.payments.failedLast24h)} bad={r.payments.failedLast24h > 0} />
              <Metric label="À vérifier à la main" value={formatNumber(r.payments.needsReview)} bad={r.payments.needsReview > 0} />
              <Metric label="Notifications en attente" value={formatNumber(r.payments.notificationsQueued)} />
            </div>
            {r.payments.stuck > 0 && (
              <dl className={s.kv} style={{ marginTop: 14 }}>
                {Object.entries(r.payments.stuckByStatus).map(([k, v]) => (
                  <div key={k}>
                    <dt>{STATUS_LABEL[k] ?? k}</dt>
                    <dd>{formatNumber(v)}</dd>
                  </div>
                ))}
              </dl>
            )}
          </Panel>

          <SmsPanel data={sms.data} error={sms.error} onRetry={sms.reload} />

          <div className={s.grid2}>
            <Panel title="Base de données" hint={r.database.kind === 'pglite' ? 'PGlite (développement)' : 'PostgreSQL'}>
              <div className={s.kpi} style={{ marginBottom: 14 }}>
                <span className={s.kpiLabel}>Taille</span>
                <span className={s.kpiValue}>{formatBytes(r.database.sizeBytes)}</span>
              </div>
              <dl className={s.kv}>
                {Object.entries(r.database.rows).map(([k, v]) => (
                  <div key={k}>
                    <dt>{TABLE_LABEL[k] ?? k}</dt>
                    <dd className={s.num}>{formatNumber(v)} lignes</dd>
                  </div>
                ))}
              </dl>
            </Panel>

            <Panel title="Serveur API" hint={`Node ${r.server.nodeVersion} · ${r.server.platform}`}>
              <dl className={s.kv}>
                <div>
                  <dt>Environnement</dt>
                  <dd>{r.server.environment === 'production' ? <Pill tone="success">production</Pill> : <Pill tone="warning">{r.server.environment}</Pill>}</dd>
                </div>
                <div>
                  <dt>En marche depuis</dt>
                  <dd>{formatDuration(r.server.uptimeSeconds)}</dd>
                </div>
                <div>
                  <dt>Mémoire utilisée (RSS)</dt>
                  <dd>{formatBytes(r.server.memory.rss)}</dd>
                </div>
                <div>
                  <dt>Tas JavaScript</dt>
                  <dd>
                    {formatBytes(r.server.memory.heapUsed)} / {formatBytes(r.server.memory.heapTotal)}
                  </dd>
                </div>
                <div>
                  <dt>Agrégateurs</dt>
                  <dd>{r.config.providers.join(', ')}</dd>
                </div>
              </dl>
            </Panel>
          </div>

          <Panel title="Configuration active" hint="Lecture seule : se modifie dans le code et le fichier .env du serveur.">
            <div className={s.grid2}>
              <dl className={s.kv}>
                <div>
                  <dt>Portefeuille ViraChap (ENABLE_INTERNAL_BALANCE)</dt>
                  <dd>{r.config.internalBalance ? <Pill tone="success">Activé</Pill> : <Pill>Désactivé</Pill>}</dd>
                </div>
                <div>
                  <dt>Frais Pont Direct</dt>
                  <dd>{fee(r.config.fees.bridge)}</dd>
                </div>
                <div>
                  <dt>Frais recharge</dt>
                  <dd>{fee(r.config.fees.recharge)}</dd>
                </div>
                <div>
                  <dt>Frais envoi interne</dt>
                  <dd>{fee(r.config.fees.internal)}</dd>
                </div>
                <div>
                  <dt>Frais retrait</dt>
                  <dd>{fee(r.config.fees.withdrawal)}</dd>
                </div>
              </dl>
              <dl className={s.kv}>
                <div>
                  <dt>Coût MoneyFusion estimé (encaissement)</dt>
                  <dd>{r.config.providerCosts.collectPercent.toLocaleString('fr-FR')} %</dd>
                </div>
                <div>
                  <dt>Coût MoneyFusion estimé (versement)</dt>
                  <dd>{r.config.providerCosts.payoutPercent.toLocaleString('fr-FR')} %</dd>
                </div>
                <div>
                  <dt>Montant minimum</dt>
                  <dd>{formatAmount(r.config.limits.minAmount)}</dd>
                </div>
                <div>
                  <dt>Maximum par opération</dt>
                  <dd>{formatAmount(r.config.limits.maxPerTransaction)}</dd>
                </div>
                <div>
                  <dt>Plafond journalier</dt>
                  <dd>{formatAmount(r.config.limits.maxPerDay)}</dd>
                </div>
              </dl>
            </div>
          </Panel>
        </>
      )}
    </>
  );
}

const SMS_PROVIDER_LABEL: Record<string, string> = { smspro: 'SMSPro Africa', mock: 'Mode test (aucun SMS envoyé)' };
const SMS_STATUS: Record<SmsReport['recent'][number]['status'], { label: string; tone: 'success' | 'danger' | 'warning' }> = {
  SENT: { label: 'Envoyé', tone: 'success' },
  FAILED: { label: 'Échec', tone: 'danger' },
  PENDING: { label: 'En cours', tone: 'warning' },
};

/** Codes de connexion envoyés par SMS : volumes, coût du mois, taux de succès, derniers envois. */
function SmsPanel({ data, error, onRetry }: { data: SmsReport | null | undefined; error?: string | null; onRetry: () => void }) {
  if (!data) {
    return (
      <Panel title="SMS de connexion">
        <Loading error={error} onRetry={onRetry} />
      </Panel>
    );
  }
  const down = data.failureStreak >= data.alertThreshold;
  const name = SMS_PROVIDER_LABEL[data.provider] ?? data.provider;
  return (
    <Panel
      title="SMS de connexion"
      hint={`${name} · ${formatAmount(data.costPerSms)} par SMS · jours et mois en UTC`}
      action={
        down ? (
          <Pill tone="danger" icon={<CircleAlert />}>
            {formatNumber(data.failureStreak)} échecs d’affilée
          </Pill>
        ) : data.live ? (
          <Pill tone="success" icon={<CircleCheck />}>
            Envoi réel
          </Pill>
        ) : (
          <Pill tone="warning">Mode test</Pill>
        )
      }
    >
      <div className={s.grid4}>
        <Metric label="Envoyés aujourd’hui" value={formatNumber(data.today.sent)} sub={data.today.failed ? `${formatNumber(data.today.failed)} échec${data.today.failed > 1 ? 's' : ''}` : undefined} />
        <Metric label="Envoyés ce mois-ci" value={formatNumber(data.month.sent)} sub={data.month.failed ? `${formatNumber(data.month.failed)} échec${data.month.failed > 1 ? 's' : ''}` : undefined} />
        <Metric label="Coût SMS du mois" value={formatAmount(data.month.cost)} />
        <Metric label="Taux de succès (mois)" value={pct(data.month.successRate)} bad={data.month.successRate !== null && data.month.successRate < 90} />
      </div>
      {data.recent.length === 0 ? (
        <p className={s.empty}>Aucun SMS envoyé pour l’instant.</p>
      ) : (
        <div className={s.tableWrap} style={{ marginTop: 14 }}>
          <table className={s.table}>
            <thead>
              <tr>
                <th>Date (UTC)</th>
                <th>Numéro</th>
                <th>Statut</th>
                <th>Coût</th>
                <th>Référence / erreur</th>
              </tr>
            </thead>
            <tbody>
              {data.recent.slice(0, 8).map((m) => (
                <tr key={m.id}>
                  <td className={cx(s.num, s.nowrap)}>{formatDateTime(m.createdAt)}</td>
                  <td className={cx(s.num, s.nowrap)}>{m.phone}</td>
                  <td>
                    <Pill tone={SMS_STATUS[m.status].tone}>{SMS_STATUS[m.status].label}</Pill>
                  </td>
                  <td className={cx(s.num, s.nowrap)}>{formatAmount(m.costFcfa)}</td>
                  <td className={s.num}>{m.errorCode ?? m.providerMessageId ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

function Metric({ label, value, bad, sub }: { label: string; value: string; bad?: boolean; sub?: string }) {
  return (
    <div className={s.kpi}>
      <span className={s.kpiLabel}>{label}</span>
      <span className={cx(s.kpiValue, bad && s.neg)}>{value}</span>
      {sub && <span className={s.kpiSub}>{sub}</span>}
    </div>
  );
}

export function AdminAudit() {
  const [page, setPage] = useState(1);
  const { data, error, reload } = useLoad(() => adminApi.audit(page, 30), [page]);
  return (
    <>
      <Header title="Journal d’audit" subtitle="Toutes les actions sensibles des administrateurs. Il ne peut pas être modifié depuis l’application." />
      <Panel>
        {!data ? (
          <Loading error={error} onRetry={reload} />
        ) : data.logs.length === 0 && page === 1 ? (
          <p className={s.empty}>Aucune action enregistrée.</p>
        ) : (
          <>
            <div className={s.tableWrap}>
              <table className={s.table}>
                <thead>
                  <tr>
                    <th>Date (UTC)</th>
                    <th>Action</th>
                    <th>Administrateur</th>
                    <th>Détails</th>
                  </tr>
                </thead>
                <tbody>
                  {data.logs.map((l) => (
                    <tr key={l.id}>
                      <td className={s.num}>{formatDateTime(l.createdAt)}</td>
                      <td>
                        <strong>{AUDIT_LABEL[l.action] ?? l.action}</strong>
                      </td>
                      <td className={s.num}>{l.adminPhone ? formatPhone(l.adminPhone) : l.adminUserId.slice(0, 8)}</td>
                      <td>{describe(l.action, l.details)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className={s.pager}>
              <span>Page {page}</span>
              <div>
                <button type="button" className={s.pageBtn} disabled={page <= 1} onClick={() => setPage(page - 1)}>
                  Précédent
                </button>
                <button type="button" className={s.pageBtn} disabled={data.logs.length < data.limit} onClick={() => setPage(page + 1)}>
                  Suivant
                </button>
              </div>
            </div>
          </>
        )}
      </Panel>
    </>
  );
}

/** Résumé lisible des détails JSON d'une action. */
function describe(action: string, d: Record<string, unknown> | null): string {
  if (!d) return '';
  const n = (v: unknown) => (typeof v === 'number' ? formatAmount(v) : '');
  const str = (v: unknown) => (typeof v === 'string' && v ? v : '');
  const obj = (v: unknown) => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});
  switch (action) {
    case 'FOUNDER_WITHDRAWAL_CREATE':
      return [n(d.amount), str(d.method), d.forced ? `FORCÉ (disponible : ${n(d.availableBefore)})` : '', str(d.note)].filter(Boolean).join(' · ');
    case 'FOUNDER_WITHDRAWAL_DELETE': {
      const w = obj(d.withdrawal);
      return [n(w.amount), str(w.method), str(w.note)].filter(Boolean).join(' · ');
    }
    case 'EXPENSE_CREATE':
    case 'EXPENSE_DELETE': {
      const e = obj(d.expense);
      return [str(e.name), n(e.amountFcfa)].filter(Boolean).join(' · ');
    }
    case 'EXPENSE_UPDATE': {
      const b = obj(d.before);
      const a = obj(d.after);
      const changes = Object.keys(a)
        .filter((k) => k !== 'updatedAt' && JSON.stringify(a[k]) !== JSON.stringify(b[k]))
        .map((k) => `${k} : ${fmtVal(b[k])} → ${fmtVal(a[k])}`);
      return [str(a.name), ...changes].join(' · ');
    }
    case 'USER_FREEZE':
    case 'USER_UNFREEZE':
      return [typeof d.phone === 'string' ? formatPhone(d.phone) : '', `solde ${n(d.balance)}`, str(d.reason)].filter(Boolean).join(' · ');
    default:
      return JSON.stringify(d);
  }
}

const fmtVal = (v: unknown) => (typeof v === 'boolean' ? (v ? 'oui' : 'non') : typeof v === 'number' ? formatNumber(v) : v === null || v === undefined ? '—' : String(v).slice(0, 40));
