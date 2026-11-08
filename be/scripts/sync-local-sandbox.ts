import { createDatabase } from '../src/database/pool.js';
import {
  sandboxDatabaseUrl,
  validateLocalSandbox,
  assertSandboxDatabase,
} from '../src/config/local-sandbox.js';
import { loadMidtransSandboxConfig } from '../src/modules/payments/midtrans.config.js';
import { createMidtransSandboxAdapter } from '../src/modules/payments/midtrans.adapter.js';
import { createNotificationService } from '../src/modules/payments/notification.service.js';
import { createAllocationService } from '../src/modules/inventory/allocation.service.js';

let db: ReturnType<typeof createDatabase> | undefined;
try {
  const env = {
    ...process.env,
    NODE_ENV: process.env.NODE_ENV ?? 'development',
    LUMORA_LOCAL_SANDBOX: 'true',
    DATABASE_URL: sandboxDatabaseUrl(process.env.DATABASE_URL!),
  };
  validateLocalSandbox(env);
  const code = process.argv[2];
  if (!code || !/^[A-Za-z0-9_-]{1,64}$/.test(code))
    throw new Error('Booking code required');
  db = createDatabase(env.DATABASE_URL);
  await assertSandboxDatabase(db.pool);
  const cfg = loadMidtransSandboxConfig(env)!;
  const adapter = createMidtransSandboxAdapter(cfg);
  const verifier = createNotificationService(
    db.pool,
    cfg,
    adapter,
    createAllocationService(db.pool, {
      purpose: 'SYNTHETIC',
      turnaround_days: 0,
      allow_future_unreturned: false,
    }),
    'RECONCILIATION',
  );
  const rows = (
    await db.pool.query(
      "SELECT p.provider_order_id FROM lumora.payments p JOIN lumora.reservations r ON r.id=p.reservation_id WHERE r.code=$1 AND p.source='MIDTRANS' ORDER BY p.created_at DESC,p.id DESC LIMIT 20",
      [code],
    )
  ).rows;
  if (!rows.length) throw new Error('No sandbox attempt');
  let observed = 0,
    unavailable = 0;
  for (const row of rows) {
    try {
      await verifier.applyStatus(
        row.provider_order_id,
        await adapter.status(row.provider_order_id),
      );
      observed++;
    } catch {
      unavailable++;
    }
  }
  const result = (
    await db.pool.query(
      'SELECT r.status,t.net_paid::text,t.outstanding::text,t.unresolved_received_funds::text FROM lumora.reservations r JOIN lumora.reservation_payment_totals t ON t.reservation_id=r.id WHERE r.code=$1',
      [code],
    )
  ).rows[0];
  console.log(
    JSON.stringify({
      sandbox: true,
      observed_attempts: observed,
      unavailable_attempts: unavailable,
      ...result,
    }),
  );
  if (unavailable) process.exitCode = 1;
} catch {
  console.error(
    'Sandbox status could not be verified. No browser assertion or manual paid override was accepted. Check the booking/provider status and retry.',
  );
  process.exitCode = 1;
} finally {
  await db?.close();
}
