import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { ApiError, errorMessage } from '../../api';
import { adminApi, type FounderWithdrawal } from '../../api/admin';
import { Button, Input, Sheet, useToast } from '../../design-system';
import { CircleAlert, CircleCheck, Plus, Trash2 as Trash } from '../../design-system/icons';
import { cx } from '../../lib/cx';
import { formatAmount, formatNumber, parseAmount } from '../../lib/format';
import s from './admin.module.css';
import { formatDate, Header, Kpi, Loading, Money, Panel, Pill, useLoad } from './ui';

const METHODS = ['Flooz', 'T-Money', 'Banque', 'Espèces', 'Autre'];

export function AdminTreasury() {
  const { data: t, error, reload } = useLoad(() => adminApi.treasury(), []);
  const [params, setParams] = useSearchParams();
  const [adding, setAddingState] = useState(params.get('retrait') === '1');
  const setAdding = (v: boolean) => {
    setAddingState(v);
    if (!v && params.has('retrait')) setParams({}, { replace: true });
  };
  const [removing, setRemoving] = useState<FounderWithdrawal | null>(null);

  return (
    <>
      <Header title="Trésorerie MoneyFusion" subtitle="Ce qui revient à ViraChap sur le compte MoneyFusion partagé avec l’autre application.">
        <Button size="sm" icon={<Plus />} onClick={() => setAdding(true)} disabled={!t}>
          Enregistrer un retrait
        </Button>
      </Header>

      {!t ? (
        <Loading error={error} onRetry={reload} />
      ) : (
        <>
          <div className={s.grid3}>
            <Panel>
              <Kpi big label="Argent des clients" value={t.clientFunds} sub="Soldes ViraChap des utilisateurs : intouchable, ne jamais retirer." />
            </Panel>
            <Panel tone="lime">
              <Kpi big signed label="Bénéfice disponible" value={t.available} sub="Montant maximum que vous pouvez retirer vers votre compte." />
            </Panel>
            <Panel tone="ink">
              <Kpi big signed label="Part totale ViraChap sur MoneyFusion" value={t.viraChapShare} sub="Argent des clients + bénéfice disponible." />
            </Panel>
          </div>

          <div className={s.grid2}>
            <Panel title="Détail du calcul">
              <dl className={s.kv}>
                <div>
                  <dt>(1) Argent des clients (Σ soldes)</dt>
                  <dd>
                    <Money value={t.clientFunds} />
                  </dd>
                </div>
                <div>
                  <dt>(2) Revenus nets cumulés depuis le début</dt>
                  <dd>
                    <Money value={t.netRevenue} colored />
                  </dd>
                </div>
                <div>
                  <dt>(3) Retraits fondateur déjà effectués ({formatNumber(t.founderWithdrawalsCount)})</dt>
                  <dd>
                    <Money value={-t.founderWithdrawn} />
                  </dd>
                </div>
                <div>
                  <dt>(4) Bénéfice disponible = (2) − (3)</dt>
                  <dd>
                    <Money value={t.available} colored />
                  </dd>
                </div>
                <div>
                  <dt>(5) Part ViraChap = (1) + (4)</dt>
                  <dd>
                    <Money value={t.viraChapShare} />
                  </dd>
                </div>
              </dl>
              {t.providerFeesEstimated && <p className={s.note}>Une partie des frais MoneyFusion est estimée (3,1 % à l’encaissement, 2,5 % au versement) : opérations antérieures au suivi des frais réels, et versements.</p>}
            </Panel>

            <Panel
              title="Contrôle du grand livre"
              hint="Partie double : débits = crédits, et chaque solde = son compte au grand livre"
              action={
                t.ledger.balanced ? (
                  <Pill tone="success" icon={<CircleCheck />}>
                    Équilibré
                  </Pill>
                ) : (
                  <Pill tone="danger" icon={<CircleAlert />}>
                    Écart détecté : {formatAmount(t.ledger.gap)}
                  </Pill>
                )
              }
            >
              <dl className={s.kv}>
                <div>
                  <dt>Total des débits</dt>
                  <dd>
                    <Money value={t.ledger.debits} />
                  </dd>
                </div>
                <div>
                  <dt>Total des crédits</dt>
                  <dd>
                    <Money value={t.ledger.credits} />
                  </dd>
                </div>
                <div>
                  <dt>Soldes différents du grand livre</dt>
                  <dd className={cx(t.ledger.balanceMismatches > 0 && s.neg)}>{formatNumber(t.ledger.balanceMismatches)}</dd>
                </div>
                <div>
                  <dt>Argent de clients en cours de transfert</dt>
                  <dd>
                    <Money value={t.inTransit} />
                  </dd>
                </div>
                <div>
                  <dt>Transferts en cours</dt>
                  <dd>
                    {formatNumber(t.pendingTransfers.count)} · <Money value={t.pendingTransfers.total} />
                  </dd>
                </div>
              </dl>
              <p className={s.note}>L’argent en cours de transfert appartient aux clients : il n’est compté ni dans les soldes, ni dans le bénéfice.</p>
            </Panel>
          </div>

          <Panel title="Retraits fondateur" hint="Chaque ajout ou suppression est inscrit dans le journal d’audit.">
            {t.withdrawals.length === 0 ? (
              <p className={s.empty}>Aucun retrait enregistré.</p>
            ) : (
              <div className={s.tableWrap}>
                <table className={s.table}>
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th className={s.right}>Montant</th>
                      <th>Moyen</th>
                      <th>Référence</th>
                      <th>Note</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {t.withdrawals.map((w) => (
                      <tr key={w.id}>
                        <td className={s.num}>{formatDate(w.withdrawalDate)}</td>
                        <td className={s.right}>
                          <strong>
                            <Money value={w.amount} />
                          </strong>
                        </td>
                        <td>{w.method}</td>
                        <td className={s.ref}>{w.reference ?? '—'}</td>
                        <td>
                          {w.forced && <Pill tone="warning">Forcé</Pill>} {w.note ?? ''}
                        </td>
                        <td className={s.actions}>
                          <button type="button" className={s.iconBtn} aria-label={`Supprimer le retrait de ${formatAmount(w.amount)}`} onClick={() => setRemoving(w)}>
                            <Trash />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>

          <WithdrawalSheet open={adding} available={t.available} onClose={() => setAdding(false)} onDone={reload} />
          <DeleteWithdrawalSheet withdrawal={removing} onClose={() => setRemoving(null)} onDone={reload} />
        </>
      )}
    </>
  );
}

function WithdrawalSheet({ open, available, onClose, onDone }: { open: boolean; available: number; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const today = new Date().toISOString().slice(0, 10);
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(today);
  const [method, setMethod] = useState(METHODS[0]!);
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [force, setForce] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const value = parseAmount(amount);
  const exceeds = value > available;
  const canSubmit = value > 0 && method && (!exceeds || (force && note.trim().length > 0));

  const reset = () => {
    setAmount('');
    setDate(today);
    setReference('');
    setNote('');
    setForce(false);
    setErr(null);
  };

  async function submit() {
    setBusy(true);
    setErr(null);
    try {
      await adminApi.addWithdrawal({ amount: value, method, withdrawalDate: date, reference: reference.trim() || null, note: note.trim() || null, force: exceeds && force });
      toast.show(`Retrait de ${formatAmount(value)} enregistré`, 'success');
      reset();
      onClose();
      onDone();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet open={open} onClose={onClose} title="Retrait fondateur" locked={busy}>
      <form
        className={s.form}
        onSubmit={(e) => {
          e.preventDefault();
          if (canSubmit) void submit();
        }}
      >
        <p className={s.note} style={{ marginTop: 0 }}>
          Bénéfice disponible : <strong>{formatAmount(available)}</strong>
        </p>
        <div className={s.formRow}>
          <Input label="Montant (FCFA)" inputMode="numeric" value={amount ? formatNumber(value) : ''} onChange={(e) => setAmount(e.target.value)} autoFocus required />
          <Input label="Date du retrait" type="date" value={date} max={today} onChange={(e) => setDate(e.target.value)} required />
        </div>
        <div className={s.formRow}>
          <label className={s.fieldLabel}>
            Moyen
            <select className={s.select} value={method} onChange={(e) => setMethod(e.target.value)}>
              {METHODS.map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
          </label>
          <Input label="Référence (facultatif)" value={reference} maxLength={120} onChange={(e) => setReference(e.target.value)} placeholder="ID MoneyFusion, n° de virement…" />
        </div>
        <Input label={exceeds && force ? 'Note (obligatoire pour un retrait forcé)' : 'Note (facultatif)'} value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />

        {exceeds && (
          <div className={s.warnBox}>
            <strong>Ce retrait dépasse le bénéfice disponible de {formatAmount(value - available)}.</strong> Vous retireriez de l’argent qui appartient aux clients.
            <label className={s.check} style={{ marginTop: 10 }}>
              <input type="checkbox" checked={force} onChange={(e) => setForce(e.target.checked)} />
              <span>Forcer quand même (justifiez-le dans la note ; ce sera inscrit au journal d’audit).</span>
            </label>
          </div>
        )}
        {err && (
          <div className={s.errorBox} role="alert">
            {err}
          </div>
        )}
        <Button type="submit" block loading={busy} disabled={!canSubmit} variant={exceeds ? 'danger' : 'primary'}>
          {exceeds ? 'Forcer le retrait' : 'Enregistrer le retrait'}
        </Button>
      </form>
    </Sheet>
  );
}

function DeleteWithdrawalSheet({ withdrawal, onClose, onDone }: { withdrawal: FounderWithdrawal | null; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  async function remove() {
    if (!withdrawal) return;
    setBusy(true);
    try {
      await adminApi.deleteWithdrawal(withdrawal.id);
      toast.show('Retrait supprimé', 'success');
      onClose();
      onDone();
    } catch (e) {
      toast.show(errorMessage(e), 'error');
    } finally {
      setBusy(false);
    }
  }
  return (
    <Sheet open={!!withdrawal} onClose={onClose} title="Supprimer ce retrait ?" locked={busy}>
      {withdrawal && (
        <div className={s.form}>
          <p style={{ margin: 0 }}>
            Retrait de <strong>{formatAmount(withdrawal.amount)}</strong> du {formatDate(withdrawal.withdrawalDate)} ({withdrawal.method}). À faire seulement en cas d’erreur de saisie : la suppression est
            inscrite au journal d’audit.
          </p>
          <Button variant="danger" block loading={busy} onClick={() => void remove()}>
            Supprimer
          </Button>
          <Button variant="ghost" block onClick={onClose} disabled={busy}>
            Annuler
          </Button>
        </div>
      )}
    </Sheet>
  );
}
