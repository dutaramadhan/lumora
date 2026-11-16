import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { createAdminReservationFixture } from './support/admin-reservation-fixture.js';
import { createAllocationService } from '../src/modules/inventory/allocation.service.js';
import { createTestDatabase } from './database-harness.js';
import { createDatabase } from '../src/database/pool.js';
import { migrate } from '../scripts/migration-runner.js';
import { createReturnsRepository } from '../src/modules/operations/returns.repository.js';

const past = (minutes: number) =>
  new Date(Date.now() - minutes * 60_000).toISOString();
async function fixture() {
  const f = await createAdminReservationFixture();
  try {
    await f.db.pool.query(
      "UPDATE lumora.reservations SET status='ON_RENT' WHERE id=$1",
      [f.bookingId],
    );
    const { rows: units } = await f.db.pool.query<{
      id: string;
      unit_id: string;
      product_id: string;
    }>(
      "UPDATE lumora.reservation_units SET allocation_state='HANDED_OVER',handed_over_at=$2 WHERE reservation_id=$1 RETURNING id,unit_id,product_id",
      [f.bookingId, past(120)],
    );
    assert.equal(units.length, 2);
    const evidence = await f.image();
    const base = '/reservations/' + f.bookingId;
    const path = base + '/returns';
    return {
      ...f,
      units,
      evidence,
      base,
      path,
      receive(version: number) {
        return {
          version,
          evidence_id: evidence.id,
          reason: 'Synthetic receipt',
          receiver: 'Operator',
          occurred_at: past(60),
        };
      },
      inspect(version: number, damaged = false) {
        return {
          version,
          evidence_id: evidence.id,
          notes: 'Synthetic inspection',
          condition: damaged ? 'DAMAGED' : 'GOOD',
          occurred_at: past(30),
          ...(damaged
            ? {
                damage: {
                  description: 'Synthetic structural damage',
                  estimated_cost: '9007199254740993',
                },
              }
            : {}),
        };
      },
      async available() {
        return f.allocator.withProduct(units[0]!.product_id, (tx) =>
          tx.available({ start: '2099-01-10', end: '2099-01-11' }),
        );
      },
    };
  } catch (e) {
    await f.close();
    throw e;
  }
}
function ok(r: { status: number; body: unknown }) {
  assert.equal(r.status, 200, JSON.stringify(r.body));
}
test('partial return and inspection release only the serviceable unit and preserve per-unit evidence', async () => {
  const f = await fixture();
  try {
    const [first, second] = f.units,
      a = f.path + '/' + first!.id,
      b = f.path + '/' + second!.id;
    const d = await f.getAdmin(f.path);
    ok(d);
    const v = d.body.data.reservation.version as number;
    assert.deepEqual(await f.available(), []);
    const body = f.receive(v),
      key = randomUUID();
    const result = await f.postAdmin(a + '/receive', body, 'ADMIN', key);
    ok(result);
    assert.equal(result.body.data.reservation.status, 'ON_RENT');
    assert.deepEqual(
      (await f.postAdmin(a + '/receive', body, 'ADMIN', key)).body.data,
      result.body.data,
    );
    assert.equal(
      (await f.postAdmin(b + '/receive', body, 'ADMIN', key)).body.error.code,
      'IDEMPOTENCY_KEY_REUSED',
    );
    assert.deepEqual(await f.available(), []);
    ok(await f.postAdmin(a + '/inspect', f.inspect(v + 1)));
    assert.deepEqual(await f.available(), [first!.unit_id]);
    const listed = await f.getAdmin('/returns?page_size=1');
    ok(listed);
    assert.equal(listed.body.data.items[0].returned, 1);
    assert.equal(listed.body.data.items[0].cleared, 1);
    const last = await f.postAdmin(b + '/receive', f.receive(v + 2));
    ok(last);
    assert.equal(last.body.data.reservation.status, 'RETURNED');
    const detail = (await f.getAdmin(f.path)).body.data;
    const received = detail.units.find(
      (u: { id: string }) => u.id === first!.id,
    );
    assert.equal(received.receipt.actor_id, f.admin.user_id);
    assert.equal(received.inspection.evidence_id, f.evidence.id);
    assert.equal(detail.physical_readiness, 'NOT_ASSERTED');
    assert.equal((await f.getAdmin(f.path, 'NONE')).status, 401);
    await assert.rejects(
      f.db.pool.query(
        "UPDATE lumora.return_receipts SET receiver='Changed' WHERE reservation_unit_id=$1",
        [first!.id],
      ),
      /immutable/,
    );
    await assert.rejects(migrate(f.isolated.url, 'down'), /forward repair/);
  } finally {
    await f.close();
  }
});

test('empty return migration can roll back and reapply before server startup', async () => {
  const isolated = await createTestDatabase();
  const db = createDatabase(isolated.url);
  try {
    await migrate(isolated.url, 'up');
    await createReturnsRepository(db.pool);
    // Roll back package checkout, catalog and expenses before unit returns.
    await migrate(isolated.url, 'down');
    await migrate(isolated.url, 'down');
    await migrate(isolated.url, 'down');
    await migrate(isolated.url, 'down');
    await migrate(isolated.url, 'down');
    await assert.rejects(
      createReturnsRepository(db.pool),
      /migration is required/,
    );
    await migrate(isolated.url, 'up');
    await createReturnsRepository(db.pool);
  } finally {
    await db.close();
    await isolated.drop();
  }
});

test('damaged stock remains blocked through financial review and requires chronological repair evidence', async () => {
  const f = await fixture();
  try {
    const [first, second] = f.units,
      a = f.path + '/' + first!.id,
      b = f.path + '/' + second!.id;
    const v = (await f.getAdmin(f.path)).body.data.reservation
      .version as number;
    assert.equal((await f.postAdmin(a + '/inspect', f.inspect(v))).status, 409);
    assert.equal(
      (
        await f.postAdmin(a + '/receive', {
          ...f.receive(v),
          occurred_at: past(180),
        })
      ).status,
      400,
    );
    assert.equal(
      (
        await f.postAdmin(a + '/receive', f.receive(v), 'ADMIN', randomUUID(), {
          'X-CSRF-Token': 'wrong',
        })
      ).status,
      403,
    );
    const concurrent = await Promise.all([
      f.postAdmin(a + '/receive', f.receive(v)),
      f.postAdmin(b + '/receive', f.receive(v)),
    ]);
    assert.deepEqual(concurrent.map((r) => r.status).sort(), [200, 409]);
    const aWon = concurrent[0]!.status === 200;
    const damaged = aWon ? a : b,
      good = aWon ? b : a,
      damagedId = (aWon ? first : second)!.unit_id;
    ok(await f.postAdmin(good + '/receive', f.receive(v + 1)));
    ok(await f.postAdmin(damaged + '/inspect', f.inspect(v + 2, true)));
    ok(await f.postAdmin(good + '/inspect', f.inspect(v + 3)));
    assert.equal((await f.available()).includes(damagedId), false);
    const assessment = {
      ledger_version: 0,
      damage_amount: '1',
      assessment_reference: 'Synthetic agreement',
      policy_reference: 'Synthetic test policy',
      assessment_evidence_id: f.evidence.id,
      confirmed_assessment: true,
      reason: 'Synthetic assessment',
    };
    assert.equal(
      (await f.postAdmin(f.base + '/deposits/settle', assessment)).body.error
        .code,
      'DAMAGE_ASSESSMENT_CONFLICT',
    );
    ok(
      await f.postAdmin(damaged + '/review-damage', {
        version: v + 4,
        evidence_id: f.evidence.id,
        reason: 'Synthetic review',
        final_cost: '9007199254740993',
        confirmed_assessment: true,
      }),
    );
    assert.equal((await f.available()).includes(damagedId), false);
    assert.equal(
      (await f.postAdmin(f.base + '/deposits/settle', assessment)).body.error
        .code,
      'DAMAGE_ASSESSMENT_CONFLICT',
    );
    ok(
      await f.postAdmin(f.base + '/deposits/settle', {
        ...assessment,
        damage_amount: '9007199254740993',
      }),
    );
    const repair = {
      version: v + 5,
      evidence_id: f.evidence.id,
      reason: 'Synthetic tested repair',
      occurred_at: past(15),
      confirmed_serviceable: true,
    };
    assert.equal(
      (
        await f.postAdmin(damaged + '/close-repair', {
          ...repair,
          occurred_at: past(45),
        })
      ).status,
      400,
    );
    ok(await f.postAdmin(damaged + '/close-repair', repair));
    assert.equal((await f.available()).includes(damagedId), true);
    const detail = (await f.getAdmin(f.path)).body.data;
    const unit = detail.units.find(
      (u: { unit_id: string }) => u.unit_id === damagedId,
    );
    assert.equal(unit.damage.review.final_cost, '9007199254740993');
    assert.equal(unit.damage.repair.actor_id, f.admin.user_id);
    assert.equal(detail.reservation.status, 'RETURNED');
  } finally {
    await f.close();
  }
});

test('late clearance extends the allocator buffer without rewriting the rental agreement', async () => {
  const f = await fixture();
  try {
    const u = f.units[0]!;
    const {
      rows: [dates],
    } = await f.db.pool.query(
      "SELECT ((clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date-5) start,((clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date-4) finish,(clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date today,((clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date+1) tomorrow,((clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date+2) later",
    );
    await f.db.pool.query(
      'UPDATE lumora.reservations SET rental_start=$2,rental_end=$3 WHERE id=$1',
      [f.bookingId, dates.start, dates.finish],
    );
    const v = (await f.getAdmin(f.path)).body.data.reservation
      .version as number;
    ok(await f.postAdmin(f.path + '/' + u.id + '/receive', f.receive(v)));
    ok(await f.postAdmin(f.path + '/' + u.id + '/inspect', f.inspect(v + 1)));
    const allocator = createAllocationService(f.db.pool, {
      purpose: 'SYNTHETIC',
      turnaround_days: 1,
      allow_future_unreturned: false,
    });
    const at = (start: string, end: string) =>
      allocator.withProduct(u.product_id, (tx) => tx.available({ start, end }));
    // The timestamp can fall on the previous WIB day just after midnight.
    const cleared = (
      await f.db.pool.query(
        "SELECT (inspection_cleared_at AT TIME ZONE 'Asia/Jakarta')::date AS clearance_day FROM lumora.reservation_units WHERE id=$1",
        [u.id],
      )
    ).rows[0].clearance_day;
    assert.equal(
      (await at(cleared, dates.tomorrow)).includes(u.unit_id),
      false,
    );
    assert.equal(
      (await at(dates.tomorrow, dates.later)).includes(u.unit_id),
      true,
    );
    assert.equal(
      (await f.getAdmin(f.path)).body.data.reservation.rental_end,
      dates.finish,
    );
  } finally {
    await f.close();
  }
});
