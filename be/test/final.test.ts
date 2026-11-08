import assert from 'node:assert/strict';
import test from 'node:test';
import {
  snapPayload,
  type SnapAttempt,
} from '../src/modules/payments/midtrans.adapter.js';

test('final Snap expiry uses the attempt clock and a shorter exact deadline without extending the rental hold', () => {
  const start = Date.now(),
    attempt: SnapAttempt = {
      kind: 'FINAL',
      id: 'test',
      reservation_id: 'test',
      provider_order_id: 'LMR-FINAL-test',
      merchant_id: 'TEST',
      amount: '9007199254740993',
      created_at: new Date(start).toISOString(),
      hold_created_at: new Date(start).toISOString(),
      expires_at: new Date(start + 12 * 60000).toISOString(),
      enabled_payments: ['bca_va'],
    };
  const body = snapPayload(attempt, 5000, start);
  assert.ok(body.includes('"gross_amount":9007199254740993'));
  assert.equal(JSON.parse(body).expiry.duration, 12);
  assert.throws(() => snapPayload({ ...attempt, kind: 'DP' }, 5000, start));
  assert.throws(() =>
    snapPayload(
      { ...attempt, expires_at: new Date(start + 4 * 60000).toISOString() },
      5000,
      start,
    ),
  );
});
