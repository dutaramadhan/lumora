import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { migrate } from '../scripts/migration-runner.js';
import { createDatabase } from '../src/database/pool.js';
import { startServer } from '../src/lifecycle.js';
import { loadConfig } from '../src/config/environment.js';
import { createAvailabilityService } from '../src/modules/availability/availability.service.js';
import { createAvailabilityRouter } from '../src/modules/availability/availability.controller.js';
import { quote } from '../src/modules/catalog/business-quote.js';
import { createAllocationService } from '../src/modules/inventory/allocation.service.js';
import { createTestDatabase } from './database-harness.js';

const product = '23000000-0000-4000-8000-000000000001';
const units = [
  '23000000-0000-4000-8000-000000000002',
  '23000000-0000-4000-8000-000000000003',
];
const period = { start: '2090-11-05', end: '2090-11-06' };
const query = 'start=2090-11-05&end=2090-11-06&quantity=2';
const terms = {
  rental: 'Synthetic',
  deposit: 'Synthetic',
  cancellation: 'Synthetic',
  privacy: 'Synthetic',
};
const policy = {
  purpose: 'PRODUCTION' as const,
  min_days: 1,
  max_days: 4,
  dp_percent: 50,
  deposit_per_unit: '0',
  pickup_enabled: true,
  rates: [1, 2, 3, 4].map((days) => ({ days, amount: '1000' })),
  regions: [],
  terms,
};

async function fixture(useSyntheticScheduling = true) {
  const isolated = await createTestDatabase();
  const db = createDatabase(isolated.url);
  let runtime: Awaited<ReturnType<typeof startServer>> | undefined;
  const owner = randomUUID(),
    customer = randomUUID(),
    content = randomUUID();
  try {
    await assert.rejects(
      createAvailabilityService(db.pool),
      /migration is required/,
    );
    await migrate(isolated.url);
    await db.pool.query(
      "INSERT INTO lumora.users(id,email,password_hash,role) VALUES($1,'availability@example.test','fixture-not-a-credential','OWNER')",
      [owner],
    );
    await db.pool.query(
      "INSERT INTO lumora.customers(id,full_name,whatsapp_normalized) VALUES($1,'Private synthetic customer','+628111111111')",
      [customer],
    );
    await db.pool.query(
      'INSERT INTO lumora.product_content_revisions(id,product_id,content,created_by) VALUES($1,$2,$3,$4)',
      [content, product, { name: 'Synthetic test product' }, owner],
    );
    await db.pool.query(
      'INSERT INTO lumora.product_publications(product_id,revision_id,approved_by) VALUES($1,$2,$3)',
      [product, content, owner],
    );
    await db.pool.query('UPDATE lumora.products SET published_revision_id=$1', [
      content,
    ]);
    await db.pool.query(
      "UPDATE lumora.inventory_units SET is_active=true,condition='GOOD'",
    );
    async function publish(purpose = 'PRODUCTION', min = 1, max = 4) {
      const revision = randomUUID();
      // All values/evidence exist only in this disposable DB. PRODUCTION is a
      // branch of the policy gate under test, not real commercial approval.
      await db.pool.query(
        'INSERT INTO lumora.business_config_revisions(id,product_id,purpose,min_days,max_days,dp_percent,deposit_per_unit,pickup_enabled,terms,created_by) VALUES($1,$2,$3,$4,$5,50,0,true,$6,$7)',
        [revision, product, purpose, min, max, terms, owner],
      );
      await db.pool.query(
        'INSERT INTO lumora.business_config_rates(revision_id,days,amount) SELECT $1,days,1000 FROM generate_series($2::integer,$3::integer) days',
        [revision, min, max],
      );
      await db.pool.query(
        'UPDATE lumora.business_config_revisions SET sealed=true WHERE id=$1',
        [revision],
      );
      await db.pool.query(
        'INSERT INTO lumora.business_config_approvals(revision_id,product_id,approved_by) VALUES($1,$2,$3)',
        [revision, product, owner],
      );
      await db.pool.query(
        'UPDATE lumora.business_config_state SET published_id=$1',
        [revision],
      );
      return revision;
    }
    const revision = await publish();
    const allocator = createAllocationService(
      db.pool,
      useSyntheticScheduling
        ? {
            purpose: 'SYNTHETIC',
            turnaround_days: 0,
            allow_future_unreturned: false,
          }
        : undefined,
    );
    const availability = await createAvailabilityService(db.pool, allocator);
    runtime = await startServer(
      { ...loadConfig({ PORT: '3001' }), port: 0 },
      db.close,
      db.checkReady,
      undefined,
      undefined,
      undefined,
      createAvailabilityRouter(availability),
    );
    const address = runtime.server.address();
    assert.ok(address && typeof address !== 'string');
    const base = `http://127.0.0.1:${address.port}/api/availability`;
    async function request(search = query) {
      const response = await fetch(`${base}?${search}`);
      return { response, json: await response.json() };
    }
    async function book(quantity = 1, requested = period) {
      return allocator.withProduct(product, async (tx) => {
        const id = randomUUID();
        const price = quote(policy, revision, {
          rental_start: requested.start,
          rental_end: requested.end,
          quantity,
          fulfillment: { method: 'PICKUP' },
          payment_choice: 'DP',
        });
        await tx.client.query(
          `WITH instant AS (SELECT clock_timestamp() AS stamp)
          INSERT INTO lumora.reservations(id,code,product_id,customer_id,customer_name_snapshot,customer_whatsapp_snapshot,rental_start,rental_end,quantity,status,created_at,hold_expires_at,event_date,fulfillment,configuration_version,pricing_snapshot,policy_snapshot)
          SELECT $1::uuid,$1::uuid::text,$2::uuid,$3::uuid,'Private synthetic contact','+628111111111',$4::date,$5::date,$6::integer,'AWAITING_PAYMENT',stamp,stamp+interval '30 minutes',$4::date,'PICKUP',$7::uuid,$8::jsonb,$9::jsonb FROM instant`,
          [
            id,
            product,
            customer,
            requested.start,
            requested.end,
            quantity,
            revision,
            JSON.stringify(price),
            JSON.stringify({
              schema_version: 1,
              configuration_version: revision,
              terms_version: revision,
              terms,
            }),
          ],
        );
        await tx.allocate(id);
        return id;
      });
    }
    return {
      db,
      allocator,
      base,
      owner,
      content,
      publish,
      request,
      book,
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

test('HTTP availability returns only advisory counts for one/four days and never creates a hold, session or audit', async () => {
  const f = await fixture();
  try {
    for (const search of [
      query,
      'start=2090-11-05&end=2090-11-09&quantity=1',
      query,
    ]) {
      const { response, json } = await f.request(search);
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      assert.equal(response.headers.get('set-cookie'), null);
      assert.deepEqual(Object.keys(json).sort(), ['data', 'meta']);
      assert.deepEqual(
        Object.keys(json.data).sort(),
        [
          'start',
          'end',
          'requested_quantity',
          'available_quantity',
          'can_fulfill',
          'is_provisional',
        ].sort(),
      );
      assert.equal(json.data.available_quantity, 2);
      assert.equal(json.data.can_fulfill, true);
      assert.equal(json.data.is_provisional, true);
      assert.equal(json.data.end, new URLSearchParams(search).get('end'));
      assert.match(json.meta.request_id, /^[a-f0-9-]{36}$/);
      assert.doesNotMatch(
        JSON.stringify(json),
        /ROTARY|customer|whatsapp|628111|unit_id|maintenance|inspection/,
      );
    }
    for (const table of [
      'reservations',
      'reservation_units',
      'checkout_idempotency_keys',
      'activity_logs',
      'admin_sessions',
    ])
      assert.equal(
        (await f.db.pool.query(`SELECT count(*) FROM lumora.${table}`)).rows[0]
          .count,
        '0',
      );
    assert.equal((await fetch(f.base, { method: 'POST' })).status, 404);
  } finally {
    await f.close();
  }
});

test('HTTP rejects invalid dates, duration bounds, quantities and duplicate/unknown query parameters with stable no-store errors', async () => {
  const f = await fixture();
  try {
    for (const [search, expected] of [
      ['start=2090-02-30&end=2090-03-01&quantity=1', 'INVALID_RENTAL_PERIOD'],
      ['start=2090-11-05&end=2090-11-05&quantity=1', 'INVALID_RENTAL_PERIOD'],
      ['start=2090-11-06&end=2090-11-05&quantity=1', 'INVALID_RENTAL_PERIOD'],
      ['start=2090-11-05&end=2090-11-10&quantity=1', 'INVALID_RENTAL_PERIOD'],
      ['start=0999-11-05&end=1000-11-06&quantity=1', 'INVALID_RENTAL_PERIOD'],
      ['start=10000-11-05&end=10000-11-06&quantity=1', 'INVALID_RENTAL_PERIOD'],
      ['end=2090-11-06&quantity=1', 'INVALID_RENTAL_PERIOD'],
      [
        'start=2090-11-05T00:00:00Z&end=2090-11-06&quantity=1',
        'INVALID_RENTAL_PERIOD',
      ],
      ['start=2090-11-05&end=2090-11-06', 'INVALID_REQUEST'],
      ...[
        '0',
        '2147483648',
        '-1',
        '1.5',
        '01',
        '1e0',
        '%201',
        '1&quantity=2',
      ].map((quantity) => [
        `start=2090-11-05&end=2090-11-06&quantity=${quantity}`,
        'INVALID_REQUEST',
      ]),
      [query + '&start=2090-11-05', 'INVALID_RENTAL_PERIOD'],
      [query + '&policy=SYNTHETIC', 'INVALID_REQUEST'],
      [query + '&package_id=example', 'INVALID_REQUEST'],
      [query + '&product_id=' + randomUUID(), 'INVALID_REQUEST'],
    ]) {
      const { response, json } = await f.request(search);
      assert.equal(response.status, 400, search);
      assert.equal(json.error.code, expected, search);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      assert.deepEqual(json.error.details, {});
      assert.equal(json.data, undefined);
    }
    await f.publish('PRODUCTION', 2, 4);
    assert.equal((await f.request()).response.status, 400);
    assert.equal(
      (await f.request('start=2092-02-28&end=2092-03-01&quantity=1')).response
        .status,
      200,
    );
  } finally {
    await f.close();
  }
});

test('unpublished, missing/withdrawn/synthetic policy and absent operational approval fail closed instead of advertising zero stock', async () => {
  const f = await fixture(false);
  try {
    let result = await f.request();
    assert.equal(result.response.status, 503);
    assert.equal(result.json.error.code, 'BUSINESS_CONFIGURATION_REQUIRED');
    await f.db.pool.query(
      'UPDATE lumora.products SET published_revision_id=NULL',
    );
    result = await f.request();
    assert.equal(result.response.status, 404);
    await f.db.pool.query(
      'UPDATE lumora.products SET published_revision_id=$1',
      [f.content],
    );
    await f.db.pool.query(
      'UPDATE lumora.business_config_state SET published_id=NULL',
    );
    result = await f.request();
    assert.equal(result.response.status, 503);
    await f.publish('SYNTHETIC');
    result = await f.request();
    assert.equal(result.response.status, 503);
    assert.equal(result.json.data, undefined);
    assert.equal(result.response.headers.get('cache-control'), 'no-store');
  } finally {
    await f.close();
  }
});

test('HTTP count and requested fulfillability reflect shared live holds, damaged/maintenance and return/inspection gates without mutation', async () => {
  const f = await fixture();
  try {
    const id = await f.book();
    let result = await f.request();
    assert.equal(result.json.data.available_quantity, 1);
    assert.equal(result.json.data.can_fulfill, false);
    assert.equal(result.response.status, 200);
    result = await f.request(query.replace('quantity=2', 'quantity=1'));
    assert.equal(result.json.data.can_fulfill, true);
    await f.allocator.withProduct(product, async (tx) => {
      await tx.assertMaintenance([units[1]!], period);
      await tx.client.query(
        "INSERT INTO lumora.maintenance_blocks(id,product_id,unit_id,start_date,end_date,status,reason,created_by) VALUES($1,$2,$3,$4,$5,'ACTIVE','Private repair reason',$6)",
        [randomUUID(), product, units[1], period.start, period.end, f.owner],
      );
    });
    result = await f.request();
    assert.equal(result.json.data.available_quantity, 0);
    assert.equal(result.json.data.can_fulfill, false);
    await f.allocator.withProduct(product, async (tx) => {
      await tx.client.query(
        "UPDATE lumora.maintenance_blocks SET status='CANCELLED',version=version+1,cancelled_at=clock_timestamp()",
      );
      await tx.client.query(
        "UPDATE lumora.inventory_units SET condition='DAMAGED' WHERE id=$1",
        [units[1]],
      );
      await tx.client.query(
        "UPDATE lumora.reservation_units SET allocation_state='HANDED_OVER',handed_over_at=clock_timestamp() WHERE reservation_id=$1",
        [id],
      );
    });
    result = await f.request('start=2091-11-05&end=2091-11-06&quantity=1');
    assert.equal(result.json.data.available_quantity, 0);
    await f.allocator.withProduct(product, async (tx) => {
      await tx.client.query(
        "UPDATE lumora.reservation_units SET allocation_state='RETURNED_PENDING_INSPECTION',returned_at=clock_timestamp() WHERE reservation_id=$1",
        [id],
      );
    });
    assert.equal(
      (await f.request('start=2091-11-05&end=2091-11-06&quantity=1')).json.data
        .available_quantity,
      0,
    );
    await f.allocator.withProduct(product, async (tx) => {
      await tx.client.query(
        "UPDATE lumora.reservation_units SET allocation_state='CLEARED',inspection_cleared_at=clock_timestamp() WHERE reservation_id=$1",
        [id],
      );
    });
    result = await f.request('start=2091-11-05&end=2091-11-06&quantity=1');
    assert.equal(result.json.data.available_quantity, 1);
    assert.equal(
      (await f.db.pool.query('SELECT count(*) FROM lumora.reservations'))
        .rows[0].count,
      '1',
    );
    assert.doesNotMatch(
      JSON.stringify(result.json),
      /Private|ROTARY|628111|unit_id/,
    );
  } finally {
    await f.close();
  }
});

test('HTTP waits for Product and reads committed maintenance or policy withdrawal instead of stale eligibility', async () => {
  const f = await fixture();
  const client = await f.db.pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      'SELECT id FROM lumora.products WHERE id=$1 FOR UPDATE',
      [product],
    );
    let settled = false;
    const pending = f.request().finally(() => {
      settled = true;
    });
    await delay(40);
    assert.equal(settled, false);
    await client.query(
      "INSERT INTO lumora.maintenance_blocks(id,product_id,unit_id,start_date,end_date,status,reason,created_by) VALUES($1,$2,$3,$4,$5,'ACTIVE','Synthetic',$6)",
      [randomUUID(), product, units[0], period.start, period.end, f.owner],
    );
    await client.query('COMMIT');
    assert.equal((await pending).json.data.available_quantity, 1);
    await client.query('BEGIN');
    await client.query(
      'SELECT id FROM lumora.products WHERE id=$1 FOR UPDATE',
      [product],
    );
    const withdrawn = f.request();
    await client.query(
      'UPDATE lumora.business_config_state SET published_id=NULL',
    );
    await client.query('COMMIT');
    assert.equal((await withdrawn).response.status, 503);
  } finally {
    await client.query('ROLLBACK');
    client.release();
    await f.close();
  }
});

test('database failure is redacted, never converted to zero availability, and releases the Product transaction', async () => {
  const f = await fixture();
  try {
    await f.db.pool.query(
      'ALTER TABLE lumora.reservation_units RENAME TO test_owned_unavailable',
    );
    const result = await f.request();
    assert.equal(result.response.status, 500);
    assert.equal(result.json.error.code, 'INTERNAL_ERROR');
    assert.equal(result.json.data, undefined);
    assert.doesNotMatch(
      JSON.stringify(result.json),
      /SELECT|lumora\.|postgres|relation|Private|628111/,
    );
    await f.db.pool.query(
      'ALTER TABLE lumora.test_owned_unavailable RENAME TO reservation_units',
    );
    assert.equal((await f.request()).response.status, 200);
  } finally {
    await f.close();
  }
});
