import type { FastifyBaseLogger } from 'fastify';
import type { TransferProcessor } from '../modules/transfers/processor.js';

/** Interval job re-checking transfers stuck in pending states. Never overlaps itself. */
export function startReconciler(processor: TransferProcessor, log: FastifyBaseLogger, intervalMs: number): () => void {
  if (intervalMs <= 0) return () => undefined;
  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      const r = await processor.reconcileAll();
      if (r.legs || r.resumed) log.info({ reconciler: r }, 'reconciler pass');
    } catch (err) {
      log.error({ err: (err as Error).message }, 'reconciler pass failed');
    } finally {
      running = false;
    }
  }, intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}
