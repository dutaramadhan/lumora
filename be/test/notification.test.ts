import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import {
  decodeProviderStatus,
  eventDigest,
  providerTime,
  verifyNotification,
} from '../src/modules/payments/notification.validation.js';

const key = 'synthetic-key-only';
const status = {
  order_id: 'LMR-DP-test',
  merchant_id: 'TEST-MERCHANT',
  transaction_id: 'test-transaction',
  gross_amount: '9223372036854775807.00',
  status_code: '200',
  transaction_status: 'settlement',
  payment_type: 'bank_transfer',
  settlement_time: '2026-11-08 09:00:00',
};
function sign(row: typeof status) {
  return {
    ...row,
    signature_key: createHash('sha512')
      .update(row.order_id + row.status_code + row.gross_amount + key)
      .digest('hex'),
  };
}

test('signature validation is exact, bounded and preserves integer rupiah', () => {
  const signed = sign(status);
  assert.equal(verifyNotification(signed, key).amount, '9223372036854775807');
  assert.throws(() =>
    verifyNotification(
      { ...signed, gross_amount: '9223372036854775806.00' },
      key,
    ),
  );
  for (const value of [
    null,
    [],
    {},
    { ...signed, signature_key: 'a'.repeat(127) },
    { ...signed, order_id: '../x' },
    sign({ ...status, gross_amount: '9223372036854775808.00' }),
    sign({ ...status, gross_amount: '1e3' }),
    sign({ ...status, gross_amount: '10.01' }),
  ])
    assert.throws(() => verifyNotification(value, key));
});
test('provider calendar timestamps use Jakarta and reject normalized impossible dates', () => {
  assert.equal(providerTime('2026-11-08 09:00:00'), '2026-11-08T02:00:00.000Z');
  for (const time of [
    '2026-02-30 10:00:00',
    '2026-11-08T09:00:00Z',
    '2026-13-01 10:00:00',
    '2026-01-01 24:00:00',
    '0000-01-01 10:00:00',
    null,
  ])
    assert.throws(() => providerTime(time));
  assert.throws(() =>
    decodeProviderStatus({ ...status, settlement_time: undefined }),
  );
  assert.equal(
    decodeProviderStatus({
      ...status,
      transaction_status: 'capture',
      payment_type: 'credit_card',
      fraud_status: 'accept',
      transaction_time: '2026-11-08 09:00:00',
    }).receivedAt,
    '2026-11-08T02:00:00.000Z',
  );
});
test('only normalized allowlisted status data enters event identity', () => {
  const decoded = decodeProviderStatus(status);
  assert.equal(
    eventDigest(decoded, 'status'),
    eventDigest(
      decodeProviderStatus({
        ...status,
        email: 'private@example.test',
        signature_key: 'secret',
        card: 'private',
      }),
      'status',
    ),
  );
  assert.notEqual(
    eventDigest(decoded, 'status'),
    eventDigest({ ...decoded, state: 'pending' }, 'status'),
  );
  for (const patch of [
    { currency: 'USD' },
    { fraud_status: 'unknown' },
    { transaction_status: 'unexpected' },
    { transaction_id: 'x'.repeat(257) },
    { payment_type: '../secret' },
  ])
    assert.throws(() => decodeProviderStatus({ ...status, ...patch }));
});
