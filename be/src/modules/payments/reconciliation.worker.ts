import type { createReconciliationService } from './reconciliation.service.js';

export function startReconciliationWorker(
  service: Pick<
    Awaited<ReturnType<typeof createReconciliationService>>,
    'runBatch'
  >,
  intervalMs = 30000,
) {
  if (!Number.isInteger(intervalMs) || intervalMs < 1)
    throw new Error('Invalid reconciliation interval');
  const shutdown = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined,
    active: Promise<void> | undefined;
  const tick = () => {
    active = (async () => {
      try {
        const count = await service.runBatch(10, shutdown.signal);
        if (count)
          console.info(
            JSON.stringify({
              event: 'payment_reconciliation_batch',
              processed: count,
            }),
          );
      } catch {
        if (!shutdown.signal.aborted)
          console.error(
            JSON.stringify({ event: 'payment_reconciliation_failed' }),
          );
      } finally {
        if (!shutdown.signal.aborted) {
          timer = setTimeout(tick, intervalMs);
          timer.unref();
        }
      }
    })();
  };
  timer = setTimeout(tick, 0);
  timer.unref();
  return {
    async stop() {
      shutdown.abort();
      clearTimeout(timer);
      await active;
    },
  };
}
