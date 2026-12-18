import { useState } from 'react';
import { errorMessage } from '../../api';
import { adminApi, BILLING_CYCLES, CATEGORY_LABEL, CYCLE_LABEL, EXPENSE_CATEGORIES, type Expense, type ExpenseInput } from '../../api/admin';
import { Button, Input, Sheet, Switch, useToast } from '../../design-system';
import { Pencil, Plus, Trash2 as Trash } from '../../design-system/icons';
import { cx } from '../../lib/cx';
import { formatAmount, formatNumber, parseAmount } from '../../lib/format';
import s from './admin.module.css';
import { monthLabel } from './Overview';
import { formatDate, Header, Kpi, Loading, Money, Panel, pct, Pill, Progress, useLoad } from './ui';

export function AdminExpenses() {
  const { data: r, error, reload } = useLoad(() => adminApi.expenses(), []);
  const [editing, setEditing] = useState<Expense | 'new' | null>(null);
  const [removing, setRemoving] = useState<Expense | null>(null);
  const toast = useToast();

  async function toggle(e: Expense) {
    try {
      await adminApi.updateExpense(e.id, { isActive: !e.isActive });
      toast.show(e.isActive ? `« ${e.name} » désactivé` : `« ${e.name} » réactivé`, 'success');
      void reload();
    } catch (err) {
      toast.show(errorMessage(err), 'error');
    }
  }

  const maxCat = r ? Math.max(1, ...Object.values(r.burnRate.byCategory).map((v) => v ?? 0)) : 1;

  return (
    <>
      <Header title="Coûts & abonnements" subtitle="Base de données, hébergement, domaine, publicité, services tiers : le compte de résultat réel.">
        <Button size="sm" icon={<Plus />} onClick={() => setEditing('new')}>
          Ajouter une dépense
        </Button>
      </Header>

      {!r ? (
        <Loading error={error} onRetry={reload} />
      ) : (
        <>
          {r.renewals.length > 0 && (
            <div className={s.warnBox} role="status">
              <strong>
                Renouvellements proches :
              </strong>{' '}
              {r.renewals.map((x, i) => (
                <span key={x.id}>
                  {i > 0 && ' · '}
                  {x.name} ({formatAmount(x.amountFcfa)}) {x.overdue ? <strong>en retard depuis le {formatDate(x.nextBillingDate)}</strong> : x.daysLeft <= 0 ? "aujourd'hui" : `dans ${x.daysLeft} j`}
                </span>
              ))}
            </div>
          )}

          <div className={s.grid3}>
            <Panel>
              <Kpi
                big
                label="Coût mensuel lissé"
                value={r.burnRate.total}
                sub={`${formatAmount(r.burnRate.monthly)} mensuels + ${formatAmount(r.burnRate.yearlyMonthly)} (annuels ÷ 12) + ${formatAmount(r.burnRate.oneTime)} ponctuels`}
              />
            </Panel>
            <Panel>
              <Kpi big signed label={`Revenus nets — ${monthLabel(r.pnl.month)}`} value={r.pnl.revenueNet} sub="Frais clients − frais MoneyFusion du mois" />
            </Panel>
            <Panel tone={r.pnl.netProfit >= 0 ? 'lime' : undefined}>
              <Kpi big signed label="Bénéfice net réel du mois" value={r.pnl.netProfit} sub={r.pnl.netProfit >= 0 ? 'Charges couvertes' : `Il manque ${formatAmount(r.pnl.missing)}`} />
            </Panel>
          </div>

          <div className={s.grid2}>
            <Panel title="Seuil de rentabilité" hint="Part des charges du mois couverte par les revenus nets du mois">
              <Progress label="Couverture des charges" pct={r.pnl.coveragePct ?? (r.pnl.revenueNet > 0 ? 100 : 0)} warn={r.pnl.netProfit < 0} />
              <p className={s.note}>{r.pnl.monthlyCost === 0 ? 'Aucune charge ce mois-ci.' : `${pct(r.pnl.coveragePct)} des ${formatAmount(r.pnl.monthlyCost)} de charges couverts.`}</p>
            </Panel>
            <Panel title="Répartition par catégorie" hint="Coût mensuel lissé">
              {Object.keys(r.burnRate.byCategory).length === 0 ? (
                <p className={s.empty}>Aucune dépense active.</p>
              ) : (
                <div className={s.split}>
                  {EXPENSE_CATEGORIES.filter((c) => r.burnRate.byCategory[c]).map((c) => (
                    <div key={c} className={s.splitRow}>
                      <span>{CATEGORY_LABEL[c]}</span>
                      <span className={s.splitTrack}>
                        <span className={s.splitFill} style={{ width: `${((r.burnRate.byCategory[c] ?? 0) / maxCat) * 100}%`, display: 'block' }} />
                      </span>
                      <Money value={r.burnRate.byCategory[c] ?? 0} />
                    </div>
                  ))}
                </div>
              )}
            </Panel>
          </div>

          <Panel title="Dépenses" hint="Une dépense désactivée n’est plus comptée. Chaque modification est inscrite au journal d’audit.">
            {r.expenses.length === 0 ? (
              <p className={s.empty}>Aucune dépense. Ajoutez vos abonnements (base de données, hébergement, domaine…).</p>
            ) : (
              <div className={s.tableWrap}>
                <table className={s.table}>
                  <thead>
                    <tr>
                      <th>Nom</th>
                      <th>Catégorie</th>
                      <th>Cycle</th>
                      <th className={s.right}>Montant</th>
                      <th>Prochaine échéance</th>
                      <th>Active</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {r.expenses.map((e) => {
                      const alert = r.renewals.find((x) => x.id === e.id);
                      return (
                        <tr key={e.id} className={cx(!e.isActive && s.rowOff)}>
                          <td>
                            <strong>{e.name}</strong>
                            {e.notes && <div className={s.muted}>{e.notes}</div>}
                          </td>
                          <td>{CATEGORY_LABEL[e.category]}</td>
                          <td>{CYCLE_LABEL[e.billingCycle]}</td>
                          <td className={s.right}>
                            <Money value={e.amountFcfa} />
                          </td>
                          <td className={s.num}>
                            {e.nextBillingDate ? formatDate(e.nextBillingDate) : '—'} {alert && <Pill tone={alert.overdue ? 'danger' : 'warning'}>{alert.overdue ? 'En retard' : `${Math.max(0, alert.daysLeft)} j`}</Pill>}
                          </td>
                          <td>
                            <Switch label={`${e.name} active`} checked={e.isActive} onChange={() => void toggle(e)} />
                          </td>
                          <td className={s.actions}>
                            <button type="button" className={s.iconBtn} aria-label={`Modifier ${e.name}`} onClick={() => setEditing(e)}>
                              <Pencil />
                            </button>
                            <button type="button" className={s.iconBtn} aria-label={`Supprimer ${e.name}`} onClick={() => setRemoving(e)}>
                              <Trash />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
        </>
      )}

      <ExpenseSheet key={editing === 'new' ? 'new' : (editing?.id ?? 'none')} expense={editing} onClose={() => setEditing(null)} onDone={reload} />
      <DeleteExpenseSheet expense={removing} onClose={() => setRemoving(null)} onDone={reload} />
    </>
  );
}

function ExpenseSheet({ expense, onClose, onDone }: { expense: Expense | 'new' | null; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const e = expense && expense !== 'new' ? expense : null;
  const [name, setName] = useState(e?.name ?? '');
  const [category, setCategory] = useState<ExpenseInput['category']>(e?.category ?? 'INFRASTRUCTURE');
  const [cycle, setCycle] = useState<ExpenseInput['billingCycle']>(e?.billingCycle ?? 'MONTHLY');
  const [amount, setAmount] = useState(e ? String(e.amountFcfa) : '');
  const [date, setDate] = useState(e?.nextBillingDate?.slice(0, 10) ?? '');
  const [notes, setNotes] = useState(e?.notes ?? '');
  const [active, setActive] = useState(e?.isActive ?? true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const value = parseAmount(amount);
  const valid = name.trim().length > 0 && amount !== '';

  async function submit() {
    setBusy(true);
    setErr(null);
    const input: ExpenseInput = { name: name.trim(), category, billingCycle: cycle, amountFcfa: value, isActive: active, nextBillingDate: date || null, notes: notes.trim() || null };
    try {
      if (e) await adminApi.updateExpense(e.id, input);
      else await adminApi.addExpense(input);
      toast.show(e ? 'Dépense modifiée' : 'Dépense ajoutée', 'success');
      onClose();
      onDone();
    } catch (x) {
      setErr(errorMessage(x));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet open={!!expense} onClose={onClose} title={e ? 'Modifier la dépense' : 'Nouvelle dépense'} locked={busy}>
      <form
        className={s.form}
        onSubmit={(ev) => {
          ev.preventDefault();
          if (valid) void submit();
        }}
      >
        <Input label="Nom" value={name} maxLength={120} onChange={(ev) => setName(ev.target.value)} placeholder="Ex. Base de données PostgreSQL" autoFocus required />
        <div className={s.formRow}>
          <label className={s.fieldLabel}>
            Catégorie
            <select className={s.select} value={category} onChange={(ev) => setCategory(ev.target.value as ExpenseInput['category'])}>
              {EXPENSE_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {CATEGORY_LABEL[c]}
                </option>
              ))}
            </select>
          </label>
          <label className={s.fieldLabel}>
            Facturation
            <select className={s.select} value={cycle} onChange={(ev) => setCycle(ev.target.value as ExpenseInput['billingCycle'])}>
              {BILLING_CYCLES.map((c) => (
                <option key={c} value={c}>
                  {CYCLE_LABEL[c]}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className={s.formRow}>
          <Input label="Montant (FCFA)" inputMode="numeric" value={amount === '' ? '' : formatNumber(value)} onChange={(ev) => setAmount(ev.target.value.replace(/\D/g, ''))} required />
          <Input
            label={cycle === 'ONE_TIME' ? 'Date de la dépense' : 'Prochain renouvellement'}
            type="date"
            value={date}
            onChange={(ev) => setDate(ev.target.value)}
            hint={cycle === 'ONE_TIME' ? 'Comptée dans le mois de cette date (sinon le mois de création).' : 'Alerte 7 jours avant.'}
          />
        </div>
        <Input label="Notes (facultatif)" value={notes} maxLength={1000} onChange={(ev) => setNotes(ev.target.value)} />
        <div className={s.check}>
          <Switch label="Active (comptée dans les charges)" checked={active} onChange={setActive} />
          <span aria-hidden>Active (comptée dans les charges)</span>
        </div>
        {err && (
          <div className={s.errorBox} role="alert">
            {err}
          </div>
        )}
        <Button type="submit" block loading={busy} disabled={!valid}>
          {e ? 'Enregistrer' : 'Ajouter'}
        </Button>
      </form>
    </Sheet>
  );
}

function DeleteExpenseSheet({ expense, onClose, onDone }: { expense: Expense | null; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  async function remove() {
    if (!expense) return;
    setBusy(true);
    try {
      await adminApi.deleteExpense(expense.id);
      toast.show('Dépense supprimée', 'success');
      onClose();
      onDone();
    } catch (x) {
      toast.show(errorMessage(x), 'error');
    } finally {
      setBusy(false);
    }
  }
  return (
    <Sheet open={!!expense} onClose={onClose} title="Supprimer cette dépense ?" locked={busy}>
      {expense && (
        <div className={s.form}>
          <p style={{ margin: 0 }}>
            « {expense.name} » ({formatAmount(expense.amountFcfa)}, {CYCLE_LABEL[expense.billingCycle].toLowerCase()}). Pour un abonnement arrêté, préférez le <strong>désactiver</strong> : il reste dans
            l’historique.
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
