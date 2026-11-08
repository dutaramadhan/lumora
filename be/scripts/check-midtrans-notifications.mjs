// Explicit sandbox negative-path probe, excluded from CI. A fresh unused Snap
// session is not a paid transaction. Manually deliver an envelope locally and
// prove that the real Status API cannot turn it into verified money.
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { loadMidtransSandboxConfig } from '../src/modules/payments/midtrans.config.ts';
import { createSnapFixture } from '../test/support/snap-fixture.ts';
import { boundedJson } from '../src/modules/payments/midtrans.adapter.ts';

let fixture,
  stage = 'configuration',
  statusGets = 0,
  notFound = false;
try {
  const config = loadMidtransSandboxConfig(process.env);
  assert.ok(config && process.env.TEST_DATABASE_ADMIN_URL);
  fixture = await createSnapFixture(async (url, init) => {
    const response = await fetch(url, init);
    if (init?.method === 'GET') {
      statusGets++;
      const value = await boundedJson(response.clone());
      notFound =
        [200, 404].includes(response.status) && value.status_code === '404';
    }
    return response;
  }, config);
  stage = 'sandbox-snap-create';
  const result = await fixture.service.checkout(fixture.input(2), randomUUID());
  assert.equal(result.receipt.payment.integration_status, 'READY');
  const payment = (
    await fixture.db.pool.query('SELECT * FROM lumora.payments WHERE id=$1', [
      result.receipt.payment.payment_id,
    ])
  ).rows[0];
  const body = {
    order_id: payment.provider_order_id,
    merchant_id: config.merchantId,
    transaction_id: randomUUID(),
    gross_amount: payment.amount + '.00',
    status_code: '200',
    transaction_status: 'settlement',
    payment_type: 'bank_transfer',
  };
  stage = 'forged-notification';
  assert.equal(
    (await fixture.notify({ ...body, signature_key: '0'.repeat(128) })).status,
    401,
  );
  assert.equal(statusGets, 0);
  // A correctly signed envelope is still insufficient without authoritative
  // paid evidence. Signature does not cover the transaction_status field.
  const signature = createHash('sha512')
    .update(
      body.order_id + body.status_code + body.gross_amount + config.serverKey,
    )
    .digest('hex');
  stage = 'authoritative-unpaid-status';
  assert.equal(
    (await fixture.notify({ ...body, signature_key: signature })).status,
    503,
  );
  assert.equal(statusGets, 1);
  assert.equal(notFound, true);
  assert.equal(
    (
      await fixture.db.pool.query(
        'SELECT status FROM lumora.payments WHERE id=$1',
        [payment.id],
      )
    ).rows[0].status,
    'PENDING',
  );
  assert.equal(
    (
      await fixture.db.pool.query(
        "SELECT count(*)::int n FROM lumora.payment_events WHERE payment_id=$1 AND source='WEBHOOK'",
        [payment.id],
      )
    ).rows[0].n,
    0,
  );
  assert.equal(
    (
      await fixture.db.pool.query(
        'SELECT status FROM lumora.reservations WHERE id=$1',
        [payment.reservation_id],
      )
    ).rows[0].status,
    'AWAITING_PAYMENT',
  );
  process.stdout.write(
    JSON.stringify({
      event: 'midtrans_sandbox_notification_negative_path_verified',
      forged_rejected: true,
      authoritative_status_requested: true,
      no_credit: true,
      settlement: false,
      inbound_delivery: false,
    }) + '\n',
  );
} catch {
  process.stderr.write(
    JSON.stringify({
      event: 'midtrans_sandbox_notification_probe_failed',
      stage,
    }) + '\n',
  );
  process.exitCode = 1;
} finally {
  try {
    await fixture?.close();
  } catch {
    process.stderr.write('Sandbox test database cleanup failed.\n');
    process.exitCode = 1;
  }
}
