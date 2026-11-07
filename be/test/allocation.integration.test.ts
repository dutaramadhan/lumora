import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { migrate } from '../scripts/migration-runner.js';
import { createDatabase } from '../src/database/pool.js';
import { AuthError } from '../src/modules/auth/auth.types.js';
import { quote } from '../src/modules/catalog/business-quote.js';
import {
  createAllocationService,
  type AllocationTransaction,
} from '../src/modules/inventory/allocation.service.js';
import { createTestDatabase } from './database-harness.js';

const product = '23000000-0000-4000-8000-000000000001';
const units = [
  '23000000-0000-4000-8000-000000000002',
  '23000000-0000-4000-8000-000000000003',
];
const requested = { start: '2090-11-05', end: '2090-11-06' };
const scheduling = {
  purpose: 'SYNTHETIC' as const,
  turnaround_days: 0,
  allow_future_unreturned: false,
};
const terms = {
  rental: 'Synthetic',
  deposit: 'Synthetic',
  cancellation: 'Synthetic',
  privacy: 'Synthetic',
};
const policy = {
  purpose: 'SYNTHETIC' as const,
  min_days: 1,
  max_days: 4,
  dp_percent: 50,
  deposit_per_unit: '0',
  pickup_enabled: true,
  rates: [1, 2, 3, 4].map((days) => ({ days, amount: '1000' })),
  regions: [],
  terms,
};
const code =
  (expected: string, status = 409) =>
  (error: unknown) =>
    error instanceof AuthError &&
    error.code === expected &&
    error.status === status;

async function fixture() {
  const isolated = await createTestDatabase();
  const db = createDatabase(isolated.url);
  const owner = randomUUID(),
    customer = randomUUID(),
    revision = randomUUID();
  try {
    await migrate(isolated.url);
    await db.pool.query(
      "INSERT INTO lumora.users(id,email,password_hash,role) VALUES($1,'allocation@example.test','fixture-not-a-credential','OWNER')",
      [owner],
    );
    await db.pool.query(
      "INSERT INTO lumora.customers(id,full_name,whatsapp_normalized) VALUES($1,'Synthetic','+628111111111')",
      [customer],
    );
    await db.pool.query(
      "UPDATE lumora.inventory_units SET condition='GOOD',is_active=true",
    );
    // Privileged, isolated synthetic agreement evidence; no public publication path.
    await db.pool.query(
      "INSERT INTO lumora.business_config_revisions(id,product_id,purpose,min_days,max_days,dp_percent,deposit_per_unit,pickup_enabled,terms,created_by) VALUES($1,$2,'SYNTHETIC',1,4,50,0,true,$3,$4)",
      [revision, product, terms, owner],
    );
    await db.pool.query(
      'UPDATE lumora.business_config_revisions SET sealed=true WHERE id=$1',
      [revision],
    );
    await db.pool.query(
      'INSERT INTO lumora.business_config_approvals(revision_id,product_id,approved_by) VALUES($1,$2,$3)',
      [revision, product, owner],
    );
    const service = createAllocationService(db.pool, scheduling);
    async function insert(
      tx: AllocationTransaction,
      quantity = 1,
      period = requested,
      status = 'AWAITING_PAYMENT',
      expired = false,
    ) {
      const id = randomUUID();
      const snapshot = quote(policy, revision, {
        rental_start: period.start,
        rental_end: period.end,
        quantity,
        fulfillment: { method: 'PICKUP' },
        payment_choice: 'DP',
      });
      await tx.client.query(
        `WITH instant AS (SELECT clock_timestamp() - CASE WHEN $10::boolean THEN interval '1 hour' ELSE interval '0' END AS stamp)
        INSERT INTO lumora.reservations(id,code,product_id,customer_id,customer_name_snapshot,customer_whatsapp_snapshot,rental_start,rental_end,quantity,status,created_at,hold_expires_at,event_date,fulfillment,configuration_version,pricing_snapshot,policy_snapshot)
        SELECT $1::uuid,$1::uuid::text,$2::uuid,$3::uuid,'Synthetic','+628111111111',$4::date,$5::date,$6::integer,$7::text,stamp,stamp+interval '30 minutes',$4::date,'PICKUP',$8::uuid,$9::jsonb,$11::jsonb FROM instant`,
        [
          id,
          product,
          customer,
          period.start,
          period.end,
          quantity,
          status,
          revision,
          JSON.stringify(snapshot),
          expired,
          JSON.stringify({
            schema_version: 1,
            configuration_version: revision,
            terms_version: revision,
            terms,
          }),
        ],
      );
      return id;
    }
    async function book(
      quantity = 1,
      period = requested,
      status = 'AWAITING_PAYMENT',
    ) {
      return service.withProduct(product, async (tx) => {
        const id = await insert(tx, quantity, period, status);
        return { id, units: await tx.allocate(id) };
      });
    }
    async function maintenance(
      tx: AllocationTransaction,
      unit = units[0]!,
      period = requested,
    ) {
      await tx.assertMaintenance([unit], period);
      await tx.client.query(
        "INSERT INTO lumora.maintenance_blocks(id,product_id,unit_id,start_date,end_date,status,reason,created_by) VALUES($1,$2,$3,$4,$5,'ACTIVE','Synthetic',$6)",
        [randomUUID(), product, unit, period.start, period.end, owner],
      );
    }
    return {
      db,
      service,
      insert,
      book,
      maintenance,
      async close() {
        await db.close();
        await isolated.drop();
      },
    };
  } catch (error) {
    await db.close();
    await isolated.drop();
    throw error;
  }
}

test('unconfigured production fails closed; malformed periods/identities and escaped transaction methods are rejected', async () => {
  const f = await fixture();
  try {
    await assert.rejects(
      createAllocationService(f.db.pool).withProduct(product, (tx) =>
        tx.available(requested),
      ),
      code('BUSINESS_CONFIGURATION_REQUIRED', 503),
    );
    const previousEnvironment = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = 'production';
      await assert.rejects(
        f.service.withProduct(product, (tx) => tx.available(requested)),
        code('BUSINESS_CONFIGURATION_REQUIRED', 503),
      );
    } finally {
      if (previousEnvironment === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = previousEnvironment;
    }
    await assert.rejects(
      createAllocationService(f.db.pool, {
        ...scheduling,
        turnaround_days: -1,
      }).withProduct(product, (tx) => tx.available(requested)),
      code('INVALID_REQUEST', 400),
    );
    await assert.rejects(
      f.service.withProduct('invalid', async () => {}),
      code('INVALID_REQUEST', 400),
    );
    await assert.rejects(
      f.service.withProduct(randomUUID(), async () => {}),
      code('NOT_FOUND', 404),
    );
    for (const period of [
      { start: '2090-02-30', end: '2090-03-01' },
      { start: '2090-11-05', end: '2090-11-05' },
      { start: 'infinity', end: '2090-11-05' },
      { start: '2090-11-06', end: '2090-11-05' },
    ])
      await assert.rejects(
        f.service.withProduct(product, (tx) => tx.available(period)),
        code('INVALID_RENTAL_PERIOD', 400),
      );
    const tx = await f.service.withProduct(product, async (tx) => tx);
    await assert.rejects(tx.available(requested), /no longer active/);
  } finally {
    await f.close();
  }
});

test('deterministic quantity two, one/four-day periods and half-open adjacent bookings use the same standing pool', async () => {
  const f = await fixture();
  try {
    assert.deepEqual(
      await f.service.withProduct(product, (tx) => tx.available(requested)),
      units,
    );
    const first = await f.book(2, {
      start: requested.start,
      end: '2090-11-09',
    });
    assert.deepEqual(first.units, units);
    assert.deepEqual(
      await f.service.withProduct(product, (tx) =>
        tx.available({ start: '2090-11-08', end: '2090-11-09' }),
      ),
      [],
    );
    assert.deepEqual(
      (await f.book(2, { start: '2090-11-09', end: '2090-11-10' })).units,
      units,
    );
  } finally {
    await f.close();
  }
});

test('inactive, unknown and damaged units and active maintenance are excluded; cancellation of maintenance restores eligibility', async () => {
  const f = await fixture();
  try {
    for (const [condition, active] of [
      ['GOOD', false],
      [null, false],
      ['DAMAGED', true],
      ['MINOR_DAMAGE', true],
    ] as const) {
      await f.db.pool.query(
        'UPDATE lumora.inventory_units SET condition=$1,is_active=$2 WHERE id=$3',
        [condition, active, units[0]],
      );
      assert.deepEqual(
        await f.service.withProduct(product, (tx) => tx.available(requested)),
        [units[1]],
      );
    }
    await f.db.pool.query(
      "UPDATE lumora.inventory_units SET condition='GOOD',is_active=true",
    );
    await f.service.withProduct(product, (tx) => f.maintenance(tx));
    assert.deepEqual(
      await f.service.withProduct(product, (tx) => tx.available(requested)),
      [units[1]],
    );
    await f.service.withProduct(product, async (tx) => {
      await tx.client.query(
        "UPDATE lumora.maintenance_blocks SET status='CANCELLED',version=version+1,cancelled_at=clock_timestamp()",
      );
    });
    assert.deepEqual(
      await f.service.withProduct(product, (tx) => tx.available(requested)),
      units,
    );
  } finally {
    await f.close();
  }
});

test('quantity two conflict and post-allocation command failures roll back agreements, assignments and audit together', async () => {
  const f = await fixture();
  try {
    await f.book();
    await assert.rejects(f.book(2), code('INVENTORY_NOT_AVAILABLE'));
    await assert.rejects(
      f.service.withProduct(product, async (tx) => {
        const id = await f.insert(tx);
        await tx.allocate(id);
        await tx.client.query(
          "INSERT INTO lumora.activity_logs(id,actor_id,action,object_type,object_id) VALUES($1,$2,'ALLOCATION_FIXTURE','RESERVATION',$3)",
          [randomUUID(), randomUUID(), id],
        );
      }),
    );
    assert.equal(
      (await f.db.pool.query('SELECT count(*) FROM lumora.reservations'))
        .rows[0].count,
      '1',
    );
    assert.equal(
      (await f.db.pool.query('SELECT count(*) FROM lumora.reservation_units'))
        .rows[0].count,
      '1',
    );
    assert.equal(
      (await f.db.pool.query('SELECT count(*) FROM lumora.activity_logs'))
        .rows[0].count,
      '0',
    );
  } finally {
    await f.close();
  }
});

test('unreconciled timed-out hold still blocks; allocation cannot renew it; atomic verified release restores stock', async () => {
  const f = await fixture();
  try {
    const id = await f.service.withProduct(product, async (tx) => {
      const id = await f.insert(tx, 1, requested, 'AWAITING_PAYMENT', true);
      await tx.client.query(
        "INSERT INTO lumora.reservation_units(id,product_id,reservation_id,unit_id,allocation_state) VALUES($1,$2,$3,$4,'HELD')",
        [randomUUID(), product, id, units[0]],
      );
      return id;
    });
    assert.deepEqual(
      await f.service.withProduct(product, (tx) => tx.available(requested)),
      [units[1]],
    );
    await assert.rejects(
      f.service.withProduct(product, (tx) => tx.allocate(id)),
      code('PAYMENT_EXPIRED'),
    );
    // Simulates the future verified provider command; the allocator never performs this cleanup itself.
    await f.service.withProduct(product, async (tx) => {
      await tx.client.query(
        "UPDATE lumora.reservations SET status='EXPIRED' WHERE id=$1",
        [id],
      );
      await tx.client.query(
        "UPDATE lumora.reservation_units SET allocation_state='RELEASED' WHERE reservation_id=$1",
        [id],
      );
    });
    assert.deepEqual(
      await f.service.withProduct(product, (tx) => tx.available(requested)),
      units,
    );
    await assert.rejects(
      f.service.withProduct(product, (tx) => tx.allocate(id)),
      code('INVALID_STATUS_TRANSITION'),
    );
  } finally {
    await f.close();
  }
});

test('inspection is per unit, overdue or uninspected returns block distant periods and early clearance does not erase reserved dates', async () => {
  const f = await fixture();
  try {
    const b = await f.book(
      2,
      { start: '2020-11-05', end: '2020-11-06' },
      'CONFIRMED',
    );
    await f.service.withProduct(product, async (tx) => {
      await tx.client.query(
        "UPDATE lumora.reservation_units SET allocation_state='HANDED_OVER',handed_over_at='2020-11-05T01:00:00Z' WHERE reservation_id=$1",
        [b.id],
      );
    });
    const permissive = createAllocationService(f.db.pool, {
      ...scheduling,
      allow_future_unreturned: true,
    });
    assert.deepEqual(
      await permissive.withProduct(product, (tx) => tx.available(requested)),
      [],
    );
    await f.service.withProduct(product, async (tx) => {
      await tx.client.query(
        "UPDATE lumora.reservation_units SET allocation_state='RETURNED_PENDING_INSPECTION',returned_at='2020-11-06T01:00:00Z' WHERE reservation_id=$1",
        [b.id],
      );
      await tx.client.query(
        "UPDATE lumora.reservation_units SET allocation_state='CLEARED',inspection_cleared_at='2020-11-06T02:00:00Z' WHERE reservation_id=$1 AND unit_id=$2",
        [b.id, units[0]],
      );
    });
    assert.deepEqual(
      await permissive.withProduct(product, (tx) => tx.available(requested)),
      [units[0]],
    );
    assert.deepEqual(
      await f.service.withProduct(product, (tx) =>
        tx.available({ start: '2020-11-05', end: '2020-11-06' }),
      ),
      [],
    );
  } finally {
    await f.close();
  }
});

test('future physical return permission and turnaround are explicit synthetic inputs, never inferred from half-open arithmetic', async () => {
  const f = await fixture();
  try {
    const b = await f.book(1, requested, 'CONFIRMED');
    await f.service.withProduct(product, async (tx) => {
      await tx.client.query(
        "UPDATE lumora.reservation_units SET allocation_state='HANDED_OVER',handed_over_at=clock_timestamp() WHERE reservation_id=$1",
        [b.id],
      );
    });
    const adjacent = { start: requested.end, end: '2090-11-07' };
    assert.deepEqual(
      await f.service.withProduct(product, (tx) => tx.available(adjacent)),
      [units[1]],
    );
    assert.deepEqual(
      await createAllocationService(f.db.pool, {
        ...scheduling,
        allow_future_unreturned: true,
      }).withProduct(product, (tx) => tx.available(adjacent)),
      units,
    );
    assert.deepEqual(
      await createAllocationService(f.db.pool, {
        ...scheduling,
        allow_future_unreturned: true,
        turnaround_days: 1,
      }).withProduct(product, (tx) => tx.available(adjacent)),
      [units[1]],
    );
    await assert.rejects(
      f.service.withProduct(product, (tx) => tx.allocate(b.id)),
      code('INVALID_STATUS_TRANSITION'),
    );
  } finally {
    await f.close();
  }
});

test('two real concurrent commands for the last unit wait on Product then recheck: exactly one succeeds', async () => {
  const f = await fixture();
  try {
    await f.book();
    let release!: () => void, locked!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const acquired = new Promise<void>((resolve) => {
      locked = resolve;
    });
    const first = f.service.withProduct(product, async (tx) => {
      const id = await f.insert(tx);
      const assigned = await tx.allocate(id);
      locked();
      await gate;
      return assigned;
    });
    await acquired;
    let settled = false;
    const second = f.book().then(
      (value) => {
        settled = true;
        return value;
      },
      (error: unknown) => {
        settled = true;
        return error;
      },
    );
    await delay(40);
    assert.equal(settled, false);
    release();
    assert.deepEqual(await first, [units[1]]);
    assert.ok(code('INVENTORY_NOT_AVAILABLE')(await second));
    assert.equal(
      (await f.db.pool.query('SELECT count(*) FROM lumora.reservations'))
        .rows[0].count,
      '2',
    );
  } finally {
    await f.close();
  }
});

test('maintenance races share Product serialization, reject overlapping bookings, and allow repair of an unallocated damaged unit', async () => {
  const f = await fixture();
  try {
    let locked!: () => void, release!: () => void;
    const acquired = new Promise<void>((resolve) => {
      locked = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const maintenance = f.service.withProduct(product, async (tx) => {
      await f.maintenance(tx);
      locked();
      await gate;
    });
    await acquired;
    let settled = false;
    const booking = f.book().finally(() => {
      settled = true;
    });
    await delay(40);
    assert.equal(settled, false);
    release();
    await maintenance;
    assert.deepEqual((await booking).units, [units[1]]);
    assert.deepEqual(
      await f.service.withProduct(product, (tx) => tx.available(requested)),
      [],
    );
    await assert.rejects(
      f.service.withProduct(product, (tx) => f.maintenance(tx, units[1])),
      code('INVENTORY_NOT_AVAILABLE'),
    );
    const later = { start: '2091-11-05', end: '2091-11-06' };
    await f.db.pool.query(
      "UPDATE lumora.inventory_units SET condition='DAMAGED' WHERE id=$1",
      [units[0]],
    );
    await f.service.withProduct(product, (tx) =>
      f.maintenance(tx, units[0], later),
    );
    await assert.rejects(
      f.service.withProduct(product, (tx) =>
        tx.assertMaintenance([randomUUID()], later),
      ),
      code('INVENTORY_NOT_AVAILABLE'),
    );
  } finally {
    await f.close();
  }
});

test('reschedule integration retains agreement, excludes only its own reservation and restores original allocation on conflict', async () => {
  const f = await fixture();
  try {
    const b = await f.book();
    const later = { start: '2091-11-05', end: '2091-11-06' };
    await f.book(2, later);
    await assert.rejects(
      f.service.withProduct(product, async (tx) => {
        await tx.client.query(
          'UPDATE lumora.reservations SET rental_start=$2,rental_end=$3 WHERE id=$1',
          [b.id, later.start, later.end],
        );
        await tx.allocate(b.id);
      }),
      code('INVENTORY_NOT_AVAILABLE'),
    );
    const row = (
      await f.db.pool.query(
        'SELECT rental_start,pricing_snapshot FROM lumora.reservations WHERE id=$1',
        [b.id],
      )
    ).rows[0];
    assert.equal(row.rental_start, requested.start);
    assert.equal(row.pricing_snapshot.rental_start, requested.start);
    const originalAssignment = (
      await f.db.pool.query(
        'SELECT id FROM lumora.reservation_units WHERE reservation_id=$1',
        [b.id],
      )
    ).rows[0].id;
    assert.deepEqual(
      await f.service.withProduct(product, (tx) => tx.allocate(b.id)),
      b.units,
    );
    assert.equal(
      (
        await f.db.pool.query(
          'SELECT id FROM lumora.reservation_units WHERE reservation_id=$1',
          [b.id],
        )
      ).rows[0].id,
      originalAssignment,
    );
    await f.service.withProduct(product, async (tx) => {
      await tx.client.query(
        "UPDATE lumora.reservations SET rental_start='2092-11-05',rental_end='2092-11-06' WHERE id=$1",
        [b.id],
      );
      await tx.allocate(b.id);
    });
    const moved = (
      await f.db.pool.query(
        'SELECT rental_start,pricing_snapshot FROM lumora.reservations WHERE id=$1',
        [b.id],
      )
    ).rows[0];
    assert.equal(moved.rental_start, '2092-11-05');
    assert.equal(moved.pricing_snapshot.rental_start, requested.start);
    assert.equal(
      (
        await f.db.pool.query(
          'SELECT count(*) FROM lumora.reservation_units WHERE reservation_id=$1',
          [b.id],
        )
      ).rows[0].count,
      '1',
    );
  } finally {
    await f.close();
  }
});
