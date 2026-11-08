// Explicit operator-run, real sandbox bank simulation in disposable test DBs.
// No production DB, real funds, mocked provider receipt or persisted capability.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { createSnapFixture } from '../test/support/snap-fixture.ts';
import { loadMidtransSandboxConfig } from '../src/modules/payments/midtrans.config.ts';
import { createMidtransSandboxAdapter } from '../src/modules/payments/midtrans.adapter.ts';
import { createBookingService } from '../src/modules/reservations/booking.service.ts';
import { createFinalService } from '../src/modules/payments/final.service.ts';
import { createNotificationService } from '../src/modules/payments/notification.service.ts';

let fixture,
  browser,
  stage = 'configuration';
try {
  const loaded = loadMidtransSandboxConfig(process.env);
  assert.ok(loaded && process.env.TEST_DATABASE_ADMIN_URL);
  assert.notEqual(process.env.NODE_ENV, 'production');
  // Pin this probe to the documented BCA simulator, independently of app methods.
  const config = { ...loaded, methods: ['bca_va'] };
  const adapter = createMidtransSandboxAdapter(config);
  browser = await chromium.launch({
    headless: true,
    ...(process.env.PLAYWRIGHT_CHANNEL
      ? { channel: process.env.PLAYWRIGHT_CHANNEL }
      : {}),
  });
  const context = await browser.newContext();
  context.setDefaultTimeout(20000);

  async function observe(order, ready) {
    for (let count = 0; count < 20; count++) {
      try {
        const status = await adapter.status(order);
        if (ready(status)) return status;
      } catch {
        // A newly opened bank transaction may not yet be visible to Status API.
      }
      await delay(1000);
    }
    throw new Error('Sandbox observation unavailable');
  }
  async function settle(payment, amount) {
    stage = 'snap-bank-page';
    assert.equal(payment.integration_status, 'READY');
    const url = new URL(payment.redirect_url);
    assert.equal(url.protocol, 'https:');
    assert.equal(url.hostname, 'app.sandbox.midtrans.com');
    const snap = await context.newPage();
    await snap.goto(url.href, { waitUntil: 'domcontentloaded' });
    await snap.getByText('Virtual account number', { exact: true }).waitFor();
    const pending = await observe(
      payment.order_id,
      (s) =>
        s.transaction_status === 'pending' &&
        s.va_numbers?.some(
          (v) => v.bank === 'bca' && /^\d+$/.test(v.va_number),
        ),
    );
    const va = pending.va_numbers.find((v) => v.bank === 'bca').va_number;
    stage = 'official-bca-simulator';
    const simulator = await context.newPage();
    await simulator.goto('https://simulator.sandbox.midtrans.com/bca/va/index');
    await simulator.locator('input[name=va_number]').fill(va);
    await simulator.locator('input[type=submit]').click();
    await simulator.locator('input[name=total_amount]').fill(amount);
    await simulator.locator('input[type=submit]').click();
    stage = 'authoritative-settlement';
    const settled = await observe(
      payment.order_id,
      (s) => s.transaction_status === 'settlement',
    );
    assert.equal(settled.gross_amount, amount + '.00');
    assert.equal(settled.merchant_id, config.merchantId);
    // Same trusted operator reconciliation boundary as sandbox:sync. A Status
    // API body is not a webhook payload; never reuse its signature as one.
    stage = 'backend-verification';
    const verifier = createNotificationService(
      fixture.db.pool,
      config,
      adapter,
      fixture.allocator,
      'RECONCILIATION',
    );
    await verifier.applyStatus(payment.order_id, settled);
    await verifier.applyStatus(
      payment.order_id,
      await adapter.status(payment.order_id),
    );
    await snap.close();
    await simulator.close();
  }
  async function totals(id) {
    return (
      await fixture.db.pool.query(
        `SELECT r.status,t.net_paid::text,t.outstanding::text,t.unresolved_received_funds::text,
       (SELECT count(*)::int FROM lumora.reservation_units u WHERE u.reservation_id=r.id AND allocation_state='RESERVED') reserved
       FROM lumora.reservations r JOIN lumora.reservation_payment_totals t ON t.reservation_id=r.id WHERE r.id=$1`,
        [id],
      )
    ).rows[0];
  }

  stage = 'dp-checkout';
  fixture = await createSnapFixture(fetch, config);
  const input = fixture.input(2),
    key = randomUUID();
  const dp = await fixture.post(input, key);
  assert.equal(dp.status, 201);
  const receipt = dp.body.data;
  assert.deepEqual(
    (await fixture.post(input, key)).body.data.payment,
    receipt.payment,
  );
  await settle(receipt.payment, '10000');
  assert.deepEqual(await totals(receipt.reservation_id), {
    status: 'CONFIRMED',
    net_paid: '10000',
    outstanding: '10000',
    unresolved_received_funds: '0',
    reserved: 2,
  });
  stage = 'final-payment';
  const booking = await createBookingService(fixture.db.pool, {
    publicOrigin: 'https://sandbox-acceptance.example.test',
    secureCookie: true,
    sessionSecret: 'synthetic-sandbox-acceptance-secret-longer-than-32-bytes',
  });
  const lookup = await booking.lookup(
    { booking_code: receipt.booking_code, whatsapp: input.customer.whatsapp },
    'sandbox-acceptance',
    null,
  );
  const customer = {
    kind: 'CUSTOMER',
    session: await booking.authenticate(lookup.token),
  };
  const final = await createFinalService(fixture.db.pool, config, adapter, {
    purpose: 'SYNTHETIC',
    deadline: new Date(Date.now() + 3600000).toISOString(),
    attempt_minutes: 30,
  });
  const finalKey = randomUUID();
  const balance = await final.create(
    customer,
    receipt.reservation_id,
    {},
    finalKey,
  );
  assert.notEqual(balance.payment.order_id, receipt.payment.order_id);
  assert.deepEqual(
    (await final.create(customer, receipt.reservation_id, {}, finalKey))
      .payment,
    balance.payment,
  );
  await settle(balance.payment, '10000');
  assert.deepEqual(await totals(receipt.reservation_id), {
    status: 'CONFIRMED',
    net_paid: '20000',
    outstanding: '0',
    unresolved_received_funds: '0',
    reserved: 2,
  });
  await fixture.close();
  fixture = undefined;

  stage = 'full-checkout';
  fixture = await createSnapFixture(fetch, config);
  const full = await fixture.post({
    ...fixture.input(2),
    payment_choice: 'FULL',
  });
  assert.equal(full.status, 201);
  await settle(full.body.data.payment, '20000');
  assert.deepEqual(await totals(full.body.data.reservation_id), {
    status: 'CONFIRMED',
    net_paid: '20000',
    outstanding: '0',
    unresolved_received_funds: '0',
    reserved: 2,
  });
  console.info(
    JSON.stringify({
      event: 'midtrans_sandbox_payment_acceptance',
      dp: true,
      final: true,
      full: true,
      confirmed: true,
      exact_balances: true,
      duplicate_observation: true,
      public_webhook_delivery: false,
      real_refund: false,
      synthetic_business_fixture: true,
    }),
  );
} catch {
  // Never emit raw provider/browser/SQL errors, URLs, tokens, VA or credentials.
  console.error(
    JSON.stringify({
      event: 'midtrans_sandbox_payment_acceptance_failed',
      stage,
    }),
  );
  process.exitCode = 1;
} finally {
  for (const resource of [browser, fixture]) {
    try {
      await resource?.close();
    } catch {
      console.error('Sandbox acceptance cleanup failed.');
      process.exitCode = 1;
    }
  }
}
