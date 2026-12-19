import { useEffect, useState, type ReactNode } from 'react';
import { errorMessage } from '../../api';
import { adminApi, SWITCH_LABEL, type Controls, type SwitchKey } from '../../api/admin';
import { Sheet, Switch, useToast } from '../../design-system';
import { ArrowDownUp, Power, Pulse, Wallet } from '../../design-system/icons';
import { cx } from '../../lib/cx';
import s from './admin.module.css';
import { useAdminLive } from './live';
import { formatDateTime, Header, Loading, Panel, Pill } from './ui';

const GROUPS: Array<{ title: string; hint: string; keys: SwitchKey[]; icon: ReactNode }> = [
  { title: 'Opérateurs', hint: 'Couper un opérateur bloque tout ce qui le touche (encaissement comme versement).', keys: ['tmoney', 'flooz'], icon: <Pulse /> },
  { title: 'Pont Direct & paiement QR', hint: 'Transferts T-Money ⇄ Flooz sans solde, et paiement des marchands par QR code.', keys: ['bridge', 'merchantQr'], icon: <ArrowDownUp /> },
  { title: 'Services du portefeuille', hint: 'Coupure fine, quand le portefeuille est allumé. Les soldes restent visibles.', keys: ['recharge', 'internal', 'withdrawal'], icon: <Wallet /> },
];

const PROVIDER_STATE = { closed: { label: 'Opérationnel', tone: 'success' }, 'half-open': { label: 'Test de reprise', tone: 'warning' }, open: { label: 'Disjoncteur ouvert', tone: 'danger' } } as const;

/** Interrupteurs d'urgence : chaque bascule est immédiate et inscrite au journal d'audit. */
export function AdminControls() {
  const live = useAdminLive();
  const toast = useToast();
  const report = live.controls;
  const [draft, setDraft] = useState<Controls | null>(null);
  const [busy, setBusy] = useState<SwitchKey | null>(null);
  const [confirm, setConfirm] = useState<{ key: SwitchKey; enabled: boolean } | null>(null);

  // Brouillon des messages : suit le serveur tant que l'admin n'a rien modifié.
  useEffect(() => {
    if (report) setDraft((d) => d ?? report.controls);
  }, [report]);

  if (!report || !draft) return <Loading error={live.health === 'down' ? 'API injoignable' : null} onRetry={live.refresh} />;
  const c = report.controls;

  async function apply(key: SwitchKey, patch: { enabled?: boolean; message?: string }) {
    setBusy(key);
    try {
      const r = await adminApi.updateControls({ [key]: patch });
      setDraft((d) => (d ? { ...d, [key]: { ...r.controls[key] } } : r.controls));
      toast.show(patch.enabled === undefined ? 'Message enregistré' : `${SWITCH_LABEL[key].title} : ${statusWord(key, r.controls[key].enabled)}`, 'success');
      live.refresh();
      live.bump();
    } catch (e) {
      toast.show(errorMessage(e), 'error');
    } finally {
      setBusy(null);
      setConfirm(null);
    }
  }

  function toggle(key: SwitchKey, enabled: boolean) {
    // Couper un service (ou activer la maintenance) se confirme : effet immédiat pour tous les clients.
    // Le portefeuille (monnaie électronique, BCEAO) se confirme dans les deux sens.
    const cutting = key === 'maintenance' ? enabled : !enabled;
    if (cutting || key === 'wallet') setConfirm({ key, enabled });
    else void apply(key, { enabled, message: draft![key].message });
  }

  const row = (key: SwitchKey, icon: ReactNode) => {
    const st = c[key];
    const off = key === 'maintenance' ? st.enabled : !st.enabled;
    const dirty = draft[key].message !== st.message;
    return (
      <div key={key} className={s.switchRow} style={{ alignItems: 'flex-start' }}>
        <span className={cx(s.switchIcon, off && s.switchIconOff)}>{icon}</span>
        <div className={s.switchText}>
          <strong>
            {SWITCH_LABEL[key].title} {off && <Pill tone="danger">{key === 'maintenance' ? 'Activée' : 'Coupé'}</Pill>}
          </strong>
          <span>{SWITCH_LABEL[key].hint}</span>
          <div className={cx(s.toolbar, s.switchMsg)}>
            <input
              className={s.search}
              aria-label={`Message affiché aux clients — ${SWITCH_LABEL[key].title}`}
              placeholder="Message affiché aux clients (facultatif)"
              maxLength={280}
              value={draft[key].message}
              onChange={(e) => setDraft({ ...draft, [key]: { ...draft[key], message: e.target.value } })}
            />
            {dirty && (
              <button type="button" className={cx(s.pillBtn, s.pillBtnSm)} disabled={busy === key} onClick={() => void apply(key, { message: draft[key].message })}>
                Enregistrer
              </button>
            )}
          </div>
        </div>
        <Switch label={SWITCH_LABEL[key].title} checked={st.enabled} disabled={busy === key} onChange={(v) => toggle(key, v)} />
      </div>
    );
  };

  return (
    <>
      <Header title="Interrupteurs & services" subtitle={report.updatedAt ? `Dernière modification : ${formatDateTime(report.updatedAt)} UTC` : 'Tous les services sont dans leur état par défaut.'} />

      <Panel
        className={cx(s.masterPanel, !c.wallet.enabled && s.masterOff)}
        title="Portefeuille Interne (Solde ViraChap) — Contrôle Maître"
        hint="Allumé ou coupé pour tous les clients, sans redéployer. Le Pont Direct, les liens « Payez-moi » et le paiement QR ne sont jamais concernés."
        action={c.wallet.enabled ? <Pill tone="success">Activé</Pill> : <Pill tone="danger">Coupé</Pill>}
      >
        <div className={s.switchList}>{row('wallet', <Wallet />)}</div>
      </Panel>

      <Panel className={cx(c.maintenance.enabled && s['danger-zone'])} title="Maintenance globale" hint="Les opérations déjà en cours se terminent normalement.">
        <div className={s.switchList}>{row('maintenance', <Power />)}</div>
      </Panel>

      <div className={s.grid2}>
        {GROUPS.map((g) => (
          <Panel key={g.title} title={g.title} hint={g.hint}>
            <div className={s.switchList}>{g.keys.map((k) => row(k, g.icon))}</div>
          </Panel>
        ))}
        <Panel title="Santé MoneyFusion" hint="Disjoncteur automatique : s’ouvre après plusieurs échecs techniques, se referme seul.">
          {report.providers.length === 0 ? (
            <p className={s.empty}>Aucun agrégateur configuré.</p>
          ) : (
            report.providers.map((p) => (
              <div key={p.name} className={s.sysRow}>
                <span className={s.sysName}>
                  <span className={cx(s.liveDot, p.state === 'open' && s.down, p.state === 'half-open' && s.warn)} aria-hidden />
                  <strong>{p.name}</strong>
                </span>
                <span className={s.toolbar} style={{ gap: 6 }}>
                  {p.failureStreak > 0 && <span className={s.muted}>{p.failureStreak} échec(s) d’affilée</span>}
                  <Pill tone={PROVIDER_STATE[p.state].tone}>{PROVIDER_STATE[p.state].label}</Pill>
                </span>
              </div>
            ))
          )}
        </Panel>
      </div>

      <Sheet open={!!confirm} onClose={() => setConfirm(null)} title={confirm?.key === 'wallet' ? (confirm.enabled ? 'Activer le portefeuille ViraChap ?' : 'Couper le portefeuille ViraChap ?') : confirm?.key === 'maintenance' ? 'Activer la maintenance ?' : `Couper « ${confirm ? SWITCH_LABEL[confirm.key].title : ''} » ?`} locked={!!busy}>
        {confirm && (
          <div className={s.form}>
            <p className={s.warnBox}>
              {confirm.key === 'wallet'
                ? confirm.enabled
                  ? 'Le portefeuille réapparaît immédiatement chez tous les clients : solde, recharge, envois internes et retraits. Vérifiez que l’activité est autorisée (monnaie électronique, BCEAO).'
                  : 'La carte ViraChap, la recharge, les envois internes et les retraits disparaissent immédiatement de l’appli. Les soldes sont conservés tels quels ; les opérations déjà lancées se terminent.'
                : confirm.key === 'maintenance'
                ? 'Plus aucun client ne pourra lancer d’opération (envoi, recharge, retrait, paiement) jusqu’à la désactivation.'
                : 'Les nouvelles opérations de ce service seront refusées immédiatement avec le message ci-dessous.'}
            </p>
            <p className={s.note} style={{ margin: 0 }}>
              Message affiché : « {draft[confirm.key].message.trim() || 'message par défaut'} »
            </p>
            <div className={s.btnRow}>
              <button type="button" className={cx(s.pillBtn, s.pillBtnDanger)} disabled={!!busy} onClick={() => void apply(confirm.key, { enabled: confirm.enabled, message: draft[confirm.key].message })}>
                {busy ? 'Application…' : 'Confirmer'}
              </button>
              <button type="button" className={s.pillBtn} onClick={() => setConfirm(null)}>
                Annuler
              </button>
            </div>
          </div>
        )}
      </Sheet>
    </>
  );
}

const statusWord = (key: SwitchKey, enabled: boolean) => (key === 'maintenance' ? (enabled ? 'activée' : 'désactivée') : enabled ? 'réactivé' : 'coupé');
