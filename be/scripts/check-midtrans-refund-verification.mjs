// Read-only real sandbox negative probe. Original credit is a controlled fact
// only inside a disposable DB; no provider refund/transfer request is sent.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createManualFinanceFixture } from '../test/support/manual-finance-fixture.ts';
import { createManualFinanceService } from '../src/modules/payments/manual.service.ts';
import { loadMidtransSandboxConfig } from '../src/modules/payments/midtrans.config.ts';
import {
  boundedJson,
  createMidtransSandboxAdapter,
} from '../src/modules/payments/midtrans.adapter.ts';

let fixture,
  stage = 'configuration',
  gets = 0,
  notFound = false;
try {
  const config = loadMidtransSandboxConfig(process.env);
  assert.ok(config && process.env.TEST_DATABASE_ADMIN_URL);
  stage = 'synthetic-fixture';
  fixture = await createManualFinanceFixture(true, config);
  const adapter = createMidtransSandboxAdapter(config, async (url, init) => {
    assert.equal(init?.method, 'GET');
    gets++;
    const response = await fetch(url, init);
    const value = await boundedJson(response.clone());
    notFound =
      [200, 404].includes(response.status) && value.status_code === '404';
    return response;
  });
  const service = await createManualFinanceService(
      fixture.db.pool,
      config,
      adapter,
    ),
    payment = fixture.gatewayPayment;
  const result = await service.request(
    fixture.owner,
    payment,
    fixture.request('MIDTRANS'),
    randomUUID(),
  );
  stage = 'authoritative-refund-verification';
  await assert.rejects(
    service.verify(fixture.owner, payment, result.refund.id, {}, randomUUID()),
    /REFUND_VERIFICATION_UNAVAILABLE/,
  );
  assert.equal(gets, 1);
  assert.equal(notFound, true);
  assert.equal(
    (
      await fixture.db.pool.query(
        'SELECT status FROM lumora.payment_refunds WHERE id=$1',
        [result.refund.id],
      )
    ).rows[0].status,
    'PENDING',
  );
  assert.equal(
    (
      await fixture.db.pool.query(
        'SELECT verified_refunds::text FROM lumora.reservation_payment_totals WHERE reservation_id=$1',
        [fixture.bookingId],
      )
    ).rows[0].verified_refunds,
    '0',
  );
  console.info(
    JSON.stringify({
      event: 'midtrans_sandbox_refund_negative_path_verified',
      read_only: true,
      no_deduction: true,
      synthetic_original_credit: true,
      bank_confirmed_refund: false,
    }),
  );
} catch {
  console.error(
    JSON.stringify({ event: 'midtrans_sandbox_refund_probe_failed', stage }),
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
