import assert from 'node:assert/strict';
import test from 'node:test';
import { loadMidtransSandboxConfig } from '../src/modules/payments/midtrans.config.js';
import {
  createMidtransSandboxAdapter,
  decodeSnapSession,
  snapPayload,
  SnapFailure,
  type SnapAttempt,
} from '../src/modules/payments/midtrans.adapter.js';
const config = {
  serverKey: 'SB-Mid-server-synthetic-test-only-key',
  merchantId: 'SYNTHETIC-MERCHANT',
  methods: ['bca_va'],
};
const session = {
  token: '11111111-1111-4111-8111-111111111111',
  redirect_url:
    'https://app.sandbox.midtrans.com/snap/v3/redirection/22222222-2222-4222-8222-222222222222',
};
const attempt: SnapAttempt = {
  id: '11111111-1111-4111-8111-111111111111',
  reservation_id: '22222222-2222-4222-8222-222222222222',
  provider_order_id: 'LMR-DP-example',
  merchant_id: config.merchantId,
  amount: '9007199254740993',
  created_at: '2026-11-08T00:00:00Z',
  hold_created_at: '2026-11-08T00:00:00.123456Z',
  expires_at: '2026-11-08T00:30:00.123456Z',
  enabled_payments: ['bca_va'],
};
test('Snap finish callback is a fixed configured booking route and carries no customer/payment authority', () => {
  const now = Date.parse('2026-11-08T00:00:00Z');
  assert.deepEqual(
    JSON.parse(
      snapPayload(attempt, 5000, now, 'https://lumora.example/booking'),
    ).callbacks,
    { finish: 'https://lumora.example/booking' },
  );
  for (const url of [
    'https://lumora.example/booking?paid=true',
    'https://lumora.example/other',
    'javascript:alert(1)',
    'http://evil.test/booking',
  ])
    assert.throws(() => snapPayload(attempt, 5000, now, url));
});
test('sandbox configuration is optional, rejects partial/live/unsafe configuration and never reveals secret values', () => {
  assert.equal(loadMidtransSandboxConfig({}), null);
  const env = {
    MIDTRANS_SERVER_KEY: config.serverKey,
    MIDTRANS_MERCHANT_ID: config.merchantId,
  };
  assert.deepEqual(loadMidtransSandboxConfig(env), config);
  for (const patch of [
    { MIDTRANS_ENVIRONMENT: 'production' },
    { MIDTRANS_SERVER_KEY: 'production-private-key' },
    { MIDTRANS_MERCHANT_ID: '' },
    { MIDTRANS_SANDBOX_PAYMENTS: 'credit_card' },
    { MIDTRANS_SANDBOX_PAYMENTS: 'bca_va,bca_va' },
  ])
    assert.throws(
      () => loadMidtransSandboxConfig({ ...env, ...patch }),
      (error) => {
        assert.ok(error instanceof Error);
        assert.doesNotMatch(
          error.message,
          /production-private-key|synthetic-test-only-key/,
        );
        return true;
      },
    );
});
test('Snap payload preserves exact integer amount, pins expiry to the original hold and does not leak customer or internal fields', () => {
  const body = snapPayload(attempt, 5000, Date.parse('2026-11-08T00:00:00Z'));
  assert.match(body, /"gross_amount":9007199254740993/);
  const parsed = JSON.parse(body);
  assert.deepEqual(parsed.expiry, {
    start_time: '2026-11-08 07:00:00 +0700',
    unit: 'minutes',
    duration: 30,
  });
  assert.equal(
    parsed.page_expiry,
    undefined,
    'relative page expiry must not replace the absolute hold-based expiry',
  );
  assert.deepEqual(parsed.enabled_payments, ['bca_va']);
  assert.doesNotMatch(
    body,
    /reservation_id|customer|whatsapp|deposit|serverKey/,
  );
  assert.throws(
    () => snapPayload(attempt, 5000, Date.parse('2026-11-08T00:26:00Z')),
    SnapFailure,
  );
  assert.throws(
    () => snapPayload({ ...attempt, enabled_payments: ['credit_card'] }),
    SnapFailure,
  );
});
test('adapter pins sandbox hosts/basic auth/no redirects and validates public session response rather than forwarding provider payload', async () => {
  const now = Date.now(),
    recent = {
      ...attempt,
      hold_created_at: new Date(now).toISOString(),
      expires_at: new Date(now + 1800000).toISOString(),
    };
  const client = createMidtransSandboxAdapter(config, async (url, init) => {
    assert.equal(url, 'https://app.sandbox.midtrans.com/snap/v1/transactions');
    assert.equal(init?.redirect, 'error');
    assert.equal(
      new Headers(init?.headers).get('Authorization'),
      'Basic ' + Buffer.from(config.serverKey + ':').toString('base64'),
    );
    assert.ok(init?.signal);
    return Response.json(
      { ...session, private_provider_payload: 'never-project' },
      { status: 201 },
    );
  });
  assert.deepEqual(await client.create(recent), {
    token: session.token,
    redirectUrl: session.redirect_url,
  });
  assert.equal(
    decodeSnapSession({
      ...session,
      redirect_url: session.redirect_url.replace('/v3/', '/v4/'),
    }).redirectUrl,
    session.redirect_url.replace('/v3/', '/v4/'),
  );
  for (const url of [
    'https://evil.test/steal',
    'http://app.sandbox.midtrans.com/snap/v3/redirection/' + session.token,
    session.redirect_url + '?secret=1',
    session.redirect_url + '#secret',
  ])
    assert.throws(() => decodeSnapSession({ ...session, redirect_url: url }));
});
test('timeouts/400/5xx/malformed/oversized responses are ambiguous; only definite authentication refusal is rejected', async () => {
  const now = Date.now(),
    recent = {
      ...attempt,
      hold_created_at: new Date(now).toISOString(),
      expires_at: new Date(now + 1800000).toISOString(),
    };
  for (const status of [400, 401, 403, 429, 500]) {
    let calls = 0;
    const client = createMidtransSandboxAdapter(config, async () => {
      calls++;
      return Response.json(
        { error_messages: ['private provider error'] },
        { status },
      );
    });
    await assert.rejects(
      client.create(recent),
      (error) =>
        error instanceof SnapFailure &&
        error.kind === ([401, 403].includes(status) ? 'REJECTED' : 'UNKNOWN'),
    );
    assert.equal(calls, 1);
  }
  const large = createMidtransSandboxAdapter(
    config,
    async () => new Response('x'.repeat(20000), { status: 201 }),
  );
  await assert.rejects(large.create(recent), SnapFailure);
  let aborted = false;
  const timeout = createMidtransSandboxAdapter(
    config,
    async (_url, init) =>
      new Promise<Response>((_resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('test fallback')), 100);
        init!.signal!.addEventListener('abort', () => {
          aborted = true;
          clearTimeout(timer);
          reject(new Error('private abort'));
        });
      }),
    20,
  );
  await assert.rejects(
    timeout.create(recent),
    (error) => error instanceof SnapFailure && error.kind === 'UNKNOWN',
  );
  assert.equal(aborted, true);
});
test('status 404 is explicitly unproven and merchant/amount mismatches never become financial verification', async () => {
  const client = createMidtransSandboxAdapter(config, async () =>
    Response.json({ status_code: '404' }, { status: 404 }),
  );
  assert.equal(await client.observe(attempt), 'NOT_FOUND');
  const mismatch = createMidtransSandboxAdapter(config, async () =>
    Response.json({
      order_id: attempt.provider_order_id,
      merchant_id: 'OTHER',
      gross_amount: attempt.amount + '.00',
      transaction_status: 'settlement',
    }),
  );
  assert.equal(await mismatch.observe(attempt), 'MISMATCH');
});
