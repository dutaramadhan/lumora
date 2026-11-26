import { createBackend } from './backend.js';
import { ConfigurationError, loadConfig } from './config/environment.js';
import { listen } from './lifecycle.js';
import { startReconciliationWorker } from './modules/payments/reconciliation.worker.js';

let backend: Awaited<ReturnType<typeof createBackend>> | undefined;
let paymentWorker: ReturnType<typeof startReconciliationWorker> | undefined;

try {
  const config = loadConfig(process.env);
  const application = await createBackend(process.env);
  backend = application;
  const { app, health, reconciliation } = application;
  const runtime = await listen(config, app, health, async () => {
    await paymentWorker?.stop();
    await application.close();
  });
  if (reconciliation) paymentWorker = startReconciliationWorker(reconciliation);
  console.info(JSON.stringify({ event: 'server_listening' }));

  let stopping = false;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    void runtime.shutdown().then(
      () => {
        console.info(JSON.stringify({ event: 'server_stopped' }));
      },
      () => {
        console.error(JSON.stringify({ event: 'shutdown_failed' }));
        // A failed/blocked resource cleanup must not keep the process alive forever.
        process.exit(1);
      },
    );
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
} catch (error) {
  await paymentWorker?.stop();
  await backend?.close().catch(() => {});
  const message =
    error instanceof ConfigurationError
      ? { event: 'configuration_invalid', fields: error.fields }
      : { event: 'startup_failed' };
  console.error(JSON.stringify(message));
  process.exitCode = 1;
}
