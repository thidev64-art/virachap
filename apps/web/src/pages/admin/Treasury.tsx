import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { ApiError, errorMessage } from '../../api';
import { adminApi, CATEGORY_LABEL, EXPENSE_CATEGORIES, type ExpenseCategory, type FounderWithdrawal, MIN_PAYOUT, type PayoutPreview, type WithdrawalPurpose } from '../../api/admin';
import { useAuth } from '../../state/auth';
import { detectNetwork, type Network, NETWORK_META, normalizeMsisdn } from '../../lib/network';
import { uuid } from '../../lib/id';
import { Pills } from './Pills';
import { Button, Input, Sheet, Switch, useToast } from '../../design-system';
import { CircleAlert, CircleCheck, Plus, RefreshCw, Trash2 as Trash } from '../../design-system/icons';
import { cx } from '../../lib/cx';
import { formatAmount, formatNumber, formatPhone, parseAmount } from '../../lib/format';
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
          Nouveau retrait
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
                  <dt>(3) Retraits effectués ou en cours, frais MoneyFusion compris ({formatNumber(t.founderWithdrawalsCount)})</dt>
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
              {t.payoutsPending.count > 0 && (
                <p className={s.note}>
                  Dont {formatNumber(t.payoutsPending.count)} versement{t.payoutsPending.count > 1 ? 's' : ''} MoneyFusion en attente de confirmation : <strong>{formatAmount(t.payoutsPending.total)}</strong> déjà réservés.
                </p>
              )}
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

          <Panel title="Retraits et versements" hint="Chaque versement, ajout ou suppression est inscrit dans le journal d’audit.">
            {t.withdrawals.length === 0 ? (
              <p className={s.empty}>Aucun retrait enregistré.</p>
            ) : (
              <WithdrawalTable withdrawals={t.withdrawals} onRemove={setRemoving} onChanged={reload} />
            )}
          </Panel>

          <NewWithdrawalSheet open={adding} available={t.available} onClose={() => setAdding(false)} onDone={reload} />
          <DeleteWithdrawalSheet withdrawal={removing} onClose={() => setRemoving(null)} onDone={reload} />
        </>
      )}
    </>
  );
}

function ManualForm({ available, busy, setBusy, onClose, onDone }: { available: number; busy: boolean; setBusy: (v: boolean) => void; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const today = new Date().toISOString().slice(0, 10);
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(today);
  const [method, setMethod] = useState(METHODS[0]!);
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [force, setForce] = useState(false);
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
      <form
        className={s.form}
        onSubmit={(e) => {
          e.preventDefault();
          if (canSubmit) void submit();
        }}
      >
        <p className={s.note} style={{ marginTop: 0 }}>
          Pour un retrait déjà fait hors de l’appli (virement, espèces…) : rien n’est envoyé, le montant est seulement déduit du bénéfice.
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

// ---------- Nouveau retrait : versement direct MoneyFusion ou enregistrement manuel ----------

type Mode = 'direct' | 'manual';

function NewWithdrawalSheet({ open, available, onClose, onDone }: { open: boolean; available: number; onClose: () => void; onDone: () => void }) {
  const [mode, setMode] = useState<Mode>('direct');
  const [busy, setBusy] = useState(false);
  return (
    <Sheet open={open} onClose={onClose} title="Retrait fondateur" locked={busy}>
      <div className={s.form}>
        <Pills<Mode>
          label="Type de retrait"
          size="md"
          className={s.segBlock}
          value={mode}
          onChange={setMode}
          options={[
            { value: 'direct', label: 'Retrait direct' },
            { value: 'manual', label: 'Enregistrement manuel' },
          ]}
        />
        <p className={s.note} style={{ marginTop: 0 }}>
          {mode === 'direct' ? 'Versement réel par MoneyFusion vers Flooz ou T-Money. ' : ''}Bénéfice disponible : <strong>{formatAmount(available)}</strong>
        </p>
        {mode === 'direct' ? (
          <DirectForm key="direct" available={available} busy={busy} setBusy={setBusy} onClose={onClose} onDone={onDone} />
        ) : (
          <ManualForm key="manual" available={available} busy={busy} setBusy={setBusy} onClose={onClose} onDone={onDone} />
        )}
      </div>
    </Sheet>
  );
}

const PURPOSES: Array<{ value: WithdrawalPurpose; label: string }> = [
  { value: 'PROFIT_PAYOUT', label: 'Bénéfice fondateur' },
  { value: 'APP_EXPENSE', label: 'Achat / Service App' },
];

function DirectForm({ available, busy, setBusy, onClose, onDone }: { available: number; busy: boolean; setBusy: (v: boolean) => void; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const { me } = useAuth();
  const myPhone = me?.phone ?? '';
  const myNetwork = (myPhone && detectNetwork(myPhone)) || 'TMONEY';

  const [purpose, setPurposeState] = useState<WithdrawalPurpose>('PROFIT_PAYOUT');
  const [network, setNetwork] = useState<Network>(myNetwork);
  const [phone, setPhone] = useState(myPhone ? formatPhone(myPhone) : '');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [createExpense, setCreateExpense] = useState(true);
  const [expenseName, setExpenseName] = useState('');
  const [expenseCategory, setExpenseCategory] = useState<ExpenseCategory>('INFRASTRUCTURE');
  const [force, setForce] = useState(false);
  const [pin, setPin] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [preview, setPreview] = useState<PayoutPreview | null>(null);
  const [previewing, setPreviewing] = useState(false);
  // Une clé par demande : un double clic ou une réponse perdue ne versent jamais deux fois.
  const idem = useRef(uuid());

  const setPurpose = (p: WithdrawalPurpose) => {
    setPurposeState(p);
    // Bénéfice : votre numéro ; dépense : le numéro du prestataire, à saisir.
    if (p === 'PROFIT_PAYOUT') {
      setPhone(myPhone ? formatPhone(myPhone) : '');
      setNetwork(myNetwork);
    } else setPhone('');
  };

  const value = parseAmount(amount);
  const msisdn = normalizeMsisdn(phone);
  const phoneNetwork = phone.replace(/\D/g, '').length >= 2 ? detectNetwork(phone) : null;
  const networkMismatch = !!msisdn && phoneNetwork !== network;

  // Le réseau suit le numéro saisi.
  useEffect(() => {
    if (phoneNetwork) setNetwork(phoneNetwork);
  }, [phoneNetwork]);

  // Récapitulatif en direct : les frais et le reste viennent du serveur (même calcul que le versement).
  useEffect(() => {
    if (value < MIN_PAYOUT) {
      setPreview(null);
      return;
    }
    let alive = true;
    setPreviewing(true);
    const h = setTimeout(() => {
      adminApi
        .payoutPreview(value)
        .then((p) => alive && setPreview(p))
        .catch(() => alive && setPreview(null))
        .finally(() => alive && setPreviewing(false));
    }, 250);
    return () => {
      alive = false;
      clearTimeout(h);
    };
  }, [value]);

  const exceeds = preview ? preview.exceedsAvailable : false;
  const expenseOk = purpose !== 'APP_EXPENSE' || !createExpense || expenseName.trim().length > 0;
  const canSubmit =
    value >= MIN_PAYOUT && !!msisdn && !networkMismatch && !!preview && preview.amount === value && expenseOk && /^\d{4}$/.test(pin) && (!exceeds || (force && note.trim().length > 0));

  async function submit() {
    if (!msisdn || !preview) return;
    setBusy(true);
    setErr(null);
    try {
      const r = await adminApi.payout(
        {
          purpose,
          network,
          recipientPhone: msisdn,
          amount: value,
          note: note.trim() || null,
          pin,
          force: exceeds && force,
          createExpense: purpose === 'APP_EXPENSE' && createExpense,
          expenseName: purpose === 'APP_EXPENSE' && createExpense ? expenseName.trim() : null,
          expenseCategory: purpose === 'APP_EXPENSE' && createExpense ? expenseCategory : null,
        },
        idem.current,
      );
      const w = r.withdrawal;
      toast.show(
        w.status === 'COMPLETED'
          ? `${formatAmount(w.amount)} versés sur ${formatPhone(w.recipientPhone ?? msisdn)}`
          : w.status === 'FAILED'
            ? 'Versement refusé par MoneyFusion : réservation libérée'
            : `Versement de ${formatAmount(w.amount)} lancé : en attente de MoneyFusion`,
        w.status === 'FAILED' ? 'error' : 'success',
      );
      idem.current = uuid();
      onClose();
      onDone();
    } catch (e) {
      setPin('');
      // Réponse du serveur : la demande n'a rien créé, une nouvelle clé pour la suivante. Erreur réseau : on garde la clé.
      if (e instanceof ApiError) idem.current = uuid();
      setErr(e instanceof ApiError ? e.message : errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className={s.form}
      onSubmit={(e) => {
        e.preventDefault();
        if (canSubmit && !busy) void submit();
      }}
    >
      <Pills<WithdrawalPurpose> label="Objet du versement" className={s.segBlock} value={purpose} onChange={setPurpose} options={PURPOSES} />

      {purpose === 'APP_EXPENSE' && (
        <div className={s.payoutExpense}>
          <div className={s.switchRow}>
            <div className={s.switchText}>
              <strong>Ajouter automatiquement aux Coûts &amp; Abonnements</strong>
              <span>Dépense ponctuelle créée quand MoneyFusion confirme le versement (frais compris).</span>
            </div>
            <Switch label="Ajouter aux coûts" checked={createExpense} onChange={setCreateExpense} />
          </div>
          {createExpense && (
            <div className={s.form}>
              <Input label="Nom de la dépense" value={expenseName} maxLength={120} onChange={(e) => setExpenseName(e.target.value)} placeholder="Hébergement, campagne Facebook…" required />
              <label className={s.fieldLabel}>
                Catégorie
                <select className={s.select} value={expenseCategory} onChange={(e) => setExpenseCategory(e.target.value as ExpenseCategory)}>
                  {EXPENSE_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {CATEGORY_LABEL[c]}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          )}
        </div>
      )}

      <div className={s.fieldLabel}>
        Réseau
        <Pills<Network>
          label="Réseau du destinataire"
          className={s.segBlock}
          value={network}
          onChange={setNetwork}
          options={[
            { value: 'FLOOZ', label: NETWORK_META.FLOOZ.label },
            { value: 'TMONEY', label: NETWORK_META.TMONEY.label },
          ]}
        />
      </div>
      <div className={s.formRow}>
        <Input
          label="Numéro"
          inputMode="tel"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          placeholder="90 00 00 00"
          required
        />
        <Input label="Montant (FCFA)" inputMode="numeric" value={amount ? formatNumber(value) : ''} onChange={(e) => setAmount(e.target.value)} required />
      </div>
      <p className={s.note} style={{ marginTop: -4 }}>{purpose === 'PROFIT_PAYOUT' ? 'Votre numéro administrateur, prérempli : modifiable.' : 'Numéro Flooz ou T-Money du prestataire à payer.'}</p>
      {networkMismatch && <p className={s.fieldError}>Ce numéro n’est pas un numéro {NETWORK_META[network].label}.</p>}
      {value > 0 && value < MIN_PAYOUT && <p className={s.fieldError}>Minimum {formatAmount(MIN_PAYOUT)} pour un versement MoneyFusion.</p>}
      <Input label={exceeds && force ? 'Note (obligatoire pour un versement forcé)' : 'Note (facultatif)'} value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />

      <dl className={cx(s.kv, s.recap)} aria-live="polite">
        <div>
          <dt>Montant envoyé</dt>
          <dd>{value >= MIN_PAYOUT ? formatAmount(value) : '—'}</dd>
        </div>
        <div>
          <dt>Frais MoneyFusion (2,5 %)</dt>
          <dd>{preview ? formatAmount(preview.providerFee) : '—'}</dd>
        </div>
        <div className={s.recapTotal}>
          <dt>Total déduit du bénéfice</dt>
          <dd>{preview ? formatAmount(preview.totalDeducted) : '—'}</dd>
        </div>
        <div>
          <dt>Bénéfice restant</dt>
          <dd className={cx(preview && preview.availableAfter < 0 && s.neg)}>{preview ? formatAmount(preview.availableAfter) : formatAmount(available)}</dd>
        </div>
        {previewing && !preview && <p className={s.note}>Calcul…</p>}
      </dl>

      {exceeds && preview && (
        <div className={s.warnBox}>
          <strong>Ce versement dépasse le bénéfice disponible de {formatAmount(preview.totalDeducted - preview.available)}.</strong> Vous enverriez de l’argent qui appartient aux clients.
          <label className={s.check} style={{ marginTop: 10 }}>
            <input type="checkbox" checked={force} onChange={(e) => setForce(e.target.checked)} />
            <span>Forcer quand même (note obligatoire ; alerte CRITIQUE et journal d’audit).</span>
          </label>
        </div>
      )}

      <Input
        label="Votre PIN administrateur"
        type="password"
        inputMode="numeric"
        autoComplete="off"
        maxLength={4}
        value={pin}
        onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
        placeholder="••••"
      />
      {err && (
        <div className={s.errorBox} role="alert">
          {err}
        </div>
      )}
      <Button type="submit" block loading={busy} disabled={!canSubmit} variant={exceeds ? 'danger' : 'primary'}>
        {!preview || value < MIN_PAYOUT ? 'Envoyer le versement' : exceeds ? `Forcer l’envoi de ${formatAmount(value)}` : `Envoyer ${formatAmount(value)}`}
      </Button>
      <p className={s.note} style={{ marginTop: 0 }}>
        L’argent part immédiatement du compte MoneyFusion de ViraChap. Un versement envoyé ne peut pas être annulé depuis l’appli.
      </p>
    </form>
  );
}

// ---------- Historique ----------

const STATUS_PILL: Record<FounderWithdrawal['status'], { tone: 'success' | 'warning' | 'danger'; label: string }> = {
  COMPLETED: { tone: 'success', label: 'Effectué' },
  PENDING: { tone: 'warning', label: 'En attente' },
  FAILED: { tone: 'danger', label: 'Échoué' },
};

function WithdrawalTable({ withdrawals, onRemove, onChanged }: { withdrawals: FounderWithdrawal[]; onRemove: (w: FounderWithdrawal) => void; onChanged: () => void }) {
  const toast = useToast();
  const [syncing, setSyncing] = useState<string | null>(null);

  async function sync(w: FounderWithdrawal) {
    setSyncing(w.id);
    try {
      const r = await adminApi.syncPayout(w.id);
      const st = r.withdrawal.status;
      toast.show(st === 'COMPLETED' ? 'Versement confirmé par MoneyFusion' : st === 'FAILED' ? 'Versement échoué : réservation libérée' : 'Toujours en attente chez MoneyFusion', st === 'FAILED' ? 'error' : 'success');
      onChanged();
    } catch (e) {
      toast.show(errorMessage(e), 'error');
    } finally {
      setSyncing(null);
    }
  }

  return (
    <div className={s.tableWrap}>
      <table className={s.table}>
        <thead>
          <tr>
            <th>Date</th>
            <th>Type</th>
            <th className={s.right}>Montant</th>
            <th className={s.right}>Frais</th>
            <th className={s.right}>Total déduit</th>
            <th>Destinataire</th>
            <th>Statut</th>
            <th>Note</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {withdrawals.map((w) => {
            const direct = w.mode === 'DIRECT_PAYOUT';
            const st = STATUS_PILL[w.status];
            return (
              <tr key={w.id} className={cx(w.status === 'FAILED' && s.rowMuted)}>
                <td className={s.num}>{formatDate(w.withdrawalDate)}</td>
                <td>
                  <span className={s.badgeStack}>
                    <Pill tone={direct ? 'ink' : undefined}>{direct ? 'Direct MoneyFusion' : 'Manuel'}</Pill>
                    {direct && <Pill>{w.purpose === 'APP_EXPENSE' ? 'Dépense App' : 'Bénéfice'}</Pill>}
                  </span>
                </td>
                <td className={s.right}>
                  <strong>
                    <Money value={w.amount} />
                  </strong>
                </td>
                <td className={cx(s.right, s.nowrap)}>
                  {direct ? (
                    <span title={w.providerFeeEstimated ? 'Estimés (2,5 %)' : 'Frais réels MoneyFusion'}>
                      <Money value={w.providerFee} />
                      {w.providerFeeEstimated && w.status !== 'FAILED' ? ' *' : ''}
                    </span>
                  ) : (
                    '—'
                  )}
                </td>
                <td className={s.right}>{w.status === 'FAILED' ? <s>{formatAmount(w.totalDeducted)}</s> : <Money value={w.totalDeducted} />}</td>
                <td className={s.nowrap}>
                  {direct && w.recipientPhone ? (
                    <span className={s.ref}>
                      {w.network ? `${NETWORK_META[w.network].label} · ` : ''}
                      {formatPhone(w.recipientPhone)}
                    </span>
                  ) : (
                    <span>
                      {w.method}
                      {w.reference ? <span className={s.ref}> · {w.reference}</span> : null}
                    </span>
                  )}
                </td>
                <td>
                  <Pill tone={st.tone}>{st.label}</Pill>
                </td>
                <td>
                  {w.forced && <Pill tone="warning">Forcé</Pill>} {w.expenseName && w.linkedExpenseId ? <span className={s.note}>→ Coûts : {w.expenseName}</span> : null} {w.note ?? ''}
                </td>
                <td className={s.actions}>
                  {direct && w.status === 'PENDING' && (
                    <Button size="sm" variant="secondary" icon={<RefreshCw />} loading={syncing === w.id} onClick={() => void sync(w)}>
                      Synchroniser
                    </Button>
                  )}
                  {!direct && (
                    <button type="button" className={s.iconBtn} aria-label={`Supprimer le retrait de ${formatAmount(w.amount)}`} onClick={() => onRemove(w)}>
                      <Trash />
                    </button>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className={s.note}>* Frais estimés (2,5 %) tant que MoneyFusion n’a pas communiqué les frais réels. Un versement direct ne peut pas être supprimé.</p>
    </div>
  );
}
