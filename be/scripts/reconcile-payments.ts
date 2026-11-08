import { loadDatabaseUrl } from '../src/database/config.js';
import { createDatabase } from '../src/database/pool.js';
import { loadMidtransSandboxConfig } from '../src/modules/payments/midtrans.config.js';
import { createMidtransSandboxAdapter } from '../src/modules/payments/midtrans.adapter.js';
import { createReconciliationService } from '../src/modules/payments/reconciliation.service.js';

const db = createDatabase(loadDatabaseUrl(process.env));
try {
  const config = loadMidtransSandboxConfig(process.env);
  if (!config) throw new Error('Missing sandbox configuration');
  const service = await createReconciliationService(
    db.pool,
    config,
    createMidtransSandboxAdapter(config),
  );
  const processed = await service.runBatch();
  const states = await db.pool.query(
    'SELECT state,count(*)::text count FROM lumora.payment_reconciliation_tasks GROUP BY state ORDER BY state',
  );
  console.info(
    JSON.stringify({
      event: 'payment_reconciliation_operator_batch',
      processed,
      states: states.rows,
    }),
  );
} catch {
  console.error(
    JSON.stringify({ event: 'payment_reconciliation_operator_failed' }),
  );
  process.exitCode = 1;
} finally {
  await db.close();
}
