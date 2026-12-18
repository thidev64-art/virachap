/** Tiroir de détail à droite : transaction (chronologie, sync, remboursement), utilisateur (gel), alerte (résolution). */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { errorMessage } from '../../api';
import { adminApi, SEVERITY_LABEL, TX_TYPE_LABEL, type AdminAlert, type AdminTxType, type AdminUser, type TxDetail, type UserSummary } from '../../api/admin';
import { useToast } from '../../design-system';
import { ArrowDownUp, RefreshCw, RotateCcw, Snowflake, X } from '../../design-system/icons';
import { cx } from '../../lib/cx';
import { formatAmount, formatPhone } from '../../lib/format';
import s from './admin.module.css';
import { type DrawerTarget, useAdminLive } from './live';
import { FreezeSheet } from './Users';
import { formatDateTime, Loading, Money, Pill, useLoad } from './ui';

export const RAW_STATUS: Record<string, { label: string; tone?: 'success' | 'warning' | 'danger' }> = {
  PENDING_COLLECTION: { label: 'Encaissement en attente', tone: 'warning' },
  COLLECTED: { label: 'Encaissé', tone: 'warning' },
  PAYOUT_PENDING: { label: 'Versement en cours', tone: 'warning' },
  COMPLETED: { label: 'Terminé', tone: 'success' },
  FAILED: { label: 'Échoué', tone: 'danger' },
  REFUNDING: { label: 'Remboursement en cours', tone: 'warning' },
  REFUNDED: { label: 'Remboursé', tone: 'danger' },
  PENDING: { label: 'En cours', tone: 'warning' },
};

const LEG_LABEL = { COLLECT: 'Encaissement', PAYOUT: 'Versement', REFUND: 'Remboursement' } as const;
const LEG_TONE = { PENDING: 'warning', UNKNOWN: 'warning', SUCCEEDED: 'success', FAILED: 'danger' } as const;
const LEG_STATUS = { PENDING: 'En attente', UNKNOWN: 'Incertain', SUCCEEDED: 'Confirmé', FAILED: 'Échoué' } as const;

const phone = (v: string | null | undefined) => (v ? (v.startsWith('+228') ? formatPhone(v) : v) : '—');
const typeLabel = (t: string) => TX_TYPE_LABEL[t as AdminTxType] ?? t;

export function AdminDrawer() {
  const { drawer, closeDrawer } = useAdminLive();
  const panel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!drawer) return;
    const prev = document.activeElement as HTMLElement | null;
    panel.current?.focus();
    // Échap ferme d'abord une feuille ouverte par-dessus (gel), pas le tiroir.
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && document.querySelectorAll('[role=dialog]').length === 1 && closeDrawer();
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      prev?.focus?.();
    };
  }, [drawer, closeDrawer]);

  if (!drawer) return null;
  const title = drawer.kind === 'tx' ? 'Transaction' : drawer.kind === 'user' ? 'Utilisateur' : 'Alerte';
  return (
    <div className={s.drawerWrap}>
      <button type="button" className={s.drawerScrim} aria-label="Fermer" onClick={closeDrawer} />
      <div className={s.drawer} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} ref={panel}>
        <div className={s.drawerHead}>
          <h2>{title}</h2>
          <button type="button" className={s.roundBtn} aria-label="Fermer" onClick={closeDrawer}>
            <X />
          </button>
        </div>
        <div className={s.drawerBody}>
          <DrawerContent key={keyOf(drawer)} target={drawer} />
        </div>
      </div>
    </div>
  );
}

const keyOf = (t: DrawerTarget) => (t.kind === 'tx' ? `tx-${t.id}` : t.kind === 'user' ? `u-${t.user.id}` : `a-${t.alert.id}`);

function DrawerContent({ target }: { target: DrawerTarget }) {
  if (target.kind === 'tx') return <TxPanel id={target.id} />;
  if (target.kind === 'user') return <UserPanel target={target.user} />;
  return <AlertPanel alert={target.alert} />;
}

// ---------- Transaction ----------

function TxPanel({ id }: { id: string }) {
  const toast = useToast();
  const live = useAdminLive();
  const { data, error, reload } = useLoad(() => adminApi.txDetail(id), [id, live.version]);
  const [busy, setBusy] = useState<'sync' | 'refund' | null>(null);
  const [refunding, setRefunding] = useState(false);
  const [note, setNote] = useState('');

  if (!data) return <Loading error={error} onRetry={reload} />;
  const d: TxDetail = data;
  const st = RAW_STATUS[d.status] ?? { label: d.status };

  async function sync() {
    setBusy('sync');
    try {
      const r = await adminApi.syncTx(d.id);
      const changed = r.sync.legs.filter((l) => l.before !== l.after).length;
      toast.show(r.sync.checked === 0 ? 'Rien à synchroniser : aucune opération en attente' : changed ? `${changed} opération(s) mise(s) à jour` : 'Statut inchangé chez MoneyFusion', 'success');
      live.bump();
    } catch (e) {
      toast.show(errorMessage(e), 'error');
    } finally {
      setBusy(null);
    }
  }

  async function refund() {
    setBusy('refund');
    try {
      const r = await adminApi.refundTx(d.id, note.trim());
      toast.show(r.refund.replayed ? 'Déjà remboursé' : `${formatAmount(r.refund.amount)} crédités sur le solde`, 'success');
      setRefunding(false);
      setNote('');
      live.bump();
    } catch (e) {
      toast.show(errorMessage(e), 'error');
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <section className={s.panel}>
        <div className={s.toolbar} style={{ justifyContent: 'space-between' }}>
          <Pill tone="ink">{typeLabel(d.type)}</Pill>
          <span className={s.toolbar}>
            <Pill tone={st.tone}>{st.label}</Pill>
            {d.needsReview && <Pill tone="danger">À vérifier</Pill>}
          </span>
        </div>
        <div className={s.drawerAmount} style={{ marginTop: 12 }}>
          {formatAmount(d.amount)}
        </div>
        <p className={s.note} style={{ marginTop: 4 }}>
          {d.reference && <span className={s.ref}>{d.reference} · </span>}
          {formatDateTime(d.createdAt)} UTC
          {d.fromNetwork && ` · ${d.fromNetwork} → ${d.toNetwork}`}
        </p>
        {d.failureReason && <p className={s.errorBox} style={{ marginTop: 10 }}>Motif : {d.failureReason}</p>}
        <div className={s.btnRow} style={{ marginTop: 14 }}>
          <button type="button" className={cx(s.pillBtn, s.pillBtnDark)} disabled={!d.actions.canSync || !!busy} onClick={() => void sync()} title={d.actions.canSync ? undefined : 'Aucune opération en attente chez MoneyFusion'}>
            <RefreshCw /> {busy === 'sync' ? 'Synchronisation…' : 'Sync MoneyFusion'}
          </button>
          <button type="button" className={s.pillBtn} disabled={!d.actions.canRefundToBalance || !!busy} onClick={() => setRefunding((v) => !v)}>
            <RotateCcw /> Rembourser sur le solde
          </button>
          {d.payer && <FreezeButton user={d.payer} />}
        </div>
        {!d.actions.canRefundToBalance && d.actions.refundBlockedReason && d.kind === 'transfer' && d.status !== 'COMPLETED' && d.status !== 'REFUNDED' && (
          <p className={s.note}>{d.actions.refundBlockedReason}</p>
        )}
        {refunding && (
          <form
            className={s.form}
            style={{ marginTop: 14 }}
            onSubmit={(e) => {
              e.preventDefault();
              void refund();
            }}
          >
            <div className={s.warnBox}>
              {formatAmount(d.total)} (frais compris) seront crédités sur le solde ViraChap de {d.payer?.displayName ?? phone(d.payer?.phone)}. Action définitive, inscrite au journal d’audit.
            </div>
            <label className={s.fieldLabel}>
              Note (obligatoire)
              <textarea className={s.field} value={note} maxLength={500} required minLength={3} onChange={(e) => setNote(e.target.value)} placeholder="Ex. remboursement impossible chez Flooz, client prévenu" />
            </label>
            <div className={s.btnRow}>
              <button type="submit" className={cx(s.pillBtn, s.pillBtnDanger)} disabled={note.trim().length < 3 || !!busy}>
                {busy === 'refund' ? 'Remboursement…' : `Rembourser ${formatAmount(d.total)}`}
              </button>
              <button type="button" className={s.pillBtn} onClick={() => setRefunding(false)}>
                Annuler
              </button>
            </div>
          </form>
        )}
      </section>

      <section className={s.panel}>
        <h3 className={s.panelTitle} style={{ marginBottom: 10 }}>
          Personnes
        </h3>
        <dl className={s.kv}>
          <Row k="Payeur">{d.payer ? <UserLink user={d.payer} /> : d.payerName ? `${d.payerName} (invité)` : phone(d.sourceMsisdn)}</Row>
          {d.sourceMsisdn && <Row k="Numéro débité">{phone(d.sourceMsisdn)}</Row>}
          <Row k="Destinataire">{d.recipient ? <UserLink user={d.recipient} /> : phone(d.recipientMsisdn)}</Row>
          {d.note && <Row k="Message">{d.note}</Row>}
        </dl>
      </section>

      <section className={s.panel}>
        <h3 className={s.panelTitle} style={{ marginBottom: 10 }}>
          Frais
        </h3>
        <dl className={s.kv}>
          <Row k="Montant">
            <Money value={d.amount} />
          </Row>
          <Row k="Frais client">
            <Money value={d.fees.charged} />
          </Row>
          {d.promo && (
            <Row k={`Code ${d.promo.code} (−${d.promo.discountPercent} %)`}>
              <Money value={-d.promo.discount} />
            </Row>
          )}
          <Row k="Total payé">
            <Money value={d.total} />
          </Row>
          <Row k="Frais encaissés par ViraChap">
            <Money value={d.fees.earned} />
          </Row>
          <Row k={`MoneyFusion${d.fees.providerEstimated ? ' (estimé)' : d.fees.provider ? ' (réel)' : ''}`}>
            <Money value={-d.fees.provider} />
          </Row>
          <Row k="Net ViraChap">
            <Money value={d.fees.net} colored />
          </Row>
        </dl>
      </section>

      {d.legs.length > 0 && (
        <section className={s.panel}>
          <h3 className={s.panelTitle} style={{ marginBottom: 10 }}>
            Opérations MoneyFusion
          </h3>
          <div className={s.switchList}>
            {d.legs.map((l) => (
              <div key={l.id} className={s.sysRow}>
                <span>
                  <strong>{LEG_LABEL[l.kind]}</strong> <span className={s.muted}>· {l.provider}</span>
                  <small className={cx(s.muted, s.num)} style={{ display: 'block' }}>
                    {formatAmount(l.amount)} · {phone(l.msisdn)}
                    {l.providerFee !== null && ` · frais ${formatAmount(l.providerFee)}${l.providerFeeEstimated ? ' (est.)' : ''}`}
                  </small>
                </span>
                <Pill tone={LEG_TONE[l.status]}>{LEG_STATUS[l.status]}</Pill>
              </div>
            ))}
          </div>
        </section>
      )}

      <section className={s.panel}>
        <h3 className={s.panelTitle} style={{ marginBottom: 12 }}>
          Chronologie
        </h3>
        <ol className={s.timeline}>
          {d.timeline.map((t, i) => (
            <li key={i} className={s[`tl-${t.kind}`]}>
              <span className={s.tlDot} aria-hidden />
              <span>
                {t.title}
                <span className={cx(s.tlTime, s.num)}>{formatDateTime(t.at)}</span>
              </span>
            </li>
          ))}
        </ol>
      </section>
      <p className={cx(s.note, s.ref)}>{d.id}</p>
    </>
  );
}

function Row({ k, children }: { k: ReactNode; children: ReactNode }) {
  return (
    <div>
      <dt>{k}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function UserLink({ user }: { user: NonNullable<TxDetail['payer']> }) {
  const { openDrawer } = useAdminLive();
  return (
    <button type="button" className={s.linkBtn} onClick={() => openDrawer({ kind: 'user', user })}>
      {user.displayName ?? (user.username ? `@${user.username}` : phone(user.phone))}
    </button>
  );
}

function FreezeButton({ user }: { user: UserSummary }) {
  const live = useAdminLive();
  const [open, setOpen] = useState(false);
  const frozen = user.status === 'frozen';
  return (
    <>
      <button type="button" className={cx(s.pillBtn, !frozen && s.pillBtnDanger)} onClick={() => setOpen(true)}>
        <Snowflake /> {frozen ? 'Dégeler' : 'Geler'}
      </button>
      <FreezeSheet key={open ? user.id : 'none'} user={open ? user : null} onClose={() => setOpen(false)} onDone={live.bump} />
    </>
  );
}

// ---------- Utilisateur ----------

function UserPanel({ target }: { target: UserSummary & Partial<AdminUser> }) {
  const live = useAdminLive();
  // Données fraîches (solde, statut) : recherche par numéro.
  const { data } = useLoad(() => adminApi.users(target.phone, 1, 5), [target.id, live.version]);
  const u = data?.users.find((x) => x.id === target.id) ?? target;
  const { data: txs, error, reload } = useLoad(() => adminApi.transactions({ q: target.phone, period: 'all' }, 1, 10), [target.id, live.version]);

  return (
    <>
      <section className={s.panel}>
        <div className={s.toolbar} style={{ justifyContent: 'space-between' }}>
          <div>
            <strong style={{ fontSize: 'var(--fs-lg)' }}>{u.displayName ?? '—'}</strong>
            <div className={cx(s.muted, s.num)}>
              {formatPhone(u.phone)}
              {u.username && ` · @${u.username}`}
            </div>
          </div>
          {u.status === 'frozen' ? (
            <Pill tone="danger" icon={<Snowflake />}>
              Gelé
            </Pill>
          ) : (
            <Pill tone="success">Actif</Pill>
          )}
        </div>
        <div className={s.miniCols} style={{ marginTop: 16 }}>
          <div className={s.miniCol}>
            <span>Solde ViraChap</span>
            <strong>{formatAmount(u.balance)}</strong>
          </div>
          <div className={s.miniCol}>
            <span>Transactions</span>
            <strong>{u.txCount ?? '—'}</strong>
          </div>
          <div className={s.miniCol}>
            <span>Inscription</span>
            <strong>{formatDateTime(u.createdAt).slice(0, 8)}</strong>
          </div>
        </div>
        <div className={s.btnRow} style={{ marginTop: 14 }}>
          <FreezeButton user={u} />
        </div>
        <p className={s.note}>Gelé : plus de recharge, d’envoi ni de retrait du solde. Les opérations en cours se terminent ; le Pont Direct n’est pas concerné.</p>
      </section>
      <section className={s.panel}>
        <h3 className={s.panelTitle} style={{ marginBottom: 10 }}>
          Dernières opérations
        </h3>
        {!txs ? (
          <Loading error={error} onRetry={reload} />
        ) : txs.transactions.length === 0 ? (
          <p className={s.empty}>Aucune opération.</p>
        ) : (
          <div>
            {txs.transactions.map((t) => (
              <button key={t.id} type="button" className={cx(s.sysRow, s.linkBtn)} style={{ width: '100%', textDecoration: 'none', textAlign: 'left' }} onClick={() => live.openDrawer({ kind: 'tx', id: t.id })}>
                <span className={s.sysName}>
                  <span className={s.typeIcon}>
                    <ArrowDownUp />
                  </span>
                  <span>
                    {TX_TYPE_LABEL[t.type]}
                    <small className={cx(s.muted, s.num)} style={{ display: 'block' }}>
                      {formatDateTime(t.createdAt)}
                    </small>
                  </span>
                </span>
                <span style={{ textAlign: 'right' }}>
                  <Money value={t.amount} />
                  <small style={{ display: 'block' }}>
                    <Pill tone={t.status === 'COMPLETED' ? 'success' : t.status === 'FAILED' ? 'danger' : 'warning'}>{RAW_STATUS[t.rawStatus]?.label ?? t.rawStatus}</Pill>
                  </small>
                </span>
              </button>
            ))}
          </div>
        )}
      </section>
    </>
  );
}

// ---------- Alerte ----------

const money = (v: unknown) => (typeof v === 'number' ? formatAmount(v) : String(v));
const META_LABEL: Record<string, [string, ((v: unknown) => ReactNode)?]> = {
  amount: ['Montant', money],
  threshold: ['Seuil', money],
  gap: ['Écart', money],
  accountAgeHours: ['Âge du compte', (v) => `${String(v)} h`],
  failures: ['Échecs (1 h)'],
  streak: ['Échecs d’affilée'],
  provider: ['Agrégateur'],
  userId: ['Utilisateur'],
  transferId: ['Transaction'],
  balanceMismatches: ['Soldes incohérents'],
};

function AlertPanel({ alert }: { alert: AdminAlert }) {
  const toast = useToast();
  const live = useAdminLive();
  const [a, setA] = useState(alert);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const meta = (a.metadata ?? {}) as Record<string, unknown>;
  const transferId = typeof meta.transferId === 'string' ? meta.transferId : null;

  async function resolve() {
    setBusy(true);
    try {
      setA(await adminApi.resolveAlert(a.id, note.trim() || undefined));
      toast.show('Alerte résolue', 'success');
      live.bump();
    } catch (e) {
      toast.show(errorMessage(e), 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <section className={cx(s.panel, a.severity === 'CRITICAL' && !a.isResolved && s['danger-zone'])}>
        <div className={s.toolbar} style={{ justifyContent: 'space-between' }}>
          <Pill tone={a.severity === 'CRITICAL' ? 'danger' : a.severity === 'WARNING' ? 'warning' : undefined}>{SEVERITY_LABEL[a.severity]}</Pill>
          {a.isResolved ? <Pill tone="success">Résolue</Pill> : <Pill>Ouverte</Pill>}
        </div>
        <h3 style={{ margin: '12px 0 6px' }}>{a.title}</h3>
        <p style={{ margin: 0 }}>{a.message}</p>
        <p className={s.note}>
          {formatDateTime(a.createdAt)} UTC · {a.type}
          {a.resolvedAt && ` · résolue le ${formatDateTime(a.resolvedAt)}`}
        </p>
        {transferId && (
          <div className={s.btnRow} style={{ marginTop: 12 }}>
            <button type="button" className={s.pillBtn} onClick={() => live.openDrawer({ kind: 'tx', id: transferId })}>
              Voir la transaction
            </button>
          </div>
        )}
      </section>
      {Object.keys(meta).length > 0 && (
        <section className={s.panel}>
          <h3 className={s.panelTitle} style={{ marginBottom: 10 }}>
            Détails
          </h3>
          <dl className={s.kv}>
            {Object.entries(meta).map(([k, v]) => (
              <Row key={k} k={META_LABEL[k]?.[0] ?? k}>
                {META_LABEL[k]?.[1] ? META_LABEL[k][1](v) : <span className={s.ref}>{typeof v === 'object' ? JSON.stringify(v) : String(v)}</span>}
              </Row>
            ))}
          </dl>
        </section>
      )}
      {!a.isResolved && (
        <section className={s.panel}>
          <form
            className={s.form}
            onSubmit={(e) => {
              e.preventDefault();
              void resolve();
            }}
          >
            <label className={s.fieldLabel}>
              Note de résolution <span className={s.fieldHint}>(facultatif, journal d’audit)</span>
              <textarea className={s.field} value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} placeholder="Ex. faux positif, client vérifié par téléphone" />
            </label>
            <div className={s.btnRow}>
              <button type="submit" className={cx(s.pillBtn, s.pillBtnDark)} disabled={busy}>
                {busy ? 'Enregistrement…' : 'Marquer comme résolue'}
              </button>
            </div>
          </form>
        </section>
      )}
    </>
  );
}
