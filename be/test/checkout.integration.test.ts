import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { migrate } from '../scripts/migration-runner.js';
import { createDatabase } from '../src/database/pool.js';
import { createTestDatabase } from './database-harness.js';
import { createCheckoutService } from '../src/modules/reservations/checkout.service.js';
import { createCheckoutRouter } from '../src/modules/reservations/checkout.controller.js';
import { createInventoryService } from '../src/modules/inventory/inventory.service.js';
import { createAllocationService } from '../src/modules/inventory/allocation.service.js';
import { createBusinessConfigService } from '../src/modules/catalog/business-config.service.js';
import { createCatalogService } from '../src/modules/catalog/catalog.service.js';
import { createRentalPackageService } from '../src/modules/catalog/rental-package.service.js';
import { digestSession } from '../src/modules/auth/auth.service.js';
import type { AdminSession } from '../src/modules/auth/auth.types.js';
import { startServer } from '../src/lifecycle.js';
import { loadConfig } from '../src/config/environment.js';

const origin = 'https://checkout.example.test',
  secret = 'checkout-test-only-secret-longer-than-32-bytes';
const config = {
  publicOrigin: origin,
  sessionSecret: secret,
  secureCookie: true,
};
const product = '23000000-0000-4000-8000-000000000001';
const policy = {
  purpose: 'PRODUCTION' as const,
  min_days: 1,
  max_days: 4,
  dp_percent: 50,
  deposit_per_unit: '401',
  pickup_enabled: true,
  rates: [1, 2, 3, 4].map((days) => ({ days, amount: '9007199254740993' })),
  regions: [{ code: 'fixture', label: 'Synthetic region', fee: '101' }],
  terms: {
    rental: 'Synthetic rental',
    deposit: 'Synthetic deposit',
    cancellation: 'Synthetic cancellation',
    privacy: 'Synthetic privacy',
  },
};
async function fixture(enabled = true) {
  const isolated = await createTestDatabase(),
    db = createDatabase(isolated.url);
  let runtime: Awaited<ReturnType<typeof startServer>> | undefined;
  try {
    await assert.rejects(
      createCheckoutService(db.pool),
      /migration is required/,
    );
    await migrate(isolated.url);
    const actor = randomUUID(),
      token = randomBytes(32).toString('hex'),
      csrf = randomBytes(32).toString('hex');
    await db.pool.query(
      "INSERT INTO lumora.users(id,email,password_hash,role) VALUES($1,'checkout-owner@example.test','not-a-login-credential','OWNER')",
      [actor],
    );
    await db.pool.query(
      "INSERT INTO lumora.admin_sessions(token_hash,user_id,csrf_token,expires_at) VALUES($1,$2,$3,clock_timestamp()+interval '8 hours')",
      [digestSession(token), actor, csrf],
    );
    const session: AdminSession = {
      user_id: actor,
      role: 'OWNER',
      token_hash: digestSession(token),
      csrf_token: csrf,
    };
    const settings = await createBusinessConfigService(db.pool),
      catalog = await createCatalogService(db.pool, settings);
    const content = await catalog.update(session, 'standing-rotary-premium', {
      version: 1,
      name: 'Synthetic checkout product',
    });
    await catalog.publish(session, 'standing-rotary-premium', {
      version: content.version,
      revision_id: content.draft.id,
      approved: true,
    });
    async function publish(configuration: unknown = policy) {
      const current = await settings.get(session);
      const changed = await settings.update(session, {
        version: current.version,
        configuration,
      });
      const approved = await settings.approve(session, {
        version: changed.version,
        revision_id: changed.draft.id,
        approved: true,
      });
      return approved.published_revision;
    }
    // PRODUCTION-labelled values exercise approval gates in a disposable DB only.
    const revision = await publish();
    await db.pool.query(
      "UPDATE lumora.inventory_units SET condition='GOOD',is_active=true",
    );
    const allocator = createAllocationService(db.pool, {
      purpose: 'SYNTHETIC',
      turnaround_days: 0,
      allow_future_unreturned: false,
    });
    const service = await createCheckoutService(
      db.pool,
      enabled ? allocator : undefined,
    );
    runtime = await startServer(
      { ...loadConfig({ PORT: '3001' }), port: 0 },
      db.close,
      db.checkReady,
      undefined,
      undefined,
      undefined,
      undefined,
      createCheckoutRouter(service, config),
    );
    const address = runtime.server.address();
    assert.ok(address && typeof address !== 'string');
    const base = `http://127.0.0.1:${address.port}/api/reservations/checkout`;
    function input(quantity = 1, start = '2090-11-05', end = '2090-11-06') {
      return {
        product_slug: 'standing-rotary-premium',
        rental_start: start,
        rental_end: end,
        quantity,
        customer: {
          full_name: 'Private synthetic guest',
          whatsapp: '0812-3456-7890',
        },
        event: { date: '2090-11-05' },
        fulfillment: { type: 'PICKUP' },
        payment_choice: 'DP',
        accepted_terms_version: revision,
      };
    }
    async function checkout(
      body: unknown = input(),
      key: string = randomUUID(),
      headers: Record<string, string> = {},
    ) {
      const response = await fetch(base, {
        method: 'POST',
        headers: {
          Origin: origin,
          'Content-Type': 'application/json',
          'Idempotency-Key': key,
          ...headers,
        },
        body: JSON.stringify(body),
      });
      return {
        status: response.status,
        json: await response.json(),
        headers: response.headers,
      };
    }
    return {
      db,
      allocator,
      service,
      settings,
      session,
      revision,
      publish,
      base,
      input,
      checkout,
      async close() {
        await runtime!.shutdown();
        await isolated.drop();
      },
    };
  } catch (error) {
    if (runtime) await runtime.shutdown();
    else await db.close();
    await isolated.drop();
    throw error;
  }
}
async function counts(f: Awaited<ReturnType<typeof fixture>>) {
  return (
    await f.db.pool.query(
      'SELECT (SELECT count(*) FROM lumora.customers) customers,(SELECT count(*) FROM lumora.reservations) reservations,(SELECT count(*) FROM lumora.reservation_units) units,(SELECT count(*) FROM lumora.checkout_idempotency_keys) keys',
    )
  ).rows[0];
}
test('new units are inactive until assessed and orders above two allocate all or none', async () => {
  const f = await fixture();
  try {
    const inventory = await createInventoryService(f.db.pool, f.allocator);
    const key = randomUUID();
    const results = await Promise.all([
      inventory.create(f.session, {}, key),
      inventory.create(f.session, {}, key),
    ]);
    assert.deepEqual(results.map(({ replayed }) => replayed).sort(), [
      false,
      true,
    ]);
    assert.deepEqual(results[0].data, results[1].data);
    const created = results.find(({ replayed }) => !replayed);
    assert.ok(created && !created.replayed);
    const { unit } = created.data;
    assert.equal(unit.code, 'ROTARY-003');
    assert.equal(unit.is_active, false);
    assert.equal(unit.condition, null);
    const firstPage = await inventory.list(f.session, { page_size: '2' });
    const secondPage = await inventory.list(f.session, {
      page_size: '2',
      page: '2',
    });
    assert.equal(firstPage.pagination.total, 3);
    assert.deepEqual(
      secondPage.data.items.map(({ id }) => id),
      [unit.id],
    );
    const history = await inventory.history(f.session, unit.id, {});
    assert.equal(history.data.items[0]?.action, 'UNIT_CREATED');

    const rejected = await f.checkout(f.input(3));
    assert.equal(rejected.status, 409);
    assert.equal(rejected.json.error.code, 'INVENTORY_NOT_AVAILABLE');
    assert.deepEqual(await counts(f), {
      customers: '0',
      reservations: '0',
      units: '0',
      keys: '0',
    });
    await inventory.command(
      f.session,
      unit.id,
      'condition',
      {
        version: unit.version,
        condition: 'GOOD',
        is_active: true,
        reason: 'Synthetic inspection complete',
      },
      randomUUID(),
    );

    const orders = await Promise.all([
      f.checkout(f.input(3)),
      f.checkout(f.input(3)),
    ]);
    assert.deepEqual(orders.map(({ status }) => status).sort(), [201, 409]);
    const accepted = orders.find(({ status }) => status === 201)!;
    assert.equal(accepted.json.data.quantity, 3);
    assert.deepEqual(await counts(f), {
      customers: '1',
      reservations: '1',
      units: '3',
      keys: '1',
    });
  } finally {
    await f.close();
  }
});
test('package checkout rejects stale selections and different packages contend for the same last unit', async () => {
  const f = await fixture();
  try {
    const packages = await createRentalPackageService(f.db.pool);
    async function publish(name: string, purpose = 'PRODUCTION') {
      const draft = await packages.create(f.session, {
        package: {
          purpose,
          name,
          items: [{ name: 'Synthetic standing', quantity: 1 }],
          rates: [{ days: 1, amount: '9007199254740993' }],
        },
      });
      await packages.approve(f.session, draft.id, {
        version: draft.version,
        revision_id: draft.draft.id,
        approved: true,
      });
      return { id: draft.id, revision_id: draft.draft.id };
    }
    const a = await publish('Synthetic fixture A');
    const b = await publish('Synthetic fixture B');
    const synthetic = await publish(
      'Synthetic restricted fixture',
      'SYNTHETIC',
    );
    for (const invalid of [{ ...a, revision_id: b.revision_id }, synthetic]) {
      const denied = await f.checkout({ ...f.input(), package: invalid });
      assert.equal(denied.status, 409);
      assert.equal(denied.json.error.code, 'PACKAGE_VERSION_CONFLICT');
    }
    assert.equal(
      (
        await f.checkout({
          ...f.input(1, '2090-11-05', '2090-11-07'),
          package: a,
        })
      ).status,
      503,
    );
    assert.deepEqual(await counts(f), {
      customers: '0',
      reservations: '0',
      units: '0',
      keys: '0',
    });
    await f.db.pool.query(
      "UPDATE lumora.inventory_units SET is_active=false WHERE code='ROTARY-002'",
    );
    const atomic = await f.checkout({ ...f.input(2), package: a });
    assert.equal(atomic.json.error.code, 'INVENTORY_NOT_AVAILABLE');
    assert.deepEqual(await counts(f), {
      customers: '0',
      reservations: '0',
      units: '0',
      keys: '0',
    });
    const requests = [a, b].map((selection) => ({
      body: { ...f.input(), package: selection },
      key: randomUUID(),
    }));
    const results = await Promise.all(
      requests.map(({ body, key }) => f.checkout(body, key)),
    );
    assert.deepEqual(results.map(({ status }) => status).sort(), [201, 409]);
    const winner = results.findIndex(({ status }) => status === 201);
    const { body, key } = requests[winner]!;
    const { json } = results[winner]!;
    assert.equal(json.data.price.rental_total, '9007199254740993');
    assert.equal(json.data.package.id, body.package.id);
    const different = await f.checkout(requests[1 - winner]!.body, key);
    assert.equal(different.json.error.code, 'IDEMPOTENCY_KEY_REUSED');
    const legacy = await f.checkout(f.input(), key);
    assert.equal(legacy.json.error.code, 'IDEMPOTENCY_KEY_REUSED');
    await packages.archive(f.session, body.package.id, { version: 2 });
    const archived = await f.checkout(body);
    assert.equal(archived.json.error.code, 'PACKAGE_VERSION_CONFLICT');
    const replay = await f.checkout(body, key);
    assert.equal(replay.status, 200);
    assert.deepEqual(replay.json.data, json.data);
    assert.deepEqual(await counts(f), {
      customers: '1',
      reservations: '1',
      units: '1',
      keys: '1',
    });
  } finally {
    await f.close();
  }
});
test('public bootstrap gate, Origin/JSON/key/input validation do not create unpayable holds', async () => {
  const f = await fixture(false);
  try {
    assert.equal((await f.checkout()).json.error.code, 'CHECKOUT_NOT_READY');
    assert.equal((await f.checkout(f.input(), 'short')).status, 400);
    assert.equal((await f.checkout({ ...f.input(), quantity: 0 })).status, 400);
    assert.equal(
      (
        await f.checkout(f.input(), randomUUID(), {
          Origin: 'https://untrusted.test',
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await f.checkout(f.input(), randomUUID(), {
          'Content-Type': 'text/plain',
        })
      ).status,
      400,
    );
    assert.equal((await fetch(f.base)).status, 404);
    assert.deepEqual(await counts(f), {
      customers: '0',
      reservations: '0',
      units: '0',
      keys: '0',
    });
  } finally {
    await f.close();
  }
});
test('quantity-two hold, exact quote/DP and immutable snapshots commit for exactly 30 minutes with no fake Snap or PII response', async () => {
  const f = await fixture();
  try {
    const result = await f.checkout(f.input(2, '2090-11-05', '2090-11-09'));
    assert.equal(result.status, 201);
    const receipt = result.json.data;
    assert.equal(receipt.is_creation_receipt, true);
    assert.equal(receipt.creation_status, 'AWAITING_PAYMENT');
    assert.equal(receipt.price.rental_total, '18014398509481986');
    assert.equal(receipt.price.dp_due, '9007199254740993');
    assert.equal(receipt.price.deposit_expected, '802');
    assert.deepEqual(receipt.payment, {
      integration_status: 'NOT_INTEGRATED',
      snap_token: null,
      redirect_url: null,
    });
    assert.equal(result.headers.get('cache-control'), 'no-store');
    assert.equal(result.headers.get('set-cookie'), null);
    assert.doesNotMatch(
      JSON.stringify(receipt),
      /Private synthetic|whatsapp|customer|\+628|unit_id|terms|secret/,
    );
    const row = (
      await f.db.pool.query(
        "SELECT status,hold_expires_at-created_at=interval '30 minutes' exact,pricing_snapshot,policy_snapshot,notes FROM lumora.reservations",
      )
    ).rows[0];
    assert.equal(row.status, 'AWAITING_PAYMENT');
    assert.equal(row.exact, true);
    assert.equal(row.pricing_snapshot.rental_days, 4);
    assert.equal(row.notes, null);
    assert.equal(row.policy_snapshot.terms_version, f.revision);
    assert.deepEqual(await counts(f), {
      customers: '1',
      reservations: '1',
      units: '2',
      keys: '1',
    });
  } finally {
    await f.close();
  }
});
test('normalized same-key retries across instances replay once, changed body is rejected and public checkout never edits an existing profile', async () => {
  const f = await fixture();
  try {
    const key = randomUUID(),
      body = f.input();
    const first = await f.checkout(body, key);
    assert.equal(first.status, 201);
    const normalized = {
      ...body,
      customer: {
        ...body.customer,
        whatsapp: '+62 (812) 3456-7890',
        email: null,
      },
      event: { ...body.event, notes: '  ' },
    };
    const secondService = await createCheckoutService(f.db.pool, f.allocator);
    const replay = await secondService.checkout(normalized, key);
    assert.equal(replay.replayed, true);
    assert.deepEqual(replay.receipt, first.json.data);
    assert.equal(
      (await f.checkout({ ...body, quantity: 2 }, key)).json.error.code,
      'IDEMPOTENCY_KEY_REUSED',
    );
    const another = {
      ...f.input(1, '2090-11-06', '2090-11-07'),
      customer: {
        ...body.customer,
        full_name: 'New booking contact',
        email: 'new@example.test',
      },
    };
    assert.equal((await f.checkout(another)).status, 201);
    const customer = (
      await f.db.pool.query('SELECT full_name,email FROM lumora.customers')
    ).rows[0];
    assert.equal(customer.full_name, body.customer.full_name);
    assert.equal(customer.email, null);
    const snapshots = (
      await f.db.pool.query(
        'SELECT customer_name_snapshot FROM lumora.reservations ORDER BY created_at',
      )
    ).rows;
    assert.equal(snapshots[1].customer_name_snapshot, 'New booking contact');
  } finally {
    await f.close();
  }
});
test('delivery normalization and original creation receipt remain stable after policy change, reschedule and verified release', async () => {
  const f = await fixture();
  try {
    const key = randomUUID(),
      body = {
        ...f.input(),
        fulfillment: {
          type: 'DELIVERY',
          region: 'fixture',
          address: ' Synthetic private address ',
          preferred_time: '2090-11-05T09:00:00.123456+07:00',
        },
      };
    const first = await f.checkout(body, key);
    assert.equal(first.status, 201);
    assert.equal(first.json.data.price.delivery_fee, '101');
    const saved = (
      await f.db.pool.query('SELECT preferred_time FROM lumora.reservations')
    ).rows[0];
    assert.equal(saved.preferred_time, '2090-11-05 02:00:00.123456+00');
    assert.equal(
      (
        await f.checkout(
          {
            ...body,
            fulfillment: {
              ...body.fulfillment,
              preferred_time: '2090-11-05T02:00:00.123456Z',
            },
          },
          key,
        )
      ).status,
      200,
    );
    await f.publish({
      ...policy,
      rates: policy.rates.map((row) => ({ ...row, amount: '1000' })),
    });
    assert.equal(
      (await f.checkout(body)).json.error.code,
      'TERMS_VERSION_CONFLICT',
    );
    await f.allocator.withProduct(product, async (tx) => {
      await tx.client.query(
        "UPDATE lumora.reservations SET rental_start='2091-11-05',rental_end='2091-11-06',status='EXPIRED'",
      );
      await tx.client.query(
        "UPDATE lumora.reservation_units SET allocation_state='RELEASED'",
      );
    });
    const replay = await f.checkout(body, key);
    assert.deepEqual(replay.json.data, first.json.data);
    assert.equal(
      (
        await f.db.pool.query(
          'SELECT allocation_state FROM lumora.reservation_units',
        )
      ).rows[0].allocation_state,
      'RELEASED',
    );
    assert.equal((await counts(f)).reservations, '1');
  } finally {
    await f.close();
  }
});
test('same-key concurrency commits one result and independent last-unit keys have exactly one atomic winner', async () => {
  const f = await fixture();
  try {
    const key = randomUUID();
    const duplicate = await Promise.all([
      f.checkout(f.input(), key),
      f.checkout(f.input(), key),
    ]);
    assert.deepEqual(duplicate.map((r) => r.status).sort(), [200, 201]);
    assert.deepEqual(duplicate[0].json.data, duplicate[1].json.data);
    const race = await Promise.all([f.checkout(), f.checkout()]);
    assert.deepEqual(race.map((r) => r.status).sort(), [201, 409]);
    assert.deepEqual(await counts(f), {
      customers: '1',
      reservations: '2',
      units: '2',
      keys: '2',
    });
  } finally {
    await f.close();
  }
});
test('insufficient quantity and failed audit roll back customer/agreement/units/key; safe retry succeeds', async () => {
  const f = await fixture();
  try {
    await f.checkout();
    const second = {
      ...f.input(2),
      customer: { full_name: 'Second guest', whatsapp: '+628999999999' },
    };
    const rejected = await f.checkout(second);
    assert.equal(rejected.json.error.code, 'INVENTORY_NOT_AVAILABLE');
    assert.deepEqual(await counts(f), {
      customers: '1',
      reservations: '1',
      units: '1',
      keys: '1',
    });
    await f.db.pool.query(
      'ALTER TABLE lumora.activity_logs RENAME TO test_private_audit_error',
    );
    const key = randomUUID(),
      failed = await f.checkout(f.input(), key);
    assert.equal(failed.status, 500);
    assert.doesNotMatch(
      JSON.stringify(failed.json),
      /INSERT|lumora\.|Private|test_private/,
    );
    assert.deepEqual(await counts(f), {
      customers: '1',
      reservations: '1',
      units: '1',
      keys: '1',
    });
    await f.db.pool.query(
      'ALTER TABLE lumora.test_private_audit_error RENAME TO activity_logs',
    );
    assert.equal((await f.checkout(f.input(), key)).status, 201);
  } finally {
    await f.close();
  }
});
test('checkout waits for Product then observes withdrawn policy instead of creating from stale quote/terms', async () => {
  const f = await fixture(),
    hold = await f.db.pool.connect();
  try {
    await hold.query('BEGIN');
    await hold.query('SELECT id FROM lumora.products WHERE id=$1 FOR UPDATE', [
      product,
    ]);
    let settled = false;
    const pending = f.checkout().finally(() => {
      settled = true;
    });
    await delay(40);
    assert.equal(settled, false);
    await hold.query(
      'UPDATE lumora.business_config_state SET published_id=NULL',
    );
    await hold.query('COMMIT');
    const result = await pending;
    assert.equal(result.status, 503);
    assert.equal(result.json.error.code, 'BUSINESS_CONFIGURATION_REQUIRED');
    assert.deepEqual(await counts(f), {
      customers: '0',
      reservations: '0',
      units: '0',
      keys: '0',
    });
  } finally {
    await hold.query('ROLLBACK');
    hold.release();
    await f.close();
  }
});
test('production cannot enable hold-only test injection and invalid terms/delivery/public authority never allocate', async () => {
  const f = await fixture();
  try {
    const previous = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = 'production';
      assert.equal((await f.checkout()).json.error.code, 'CHECKOUT_NOT_READY');
    } finally {
      if (previous === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = previous;
    }
    for (const patch of [
      { accepted_terms_version: randomUUID() },
      {
        fulfillment: {
          type: 'DELIVERY',
          region: 'unknown',
          address: 'Synthetic',
          preferred_time: '2090-11-05T00:00:00Z',
        },
      },
      { rental_total: '1' },
      { customer: { full_name: 'x'.repeat(17000), whatsapp: '+628111111111' } },
      { event: { date: '2090-11-05', notes: 123 } },
    ])
      assert.ok(
        [400, 409].includes(
          (await f.checkout({ ...f.input(), ...patch })).status,
        ),
      );
    await f.publish({ ...policy, purpose: 'SYNTHETIC' });
    assert.equal(
      (await f.checkout()).json.error.code,
      'BUSINESS_CONFIGURATION_REQUIRED',
    );
    assert.deepEqual(await counts(f), {
      customers: '0',
      reservations: '0',
      units: '0',
      keys: '0',
    });
  } finally {
    await f.close();
  }
});
