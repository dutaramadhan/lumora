// Explicit sandbox token/replay probe with a synthetic verified DP in a unique
// disposable DB. It does not prove real DP or final settlement/delivery.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createFinalFixture } from '../test/support/final-fixture.ts';
import { createFinalService } from '../src/modules/payments/final.service.ts';
import { createMidtransSandboxAdapter } from '../src/modules/payments/midtrans.adapter.ts';
import { loadMidtransSandboxConfig } from '../src/modules/payments/midtrans.config.ts';

let fixture,
  stage = 'configuration',
  posts = 0;
try {
  const config = loadMidtransSandboxConfig(process.env);
  assert.ok(config && process.env.TEST_DATABASE_ADMIN_URL);
  stage = 'synthetic-fixture';
  fixture = await createFinalFixture();
  const adapter = createMidtransSandboxAdapter(config, async (url, init) => {
    if (init?.method === 'POST') posts++;
    return fetch(url, init);
  });
  const service = await createFinalService(
      fixture.db.pool,
      config,
      adapter,
      fixture.schedule,
    ),
    key = randomUUID();
  stage = 'final-snap-create';
  const first = await service.create(
    fixture.customer,
    fixture.bookingId,
    {},
    key,
  );
  assert.equal(first.payment.integration_status, 'READY');
  stage = 'same-key-replay';
  const replay = await service.create(
    fixture.customer,
    fixture.bookingId,
    {},
    key,
  );
  assert.deepEqual(replay.payment, first.payment);
  assert.equal(posts, 1);
  assert.equal(
    (
      await fixture.db.pool.query(
        'SELECT amount FROM lumora.payments WHERE id=$1',
        [first.payment.payment_id],
      )
    ).rows[0].amount,
    '10000',
  );
  console.info(
    JSON.stringify({
      event: 'midtrans_sandbox_final_token_verified',
      token_creation: true,
      replay: true,
      synthetic_dp: true,
      settlement: false,
    }),
  );
} catch {
  console.error(
    JSON.stringify({ event: 'midtrans_sandbox_final_probe_failed', stage }),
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
