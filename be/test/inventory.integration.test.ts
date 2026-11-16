import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { cp, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { createTestDatabase } from './database-harness.js';
import { migrate, migrationsDirectory } from '../scripts/migration-runner.js';
import { createDatabase } from '../src/database/pool.js';
import { createInventoryService } from '../src/modules/inventory/inventory.service.js';
import { createInventoryRouter } from '../src/modules/inventory/inventory.controller.js';
import { createAllocationService } from '../src/modules/inventory/allocation.service.js';
import {
  createAuthService,
  digestSession,
} from '../src/modules/auth/auth.service.js';
import { createAdminRouter } from '../src/modules/auth/auth.controller.js';
import type { AdminSession } from '../src/modules/auth/auth.types.js';
import { quote } from '../src/modules/catalog/business-quote.js';
import { startServer } from '../src/lifecycle.js';
import { loadConfig } from '../src/config/environment.js';

const product = '23000000-0000-4000-8000-000000000001';
const units = [
  '23000000-0000-4000-8000-000000000002',
  '23000000-0000-4000-8000-000000000003',
];
const origin = 'https://inventory.example.test';
const config = {
  publicOrigin: origin,
  sessionSecret: 'inventory-test-only-secret-longer-than-32-bytes',
  secureCookie: true,
};
const terms = {
  rental: 'Synthetic',
  deposit: 'Synthetic',
  cancellation: 'Synthetic',
  privacy: 'Synthetic',
};
const period = { start_date: '2090-11-05', end_date: '2090-11-06' };
const change = {
  version: 1,
  condition: 'GOOD',
  is_active: true,
  reason: ' Initial assessment ',
};
async function fixture(synthetic = true) {
  const isolated = await createTestDatabase(),
    db = createDatabase(isolated.url);
  let runtime: Awaited<ReturnType<typeof startServer>> | undefined;
  try {
    await assert.rejects(
      createInventoryService(db.pool),
      /migration is required/,
    );
    await migrate(isolated.url);
    async function actor(role: 'ADMIN' | 'OWNER') {
      const id = randomUUID(),
        token = randomBytes(32).toString('hex'),
        csrf = randomBytes(32).toString('hex');
      await db.pool.query(
        "INSERT INTO lumora.users(id,email,password_hash,role) VALUES($1,$2,'not-a-login-credential',$3)",
        [id, `${id}@example.test`, role],
      );
      await db.pool.query(
        "INSERT INTO lumora.admin_sessions(token_hash,user_id,csrf_token,expires_at) VALUES($1,$2,$3,clock_timestamp()+interval '8 hours')",
        [digestSession(token), id, csrf],
      );
      return {
        id,
        token,
        csrf,
        session: {
          user_id: id,
          role,
          csrf_token: csrf,
          token_hash: digestSession(token),
        } satisfies AdminSession,
      };
    }
    const owner = await actor('OWNER'),
      admin = await actor('ADMIN');
    const allocator = createAllocationService(
      db.pool,
      synthetic
        ? {
            purpose: 'SYNTHETIC',
            turnaround_days: 0,
            allow_future_unreturned: false,
          }
        : undefined,
    );
    const inventory = await createInventoryService(db.pool, allocator);
    const router = createAdminRouter(
      await createAuthService(db.pool, config),
      config,
    );
    router.use('/inventory', createInventoryRouter(inventory));
    runtime = await startServer(
      { ...loadConfig({ PORT: '3001' }), port: 0 },
      db.close,
      db.checkReady,
      router,
    );
    const address = runtime.server.address();
    assert.ok(address && typeof address !== 'string');
    const base = `http://127.0.0.1:${address.port}/api/admin/inventory`;
    async function command(
      path: string,
      value: unknown,
      key: string = randomUUID(),
      who = admin,
      extra: Record<string, string> = {},
    ) {
      const response = await fetch(base + path, {
        method: 'POST',
        headers: {
          Cookie: `lumora_admin=${who.token}`,
          Origin: origin,
          'Content-Type': 'application/json',
          'X-CSRF-Token': who.csrf,
          'Idempotency-Key': key,
          ...extra,
        },
        body: JSON.stringify(value),
      });
      return {
        status: response.status,
        json: await response.json(),
        headers: response.headers,
      };
    }
    async function get(path = '', who = admin) {
      const response = await fetch(base + path, {
        headers: { Cookie: `lumora_admin=${who.token}` },
      });
      return {
        status: response.status,
        json: await response.json(),
        headers: response.headers,
      };
    }
    async function book(quantity = 2) {
      const customer = randomUUID(),
        revision = randomUUID();
      await db.pool.query(
        "INSERT INTO lumora.customers(id,full_name,whatsapp_normalized) VALUES($1,'Private customer',$2)",
        [customer, '+628111111111'],
      );
      await db.pool.query(
        "INSERT INTO lumora.business_config_revisions(id,product_id,purpose,min_days,max_days,dp_percent,deposit_per_unit,pickup_enabled,terms,created_by) VALUES($1,$2,'SYNTHETIC',1,1,50,0,true,$3,$4)",
        [revision, product, terms, owner.id],
      );
      await db.pool.query(
        'UPDATE lumora.business_config_revisions SET sealed=true WHERE id=$1',
        [revision],
      );
      await db.pool.query(
        'INSERT INTO lumora.business_config_approvals(revision_id,product_id,approved_by) VALUES($1,$2,$3)',
        [revision, product, owner.id],
      );
      return allocator.withProduct(product, async (tx) => {
        const id = randomUUID();
        const snapshot = quote(
          {
            purpose: 'SYNTHETIC',
            min_days: 1,
            max_days: 1,
            dp_percent: 50,
            deposit_per_unit: '0',
            pickup_enabled: true,
            rates: [{ days: 1, amount: '1000' }],
            regions: [],
            terms,
          },
          revision,
          {
            rental_start: period.start_date,
            rental_end: period.end_date,
            quantity,
            fulfillment: { method: 'PICKUP' },
            payment_choice: 'DP',
          },
        );
        await tx.client.query(
          `WITH instant AS (SELECT clock_timestamp() stamp) INSERT INTO lumora.reservations(id,code,product_id,customer_id,customer_name_snapshot,customer_whatsapp_snapshot,rental_start,rental_end,quantity,status,created_at,hold_expires_at,event_date,fulfillment,configuration_version,pricing_snapshot,policy_snapshot)
          SELECT $1::uuid,$1::uuid::text,$2::uuid,$3::uuid,'Private snapshot',c.whatsapp_normalized,$4::date,$5::date,$6::integer,'AWAITING_PAYMENT',stamp,stamp+interval '30 minutes',$4::date,'PICKUP',$7::uuid,$8::jsonb,$9::jsonb FROM instant,lumora.customers c WHERE c.id=$3::uuid`,
          [
            id,
            product,
            customer,
            period.start_date,
            period.end_date,
            quantity,
            revision,
            JSON.stringify(snapshot),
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
      owner,
      admin,
      inventory,
      url: isolated.url,
      allocator,
      base,
      command,
      get,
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

test('adding an inventory unit requires CSRF and replays the original receipt', async () => {
  const f = await fixture();
  try {
    const denied = await f.command('', {}, randomUUID(), f.admin, {
      'X-CSRF-Token': '',
    });
    assert.equal(denied.status, 403);
    const key = randomUUID();
    const first = await f.command('', {}, key);
    assert.equal(first.status, 201);
    assert.equal(first.json.data.unit.code, 'ROTARY-003');
    assert.equal(first.json.data.unit.is_active, false);
    const repeated = await f.command('', {}, key);
    assert.equal(repeated.status, 200);
    assert.deepEqual(repeated.json.data, first.json.data);
    const second = await f.command('', {});
    assert.equal(second.status, 201);
    assert.equal(second.json.data.unit.code, 'ROTARY-004');
  } finally {
    await f.close();
  }
});
test('inventory migration replays/down-up preserves identities; failed ALTER/history rolls back before repaired retry', async () => {
  const isolated = await createTestDatabase(),
    db = createDatabase(isolated.url),
    directory = await mkdtemp(join(tmpdir(), 'lumora-inventory-before-'));
  try {
    for (const file of await readdir(migrationsDirectory))
      if (file.endsWith('.sql') && file < '202611060001_inventory_commands.sql')
        await cp(join(migrationsDirectory, file), join(directory, file));
    await migrate(isolated.url, 'up', directory);
    await cp(
      join(migrationsDirectory, '202611060001_inventory_commands.sql'),
      join(directory, '202611060001_inventory_commands.sql'),
    );
    const ids = (
      await db.pool.query('SELECT id FROM lumora.inventory_units ORDER BY id')
    ).rows;
    await db.pool.query('CREATE TABLE lumora.inventory_events(id integer)');
    await assert.rejects(migrate(isolated.url, 'up', directory));
    assert.equal(
      (
        await db.pool.query(
          "SELECT count(*) FROM information_schema.columns WHERE table_schema='lumora' AND table_name='inventory_units' AND column_name='version'",
        )
      ).rows[0].count,
      '0',
    );
    await db.pool.query('DROP TABLE lumora.inventory_events');
    await migrate(isolated.url, 'up', directory);
    assert.deepEqual(await migrate(isolated.url, 'up', directory), []);
    await migrate(isolated.url, 'down', directory);
    assert.equal(
      (
        await db.pool.query(
          "SELECT to_regclass('lumora.inventory_events') AS name",
        )
      ).rows[0].name,
      null,
    );
    assert.deepEqual(
      (await db.pool.query('SELECT id FROM lumora.inventory_units ORDER BY id'))
        .rows,
      ids,
    );
    await migrate(isolated.url, 'up', directory);
    await db.pool.query(
      'CREATE TABLE lumora.future_inventory_probe(id integer)',
    );
    await assert.rejects(migrate(isolated.url, 'down', directory));
  } finally {
    await db.close();
    await isolated.drop();
    await rm(directory, { recursive: true, force: true });
  }
});

test('Admin/Owner reads and versioned changes are audited, timestamp-safe and idempotent with paginated immutable history', async () => {
  const f = await fixture();
  try {
    const list = await f.get();
    assert.equal(list.status, 200);
    assert.equal(list.json.data.items.length, 2);
    assert.equal(list.json.data.items[0].condition, null);
    assert.equal(list.json.data.items[0].version, 1);
    assert.equal(list.headers.get('cache-control'), 'private, no-store');
    const key = randomUUID(),
      path = `/${units[0]}/condition`;
    const first = await f.command(path, change, key);
    assert.equal(first.status, 200);
    assert.equal(first.json.data.unit.version, 2);
    assert.match(first.json.data.unit.updated_at, /T.+Z$/);
    const replay = await f.command(
      path,
      { ...change, reason: 'Initial assessment' },
      key,
    );
    assert.deepEqual(replay.json.data, first.json.data);
    assert.equal(
      (await f.command(path, { ...change, reason: 'Changed payload' }, key))
        .status,
      409,
    );
    const history = await f.get(`/${units[0]}/history?page_size=1`);
    assert.equal(history.json.meta.pagination.total, 1);
    assert.equal(history.json.data.items[0].reason, 'Initial assessment');
    assert.equal(history.json.data.items[0].actor_id, f.admin.id);
    assert.equal(
      (await f.db.pool.query('SELECT count(*) FROM lumora.activity_logs'))
        .rows[0].count,
      '1',
    );
    assert.equal(
      (
        await f.db.pool.query(
          'SELECT count(*) FROM lumora.inventory_command_keys',
        )
      ).rows[0].count,
      '1',
    );
    assert.equal(
      (await f.command(`/${units[1]}/condition`, change, randomUUID(), f.owner))
        .status,
      200,
    );
    await assert.rejects(
      f.db.pool.query('DELETE FROM lumora.inventory_events'),
    );
    await assert.rejects(
      f.db.pool.query(
        "UPDATE lumora.inventory_command_keys SET request_digest=repeat('a',64)",
      ),
    );
    await assert.rejects(migrate(f.url, 'down'));
    assert.doesNotMatch(
      JSON.stringify(history.json),
      /password|csrf|token_hash|whatsapp|Private customer/,
    );
  } finally {
    await f.close();
  }
});

test('commands deny anonymous/CSRF/Origin/non-JSON attempts, invalid inputs and stale versions without mutation', async () => {
  const f = await fixture();
  try {
    assert.equal((await fetch(f.base)).status, 401);
    for (const headers of [
      { 'X-CSRF-Token': '' },
      { Origin: 'https://untrusted.test' },
      { 'Content-Type': 'text/plain' },
    ])
      assert.ok(
        [400, 403].includes(
          (
            await f.command(
              `/${units[0]}/condition`,
              change,
              randomUUID(),
              f.admin,
              headers,
            )
          ).status,
        ),
      );
    for (const input of [
      { ...change, version: 0 },
      { ...change, reason: '' },
      { ...change, reason: 'x'.repeat(501) },
      { ...change, is_active: 'true' },
      { ...change, condition: 'AVAILABLE' },
      { ...change, extra: true },
    ])
      assert.equal(
        (await f.command(`/${units[0]}/condition`, input)).status,
        400,
      );
    assert.equal(
      (await f.command(`/${units[0]}/condition`, change, 'short')).status,
      400,
    );
    assert.equal(
      (await f.command(`/${randomUUID()}/condition`, change)).status,
      404,
    );
    assert.equal((await f.get('?page_size=101')).status, 400);
    assert.equal((await f.get('?page=1&page=2')).status, 400);
    assert.equal(
      (await f.get(`/${units[0]}/history?kind=customers`)).status,
      400,
    );
    assert.equal(
      (await f.command(`/${units[0]}/condition`, { ...change, version: 2 }))
        .status,
      409,
    );
    assert.equal(
      (await f.db.pool.query('SELECT count(*) FROM lumora.inventory_events'))
        .rows[0].count,
      '0',
    );
  } finally {
    await f.close();
  }
});

test('maintenance creation/cancellation is audited and replayable, preserves history and cannot act as repair/inspection closure', async () => {
  const f = await fixture();
  try {
    const key = randomUUID(),
      body = { version: 1, ...period, reason: 'Synthetic maintenance' };
    const created = await f.command(`/${units[0]}/maintenance`, body, key);
    assert.equal(created.status, 200);
    assert.equal(created.json.data.unit.version, 2);
    const id = created.json.data.maintenance.id;
    assert.deepEqual(
      (await f.command(`/${units[0]}/maintenance`, body, key)).json.data,
      created.json.data,
    );
    assert.equal(
      (await f.command(`/${units[0]}/maintenance`, { ...body, version: 2 }))
        .json.error.code,
      'INVENTORY_NOT_AVAILABLE',
    );
    const cancelKey = randomUUID(),
      path = `/${units[0]}/maintenance/${id}/cancel`;
    const cancelled = await f.command(
      path,
      { version: 1, reason: 'No longer needed' },
      cancelKey,
    );
    assert.equal(cancelled.status, 200);
    assert.equal(cancelled.json.data.maintenance.status, 'CANCELLED');
    assert.equal(cancelled.json.data.unit.condition, null);
    assert.equal(cancelled.json.data.unit.is_active, false);
    assert.deepEqual(
      (
        await f.command(
          path,
          { version: 1, reason: 'No longer needed' },
          cancelKey,
        )
      ).json.data,
      cancelled.json.data,
    );
    assert.equal(
      (await f.command(path, { version: 2, reason: 'Repeated' })).status,
      409,
    );
    assert.equal(
      (await f.get(`/${units[0]}/history?kind=maintenance`)).json.data.items
        .length,
      1,
    );
    await assert.rejects(
      f.db.pool.query('DELETE FROM lumora.maintenance_blocks'),
    );
    await assert.rejects(
      f.db.pool.query("UPDATE lumora.maintenance_blocks SET status='ACTIVE'"),
    );
    assert.equal(
      (
        await f.command(`/${units[0]}/condition`, {
          version: 3,
          condition: 'DAMAGED',
          is_active: false,
          reason: 'Damage assessed',
        })
      ).status,
      200,
    );
    const repaired = await f.command(`/${units[0]}/condition`, {
      version: 4,
      condition: 'GOOD',
      is_active: true,
      reason: 'Attempt bypass',
    });
    assert.equal(repaired.json.error.code, 'REPAIR_WORKFLOW_REQUIRED');
    assert.equal(
      (await f.db.pool.query('SELECT count(*) FROM lumora.inventory_events'))
        .rows[0].count,
      '3',
    );
  } finally {
    await f.close();
  }
});

test('missing operational policy blocks production maintenance while inventory read/initial assessment remain usable', async () => {
  const f = await fixture(false);
  try {
    assert.equal((await f.get()).status, 200);
    assert.equal(
      (await f.command(`/${units[0]}/condition`, change)).status,
      200,
    );
    const result = await f.command(`/${units[0]}/maintenance`, {
      version: 2,
      ...period,
      reason: 'No approved scheduling',
    });
    assert.equal(result.status, 503);
    assert.equal(result.json.error.code, 'BUSINESS_CONFIGURATION_REQUIRED');
    assert.equal(
      (await f.db.pool.query('SELECT count(*) FROM lumora.maintenance_blocks'))
        .rows[0].count,
      '0',
    );
  } finally {
    await f.close();
  }
});

test('live allocation, deactivation and damage collisions reject atomically; private usage history omits customer data', async () => {
  const f = await fixture();
  try {
    await f.db.pool.query(
      "UPDATE lumora.inventory_units SET condition='GOOD',is_active=true",
    );
    await f.book(2);
    for (const [condition, active] of [
      ['GOOD', false],
      ['DAMAGED', false],
    ] as const) {
      const result = await f.command(`/${units[0]}/condition`, {
        version: 1,
        condition,
        is_active: active,
        reason: 'Conflict',
      });
      assert.equal(result.json.error.code, 'INVENTORY_NOT_AVAILABLE');
    }
    assert.equal(
      (
        await f.command(`/${units[0]}/maintenance`, {
          version: 1,
          ...period,
          reason: 'Conflict',
        })
      ).json.error.code,
      'INVENTORY_NOT_AVAILABLE',
    );
    const history = await f.get(`/${units[0]}/history?kind=allocations`);
    assert.equal(history.json.data.items.length, 1);
    assert.equal(history.json.data.items[0].allocation_state, 'HELD');
    assert.doesNotMatch(
      JSON.stringify(history.json),
      /Private|whatsapp|customer|\+628/,
    );
    assert.equal(
      (await f.db.pool.query('SELECT count(*) FROM lumora.inventory_events'))
        .rows[0].count,
      '0',
    );
    await f.allocator.withProduct(product, async (tx) => {
      await tx.client.query(
        "UPDATE lumora.reservations SET rental_start='2020-11-05',rental_end='2020-11-06',status='RETURNED'",
      );
      await tx.client.query(
        "UPDATE lumora.reservation_units SET allocation_state='HANDED_OVER',handed_over_at='2020-11-05T00:00:00Z'",
      );
      await tx.client.query(
        "UPDATE lumora.reservation_units SET allocation_state='RETURNED_PENDING_INSPECTION',returned_at='2020-11-06T00:00:00Z'",
      );
    });
    assert.equal(
      (
        await f.command(`/${units[0]}/condition`, {
          ...change,
          is_active: false,
        })
      ).json.error.code,
      'INVENTORY_NOT_AVAILABLE',
    );
    await f.allocator.withProduct(product, async (tx) => {
      await tx.client.query(
        "UPDATE lumora.reservation_units SET allocation_state='CLEARED',inspection_cleared_at='2020-11-06T01:00:00Z' WHERE unit_id=$1",
        [units[0]],
      );
    });
    assert.equal(
      (
        await f.command(`/${units[0]}/condition`, {
          ...change,
          is_active: false,
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await f.command(`/${units[1]}/condition`, {
          ...change,
          is_active: false,
        })
      ).json.error.code,
      'INVENTORY_NOT_AVAILABLE',
    );
  } finally {
    await f.close();
  }
});

test('concurrent duplicate keys replay one result and competing stale versions have exactly one winner', async () => {
  const f = await fixture();
  try {
    const key = randomUUID();
    const replies = await Promise.all([
      f.command(`/${units[0]}/condition`, change, key),
      f.command(`/${units[0]}/condition`, change, key),
    ]);
    assert.deepEqual(
      replies.map((x) => x.status),
      [200, 200],
    );
    assert.deepEqual(replies[0]!.json.data, replies[1]!.json.data);
    const race = await Promise.all([
      f.command(`/${units[1]}/condition`, change),
      f.command(`/${units[1]}/condition`, { ...change, is_active: false }),
    ]);
    assert.deepEqual(race.map((x) => x.status).sort(), [200, 409]);
    assert.equal(
      (await f.db.pool.query('SELECT count(*) FROM lumora.inventory_events'))
        .rows[0].count,
      '2',
    );
  } finally {
    await f.close();
  }
});

test('booking races with actual maintenance/deactivation commands never produce an unsafe double claim', async () => {
  for (const action of ['maintenance', 'condition']) {
    const f = await fixture();
    try {
      await f.db.pool.query(
        "UPDATE lumora.inventory_units SET condition='GOOD',is_active=true",
      );
      const command = f.command(
        `/${units[0]}/${action}`,
        action === 'maintenance'
          ? { version: 1, ...period, reason: 'Race' }
          : { ...change, is_active: false },
      );
      const booking = f.book(2).then(
        (id) => ({ success: true, id }),
        () => ({ success: false, id: null }),
      );
      const [result, booked] = await Promise.all([command, booking]);
      assert.equal(Number(result.status === 200) + Number(booked.success), 1);
      if (booked.success) {
        assert.equal(result.status, 409);
        assert.equal(
          (
            await f.db.pool.query(
              'SELECT count(*) FROM lumora.reservation_units',
            )
          ).rows[0].count,
          '2',
        );
      } else {
        assert.equal(result.status, 200);
        assert.equal(
          (await f.db.pool.query('SELECT count(*) FROM lumora.reservations'))
            .rows[0].count,
          '0',
        );
      }
    } finally {
      await f.close();
    }
  }
});

test('audit failure rolls back state/history/key and retry succeeds without leaking SQL; revocation while waiting is rechecked', async () => {
  const f = await fixture();
  const hold = await f.db.pool.connect();
  try {
    await f.db.pool.query(
      'ALTER TABLE lumora.activity_logs RENAME TO test_private_audit_failure',
    );
    const key = randomUUID(),
      failed = await f.command(`/${units[0]}/condition`, change, key);
    assert.equal(failed.status, 500);
    assert.doesNotMatch(
      JSON.stringify(failed.json),
      /test_private|INSERT|lumora\.|postgres/,
    );
    assert.equal(
      (
        await f.db.pool.query(
          'SELECT version FROM lumora.inventory_units WHERE id=$1',
          [units[0]],
        )
      ).rows[0].version,
      1,
    );
    assert.equal(
      (await f.db.pool.query('SELECT count(*) FROM lumora.inventory_events'))
        .rows[0].count,
      '0',
    );
    await f.db.pool.query(
      'ALTER TABLE lumora.test_private_audit_failure RENAME TO activity_logs',
    );
    assert.equal(
      (await f.command(`/${units[0]}/condition`, change, key)).status,
      200,
    );
    await hold.query('BEGIN');
    await hold.query('SELECT id FROM lumora.products WHERE id=$1 FOR UPDATE', [
      product,
    ]);
    const pending = f.command(`/${units[1]}/condition`, change);
    await delay(40);
    await f.db.pool.query(
      'UPDATE lumora.admin_sessions SET revoked_at=clock_timestamp() WHERE user_id=$1',
      [f.admin.id],
    );
    await hold.query('COMMIT');
    assert.equal((await pending).status, 401);
    assert.equal(
      (
        await f.db.pool.query(
          'SELECT version FROM lumora.inventory_units WHERE id=$1',
          [units[1]],
        )
      ).rows[0].version,
      1,
    );
  } finally {
    await hold.query('ROLLBACK');
    hold.release();
    await f.close();
  }
});
