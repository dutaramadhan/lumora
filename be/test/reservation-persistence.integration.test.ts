import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { cp, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import type pg from 'pg';
import { migrate, migrationsDirectory } from '../scripts/migration-runner.js';
import { createDatabase } from '../src/database/pool.js';
import { quote } from '../src/modules/catalog/business-quote.js';
import { createTestDatabase } from './database-harness.js';

const product = '23000000-0000-4000-8000-000000000001';
const units = [
  '23000000-0000-4000-8000-000000000002',
  '23000000-0000-4000-8000-000000000003',
];
const policy = {
  purpose: 'SYNTHETIC' as const,
  min_days: 1,
  max_days: 4,
  dp_percent: 50,
  deposit_per_unit: '401',
  pickup_enabled: true,
  rates: [1, 2, 3, 4].map((days) => ({ days, amount: '9007199254740993' })),
  regions: [{ code: 'fixture', label: 'Synthetic fixture', fee: '101' }],
  terms: {
    rental: 'Synthetic rental terms',
    deposit: 'Synthetic deposit terms',
    cancellation: 'Synthetic cancellation terms',
    privacy: 'Synthetic privacy terms',
  },
};
async function fixture() {
  const isolated = await createTestDatabase();
  const database = createDatabase(isolated.url);
  const owner = randomUUID(),
    customer = randomUUID(),
    revision = randomUUID();
  try {
    await migrate(isolated.url);
    await database.pool.query(
      "INSERT INTO lumora.users(id,email,password_hash,role) VALUES($1,'schema-fixture@example.test','not-a-login-credential','OWNER')",
      [owner],
    );
    await database.pool.query(
      "INSERT INTO lumora.customers(id,full_name,whatsapp_normalized) VALUES($1,'Synthetic customer','+628111111111')",
      [customer],
    );
    // Direct SQL fixtures are confined to a unique test database. No public route approves synthetic policy.
    await database.pool.query(
      `INSERT INTO lumora.business_config_revisions(id,product_id,purpose,min_days,max_days,dp_percent,deposit_per_unit,pickup_enabled,terms,created_by)
   VALUES($1,$2,'SYNTHETIC',1,4,50,401,true,$3,$4)`,
      [revision, product, policy.terms, owner],
    );
    await database.pool.query(
      'UPDATE lumora.business_config_revisions SET sealed=true WHERE id=$1',
      [revision],
    );
    await database.pool.query(
      'INSERT INTO lumora.business_config_approvals(revision_id,product_id,approved_by) VALUES($1,$2,$3)',
      [revision, product, owner],
    );
    return {
      database,
      isolated,
      owner,
      customer,
      revision,
      async close() {
        await database.close();
        await isolated.drop();
      },
    };
  } catch (e) {
    await database.close();
    await isolated.drop();
    throw e;
  }
}
type Fixture = Awaited<ReturnType<typeof fixture>>;
async function transaction<T>(
  f: Fixture,
  work: (client: pg.PoolClient) => Promise<T>,
) {
  const client = await f.database.pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}
function snapshot(
  f: Fixture,
  quantity = 1,
  start = '2026-11-05',
  end = '2026-11-06',
) {
  return quote(policy, f.revision, {
    rental_start: start,
    rental_end: end,
    quantity,
    fulfillment: { method: 'PICKUP' },
    payment_choice: 'DP',
  });
}
async function insertReservation(
  f: Fixture,
  client: pg.PoolClient,
  options: {
    id?: string;
    quantity?: number;
    start?: string;
    end?: string;
    snapshot?: unknown;
    policy?: unknown;
    code?: string;
    status?: string;
    expires?: string | null;
    authorization?: string;
  } = {},
) {
  const id = options.id ?? randomUUID(),
    quantity = options.quantity ?? 1,
    start = options.start ?? '2026-11-05',
    end = options.end ?? '2026-11-06';
  const pricing = options.snapshot ?? snapshot(f, quantity, start, end);
  await client.query(
    `INSERT INTO lumora.reservations(id,code,product_id,customer_id,customer_name_snapshot,customer_whatsapp_snapshot,
 rental_start,rental_end,quantity,status,created_at,hold_expires_at,event_date,fulfillment,configuration_version,pricing_snapshot,policy_snapshot,adjustment_authorization_id)
 VALUES($1,$2,$3,$4,'Synthetic booking contact','+628111111111',$5,$6,$7,$8,'2026-11-05T00:00:00.123456Z',$9,'2026-11-05','PICKUP',$10,$11,$12,$13)`,
    [
      id,
      options.code ?? `TEST-${id}`,
      product,
      f.customer,
      start,
      end,
      quantity,
      options.status ?? 'AWAITING_PAYMENT',
      options.expires === undefined
        ? '2026-11-05T00:30:00.123456Z'
        : options.expires,
      f.revision,
      JSON.stringify(pricing),
      JSON.stringify(
        options.policy ?? {
          schema_version: 1,
          configuration_version: f.revision,
          terms_version: f.revision,
          terms: policy.terms,
        },
      ),
      options.authorization ?? null,
    ],
  );
  return id;
}
async function assign(client: pg.PoolClient, id: string, unit = units[0]!) {
  const assignment = randomUUID();
  await client.query(
    "INSERT INTO lumora.reservation_units(id,product_id,reservation_id,unit_id,allocation_state) VALUES($1,$2,$3,$4,'HELD')",
    [assignment, product, id, unit],
  );
  return assignment;
}
async function booking(
  f: Fixture,
  quantity = 1,
  start = '2026-11-05',
  end = '2026-11-06',
) {
  return transaction(f, async (client) => {
    const id = await insertReservation(f, client, { quantity, start, end });
    for (const unit of units.slice(0, quantity)) await assign(client, id, unit);
    return id;
  });
}

test('reservation migration replays empty, preserves prior foundation, and refuses destructive populated/later-schema down', async () => {
  const isolated = await createTestDatabase();
  const database = createDatabase(isolated.url);
  const directory = await mkdtemp(join(tmpdir(), 'lumora-reservation-replay-'));
  for (const file of await readdir(migrationsDirectory))
    if (
      file.endsWith('.sql') &&
      file <= '202611050001_reservation_persistence.sql'
    )
      await cp(join(migrationsDirectory, file), join(directory, file));
  try {
    await migrate(isolated.url, 'up', directory);
    const ids = (
      await database.pool.query(
        'SELECT id FROM lumora.inventory_units ORDER BY id',
      )
    ).rows;
    await migrate(isolated.url, 'down', directory);
    assert.equal(
      (
        await database.pool.query(
          "SELECT to_regclass('lumora.reservations') AS name",
        )
      ).rows[0].name,
      null,
    );
    assert.deepEqual(
      (
        await database.pool.query(
          'SELECT id FROM lumora.inventory_units ORDER BY id',
        )
      ).rows,
      ids,
    );
    await migrate(isolated.url, 'up', directory);
    assert.deepEqual(await migrate(isolated.url, 'up', directory), []);
    await database.pool.query(
      'CREATE TABLE lumora.future_domain_probe(id integer)',
    );
    await assert.rejects(migrate(isolated.url, 'down', directory));
    assert.ok(
      (
        await database.pool.query(
          "SELECT to_regclass('lumora.reservations') AS name",
        )
      ).rows[0].name,
    );
  } finally {
    await database.close();
    await isolated.drop();
    await rm(directory, { recursive: true, force: true });
  }
  const f = await fixture();
  try {
    await booking(f);
    await assert.rejects(migrate(f.isolated.url, 'down'));
    assert.equal(
      (await f.database.pool.query('SELECT count(*) FROM lumora.reservations'))
        .rows[0].count,
      '1',
    );
  } finally {
    await f.close();
  }
});

test('one-day/four-day half-open dates, precise snapshots, UTC instants and adjacent assignments persist without seeds or payment state', async () => {
  const f = await fixture();
  try {
    const one = await booking(f);
    await booking(f, 2, '2026-11-06', '2026-11-10');
    const row = (
      await f.database.pool.query(
        'SELECT * FROM lumora.reservations WHERE id=$1',
        [one],
      )
    ).rows[0];
    assert.equal(row.rental_start, '2026-11-05');
    assert.equal(row.rental_end, '2026-11-06');
    assert.equal(row.rental_total, '9007199254740993');
    assert.equal(row.dp_due, '4503599627370497');
    assert.equal(row.deposit_expected, '401');
    assert.equal(row.created_at, '2026-11-05 00:00:00.123456+00');
    assert.equal(row.hold_expires_at, '2026-11-05 00:30:00.123456+00');
    assert.equal(row.pricing_snapshot.rental_days, 1);
    assert.equal(row.payment_status, undefined);
    assert.equal(row.notes, null);
    assert.equal(
      (
        await f.database.pool.query(
          "SELECT pricing_snapshot->>'rental_days' AS days FROM lumora.reservations WHERE quantity=2",
        )
      ).rows[0].days,
      '4',
    );
    assert.equal(
      (
        await f.database.pool.query(
          'SELECT count(*) FROM lumora.inventory_units WHERE is_active',
        )
      ).rows[0].count,
      '0',
      'persistence never activates seed units',
    );
    await f.database.pool.query(
      "UPDATE lumora.customers SET full_name='Changed profile',whatsapp_normalized='+628222222222' WHERE id=$1",
      [f.customer],
    );
    assert.equal(
      (
        await f.database.pool.query(
          'SELECT customer_whatsapp_snapshot FROM lumora.reservations WHERE id=$1',
          [one],
        )
      ).rows[0].customer_whatsapp_snapshot,
      '+628111111111',
    );
  } finally {
    await f.close();
  }
});

test('invalid dates/counts, missing allocation, duplicate unit/code and wrong product/FKs roll back the entire agreement', async () => {
  const f = await fixture();
  try {
    for (const [column, value] of [
      ['rental_end', '2026-11-05'],
      ['rental_end', '2026-11-04'],
      ['rental_end', 'infinity'],
      ['event_date', '-infinity'],
      ['quantity', 0],
      ['quantity', 3],
      ['status', 'PAID_NEEDS_REVIEW'],
      ['hold_expires_at', null],
      ['hold_expires_at', '2026-11-05T00:31:00.123456Z'],
    ] as const) {
      await assert.rejects(
        transaction(f, async (client) => {
          const id = await insertReservation(f, client);
          await assign(client, id);
          await client.query(
            `UPDATE lumora.reservations SET ${column}=$2 WHERE id=$1`,
            [id, value],
          );
        }),
      );
    }
    await assert.rejects(
      transaction(f, async (c) => {
        await insertReservation(f, c);
      }),
    );
    await assert.rejects(
      transaction(f, async (c) => {
        const id = await insertReservation(f, c, { quantity: 2 });
        await assign(c, id);
      }),
    );
    await assert.rejects(
      transaction(f, async (c) => {
        const id = await insertReservation(f, c);
        await assign(c, id);
        await assign(c, id);
      }),
    );
    await assert.rejects(
      transaction(f, async (c) => {
        const id = await insertReservation(f, c);
        await assign(c, id, randomUUID());
      }),
    );
    await assert.rejects(
      transaction(f, async (c) => {
        const id = await insertReservation(f, c);
        await c.query(
          "INSERT INTO lumora.reservation_units(id,product_id,reservation_id,unit_id,allocation_state) VALUES($1,$2,$3,$4,'HELD')",
          [randomUUID(), randomUUID(), id, units[0]],
        );
      }),
    );
    assert.equal(
      (await f.database.pool.query('SELECT count(*) FROM lumora.reservations'))
        .rows[0].count,
      '0',
    );
    await booking(f);
    const code = (
      await f.database.pool.query('SELECT code FROM lumora.reservations')
    ).rows[0].code;
    await assert.rejects(
      transaction(f, async (c) => {
        const id = await insertReservation(f, c, { code });
        await assign(c, id);
      }),
    );
    const id = await booking(f, 2);
    await assert.rejects(
      f.database.pool.query(
        'DELETE FROM lumora.reservation_units WHERE reservation_id=$1 AND unit_id=$2',
        [id, units[1]],
      ),
    );
    assert.equal(
      (
        await f.database.pool.query(
          'SELECT count(*) FROM lumora.reservation_units WHERE reservation_id=$1',
          [id],
        )
      ).rows[0].count,
      '2',
    );
  } finally {
    await f.close();
  }
});

test('snapshot/identity/idempotency history is immutable; reschedule retains agreement and terminal release is atomic', async () => {
  const f = await fixture();
  try {
    const id = await booking(f),
      before = (
        await f.database.pool.query(
          'SELECT pricing_snapshot,policy_snapshot FROM lumora.reservations WHERE id=$1',
          [id],
        )
      ).rows[0];
    for (const sql of [
      'UPDATE lumora.reservations SET pricing_snapshot=pricing_snapshot||\'{"rental_total":"1"}\' WHERE id=$1',
      'UPDATE lumora.reservations SET policy_snapshot=policy_snapshot||\'{"terms":{}}\' WHERE id=$1',
      "UPDATE lumora.reservations SET code='other' WHERE id=$1",
      'DELETE FROM lumora.reservations WHERE id=$1',
    ])
      await assert.rejects(f.database.pool.query(sql, [id]));
    await f.database.pool.query(
      "UPDATE lumora.reservations SET rental_start='2026-12-05',rental_end='2026-12-06' WHERE id=$1",
      [id],
    );
    assert.deepEqual(
      (
        await f.database.pool.query(
          'SELECT pricing_snapshot,policy_snapshot FROM lumora.reservations WHERE id=$1',
          [id],
        )
      ).rows[0],
      before,
    );
    await assert.rejects(
      f.database.pool.query(
        "UPDATE lumora.reservations SET status='EXPIRED' WHERE id=$1",
        [id],
      ),
    );
    await transaction(f, async (c) => {
      await c.query(
        "UPDATE lumora.reservations SET status='EXPIRED' WHERE id=$1",
        [id],
      );
      await c.query(
        "UPDATE lumora.reservation_units SET allocation_state='RELEASED' WHERE reservation_id=$1",
        [id],
      );
    });
    await f.database.pool.query(
      "INSERT INTO lumora.checkout_idempotency_keys(command_scope,key_digest,request_digest,reservation_id) VALUES('checkout',$1,$2,$3)",
      ['a'.repeat(64), 'b'.repeat(64), id],
    );
    await assert.rejects(
      f.database.pool.query(
        "INSERT INTO lumora.checkout_idempotency_keys(command_scope,key_digest,request_digest,reservation_id) VALUES('checkout',$1,$2,$3)",
        ['a'.repeat(64), 'c'.repeat(64), id],
      ),
    );
    await assert.rejects(
      f.database.pool.query(
        'UPDATE lumora.checkout_idempotency_keys SET request_digest=$1',
        ['c'.repeat(64)],
      ),
    );
    await assert.rejects(
      f.database.pool.query('DELETE FROM lumora.checkout_idempotency_keys'),
    );
  } finally {
    await f.close();
  }
});

test('malformed/numeric/overflow/mismatched snapshots and delivery without required fields are rejected', async () => {
  const f = await fixture();
  try {
    for (const bad of [
      null,
      [],
      {},
      { ...snapshot(f), rental_total: 9007199254740992 },
      { ...snapshot(f), deposit_expected: '9223372036854775808' },
      { ...snapshot(f), rental_subtotal: '01' },
      { ...snapshot(f), dp_percent: null },
      { ...snapshot(f), payment_choice: null },
      { ...snapshot(f), quantity: 2 },
      { ...snapshot(f), configuration_version: randomUUID() },
      { ...snapshot(f), rental_start: '2026-11-04' },
    ]) {
      await assert.rejects(
        transaction(f, async (c) => {
          const id = await insertReservation(f, c, {
            snapshot: bad ?? { schema_version: null },
          });
          await assign(c, id);
        }),
      );
    }
    await assert.rejects(
      transaction(f, async (c) => {
        const id = await insertReservation(f, c, {
          policy: { schema_version: 1, terms: {} },
        });
        await assign(c, id);
      }),
    );
    await assert.rejects(
      transaction(f, async (c) => {
        const id = await insertReservation(f, c);
        await assign(c, id);
        await c.query(
          "UPDATE lumora.reservations SET fulfillment='DELIVERY' WHERE id=$1",
          [id],
        );
      }),
    );
    assert.equal(
      (await f.database.pool.query('SELECT count(*) FROM lumora.reservations'))
        .rows[0].count,
      '0',
    );
  } finally {
    await f.close();
  }
});

test('per-unit return and inspection remain separate from global condition and reservation state', async () => {
  const f = await fixture();
  try {
    const id = await booking(f, 2);
    await f.database.pool.query(
      "UPDATE lumora.inventory_units SET condition='GOOD',is_active=true",
    );
    await transaction(f, async (c) => {
      await c.query(
        "UPDATE lumora.reservations SET status='ON_RENT' WHERE id=$1",
        [id],
      );
      await c.query(
        "UPDATE lumora.reservation_units SET allocation_state='HANDED_OVER',handed_over_at='2026-11-05T01:00:00Z' WHERE reservation_id=$1",
        [id],
      );
    });
    await f.database.pool.query(
      "UPDATE lumora.reservation_units SET allocation_state='RETURNED_PENDING_INSPECTION',returned_at='2026-11-06T01:00:00Z' WHERE reservation_id=$1 AND unit_id=$2",
      [id, units[0]],
    );
    await assert.rejects(
      f.database.pool.query(
        "UPDATE lumora.reservation_units SET allocation_state='CLEARED' WHERE reservation_id=$1 AND unit_id=$2",
        [id, units[0]],
      ),
    );
    await assert.rejects(
      f.database.pool.query(
        "UPDATE lumora.reservation_units SET allocation_state='RELEASED' WHERE reservation_id=$1 AND unit_id=$2",
        [id, units[0]],
      ),
    );
    await f.database.pool.query(
      "UPDATE lumora.reservation_units SET allocation_state='CLEARED',inspection_cleared_at='2026-11-06T02:00:00Z' WHERE reservation_id=$1 AND unit_id=$2",
      [id, units[0]],
    );
    await assert.rejects(
      f.database.pool.query(
        'DELETE FROM lumora.reservation_units WHERE reservation_id=$1 AND unit_id=$2',
        [id, units[0]],
      ),
    );
    await assert.rejects(
      f.database.pool.query(
        'UPDATE lumora.reservation_units SET inspection_cleared_at=NULL WHERE reservation_id=$1 AND unit_id=$2',
        [id, units[0]],
      ),
    );
    const states = (
      await f.database.pool.query(
        'SELECT allocation_state FROM lumora.reservation_units WHERE reservation_id=$1 ORDER BY unit_id',
        [id],
      )
    ).rows;
    assert.deepEqual(
      states.map((r) => r.allocation_state),
      ['CLEARED', 'HANDED_OVER'],
    );
    assert.equal(
      (
        await f.database.pool.query(
          'SELECT status FROM lumora.reservations WHERE id=$1',
          [id],
        )
      ).rows[0].status,
      'ON_RENT',
    );
  } finally {
    await f.close();
  }
});

test('maintenance uses finite half-open dates and existing physical identities; new tables are empty by default', async () => {
  const f = await fixture();
  try {
    assert.equal(
      (
        await f.database.pool.query(
          'SELECT count(*) FROM lumora.maintenance_blocks',
        )
      ).rows[0].count,
      '0',
    );
    for (const [start, end] of [
      ['2026-11-05', '2026-11-05'],
      ['2026-11-06', '2026-11-05'],
      ['-infinity', '2026-11-06'],
    ])
      await assert.rejects(
        f.database.pool.query(
          "INSERT INTO lumora.maintenance_blocks(id,product_id,unit_id,start_date,end_date,status,reason,created_by) VALUES($1,$2,$3,$4,$5,'ACTIVE','Synthetic maintenance',$6)",
          [randomUUID(), product, units[0], start, end, f.owner],
        ),
      );
    await f.database.pool.query(
      "INSERT INTO lumora.maintenance_blocks(id,product_id,unit_id,start_date,end_date,status,reason,created_by) VALUES($1,$2,$3,'2026-11-05','2026-11-06','ACTIVE','Synthetic maintenance',$4)",
      [randomUUID(), product, units[0], f.owner],
    );
    assert.equal(
      (
        await f.database.pool.query(
          'SELECT end_date FROM lumora.maintenance_blocks',
        )
      ).rows[0].end_date,
      '2026-11-06',
    );
  } finally {
    await f.close();
  }
});

test('commit-time allocation counts serialize concurrent parent/child changes instead of accepting write skew', async () => {
  const f = await fixture();
  const a = await f.database.pool.connect(),
    b = await f.database.pool.connect();
  try {
    const id = await booking(f, 2);
    await a.query('BEGIN');
    await a.query('UPDATE lumora.reservations SET quantity=1 WHERE id=$1', [
      id,
    ]);
    await a.query(
      'DELETE FROM lumora.reservation_units WHERE reservation_id=$1 AND unit_id=$2',
      [id, units[0]],
    );
    await b.query('BEGIN');
    await b.query(
      'DELETE FROM lumora.reservation_units WHERE reservation_id=$1 AND unit_id=$2',
      [id, units[1]],
    );
    let settled = false;
    const pending = b.query('COMMIT').then(
      () => {
        settled = true;
        return null;
      },
      (e: unknown) => {
        settled = true;
        return e;
      },
    );
    await delay(30);
    assert.equal(
      settled,
      false,
      'second commit must wait for reservation serialization',
    );
    await a.query('COMMIT');
    assert.ok(await pending);
    await b.query('ROLLBACK');
    assert.equal(
      (
        await f.database.pool.query(
          'SELECT count(*) FROM lumora.reservation_units WHERE reservation_id=$1',
          [id],
        )
      ).rows[0].count,
      '1',
    );
  } finally {
    await a.query('ROLLBACK');
    await b.query('ROLLBACK');
    a.release();
    b.release();
    await f.close();
  }
});

test('idempotency inserted before the booking commits exactly once and failed quantity-two writes leave no key or partial booking', async () => {
  const f = await fixture();
  const a = await f.database.pool.connect(),
    b = await f.database.pool.connect();
  try {
    const failedId = randomUUID();
    await assert.rejects(
      transaction(f, async (c) => {
        await c.query(
          "INSERT INTO lumora.checkout_idempotency_keys(command_scope,key_digest,request_digest,reservation_id) VALUES('checkout',$1,$2,$3)",
          ['d'.repeat(64), 'e'.repeat(64), failedId],
        );
        await insertReservation(f, c, { id: failedId, quantity: 2 });
        await assign(c, failedId);
      }),
    );
    assert.equal(
      (
        await f.database.pool.query(
          'SELECT count(*) FROM lumora.checkout_idempotency_keys',
        )
      ).rows[0].count,
      '0',
    );
    assert.equal(
      (await f.database.pool.query('SELECT count(*) FROM lumora.reservations'))
        .rows[0].count,
      '0',
    );
    await a.query('BEGIN');
    const id = randomUUID();
    await a.query(
      "INSERT INTO lumora.checkout_idempotency_keys(command_scope,key_digest,request_digest,reservation_id) VALUES('checkout',$1,$2,$3)",
      ['a'.repeat(64), 'b'.repeat(64), id],
    );
    await insertReservation(f, a, { id });
    await assign(a, id);
    await b.query('BEGIN');
    let settled = false;
    const duplicate = b
      .query(
        "INSERT INTO lumora.checkout_idempotency_keys(command_scope,key_digest,request_digest,reservation_id) VALUES('checkout',$1,$2,$3)",
        ['a'.repeat(64), 'b'.repeat(64), randomUUID()],
      )
      .then(
        () => {
          settled = true;
          return null;
        },
        (error: unknown) => {
          settled = true;
          return error;
        },
      );
    await delay(30);
    assert.equal(settled, false);
    await a.query('COMMIT');
    assert.equal(((await duplicate) as { code: string }).code, '23505');
    await b.query('ROLLBACK');
    assert.equal(
      (
        await f.database.pool.query(
          'SELECT count(*) FROM lumora.checkout_idempotency_keys',
        )
      ).rows[0].count,
      '1',
    );
    assert.equal(
      (await f.database.pool.query('SELECT count(*) FROM lumora.reservations'))
        .rows[0].count,
      '1',
    );
  } finally {
    await a.query('ROLLBACK');
    await b.query('ROLLBACK');
    a.release();
    b.release();
    await f.close();
  }
});

test('new migration failure rolls back its preceding ALTER and history, then succeeds after forward-safe conflict repair', async () => {
  const isolated = await createTestDatabase(),
    database = createDatabase(isolated.url);
  const directory = await mkdtemp(
    join(tmpdir(), 'lumora-reservation-predecessors-'),
  );
  try {
    for (const file of await readdir(migrationsDirectory))
      if (
        file.endsWith('.sql') &&
        file < '202611050001_reservation_persistence.sql'
      )
        await cp(join(migrationsDirectory, file), join(directory, file));
    await migrate(isolated.url, 'up', directory);
    await database.pool.query('CREATE TABLE lumora.customers(id integer)');
    await assert.rejects(migrate(isolated.url));
    assert.equal(
      (
        await database.pool.query(
          "SELECT count(*) FROM pg_constraint WHERE conname='inventory_units_product_identity_key' AND conrelid='lumora.inventory_units'::regclass",
        )
      ).rows[0].count,
      '0',
    );
    assert.equal(
      (
        await database.pool.query(
          "SELECT count(*) FROM public.schema_migrations WHERE name='202611050001_reservation_persistence'",
        )
      ).rows[0].count,
      '0',
    );
    assert.equal(
      (
        await database.pool.query(
          "SELECT to_regclass('lumora.reservations') AS name",
        )
      ).rows[0].name,
      null,
    );
    // Test-owned empty collision only; real deployments require operator-reviewed forward repair.
    await database.pool.query('DROP TABLE lumora.customers');
    await migrate(isolated.url);
    assert.equal(
      (await database.pool.query('SELECT count(*) FROM lumora.inventory_units'))
        .rows[0].count,
      '2',
    );
  } finally {
    await database.close();
    await isolated.drop();
    await rm(directory, { recursive: true, force: true });
  }
});

test('policy/contact snapshots and nonzero adjustment authorization must match their immutable source', async () => {
  const f = await fixture();
  try {
    await assert.rejects(
      transaction(f, async (c) => {
        const id = await insertReservation(f, c, {
          policy: {
            schema_version: 1,
            configuration_version: f.revision,
            terms_version: f.revision,
            terms: { ...policy.terms, rental: 'Forged terms' },
          },
        });
        await assign(c, id);
      }),
    );
    const adjusted = quote(
      policy,
      f.revision,
      {
        rental_start: '2026-11-05',
        rental_end: '2026-11-06',
        quantity: 1,
        fulfillment: { method: 'PICKUP' },
        payment_choice: 'DP',
        adjustment: '-1',
        adjustment_reason: 'Synthetic test-only adjustment',
      },
      true,
    );
    await assert.rejects(
      transaction(f, async (c) => {
        const id = await insertReservation(f, c, { snapshot: adjusted });
        await assign(c, id);
      }),
    );
    const authorization = randomUUID();
    await f.database.pool.query(
      'INSERT INTO lumora.quote_adjustment_authorizations(id,revision_id,amount,reason,snapshot,authorized_by) VALUES($1,$2,-1,$3,$4,$5)',
      [
        authorization,
        f.revision,
        'Synthetic test-only adjustment',
        JSON.stringify(adjusted),
        f.owner,
      ],
    );
    await assert.rejects(
      transaction(f, async (c) => {
        const id = await insertReservation(f, c, {
          snapshot: { ...adjusted, delivery_fee: '1' },
          authorization,
        });
        await assign(c, id);
      }),
    );
    const id = await transaction(f, async (c) => {
      const id = await insertReservation(f, c, {
        snapshot: adjusted,
        authorization,
      });
      await assign(c, id);
      return id;
    });
    assert.equal(
      (
        await f.database.pool.query(
          'SELECT rental_total FROM lumora.reservations WHERE id=$1',
          [id],
        )
      ).rows[0].rental_total,
      '9007199254740992',
    );
    await f.database.pool.query(
      "UPDATE lumora.customers SET whatsapp_normalized='+628222222222' WHERE id=$1",
      [f.customer],
    );
    await assert.rejects(booking(f));
  } finally {
    await f.close();
  }
});
