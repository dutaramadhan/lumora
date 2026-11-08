import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import pg from 'pg';
import { createDatabase } from '../src/database/pool.js';
import { migrate } from '../scripts/migration-runner.js';
import { seedLocalSandbox } from '../scripts/local-sandbox-seed.js';
import { assertSandboxDatabase } from '../src/config/local-sandbox.js';
import { createAllocationService } from '../src/modules/inventory/allocation.service.js';
import { createCheckoutService } from '../src/modules/reservations/checkout.service.js';
import { createSnapService } from '../src/modules/payments/snap.service.js';
import { createMidtransSandboxAdapter } from '../src/modules/payments/midtrans.adapter.js';
import { createNotificationService } from '../src/modules/payments/notification.service.js';
import { createAvailabilityService } from '../src/modules/availability/availability.service.js';
import { fakeMidtrans } from './support/snap-fixture.js';

test('isolated local seed is explicit/idempotent, shares stock and verifies provider money without bypassing normal bootstrap', async () => {
  assert.ok(process.env.TEST_DATABASE_ADMIN_URL);
  const admin = new pg.Client({
      connectionString: process.env.TEST_DATABASE_ADMIN_URL,
    }),
    name = 'lumora_test_' + randomUUID().replaceAll('-', '') + '_sandbox';
  assert.match(name, /^lumora_test_[a-f0-9]{32}_sandbox$/);
  await admin.connect();
  let db: ReturnType<typeof createDatabase> | undefined,
    created = false;
  try {
    await admin.query(`CREATE DATABASE "${name}"`);
    created = true;
    const url = new URL(process.env.TEST_DATABASE_ADMIN_URL);
    url.pathname = '/' + name;
    db = createDatabase(url.href);
    await migrate(url.href);
    await assert.rejects(assertSandboxDatabase(db.pool));
    await seedLocalSandbox(db.pool);
    await assertSandboxDatabase(db.pool);
    const revisions = (
      await db.pool.query(
        'SELECT count(*)::text n FROM lumora.business_config_revisions',
      )
    ).rows[0].n;
    await seedLocalSandbox(db.pool);
    assert.equal(
      (
        await db.pool.query(
          'SELECT count(*)::text n FROM lumora.business_config_revisions',
        )
      ).rows[0].n,
      revisions,
    );
    assert.equal(
      (
        await db.pool.query(
          'SELECT count(*)::int n FROM lumora.users WHERE is_active',
        )
      ).rows[0].n,
      0,
    );
    const allocator = createAllocationService(db.pool, {
      purpose: 'SYNTHETIC',
      turnaround_days: 0,
      allow_future_unreturned: false,
    });
    assert.equal(
      (
        await (
          await createAvailabilityService(db.pool, allocator)
        ).check({ start: '2090-11-05', end: '2090-11-06', quantity: '2' })
      ).available_quantity,
      2,
    );
    const version = (
      await db.pool.query(
        'SELECT published_id FROM lumora.business_config_state',
      )
    ).rows[0].published_id;
    const input = {
      product_slug: 'standing-rotary-premium',
      rental_start: '2090-11-05',
      rental_end: '2090-11-06',
      quantity: 2,
      customer: {
        full_name: 'Synthetic sandbox tester',
        whatsapp: '081111111111',
      },
      event: { date: '2090-11-05' },
      fulfillment: { type: 'PICKUP' },
      payment_choice: 'DP',
      accepted_terms_version: version,
    };
    await assert.rejects(
      (await createCheckoutService(db.pool)).checkout(input, randomUUID()),
      { code: 'CHECKOUT_NOT_READY' },
    );
    const adapter = createMidtransSandboxAdapter(fakeMidtrans, async () =>
      Response.json(
        {
          token: randomUUID(),
          redirect_url:
            'https://app.sandbox.midtrans.com/snap/v4/redirection/' +
            randomUUID(),
        },
        { status: 201 },
      ),
    );
    const checkout = await createCheckoutService(
      db.pool,
      allocator,
      await createSnapService(db.pool, fakeMidtrans, adapter),
    );
    const result = await checkout.checkout(input, randomUUID());
    assert.equal(result.receipt.payment.integration_status, 'READY');
    if (result.receipt.payment.integration_status !== 'READY')
      throw new Error('Expected fixture');
    const payment = result.receipt.payment;
    assert.equal(
      (await db.pool.query('SELECT status FROM lumora.reservations')).rows[0]
        .status,
      'AWAITING_PAYMENT',
    );
    const verifier = createNotificationService(
      db.pool,
      fakeMidtrans,
      adapter,
      allocator,
    );
    const status = {
      order_id: payment.order_id,
      merchant_id: fakeMidtrans.merchantId,
      transaction_id: randomUUID(),
      gross_amount: '10000.00',
      status_code: '200',
      transaction_status: 'settlement',
      payment_type: 'bank_transfer',
      settlement_time: '2026-11-08 09:00:00',
    };
    await verifier.applyStatus(payment.order_id, status);
    await verifier.applyStatus(payment.order_id, status);
    assert.equal(
      (await db.pool.query('SELECT status FROM lumora.reservations')).rows[0]
        .status,
      'CONFIRMED',
    );
    assert.equal(
      (
        await db.pool.query(
          'SELECT net_paid::text FROM lumora.reservation_payment_totals',
        )
      ).rows[0].net_paid,
      '10000',
    );
  } finally {
    await db?.close();
    if (created) await admin.query(`DROP DATABASE "${name}" WITH (FORCE)`);
    await admin.end();
  }
});
