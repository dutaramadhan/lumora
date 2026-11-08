import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createPaymentAdminClient,
  paymentAdminFailure,
} from '../src/lib/api/payment-admin.js';
import { AdminApiError } from '../src/lib/api/admin.js';
const id = '11111111-1111-4111-8111-111111111111',
  bookingId = '22222222-2222-4222-8222-222222222222',
  actor = '33333333-3333-4333-8333-333333333333',
  csrf = 'a'.repeat(64);
const payment = {
  id,
  reservation_id: bookingId,
  booking_code: 'LMR-TEST',
  source: 'MANUAL',
  kind: 'DP',
  status: 'PAID',
  amount: '9007199254740993',
  currency: 'IDR',
  method: 'BANK',
  reference: 'ACTUAL-REF',
  provider_order_id: null,
  created_by: actor,
  created_at: '2026-11-08T00:00:00.123456Z',
  received_at: '2026-11-08T00:00:00Z',
  verified_at: '2026-11-08T00:00:01Z',
  expires_at: null,
  evidence_id: null,
  receipt_reason: 'Actual receipt',
  snap_token: 'private capability',
  signature_key: 'private',
};
const reservation = {
  id: bookingId,
  code: 'LMR-TEST',
  status: 'CONFIRMED',
  rental_start: '2090-11-05',
  rental_end: '2090-11-06',
  quantity: 1,
};
const balance = {
  rental_total: '9007199254740993',
  net_paid: '9007199254740993',
  outstanding: '0',
  verified_refunds: '0',
  unresolved_received_funds: '0',
  overpaid: '0',
};
const detail = {
  payment,
  reservation,
  balance,
  events: { items: [], next_cursor: null },
  refunds: { items: [], next_cursor: null },
};
test('Admin ledger decoding preserves exact money and safe references, rejects cross-booking/invalid contracts and projects no capability', async () => {
  let data: unknown = detail;
  const client = createPaymentAdminClient(async () => Response.json({ data }));
  const decoded = await client.detail(id);
  assert.equal(decoded.payment.amount, '9007199254740993');
  assert.equal(decoded.payment.reference, 'ACTUAL-REF');
  assert.doesNotMatch(
    JSON.stringify(decoded),
    /snap_token|private capability|signature_key/,
  );
  for (const patch of [
    { payment: { ...payment, status: 'REFUNDED' } },
    { payment: { ...payment, amount: 1000 } },
    { payment: { ...payment, amount: '9223372036854775808' } },
    { payment: { ...payment, received_at: '2026-02-30T00:00:00Z' } },
    { reservation: { ...reservation, rental_start: '2026-02-30' } },
    { reservation: { ...reservation, quantity: '1' } },
    { reservation: { ...reservation, id: actor } },
    { refunds: { items: [{ id, payment_id: actor }], next_cursor: null } },
  ]) {
    data = { ...detail, ...patch };
    await assert.rejects(client.detail(id));
  }
  data = { items: [payment], next_cursor: 'next' };
  assert.equal(
    (await client.list(new URLSearchParams())).items[0]!.amount,
    '9007199254740993',
  );
  data = { reservation, balance };
  await assert.rejects(client.booking('OTHER'));
  await assert.rejects(client.booking('../private'));
});
test('manual finance command transport includes CSRF and exact idempotency on explicit retry with no automatic POST', async () => {
  const calls: RequestInit[] = [];
  const client = createPaymentAdminClient(async (path, init) => {
    assert.equal(path, `/api/admin/reservations/${bookingId}/manual-payments`);
    calls.push(init!);
    if (calls.length === 1) throw new TypeError('offline');
    return Response.json({
      data: { payment: { id }, private_provider: 'hidden' },
    });
  });
  const body = { amount: '9007199254740993', reference: 'ACTUAL-REF' };
  await assert.rejects(
    client.command(
      `/api/admin/reservations/${bookingId}/manual-payments`,
      body,
      csrf,
      id,
    ),
  );
  assert.equal(calls.length, 1);
  assert.deepEqual(
    await client.command(
      `/api/admin/reservations/${bookingId}/manual-payments`,
      body,
      csrf,
      id,
    ),
    { id },
  );
  for (const call of calls) {
    assert.equal(call.credentials, 'same-origin');
    assert.equal(call.cache, 'no-store');
    assert.equal(call.redirect, 'error');
    assert.deepEqual(JSON.parse(String(call.body)), body);
    assert.equal(new Headers(call.headers).get('X-CSRF-Token'), csrf);
    assert.equal(new Headers(call.headers).get('Idempotency-Key'), id);
  }
  await assert.rejects(
    client.command(`/api/admin/payments/${id}/refunds`, {}, csrf, 'bad'),
  );
  assert.equal(calls.length, 2);
});
test('review context is scope-bound and unknown/stale/provider failures produce safe Indonesian recovery', async () => {
  const c = {
    reservation,
    balance,
    state: 'OPEN',
    state_token: 'b'.repeat(64),
    latest_resolution: null,
    task: null,
    payments: [
      {
        id,
        source: 'MANUAL',
        kind: 'DP',
        status: 'PAID_NEEDS_REVIEW',
        amount: '10000',
      },
    ],
  };
  let data: unknown = c;
  const client = createPaymentAdminClient(async () => Response.json({ data }));
  assert.equal((await client.review(bookingId)).payments[0]!.id, id);
  data = { ...c, reservation: { ...reservation, id: actor } };
  await assert.rejects(client.review(bookingId));
  assert.match(
    paymentAdminFailure(new AdminApiError(409, 'REVIEW_CASE_CHANGED')),
    /Bukti kasus berubah/,
  );
  assert.match(
    paymentAdminFailure(new TypeError('private SQL bank')),
    /perintah yang sama/,
  );
  for (const code of [
    'REFUND_LIMIT_EXCEEDED',
    'MISMATCH',
    'PROVIDER_UNAVAILABLE',
  ])
    assert.doesNotMatch(
      paymentAdminFailure(new AdminApiError(503, code)),
      /private SQL|serverKey/,
    );
});
test('private evidence upload validates size/type and authenticated reads reject non-image content', async () => {
  let count = 0;
  const client = createPaymentAdminClient(async (path, init) => {
    count++;
    assert.equal(init?.credentials, 'same-origin');
    if (String(path).endsWith('/content'))
      return new Response('private', {
        headers: { 'content-type': 'text/html' },
      });
    assert.equal(new Headers(init?.headers).get('Content-Type'), 'image/png');
    return Response.json({ data: { id, kind: 'EVIDENCE' } });
  });
  assert.equal(
    await client.upload(
      new File(['image'], 'proof.png', { type: 'image/png' }),
      csrf,
    ),
    id,
  );
  await assert.rejects(
    client.upload(
      new File(['svg'], 'proof.svg', { type: 'image/svg+xml' }),
      csrf,
    ),
  );
  assert.equal(count, 1);
  await assert.rejects(client.evidence(id, new AbortController().signal));
  assert.equal(count, 2);
});
