import type { AppContext } from '../context.js';
import { scanLedger } from '../modules/control/ledgerScan.js';

/** Radar : contrôle de la partie double à intervalle régulier (ne se chevauche jamais). */
export function startAlertScan(ctx: AppContext, intervalMs: number): () => void {
  if (intervalMs <= 0) return () => undefined;
  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      const r = await scanLedger(ctx.db, ctx.alerts);
      if (!r.balanced) ctx.log.error({ gap: r.gap, mismatches: r.balanceMismatches }, 'ledger out of balance');
    } catch (err) {
      ctx.log.warn({ err: (err as Error).message }, 'ledger scan failed');
    } finally {
      running = false;
    }
  }, intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}
