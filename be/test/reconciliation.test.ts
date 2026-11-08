import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { retryDelay } from '../src/modules/payments/reconciliation.repository.js';
import { startReconciliationWorker } from '../src/modules/payments/reconciliation.worker.js';
import { createMidtransSandboxAdapter } from '../src/modules/payments/midtrans.adapter.js';
import { fakeMidtrans } from './support/snap-fixture.js';

test('reconciliation retry schedule is capped while worker stop aborts in-flight work without overlap or restart', async () => {
  assert.deepEqual(
    Array.from({ length: 8 }, (_, i) => retryDelay(i + 1)),
    [30, 60, 120, 240, 480, 960, 1800, 1800],
  );
  let calls = 0,
    aborted = false;
  const worker = startReconciliationWorker(
    {
      async runBatch(_limit, signal) {
        calls++;
        return new Promise<number>((resolve) => {
          signal!.addEventListener(
            'abort',
            () => {
              aborted = true;
              resolve(0);
            },
            { once: true },
          );
        });
      },
    },
    1,
  );
  await delay(20);
  assert.equal(calls, 1);
  await worker.stop();
  await worker.stop();
  await delay(10);
  assert.equal(calls, 1);
  assert.equal(aborted, true);
});
test('sandbox cancellation only accepts bounded authenticated success or exact idempotent cancellation response', async () => {
  const token = '11111111-1111-4111-8111-111111111111';
  for (const [code, body, valid] of [
    [200, { canceled_at: '2026-11-08T06:00:00.000Z' }, true],
    [400, { error_messages: ['token already canceled'] }, true],
    [401, { error_messages: ['token already canceled'] }, false],
    [400, { error_messages: ['Transaction is on progress'] }, false],
    [404, { error_messages: ['token not found'] }, false],
    [200, {}, false],
  ] as const) {
    const adapter = createMidtransSandboxAdapter(
      fakeMidtrans,
      async (url, init) => {
        assert.equal(
          String(url),
          `https://app.sandbox.midtrans.com/snap/v1/transactions/${token}/cancel`,
        );
        assert.equal(init?.redirect, 'error');
        assert.equal(
          new Headers(init?.headers).get('Authorization'),
          `Basic ${Buffer.from(fakeMidtrans.serverKey + ':').toString('base64')}`,
        );
        return Response.json(body, { status: code });
      },
    );
    if (valid) await adapter.cancelSnap(token);
    else await assert.rejects(adapter.cancelSnap(token));
  }
});
