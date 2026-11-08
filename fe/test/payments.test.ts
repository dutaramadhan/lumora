import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createFinalPayment,
  decodePaymentSession,
  PaymentError,
  paymentFailure,
} from '../src/lib/api/payments.js';
import { decodeBooking } from '../src/lib/api/booking.js';

const id = '11111111-1111-4111-8111-111111111111',
  csrf = 'a'.repeat(64);
const ready = {
  integration_status: 'READY',
  payment_id: id,
  status: 'PENDING',
  snap_token: id,
  redirect_url: `https://app.sandbox.midtrans.com/snap/v4/redirection/${id}`,
};
test('payment handoff permits only pinned sandbox capability paths and projects no raw token/order data', () => {
  assert.deepEqual(
    decodePaymentSession({
      ...ready,
      order_id: 'private',
      provider_body: 'private',
    }),
    { id, url: ready.redirect_url },
  );
  for (const url of [
    'javascript:alert(1)',
    'https://app.sandbox.midtrans.com.evil.test/snap/v4/redirection/' + id,
    'https://user:pass@app.sandbox.midtrans.com/snap/v4/redirection/' + id,
    ready.redirect_url + '?next=evil',
    ready.redirect_url + '#fragment',
    'https://app.midtrans.com/snap/v4/redirection/' + id,
  ])
    assert.throws(() => decodePaymentSession({ ...ready, redirect_url: url }));
  assert.throws(() => decodePaymentSession({ ...ready, status: 'PAID' }));
});
test('final payment sends no client amount, uses scoped CSRF and identical key on explicit retry only', async () => {
  const calls: RequestInit[] = [];
  const fetcher: typeof fetch = async (path, init) => {
    assert.equal(path, `/api/payments/${id}/final`);
    calls.push(init!);
    if (calls.length === 1) throw new TypeError('offline');
    return Response.json({ data: ready });
  };
  await assert.rejects(createFinalPayment(id, csrf, id, fetcher));
  assert.equal(calls.length, 1);
  await createFinalPayment(id, csrf, id, fetcher);
  for (const call of calls) {
    assert.equal(call.body, '{}');
    assert.equal(call.cache, 'no-store');
    assert.equal(call.credentials, 'same-origin');
    assert.equal(call.redirect, 'error');
    assert.equal(new Headers(call.headers).get('X-CSRF-Token'), csrf);
    assert.equal(new Headers(call.headers).get('Idempotency-Key'), id);
  }
  await assert.rejects(createFinalPayment('../other', csrf, id, fetcher));
  assert.equal(calls.length, 2);
});
test('payment recovery hides private provider messages and never interprets failure as no prior creation', async () => {
  for (const [status, code] of [
    [503, 'FINAL_PAYMENT_NOT_READY'],
    [409, 'PAYMENT_RECONCILIATION_REQUIRED'],
    [409, 'NO_BALANCE_DUE'],
    [401, 'AUTHENTICATION_REQUIRED'],
  ] as const) {
    await assert.rejects(
      createFinalPayment(id, csrf, id, async () =>
        Response.json(
          { error: { code, message: 'private bank SQL' } },
          { status },
        ),
      ),
      (error) => {
        assert.ok(error instanceof PaymentError);
        assert.doesNotMatch(paymentFailure(error), /private bank SQL/);
        return true;
      },
    );
  }
  assert.match(
    paymentFailure(new TypeError('private')),
    /permintaan yang sama/,
  );
});
test('rental status is independently decoded from reservation status with exact aggregates and no financial identifiers', () => {
  const raw = {
    reservation_id: id,
    booking_code: 'LMR-TEST',
    status: 'CONFIRMED',
    rental_start: '2090-11-05',
    rental_end: '2090-11-06',
    quantity: 1,
    hold_expires_at: null,
    product: { slug: 'standing-rotary-premium' },
    agreement_price: {
      currency: 'IDR',
      is_original_agreement: true,
      rental_total: '9007199254740993',
      dp_due: '4503599627370497',
      deposit_expected: '0',
    },
    financials: {
      available: false,
      net_paid: null,
      outstanding: null,
      deposit_collected: null,
      deposit_used: null,
      deposit_refunded: null,
    },
    csrf_token: csrf,
    context_expires_at: '2090-11-05T00:00:00Z',
    server_time: '2026-11-08T00:00:00Z',
    rental_payments: {
      currency: 'IDR',
      state: 'PARTIALLY_PAID',
      net_paid: '4503599627370497',
      outstanding: '4503599627370496',
      verified_refunds: '0',
      unresolved_received_funds: '0',
      overpaid: '0',
      pending_attempts: '0',
      review_attempts: '0',
      attempts: [
        {
          id,
          kind: 'DP',
          status: 'PAID',
          amount: '4503599627370497',
          expires_at: null,
          provider_order_id: 'private',
        },
      ],
    },
  };
  const booking = decodeBooking({ data: raw }, { code: 'LMR-TEST' });
  assert.equal(booking.payments!.outstanding, '4503599627370496');
  assert.equal(booking.payments!.state, 'PARTIALLY_PAID');
  assert.doesNotMatch(JSON.stringify(booking), /provider_order_id|private/);
  for (const patch of [
    { state: 'CONFIRMED' },
    { outstanding: 1000 },
    {
      attempts: [
        { id, kind: 'OTHER', status: 'PAID', amount: '100', expires_at: null },
      ],
    },
  ])
    assert.throws(() =>
      decodeBooking(
        {
          data: {
            ...raw,
            rental_payments: { ...raw.rental_payments, ...patch },
          },
        },
        { code: 'LMR-TEST' },
      ),
    );
});
