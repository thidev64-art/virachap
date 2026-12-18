/** Règle 1 du radar : écart de partie double (tâche de fond toutes les 5 min, et à la demande depuis /admin). */
import type { Executor } from '../../db/index.js';
import { ledgerCheck } from '../admin/finance.js';
import type { AlertCenter } from './alerts.js';
import { fcfa } from './fraud.js';

export async function scanLedger(db: Executor, alerts: AlertCenter) {
  const l = await ledgerCheck(db);
  if (l.balanced) return { ...l, alert: null };
  const alert = await alerts.raise({
    severity: 'CRITICAL',
    type: 'LEDGER_GAP',
    title: 'Écart de partie double',
    message: `Le grand livre n'est pas équilibré : écart de ${fcfa(l.gap)} (débits ${fcfa(l.debits)}, crédits ${fcfa(l.credits)}, ${l.balanceMismatches} solde(s) différent(s) du grand livre).`,
    metadata: { ...l },
    dedupeKey: 'LEDGER_GAP',
  });
  return { ...l, alert };
}
