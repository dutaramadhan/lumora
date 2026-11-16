import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BookingError,
  bookingFailure,
  createBookingClient,
  decodeBooking,
} from '../src/lib/api/booking.js';
const id = '11111111-1111-4111-8111-111111111111';
const raw = {
  reservation_id: id,
  booking_code: 'LMR-TEST',
  status: 'AWAITING_PAYMENT',
  rental_start: '2026-11-05',
  rental_end: '2026-11-09',
  quantity: 2,
  hold_expires_at: '2026-11-01T00:30:00Z',
  product: { slug: 'standing-rotary-premium' },
  agreement_price: {
    currency: 'IDR',
    rental_total: '9007199254740993',
    dp_due: '4503599627370497',
    deposit_expected: '802',
    is_original_agreement: true,
  },
  financials: {
    available: false,
    net_paid: null,
    outstanding: null,
    deposit_collected: null,
    deposit_used: null,
    deposit_refunded: null,
  },
  csrf_token: 'a'.repeat(64),
  context_expires_at: '2090-11-01T00:15:00Z',
  internal_notes: 'private fixture',
  customer_whatsapp: 'private number',
};
test('booking projection validates scope, converts inclusive calendar dates and preserves exact agreement amounts', () => {
  const b = decodeBooking({ data: raw }, { code: 'LMR-TEST', id });
  assert.equal(b.days, 4);
  assert.equal(b.last, '2026-11-08');
  assert.equal(b.quantity, 2);
  assert.equal(b.agreement.rental, '9007199254740993');
  assert.doesNotMatch(
    JSON.stringify(b),
    /private fixture|private number|internal_notes|customer_whatsapp/,
  );
  const single = decodeBooking(
    { data: { ...raw, rental_end: '2026-11-06' } },
    { code: 'LMR-TEST' },
  );
  assert.equal(single.days, 1);
  assert.equal(single.start, single.last);
});
test('cross-booking, payment-as-reservation, invalid dates and unsupported financial contracts are rejected', () => {
  for (const patch of [
    { reservation_id: '22222222-2222-4222-8222-222222222222' },
    { booking_code: 'OTHER' },
    { status: 'PAID_NEEDS_REVIEW' },
    { status: '__proto__' },
    { rental_end: raw.rental_start },
    { rental_start: '2026-02-30' },
    { quantity: 0 },
    { csrf_token: 'bad' },
    { agreement_price: { ...raw.agreement_price, rental_total: 10 } },
    { financials: { ...raw.financials, net_paid: '0' } },
    { financials: { ...raw.financials, available: true } },
  ])
    assert.throws(() =>
      decodeBooking(
        { data: { ...raw, ...patch } },
        { code: raw.booking_code, id },
      ),
    );
});
test('scoped transport never puts phone/CSRF in URLs and uses no-store, same-origin credentials and no redirects', async () => {
  const calls: { path: string; init: RequestInit }[] = [];
  const client = createBookingClient(async (path, init) => {
    calls.push({ path: String(path), init: init! });
    return Response.json(
      String(path).endsWith('/logout')
        ? { data: { logged_out: true } }
        : { data: raw },
    );
  });
  await client.lookup(' LMR-TEST ', '081111111111');
  await client.read(id, raw.booking_code);
  await client.logout(raw.csrf_token);
  assert.deepEqual(
    calls.map((c) => c.path),
    ['/api/booking/lookup', `/api/booking/${id}`, '/api/booking/logout'],
  );
  assert.deepEqual(JSON.parse(String(calls[0]!.init.body)), {
    booking_code: 'LMR-TEST',
    whatsapp: '081111111111',
  });
  assert.equal(calls[1]!.init.method, 'GET');
  assert.equal(calls[1]!.init.body, undefined);
  assert.equal(
    new Headers(calls[2]!.init.headers).get('X-CSRF-Token'),
    raw.csrf_token,
  );
  assert.equal(calls[2]!.init.body, '{}');
  for (const c of calls) {
    assert.equal(c.init.credentials, 'same-origin');
    assert.equal(c.init.cache, 'no-store');
    assert.equal(c.init.redirect, 'error');
    assert.ok(c.init.signal);
  }
  const count = calls.length;
  await assert.rejects(client.read('../admin', raw.booking_code));
  assert.equal(calls.length, count);
});
test('lookup failures stay generic, propagate bounded throttle delay and never expose backend error text', async () => {
  for (const header of ['1', '900', 'bogus', '999999999']) {
    const client = createBookingClient(async () =>
      Response.json(
        { error: { message: 'private SQL customer' } },
        { status: 429, headers: { 'Retry-After': header } },
      ),
    );
    await assert.rejects(client.lookup(raw.booking_code, 'wrong'), (error) => {
      assert.ok(error instanceof BookingError);
      assert.equal(error.retryAfter, header === '1' ? 1 : 900);
      assert.doesNotMatch(
        error.message + bookingFailure(error),
        /private SQL customer/,
      );
      return true;
    });
  }
});
