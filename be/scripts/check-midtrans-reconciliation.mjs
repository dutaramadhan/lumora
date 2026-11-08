// Explicit sandbox-only cancellation proof; no payment or dashboard changes.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { loadMidtransSandboxConfig } from '../src/modules/payments/midtrans.config.ts';
import { createMidtransSandboxAdapter } from '../src/modules/payments/midtrans.adapter.ts';
import { createSnapFixture } from '../test/support/snap-fixture.ts';

let fixture,
  stage = 'configuration',
  httpStatus = null;
try {
  const config = loadMidtransSandboxConfig(process.env);
  assert.ok(config && process.env.TEST_DATABASE_ADMIN_URL);
  const transport = async (url, init) => {
    const response = await fetch(url, init);
    httpStatus = response.status;
    return response;
  };
  fixture = await createSnapFixture(transport, config);
  const adapter = createMidtransSandboxAdapter(config, transport);
  stage = 'snap-create';
  const result = await fixture.service.checkout(fixture.input(2), randomUUID());
  const payment = result.receipt.payment;
  assert.equal(payment.integration_status, 'READY');
  stage = 'snap-cancel';
  await adapter.cancelSnap(payment.snap_token);
  stage = 'snap-cancel-retry';
  await adapter.cancelSnap(payment.snap_token);
  stage = 'status-after-cancel';
  assert.equal((await adapter.lookup(payment.order_id)).kind, 'NOT_FOUND');
  console.info(
    JSON.stringify({
      event: 'midtrans_sandbox_reconciliation_transport_verified',
      snap_cancel: true,
      cancel_retry: true,
      core_not_found: true,
      settlement: false,
    }),
  );
} catch {
  console.error(
    JSON.stringify({
      event: 'midtrans_sandbox_reconciliation_probe_failed',
      stage,
      http_status: httpStatus,
    }),
  );
  process.exitCode = 1;
} finally {
  try {
    await fixture?.close();
  } catch {
    console.error('Sandbox test database cleanup failed.');
    process.exitCode = 1;
  }
}
