import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CheckoutError,
  checkoutFailure,
  createCheckoutClient,
  decodeQuote,
  decodeReceipt,
  isDefinitiveFailure,
  type CheckoutRequest,
  type QuoteRequest,
} from '../src/lib/api/checkout.js';

const version = '11111111-1111-4111-8111-111111111111';
const input: QuoteRequest = {
  rental_start: '2026-11-05',
  rental_end: '2026-11-09',
  quantity: 2,
  fulfillment: { method: 'PICKUP' },
  payment_choice: 'DP',
};
const price = {
  currency: 'IDR',
  rental_subtotal: '9007199254740993',
  delivery_fee: '0',
  rental_total: '9007199254740993',
  dp_due: '4503599627370497',
  initial_payment: '4503599627370497',
  remaining_after_initial_payment: '4503599627370496',
  deposit_expected: '802',
};
const quote = {
  data: {
    ...input,
    ...price,
    schema_version: 1,
    configuration_version: version,
    terms_version: version,
    rental_days: 4,
    fulfillment: { method: 'PICKUP', region: null },
    internal_notes: 'never project',
  },
};
const request: CheckoutRequest = {
  ...input,
  product_slug: 'standing-rotary-premium',
  customer: { full_name: 'Synthetic guest', whatsapp: '081111111111' },
  event: { date: '2026-11-05' },
  fulfillment: { type: 'PICKUP' },
  accepted_terms_version: version,
};
const receipt = {
  data: {
    reservation_id: version,
    booking_code: 'LMR-EXAMPLE',
    is_creation_receipt: true,
    creation_status: 'AWAITING_PAYMENT',
    created_at: '2026-11-01T00:00:00.123456Z',
    hold_expires_at: '2026-11-01T00:30:00.123456Z',
    rental_start: input.rental_start,
    rental_end: input.rental_end,
    quantity: 2,
    price,
    payment: {
      integration_status: 'NOT_INTEGRATED',
      snap_token: null,
      redirect_url: null,
    },
    customer_whatsapp: 'private',
  },
};

test('quote decoder preserves exact server amounts and rejects stale/mismatched or unsafe quotes', () => {
  const result = decodeQuote(quote, input);
  assert.equal(result.rental_total, '9007199254740993');
  assert.equal(result.rental_days, 4);
  assert.doesNotMatch(JSON.stringify(result), /never project|internal_notes/);
  for (const patch of [
    { rental_end: '2026-11-10' },
    { quantity: 1 },
    { payment_choice: 'FULL' },
    { fulfillment: { method: 'DELIVERY', region: 'fixture' } },
    { terms_version: '22222222-2222-4222-8222-222222222222' },
    { rental_total: Number('9007199254740993') },
    { deposit_expected: '-1' },
    { rental_total: '9223372036854775808' },
    { currency: 'USD' },
  ]) {
    assert.throws(() =>
      decodeQuote({ data: { ...quote.data, ...patch } }, input),
    );
  }
});
test('creation decoder accepts historical receipt without inferring current payment/hold truth', () => {
  const result = decodeReceipt(receipt, request);
  assert.equal(result.hold_expires_at, receipt.data.hold_expires_at);
  assert.equal(result.price.dp_due, '4503599627370497');
  assert.doesNotMatch(
    JSON.stringify(result),
    /private|customer_whatsapp|CONFIRMED/,
  );
  for (const patch of [
    { creation_status: 'CONFIRMED' },
    { quantity: 1 },
    { hold_expires_at: 'not-an-instant' },
    {
      payment: {
        integration_status: 'READY',
        snap_token: 'token',
        redirect_url: 'https://example.test',
      },
    },
  ])
    assert.throws(() =>
      decodeReceipt({ data: { ...receipt.data, ...patch } }, request),
    );
});
test('package quote and creation require the selected revision and project only snapshot fields', async () => {
  const selection = {
    id: version,
    revision_id: '22222222-2222-4222-8222-222222222222',
  };
  const snapshot = {
    ...selection,
    name: 'Paket uji',
    items: [{ name: 'Box', quantity: 1 }],
  };
  const content = {
    ...quote.data,
    schema_version: 2,
    package: { ...snapshot, internal: 'private' },
  };
  const client = createCheckoutClient(async (path, init) => {
    assert.equal(
      path,
      `/api/products/standing-rotary-premium/packages/${selection.id}/quote`,
    );
    assert.deepEqual(JSON.parse(String(init?.body)), {
      revision_id: selection.revision_id,
      quote: input,
    });
    return Response.json({ data: { snapshot: content } });
  });
  assert.deepEqual(
    (await client.quote({ ...input, package: selection })).package,
    snapshot,
  );
  assert.deepEqual(
    decodeReceipt(
      { data: { ...receipt.data, package: snapshot } },
      { ...request, package: selection },
    ).package,
    snapshot,
  );
  assert.throws(() =>
    decodeReceipt(receipt, { ...request, package: selection }),
  );
  assert.throws(() =>
    decodeQuote(
      { data: content },
      { ...input, package: { ...selection, revision_id: version } },
    ),
  );
  assert.ok(
    isDefinitiveFailure(new CheckoutError(409, 'PACKAGE_VERSION_CONFLICT')),
  );
});
test('quote decoder consumes the actual Express snapshot envelope without trusting readiness as price authority', () => {
  const flat = decodeQuote(quote, input);
  assert.deepEqual(
    decodeQuote(
      { data: { snapshot: quote.data, readiness: { commercial_ready: true } } },
      input,
    ),
    flat,
  );
  assert.throws(() =>
    decodeQuote(
      {
        data: {
          snapshot: { ...quote.data, quantity: 3 },
          readiness: { commercial_ready: true },
        },
      },
      input,
    ),
  );
});
test('same-origin transport sends exact immutable payload/key on retry without storage, redirects or automatic retries', async () => {
  const calls: { url: string; init: RequestInit }[] = [];
  const client = createCheckoutClient(async (url, init) => {
    calls.push({ url: String(url), init: init! });
    if (calls.length === 1) throw new TypeError('Network interrupted');
    return Response.json(receipt);
  });
  await assert.rejects(client.checkout(request, version));
  await client.checkout(request, version);
  assert.equal(calls.length, 2);
  for (const call of calls) {
    assert.equal(call.url, '/api/reservations/checkout');
    assert.equal(call.init.method, 'POST');
    assert.equal(call.init.cache, 'no-store');
    assert.equal(call.init.credentials, 'same-origin');
    assert.equal(call.init.redirect, 'error');
    assert.equal(
      new Headers(call.init.headers).get('Idempotency-Key'),
      version,
    );
    assert.deepEqual(JSON.parse(String(call.init.body)), request);
    assert.ok(call.init.signal);
  }
  const quoted = createCheckoutClient(async (url, init) => {
    assert.equal(url, '/api/products/standing-rotary-premium/quote');
    assert.equal(new Headers(init?.headers).get('Idempotency-Key'), null);
    assert.deepEqual(JSON.parse(String(init?.body)), input);
    return Response.json(quote);
  });
  await quoted.quote(input);
});
test('only documented no-creation failures permit editing; unknown failures preserve retry context and hide raw errors', async () => {
  for (const [status, code] of [
    [400, 'INVALID_REQUEST'],
    [409, 'INVENTORY_NOT_AVAILABLE'],
    [409, 'TERMS_VERSION_CONFLICT'],
    [503, 'CHECKOUT_NOT_READY'],
  ] as const)
    assert.equal(isDefinitiveFailure(new CheckoutError(status, code)), true);
  for (const error of [
    new CheckoutError(500, 'INTERNAL_ERROR'),
    new CheckoutError(409, 'IDEMPOTENCY_KEY_REUSED'),
    new CheckoutError(503, ''),
    new TypeError('network'),
  ])
    assert.equal(isDefinitiveFailure(error), false);
  const client = createCheckoutClient(async () =>
    Response.json(
      { error: { code: 'CHECKOUT_NOT_READY', message: 'private SQL token' } },
      { status: 503 },
    ),
  );
  await assert.rejects(client.checkout(request, version), (error) => {
    assert.ok(error instanceof CheckoutError);
    assert.match(checkoutFailure(error), /belum dibuka/);
    assert.doesNotMatch(
      error.message + checkoutFailure(error),
      /private SQL token/,
    );
    return true;
  });
});
