import assert from 'node:assert/strict';
import test from 'node:test';
import {
  manualReceipt,
  refundRequest,
  manualRefundProof,
  instant,
} from '../src/modules/payments/manual.validation.js';
import { verifyProviderRefund } from '../src/modules/payments/refund.verification.js';

test('manual money and UTC proof validation is exact, normalized and cannot assert status/actor', () => {
  const value = {
    kind: 'DP',
    amount: '9007199254740993',
    method: 'BANK_TRANSFER',
    received_at: '2026-11-08T00:00:00Z',
    reference: 'bank-ref',
    reason: 'Actual receipt',
    confirmed_received: true,
  };
  assert.equal(manualReceipt(value).amount, '9007199254740993');
  assert.equal(instant(value.received_at), '2026-11-08T00:00:00.000000Z');
  for (const patch of [
    { amount: '9223372036854775808' },
    { amount: '1.1' },
    { kind: ['DP'] },
    { status: 'PAID' },
    { created_by: 'forged' },
    { received_at: '2026-02-30T00:00:00Z' },
    { reference: undefined },
  ])
    assert.throws(() => manualReceipt({ ...value, ...patch }));
  assert.throws(() =>
    manualRefundProof({
      confirmed_refunded: true,
      refunded_at: value.received_at,
    }),
  );
  assert.throws(() =>
    refundRequest({
      source: ['MANUAL'],
      amount: '1',
      reason: 'x',
      approved: true,
      method: 'CASH',
      reference: 'x',
    }),
  );
});
test('provider completion requires a unique exact refund, merchant/transaction/amount and explicit bank confirmation, not aggregate status', () => {
  const expected = {
    provider_order_id: 'order',
    provider_transaction_id: 'txn',
    merchant_id: 'MERCHANT',
    amount: '10000',
    method: 'credit_card',
    refund_amount: '1000',
    provider_refund_id: '123',
    reference: 'refund-key',
  };
  const row = {
    refund_chargeback_id: 123,
    refund_key: 'refund-key',
    refund_amount: '1000.00',
    refund_method: 'online',
    bank_confirmed_at: '2026-11-08 09:00:00',
  };
  const body = {
    order_id: 'order',
    transaction_id: 'txn',
    merchant_id: 'MERCHANT',
    gross_amount: '10000.00',
    currency: 'IDR',
    status_code: '200',
    transaction_status: 'partial_refund',
    payment_type: 'credit_card',
    fraud_status: 'accept',
    refunds: [row],
  };
  assert.equal(
    verifyProviderRefund(body, expected).refunded_at,
    '2026-11-08T02:00:00.000Z',
  );
  for (const patch of [
    { refunds: [] },
    { refunds: [row, row] },
    { refunds: [{ ...row, bank_confirmed_at: undefined }] },
    { refunds: [{ ...row, refund_key: 'wrong' }] },
    { refunds: [{ ...row, refund_amount: '999.00' }] },
    { refunds: [{ ...row, refund_chargeback_id: 9007199254740992 }] },
    { merchant_id: 'wrong' },
    { transaction_id: 'wrong' },
    { gross_amount: '10001.00' },
    { fraud_status: 'challenge' },
  ])
    assert.throws(() => verifyProviderRefund({ ...body, ...patch }, expected));
});
