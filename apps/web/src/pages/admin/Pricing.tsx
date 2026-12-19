import { useState } from 'react';
import { errorMessage } from '../../api';
import { adminApi, FEE_OP_LABEL, type BelowCost, type FeeOp, type FeeSetting, type Limits, type SettingsReport } from '../../api/admin';
import { ApiError } from '../../api/types';
import { useToast } from '../../design-system';
import { cx } from '../../lib/cx';
import { formatAmount, formatNumber, parseAmount } from '../../lib/format';
import s from './admin.module.css';
import { useAdminLive } from './live';
import { formatDateTime, Header, Loading, Panel, Pill, useLoad } from './ui';

const OPS: FeeOp[] = ['bridge', 'merchantQr', 'recharge', 'internal', 'withdrawal'];

/** Coût MoneyFusion estimé d'une opération (même calcul que le garde-fou du serveur). */
function providerCost(op: FeeOp, amount: number, fee: number, collectBps: number, payoutBps: number): number {
  const collect = (x: number) => Math.ceil((x * collectBps) / 10_000);
  const payout = (x: number) => Math.ceil((x * payoutBps) / 10_000);
  if (op === 'bridge' || op === 'merchantQr') return collect(amount + fee) + payout(amount);
  if (op === 'recharge') return collect(amount + fee);
  if (op === 'withdrawal') return payout(amount);
  return 0;
}
const LIMITS: Array<{ key: keyof Limits; label: string; hint: string }> = [
  { key: 'minAmount', label: 'Montant minimum — Pont Direct', hint: 'Par transfert' },
  { key: 'maxPerTransaction', label: 'Plafond par opération', hint: 'Toutes opérations' },
  { key: 'maxPerDay', label: 'Plafond journalier par client', hint: 'Cumul sur 24 h' },
  { key: 'rechargeMin', label: 'Recharge minimum', hint: 'Mobile Money → solde' },
  { key: 'internalMin', label: 'Envoi interne minimum', hint: 'Entre comptes ViraChap' },
  { key: 'withdrawalMin', label: 'Retrait minimum', hint: 'Solde → Mobile Money' },
  { key: 'newAccountWithdrawalAlert', label: 'Alerte retrait élevé (compte < 24 h)', hint: 'Déclenche une alerte de fraude' },
];

/** Opérations sous le coût MoneyFusion renvoyées par le serveur (409 BELOW_PROVIDER_COST). */
export function belowCostOf(e: unknown): BelowCost[] | null {
  if (!(e instanceof ApiError) || e.code !== 'BELOW_PROVIDER_COST') return null;
  const list = e.details?.belowCost;
  return Array.isArray(list) ? (list as BelowCost[]) : [];
}

export function BelowCostList({ items }: { items: BelowCost[] }) {
  return (
    <ul style={{ margin: '8px 0 0', paddingLeft: 18 }}>
      {items.map((b) => (
        <li key={`${b.op}-${b.amount}`}>
          {FEE_OP_LABEL[b.op]} : sur {formatAmount(b.amount)}, frais {formatAmount(b.fee)} pour un coût MoneyFusion de {formatAmount(b.providerCost)}
        </li>
      ))}
    </ul>
  );
}

type FeeDraft = Record<FeeOp, { pct: string; fixedFee: string; minFee: string }>;
type LimitDraft = Record<keyof Limits, string>;

const toFeeDraft = (f: SettingsReport['fees']): FeeDraft =>
  Object.fromEntries(OPS.map((op) => [op, { pct: String(f[op].bps / 100).replace('.', ','), fixedFee: String(f[op].fixedFee), minFee: String(f[op].minFee) }])) as FeeDraft;
const toLimitDraft = (l: Limits): LimitDraft => Object.fromEntries(Object.entries(l).map(([k, v]) => [k, String(v)])) as LimitDraft;
const parsePct = (v: string) => Math.round(parseFloat(v.replace(',', '.').replace(/[^\d.]/g, '') || '0') * 100);

export function AdminPricing() {
  const live = useAdminLive();
  const { data, error, reload } = useLoad(() => adminApi.settings(), [live.version]);
  if (!data) return <Loading error={error} onRetry={reload} />;
  return <PricingForm key={`${data.updatedAt.fees}-${data.updatedAt.limits}`} report={data} />;
}

function PricingForm({ report }: { report: SettingsReport }) {
  const live = useAdminLive();
  const toast = useToast();
  const [fees, setFees] = useState<FeeDraft>(() => toFeeDraft(report.fees));
  const [limits, setLimits] = useState<LimitDraft>(() => toLimitDraft(report.limits));
  const [busy, setBusy] = useState(false);
  const [warn, setWarn] = useState<BelowCost[] | null>(null);

  const feeValue = (op: FeeOp): FeeSetting => ({ bps: parsePct(fees[op].pct), fixedFee: parseAmount(fees[op].fixedFee), minFee: parseAmount(fees[op].minFee) });
  const limitValue = (k: keyof Limits) => parseAmount(limits[k]);
  const changedFees = OPS.filter((op) => JSON.stringify(feeValue(op)) !== JSON.stringify(report.fees[op]));
  const changedLimits = LIMITS.map((l) => l.key).filter((k) => limitValue(k) !== report.limits[k]);
  const dirty = changedFees.length + changedLimits.length > 0;

  async function save(confirmBelowCost = false) {
    setBusy(true);
    try {
      await adminApi.updateSettings({
        fees: changedFees.length ? Object.fromEntries(changedFees.map((op) => [op, feeValue(op)])) : undefined,
        limits: changedLimits.length ? Object.fromEntries(changedLimits.map((k) => [k, limitValue(k)])) : undefined,
        confirmBelowCost: confirmBelowCost || undefined,
      });
      toast.show('Tarifs enregistrés : appliqués aux nouvelles opérations', 'success');
      setWarn(null);
      live.bump();
    } catch (e) {
      const below = belowCostOf(e);
      if (below) setWarn(below);
      else toast.show(errorMessage(e), 'error');
    } finally {
      setBusy(false);
    }
  }

  function resetDefaults() {
    setFees(toFeeDraft(report.defaults.fees));
    setLimits(toLimitDraft(report.defaults.limits));
  }

  const { collectBps, payoutBps } = report.providerCosts;
  return (
    <>
      <Header
        title="Tarifs & plafonds"
        subtitle={`Coût MoneyFusion : ${pctLabel(collectBps)} à l’encaissement, ${pctLabel(payoutBps)} au versement. Les devis déjà émis gardent leur prix.`}
      >
        <button type="button" className={s.pillBtn} onClick={resetDefaults}>
          Valeurs par défaut
        </button>
        <button type="button" className={cx(s.pillBtn, s.pillBtnDark)} disabled={!dirty || busy} onClick={() => void save()}>
          {busy ? 'Enregistrement…' : 'Enregistrer'}
        </button>
      </Header>

      {report.belowCost.length > 0 && (
        <div className={s.warnBox}>
          <strong>Tarifs actuels sous le coût MoneyFusion</strong> (appliqués avec confirmation) :
          <BelowCostList items={report.belowCost} />
        </div>
      )}
      {warn && (
        <div className={s.errorBox} role="alert" style={{ color: 'var(--c-text)' }}>
          <strong>Ces frais ne couvrent pas le coût MoneyFusion.</strong>
          <BelowCostList items={warn} />
          <div className={s.btnRow} style={{ marginTop: 12 }}>
            <button type="button" className={cx(s.pillBtn, s.pillBtnDanger)} disabled={busy} onClick={() => void save(true)}>
              Appliquer quand même
            </button>
            <button type="button" className={s.pillBtn} onClick={() => setWarn(null)}>
              Corriger
            </button>
          </div>
        </div>
      )}

      <Panel title="Frais par opération" hint={`Frais = max(minimum, montant × % + fixe). Modifié : ${report.updatedAt.fees ? `${formatDateTime(report.updatedAt.fees)} UTC` : 'jamais'}`}>
        <div className={s.tableWrap}>
          <table className={s.table}>
            <thead>
              <tr>
                <th>Opération</th>
                <th>Pourcentage</th>
                <th>Fixe (FCFA)</th>
                <th>Minimum (FCFA)</th>
                <th className={s.right}>Frais sur 10 000</th>
                <th className={s.right}>Marge nette</th>
              </tr>
            </thead>
            <tbody>
              {OPS.map((op) => {
                const v = feeValue(op);
                const example = Math.max(v.minFee, Math.ceil((10_000 * v.bps) / 10_000) + v.fixedFee);
                const margin = example - providerCost(op, 10_000, example, collectBps, payoutBps);
                return (
                  <tr key={op}>
                    <td>
                      <strong>{FEE_OP_LABEL[op]}</strong> {changedFees.includes(op) && <Pill tone="warning">Modifié</Pill>}
                    </td>
                    {(['pct', 'fixedFee', 'minFee'] as const).map((f) => (
                      <td key={f}>
                        <input
                          className={s.field}
                          style={{ width: 110 }}
                          inputMode="decimal"
                          aria-label={`${FEE_OP_LABEL[op]} — ${f === 'pct' ? 'pourcentage' : f === 'fixedFee' ? 'frais fixes' : 'minimum'}`}
                          value={fees[op][f]}
                          onChange={(e) => setFees({ ...fees, [op]: { ...fees[op], [f]: e.target.value } })}
                        />
                        {f === 'pct' && <span className={s.muted}> %</span>}
                      </td>
                    ))}
                    <td className={cx(s.right, s.num)}>{formatAmount(example)}</td>
                    <td className={cx(s.right, s.num, margin < 0 && s.neg)} title="Frais − coût MoneyFusion estimé">
                      {formatAmount(margin, { signed: true })}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className={s.note}>
          Pourcentage de 0 à 50 %. Simulation sur 10 000 FCFA : la marge nette déduit le coût MoneyFusion estimé (encaissement + versement pour le Pont Direct et le paiement QR). Les frais du paiement QR sont payés par le client : le marchand reçoit le montant exact. Les codes promo ne s’appliquent pas au paiement QR.
        </p>
      </Panel>

      <Panel title="Plafonds & seuils" hint={`En FCFA. Modifié : ${report.updatedAt.limits ? `${formatDateTime(report.updatedAt.limits)} UTC` : 'jamais'}`}>
        <div className={s.formRow}>
          {LIMITS.map((l) => (
            <label key={l.key} className={s.fieldLabel}>
              <span>
                {l.label} <span className={s.fieldHint}>· {l.hint}</span>
              </span>
              <input
                className={s.field}
                inputMode="numeric"
                value={limits[l.key] ? formatNumber(parseAmount(limits[l.key])) : ''}
                onChange={(e) => setLimits({ ...limits, [l.key]: String(parseAmount(e.target.value)) })}
              />
            </label>
          ))}
        </div>
      </Panel>
    </>
  );
}

const pctLabel = (bps: number) => `${(bps / 100).toLocaleString('fr-FR')} %`;
