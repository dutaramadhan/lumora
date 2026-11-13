import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { cp, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { createAdminReservationFixture } from './support/admin-reservation-fixture.js';
import { createBusinessConfigService } from '../src/modules/catalog/business-config.service.js';
import { createTestDatabase } from './database-harness.js';
import { createDatabase } from '../src/database/pool.js';
import { migrate, migrationsDirectory } from '../scripts/migration-runner.js';
import { createFulfillmentService } from '../src/modules/operations/fulfillment.service.js';
const window = {
  purpose: 'SYNTHETIC' as const,
  before_start_days: 0,
  after_start_days: 0,
  reference: 'Explicit synthetic same-day integration window',
};
async function fixture(
  method: 'PICKUP' | 'DELIVERY' = 'PICKUP',
  approvedWindow = true,
) {
  const f = await createAdminReservationFixture(
    approvedWindow ? window : undefined,
  );
  try {
    const settings = await createBusinessConfigService(f.db.pool),
      state = await settings.get(f.owner);
    const { id: priorConfiguration, ...configuration } = state.published!;
    const draft = await settings.update(f.owner, {
        version: state.version,
        configuration: {
          ...configuration,
          regions: [
            { code: 'synthetic', label: 'Synthetic area only', fee: '400' },
          ],
        },
      }),
      approval = await settings.approve(f.owner, {
        version: draft.version,
        revision_id: draft.draft.id,
        approved: true,
      });
    assert.notEqual(approval.published_revision, priorConfiguration);
    const today = (
      await f.db.pool.query(
        "SELECT (clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date today,((clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date+1) tomorrow",
      )
    ).rows[0];
    const body = f.manual(2, today.today, today.tomorrow);
    body.booking.accepted_terms_version = approval.published_revision;
    const booking = {
      ...body.booking,
      fulfillment:
        method === 'PICKUP'
          ? { type: 'PICKUP' }
          : {
              type: 'DELIVERY',
              region: 'synthetic',
              address: 'Synthetic address for private operator workflow',
              preferred_time: new Date().toISOString(),
            },
    };
    const created = await f.postAdmin('/reservations', { ...body, booking });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const id = created.body.data.reservation.id as string,
      path = `/reservations/${id}`;
    const confirmed = await f.postAdmin(
      path + '/approve-without-payment',
      { ...f.command(), approved: true },
      'OWNER',
    );
    assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));
    const evidence = await f.image();
    async function read() {
      const r = await f.getAdmin(path + '/fulfillment');
      assert.equal(r.status, 200, JSON.stringify(r.body));
      return r.body.data;
    }
    async function stamp() {
      return (
        await f.db.pool.query<{ at: string }>('SELECT clock_timestamp() at')
      ).rows[0]!.at.replace(' ', 'T').replace(/\+00(?::00)?$/, 'Z');
    }
    return {
      ...f,
      id,
      path,
      method,
      evidence,
      today: today.today,
      read,
      stamp,
      async payload(version?: number) {
        const d = await read(),
          at = await stamp();
        const assigned: { id: string }[] = d.units;
        return {
          version: version ?? d.reservation.version,
          reason: 'Synthetic actual handover by operator',
          units: assigned.map((u) => ({
            reservation_unit_id: u.id,
            recipient: 'Synthetic unit recipient',
            occurred_at: at,
            evidence_id: evidence.id,
          })),
        };
      },
      async fund(pay = true, deposit = true) {
        const r = (
          await f.db.pool.query(
            'SELECT dp_due::text,deposit_expected::text FROM lumora.reservations WHERE id=$1',
            [id],
          )
        ).rows[0];
        if (pay) {
          const money = await f.postAdmin(path + '/manual-payments', {
            kind: 'DP',
            amount: r.dp_due,
            method: 'BANK_TRANSFER',
            received_at: await stamp(),
            reference: randomUUID(),
            evidence_id: evidence.id,
            reason: 'Synthetic verified DP',
            confirmed_received: true,
          });
          assert.equal(money.status, 201, JSON.stringify(money.body));
        }
        if (deposit) {
          const collected = await f.postAdmin(path + '/deposits/collect', {
            ledger_version: 0,
            amount: r.deposit_expected,
            method: 'CASH',
            reference: randomUUID(),
            evidence_id: evidence.id,
            occurred_at: await stamp(),
            reason: 'Synthetic actual deposit',
            confirmed_received: true,
          });
          assert.equal(collected.status, 200, JSON.stringify(collected.body));
        }
      },
    };
  } catch (e) {
    await f.close();
    throw e;
  }
}
type Fixture = Awaited<ReturnType<typeof fixture>>;
const stage = (f: Fixture, action: 'prepare' | 'ready', version: number) =>
  f.postAdmin(f.path + '/' + action, {
    version,
    reason: 'Synthetic operator ' + action,
  });
async function counts(f: Fixture) {
  return (
    await f.db.pool.query(
      'SELECT (SELECT count(*)::text FROM lumora.unit_movements WHERE reservation_id=$1) movements,(SELECT count(*)::text FROM lumora.fulfillment_events WHERE reservation_id=$1) events,(SELECT count(*)::text FROM lumora.fulfillment_command_keys WHERE reservation_id=$1) keys',
      [f.id],
    )
  ).rows[0];
}

test('delivery follows prepare/ready/handover, records private per-unit evidence and accepts verified DP without full rental payment', async () => {
  const f = await fixture('DELIVERY');
  try {
    await f.fund();
    assert.equal(
      (await f.postAdmin(f.path + '/handover', await f.payload())).body.error
        .code,
      'INVALID_STATUS_TRANSITION',
    );
    assert.equal((await stage(f, 'prepare', 2)).status, 200);
    assert.equal((await stage(f, 'ready', 3)).status, 200);
    const body = await f.payload(4),
      key = randomUUID(),
      r = await f.postAdmin(f.path + '/handover', body, 'ADMIN', key);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.data.reservation.status, 'ON_RENT');
    assert.equal(r.body.data.movements.length, 2);
    const current = await f.read();
    assert.equal(current.delivery.method, 'DELIVERY');
    assert.equal(
      current.delivery.address,
      'Synthetic address for private operator workflow',
    );
    assert.equal(
      current.units.every(
        (u: { allocation_state: string }) =>
          u.allocation_state === 'HANDED_OVER',
      ),
      true,
    );
    assert.equal(current.payments.net_paid, '10200');
    assert.equal(current.payments.outstanding, '10200');
    assert.equal(current.deposit.held_amount, '802');
    assert.equal(current.history.items[0].context.payment_rule, 'DP_SNAPSHOT');
    assert.equal(current.movements[0].actor_id, f.admin.user_id);
    assert.equal(current.movements[0].evidence_id, f.evidence.id);
    assert.deepEqual(
      (await f.postAdmin(f.path + '/handover', body, 'ADMIN', key)).body.data,
      r.body.data,
    );
    assert.deepEqual(await counts(f), {
      movements: '2',
      events: '3',
      keys: '3',
    });
    await assert.rejects(
      f.db.pool.query(
        "UPDATE lumora.unit_movements SET recipient='changed' WHERE reservation_id=$1",
        [f.id],
      ),
    );
    await assert.rejects(
      f.db.pool.query(
        'DELETE FROM lumora.fulfillment_events WHERE reservation_id=$1',
        [f.id],
      ),
    );
  } finally {
    await f.close();
  }
});

test('pickup can skip both preparing/ready from CONFIRMED with explicit audited Owner policy, but never skips financial gates', async () => {
  const f = await fixture();
  try {
    await f.fund();
    const body = await f.payload(),
      r = await f.postAdmin(f.path + '/handover', body);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const current = await f.read();
    assert.equal(current.history.items.length, 1);
    assert.deepEqual(current.history.items[0].context.skipped_statuses, [
      'PREPARING',
      'READY',
    ]);
    assert.equal(current.history.items[0].previous_status, 'CONFIRMED');
    assert.equal(current.delivery.method, 'PICKUP');
    assert.equal(current.delivery.address, null);
    assert.equal(current.payments.outstanding, '10000');
    assert.equal(
      (await f.postAdmin(f.path + '/handover', body)).body.error.code,
      'RESERVATION_VERSION_CONFLICT',
    );
  } finally {
    await f.close();
  }
});

test('pickup from PREPARING skips only READY; logical preparation does not manufacture money or readiness', async () => {
  const f = await fixture();
  try {
    assert.equal((await stage(f, 'prepare', 2)).status, 200);
    let r = await f.postAdmin(f.path + '/handover', await f.payload());
    assert.equal(r.body.error.code, 'PAYMENT_REQUIRED');
    await f.fund(true, false);
    r = await f.postAdmin(f.path + '/handover', await f.payload());
    assert.equal(r.body.error.code, 'DEPOSIT_REQUIRED');
    await f.fund(false, true);
    r = await f.postAdmin(f.path + '/handover', await f.payload());
    assert.equal(r.status, 200);
    assert.deepEqual(
      (await f.read()).history.items[0].context.skipped_statuses,
      ['READY'],
    );
  } finally {
    await f.close();
  }
});

test('verified refunds reduce the DP handoff basis; gross historical receipts cannot authorize handover', async () => {
  const f = await fixture();
  try {
    await f.fund();
    const payment = (
      await f.db.pool.query(
        "SELECT id FROM lumora.payments WHERE reservation_id=$1 AND status='PAID'",
        [f.id],
      )
    ).rows[0].id;
    const request = await f.postAdmin(
      `/payments/${payment}/refunds`,
      f.request('MANUAL', '1'),
      'OWNER',
    );
    assert.equal(request.status, 201, JSON.stringify(request.body));
    const verify = await f.postAdmin(
      `/payments/${payment}/refunds/${request.body.data.refund.id}/verify`,
      { ...f.proof(), refunded_at: await f.stamp() },
      'OWNER',
    );
    assert.equal(verify.status, 200, JSON.stringify(verify.body));
    assert.equal(
      (await f.postAdmin(f.path + '/handover', await f.payload())).body.error
        .code,
      'PAYMENT_REQUIRED',
    );
    assert.equal((await counts(f)).movements, '0');
  } finally {
    await f.close();
  }
});

test('quantity-two handover rejects one damaged/inactive assigned unit atomically and never selects a replacement', async () => {
  const f = await fixture();
  try {
    await f.fund();
    const d = await f.read(),
      target = d.units[1].unit_id;
    for (const update of [
      "condition='DAMAGED'",
      "condition='MINOR_DAMAGE'",
      "condition='GOOD',is_active=false",
    ]) {
      await f.db.pool.query(
        `UPDATE lumora.inventory_units SET ${update} WHERE id=$1`,
        [target],
      );
      const r = await f.postAdmin(f.path + '/handover', await f.payload());
      assert.equal(r.body.error.code, 'INVENTORY_NOT_AVAILABLE');
      assert.deepEqual(await counts(f), {
        movements: '0',
        events: '0',
        keys: '0',
      });
      assert.equal(
        (await f.read()).units.every(
          (u: { handed_over_at: string | null }) => u.handed_over_at === null,
        ),
        true,
      );
    }
    await f.db.pool.query(
      "UPDATE lumora.inventory_units SET condition='GOOD',is_active=true WHERE id=$1",
      [target],
    );
    assert.equal(
      (await f.postAdmin(f.path + '/handover', await f.payload())).status,
      200,
    );
  } finally {
    await f.close();
  }
});

test('prior unreturned, returned-uninspected and future clearance block handoff even when scheduled dates do not overlap', async () => {
  const f = await fixture();
  try {
    await f.fund();
    const prior = (
      await f.db.pool.query(
        'SELECT id,unit_id FROM lumora.reservation_units WHERE reservation_id=$1 ORDER BY unit_id',
        [f.bookingId],
      )
    ).rows[0];
    await f.db.pool.query(
      "UPDATE lumora.reservations SET status='ON_RENT' WHERE id=$1",
      [f.bookingId],
    );
    await f.db.pool.query(
      "UPDATE lumora.reservation_units SET allocation_state='HANDED_OVER',handed_over_at=clock_timestamp()-interval '2 hours' WHERE id=$1",
      [prior.id],
    );
    assert.equal(
      (await f.postAdmin(f.path + '/handover', await f.payload())).body.error
        .code,
      'INVENTORY_NOT_AVAILABLE',
    );
    await f.db.pool.query(
      "UPDATE lumora.reservation_units SET allocation_state='RETURNED_PENDING_INSPECTION',returned_at=clock_timestamp()-interval '1 hour' WHERE id=$1",
      [prior.id],
    );
    assert.equal(
      (await f.postAdmin(f.path + '/handover', await f.payload())).body.error
        .code,
      'INVENTORY_NOT_AVAILABLE',
    );
    await f.db.pool.query(
      "UPDATE lumora.reservation_units SET allocation_state='CLEARED',inspection_cleared_at=clock_timestamp()+interval '1 hour' WHERE id=$1",
      [prior.id],
    );
    assert.equal(
      (await f.postAdmin(f.path + '/handover', await f.payload())).body.error
        .code,
      'INVENTORY_NOT_AVAILABLE',
    );
    assert.equal((await counts(f)).movements, '0');
  } finally {
    await f.close();
  }
});

test('maintenance committed while a handover waits is rechecked under the shared Product boundary', async () => {
  const f = await fixture();
  try {
    await f.fund();
    const body = await f.payload(),
      d = await f.read(),
      c = await f.db.pool.connect();
    try {
      await c.query('BEGIN');
      await c.query('SELECT id FROM lumora.products FOR UPDATE');
      const waiting = f.postAdmin(f.path + '/handover', body);
      await delay(30);
      await c.query(
        "INSERT INTO lumora.maintenance_blocks(id,product_id,unit_id,start_date,end_date,status,reason,created_by) SELECT $1,product_id,id,$2::date,$2::date+1,'ACTIVE','Synthetic racing maintenance',$3 FROM lumora.inventory_units WHERE id=$4",
        [randomUUID(), f.today, f.admin.user_id, d.units[1].unit_id],
      );
      await c.query('COMMIT');
      assert.equal((await waiting).body.error.code, 'INVENTORY_NOT_AVAILABLE');
    } finally {
      await c.query('ROLLBACK');
      c.release();
    }
    assert.equal((await counts(f)).movements, '0');
  } finally {
    await f.close();
  }
});

test('actual timestamps cannot borrow later DP verification', async () => {
  const f = await fixture();
  try {
    const earlier = await f.stamp();
    await delay(5);
    await f.fund();
    const body = await f.payload();
    body.units.forEach((u) => {
      u.occurred_at = earlier;
    });
    assert.equal(
      (await f.postAdmin(f.path + '/handover', body)).body.error.code,
      'PAYMENT_REQUIRED',
    );
    const current = await f.payload();
    assert.equal(
      (await f.postAdmin(f.path + '/handover', current)).status,
      200,
    );
  } finally {
    await f.close();
  }
});

test('actual timestamps cannot precede deposit collection even when current balance is sufficient', async () => {
  const f = await fixture();
  try {
    await f.fund(true, false);
    const earlier = await f.stamp();
    await delay(5);
    await f.fund(false, true);
    const body = await f.payload();
    body.units.forEach((u) => {
      u.occurred_at = earlier;
    });
    assert.equal(
      (await f.postAdmin(f.path + '/handover', body)).body.error.code,
      'DEPOSIT_REQUIRED',
    );
    assert.equal(
      (await f.postAdmin(f.path + '/handover', await f.payload())).status,
      200,
    );
  } finally {
    await f.close();
  }
});

test('a currently cleared prior unit still cannot be recorded as handed over before its actual clearance', async () => {
  const f = await fixture();
  try {
    await f.fund();
    const earlier = await f.stamp();
    const prior = (
      await f.db.pool.query(
        'SELECT id FROM lumora.reservation_units WHERE reservation_id=$1 ORDER BY unit_id LIMIT 1',
        [f.bookingId],
      )
    ).rows[0];
    await f.db.pool.query(
      "UPDATE lumora.reservation_units SET allocation_state='CLEARED',handed_over_at=clock_timestamp()-interval '2 hours',returned_at=clock_timestamp()-interval '1 hour',inspection_cleared_at=clock_timestamp() WHERE id=$1",
      [prior.id],
    );
    const body = await f.payload();
    body.units.forEach((u) => {
      u.occurred_at = earlier;
    });
    assert.equal(
      (await f.postAdmin(f.path + '/handover', body)).body.error.code,
      'INVENTORY_NOT_AVAILABLE',
    );
    assert.equal(
      (await f.postAdmin(f.path + '/handover', await f.payload())).status,
      200,
    );
  } finally {
    await f.close();
  }
});

test('unknown handoff-window approval and client override fields cannot enable production behavior', async () => {
  const f = await fixture('PICKUP', false);
  try {
    await f.fund();
    assert.equal(
      (await f.postAdmin(f.path + '/handover', await f.payload())).body.error
        .code,
      'BUSINESS_CONFIGURATION_REQUIRED',
    );
    assert.equal(
      (
        await f.postAdmin(f.path + '/handover', {
          ...(await f.payload()),
          policy: { purpose: 'PRODUCTION' },
        })
      ).status,
      400,
    );
    assert.equal((await counts(f)).movements, '0');
  } finally {
    await f.close();
  }
});

test('concurrent duplicate handovers replay one result; competing actors cannot hand over a unit twice', async () => {
  const f = await fixture();
  try {
    await f.fund();
    const body = await f.payload(),
      key = randomUUID();
    const [a, b] = await Promise.all([
      f.postAdmin(f.path + '/handover', body, 'ADMIN', key),
      f.postAdmin(f.path + '/handover', body, 'ADMIN', key),
    ]);
    assert.equal(a.status, 200);
    assert.deepEqual(a.body.data, b.body.data);
    assert.deepEqual(await counts(f), {
      movements: '2',
      events: '1',
      keys: '1',
    });
    assert.equal(
      (await f.postAdmin(f.path + '/handover', body, 'OWNER')).body.error.code,
      'RESERVATION_VERSION_CONFLICT',
    );
  } finally {
    await f.close();
  }
});

test('failed audit rolls back delivery, status, every unit movement and replay key; same command can safely retry', async () => {
  const f = await fixture();
  try {
    await f.fund();
    await f.db.pool.query(
      "CREATE FUNCTION lumora.fail_handover_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action='FULFILLMENT_HANDED_OVER' THEN RAISE EXCEPTION 'Synthetic audit failure'; END IF; RETURN NEW; END $$; CREATE TRIGGER fail_handover_audit BEFORE INSERT ON lumora.activity_logs FOR EACH ROW EXECUTE FUNCTION lumora.fail_handover_audit()",
    );
    const body = await f.payload(),
      key = randomUUID();
    assert.equal(
      (await f.postAdmin(f.path + '/handover', body, 'ADMIN', key)).status,
      500,
    );
    assert.deepEqual(await counts(f), {
      movements: '0',
      events: '0',
      keys: '0',
    });
    const d = await f.read();
    assert.equal(d.delivery, null);
    assert.equal(d.reservation.status, 'CONFIRMED');
    assert.equal(
      d.units.every(
        (u: { handed_over_at: string | null }) => u.handed_over_at === null,
      ),
      true,
    );
    await f.db.pool.query(
      'DROP TRIGGER fail_handover_audit ON lumora.activity_logs',
    );
    assert.equal(
      (await f.postAdmin(f.path + '/handover', body, 'ADMIN', key)).status,
      200,
    );
  } finally {
    await f.close();
  }
});

test('scope, evidence, validation, session/CSRF, private reads and paginated status commands remain enforced', async () => {
  const f = await fixture();
  try {
    await f.fund();
    assert.equal((await f.getAdmin('/deliveries', 'NONE')).status, 401);
    assert.equal((await f.getAdmin('/deliveries?page=01')).status, 400);
    assert.equal((await f.getAdmin('/deliveries?method[]=PICKUP')).status, 400);
    assert.equal(
      (await f.getAdmin('/deliveries?start=2026-01-01')).status,
      400,
    );
    const list = await f.getAdmin('/deliveries?method=PICKUP&page_size=1');
    assert.equal(list.status, 200);
    assert.equal(list.body.data.pagination.has_more, false);
    assert.equal(list.body.data.is_availability, false);
    const body = await f.payload();
    body.units[1]!.reservation_unit_id = randomUUID();
    assert.equal(
      (await f.postAdmin(f.path + '/handover', body)).body.error.code,
      'UNIT_ASSIGNMENT_CONFLICT',
    );
    const bad = await f.image('PRODUCT'),
      invalid = await f.payload();
    invalid.units[1]!.evidence_id = bad.id;
    assert.equal(
      (await f.postAdmin(f.path + '/handover', invalid)).body.error.code,
      'INVALID_EVIDENCE',
    );
    assert.equal(
      (
        await f.postAdmin(
          f.path + '/handover',
          await f.payload(),
          'ADMIN',
          randomUUID(),
          { 'X-CSRF-Token': 'b'.repeat(64) },
        )
      ).status,
      403,
    );
    assert.equal(
      (
        await f.postAdmin(f.path + '/handover', {
          ...(await f.payload()),
          version: 1,
        })
      ).body.error.code,
      'RESERVATION_VERSION_CONFLICT',
    );
    assert.equal(
      (await stage(f, 'ready', 2)).body.error.code,
      'INVALID_STATUS_TRANSITION',
    );
    assert.equal((await stage(f, 'prepare', 2)).status, 200);
    assert.equal((await stage(f, 'ready', 3)).status, 200);
    const read = await f.getAdmin(f.path + '/fulfillment?page_size=1');
    assert.equal(read.body.data.history.has_more, true);
    assert.doesNotMatch(
      JSON.stringify(read.body),
      /csrf|token_hash|password|provider_order/,
    );
  } finally {
    await f.close();
  }
});

test('revocation while waiting denies both writes and immutable command replay', async () => {
  const f = await fixture();
  try {
    await f.fund();
    const body = await f.payload(),
      key = randomUUID();
    assert.equal(
      (await f.postAdmin(f.path + '/handover', body, 'ADMIN', key)).status,
      200,
    );
    const c = await f.db.pool.connect();
    try {
      await c.query('BEGIN');
      await c.query('SELECT id FROM lumora.products FOR UPDATE');
      const waiting = f.postAdmin(f.path + '/handover', body, 'ADMIN', key);
      await delay(30);
      await c.query(
        'UPDATE lumora.admin_sessions SET revoked_at=clock_timestamp() WHERE user_id=$1',
        [f.admin.user_id],
      );
      await c.query('COMMIT');
      assert.equal((await waiting).status, 401);
    } finally {
      await c.query('ROLLBACK');
      c.release();
    }
    assert.equal((await counts(f)).movements, '2');
  } finally {
    await f.close();
  }
});

test('AC-09: real handover, partial return, repair and competing settlement preserve physical and financial history', async () => {
  const f = await fixture();
  try {
    const command = async (path: string, body: unknown, key = randomUUID()) =>
      f.postAdmin(f.path + path, body, 'ADMIN', key);
    const read = async (path: string) => {
      const result = await f.getAdmin(f.path + path);
      assert.equal(result.status, 200, JSON.stringify(result.body));
      return result.body.data;
    };
    const ok = async (path: string, body: unknown) => {
      const result = await command(path, body);
      assert.equal(result.status, 200, JSON.stringify(result.body));
      return result.body.data;
    };
    const evidence = { evidence_id: f.evidence.id };
    const reason = 'Synthetic lifecycle evidence';
    await f.fund(true, false);
    const before = await f.read();
    const held = BigInt(before.deposit.expected_amount);
    assert.ok(held >= 2n);
    const rental = before.payments;
    assert.equal(
      (await command('/handover', await f.payload())).body.error.code,
      'DEPOSIT_REQUIRED',
    );
    assert.equal((await counts(f)).movements, '0');
    await f.fund(false, true);
    const handover = await ok('/handover', await f.payload());
    let version = handover.reservation.version as number;
    const [first, second] = before.units as { id: string; unit_id: string }[];
    assert.ok(first && second);
    const a = '/returns/' + first.id;
    const b = '/returns/' + second.id;
    const receive = async (path: string) =>
      ok(path + '/receive', {
        ...evidence,
        reason,
        version: version++,
        receiver: 'Synthetic operator',
        occurred_at: await f.stamp(),
      });
    const inspect = async (path: string, damaged: boolean) =>
      ok(path + '/inspect', {
        ...evidence,
        version: version++,
        notes: reason,
        occurred_at: await f.stamp(),
        condition: damaged ? 'DAMAGED' : 'GOOD',
        ...(damaged
          ? {
              damage: {
                description: 'Synthetic damage',
                estimated_cost: String(held),
              },
            }
          : {}),
      });
    const available = async () => {
      const product = (
        await f.db.pool.query(
          'SELECT product_id FROM lumora.reservations WHERE id=$1',
          [f.id],
        )
      ).rows[0].product_id as string;
      const dates = (
        await f.db.pool.query(
          'SELECT rental_end AS start, rental_end+1 AS finish FROM lumora.reservations WHERE id=$1',
          [f.id],
        )
      ).rows[0];
      return f.allocator.withProduct(product, (tx) =>
        tx.available({ start: dates.start, end: dates.finish }),
      );
    };
    const damage = String(held + 50n);
    const assessment = {
      ledger_version: 1,
      damage_amount: damage,
      assessment_reference: 'Synthetic agreed amount',
      policy_reference: 'Synthetic policy only',
      assessment_evidence_id: f.evidence.id,
      confirmed_assessment: true,
      reason,
    };
    assert.equal((await receive(a)).reservation.status, 'ON_RENT');
    assert.deepEqual(await available(), []);
    assert.equal((await inspect(a, false)).reservation.status, 'ON_RENT');
    assert.deepEqual(await available(), [first.unit_id]);
    assert.equal(
      (await command('/deposits/settle', assessment)).body.error.code,
      'INSPECTION_REQUIRED',
    );
    assert.equal((await receive(b)).reservation.status, 'RETURNED');
    const complete = { version, confirmed_complete: true };
    assert.equal(
      (await command('/returns/complete', complete)).body.error.code,
      'INSPECTION_REQUIRED',
    );
    await inspect(b, true);
    assert.deepEqual(await available(), [first.unit_id]);
    assert.equal((await read('/returns')).reservation.status, 'RETURNED');
    assert.equal(
      (await command('/returns/complete', complete)).body.error.code,
      'RESERVATION_VERSION_CONFLICT',
    );
    const completion = { version, confirmed_complete: true };
    const completionKey = randomUUID();
    assert.equal(
      (
        await command('/returns/complete', {
          ...completion,
          confirmed_complete: false,
        })
      ).status,
      400,
    );
    const completed = await command(
      '/returns/complete',
      completion,
      completionKey,
    );
    assert.equal(completed.status, 200, JSON.stringify(completed.body));
    assert.equal(completed.body.data.reservation.status, 'COMPLETED');
    assert.deepEqual(
      (await command('/returns/complete', completion, completionKey)).body.data,
      completed.body.data,
    );
    assert.deepEqual(await available(), [first.unit_id]);
    assert.deepEqual((await f.read()).payments, rental);
    assert.equal((await read('/deposits')).ledger.held, String(held));
    version++;
    await ok(b + '/review-damage', {
      ...evidence,
      reason,
      version: version++,
      final_cost: damage,
      confirmed_assessment: true,
    });
    const use = {
      ...assessment,
      used: {
        ...evidence,
        amount: String(held),
        reference: 'Synthetic use',
        occurred_at: await f.stamp(),
      },
    };
    const refund = {
      ...assessment,
      refunded: {
        ...evidence,
        amount: String(held),
        reference: 'Synthetic refund',
        method: 'CASH',
        occurred_at: await f.stamp(),
      },
      confirmed_refunded: true,
    };
    const requests = [use, refund];
    const keys = [randomUUID(), randomUUID()];
    const outcomes = await Promise.all(
      requests.map((body, i) => command('/deposits/settle', body, keys[i]!)),
    );
    assert.deepEqual(outcomes.map((r) => r.status).sort(), [200, 409]);
    const winner = outcomes.findIndex((r) => r.status === 200);
    const loser = 1 - winner;
    assert.equal(outcomes[loser]!.body.error.code, 'DEPOSIT_VERSION_CONFLICT');
    assert.deepEqual(
      (await command('/deposits/settle', requests[winner]!, keys[winner]!)).body
        .data,
      outcomes[winner]!.body.data,
    );
    assert.equal(
      (
        await command('/deposits/settle', {
          ...requests[loser],
          ledger_version: 2,
        })
      ).body.error.code,
      'DEPOSIT_BUDGET_EXCEEDED',
    );
    const settled = await read('/deposits');
    assert.equal(settled.ledger.held, '0');
    assert.equal(
      BigInt(settled.ledger.used) + BigInt(settled.ledger.refunded),
      held,
    );
    assert.equal(settled.ledger.excess_damage, '50');
    const outstanding = settled.ledger.damage_outstanding as string;
    await ok('/deposits/damage-receipts', {
      ledger_version: 2,
      ...evidence,
      evidence_id: (await f.image()).id,
      reason,
      amount: outstanding,
      method: 'CASH',
      reference: 'Synthetic separate damage receipt',
      occurred_at: await f.stamp(),
      confirmed_received: true,
    });
    assert.deepEqual(await available(), [first.unit_id]);
    await ok(b + '/close-repair', {
      ...evidence,
      reason,
      version,
      occurred_at: await f.stamp(),
      confirmed_serviceable: true,
    });
    const returns = await read('/returns');
    assert.equal(
      returns.units.find((u: { id: string }) => u.id === second.id).damage
        .review.final_cost,
      damage,
    );
    assert.ok(
      returns.units.find((u: { id: string }) => u.id === second.id).damage
        .repair,
    );
    assert.equal((await available()).length, 2);
    const final = await read('/deposits');
    assert.equal(final.ledger.damage_outstanding, '0');
    assert.equal(final.ledger.damage_received, outstanding);
    assert.equal(final.history.items.length, 2);
    assert.equal(
      (await read('/deposits?kind=damage-receipts')).history.items.length,
      1,
    );
    const after = await f.read();
    assert.deepEqual(after.payments, rental);
    assert.equal(after.reservation.status, 'COMPLETED');
  } finally {
    await f.close();
  }
});

test('fulfillment migration is atomic, empty-reversible, preserves identities and refuses later-domain rollback', async () => {
  const isolated = await createTestDatabase(),
    db = createDatabase(isolated.url),
    dir = await mkdtemp(join(tmpdir(), 'lumora-fulfillment-')),
    name = '202611090003_fulfillment.sql';
  try {
    for (const file of await readdir(migrationsDirectory))
      if (file.endsWith('.sql') && file < name)
        await cp(join(migrationsDirectory, file), join(dir, file));
    await migrate(isolated.url, 'up', dir);
    await assert.rejects(
      createFulfillmentService(db.pool),
      /migration is required/,
    );
    const ids = (
      await db.pool.query('SELECT id FROM lumora.inventory_units ORDER BY id')
    ).rows;
    await db.pool.query('CREATE TABLE lumora.deliveries(id integer)');
    await cp(join(migrationsDirectory, name), join(dir, name));
    await assert.rejects(migrate(isolated.url, 'up', dir));
    assert.equal(
      (
        await db.pool.query(
          "SELECT count(*)::text n FROM pg_constraint WHERE conname='reservation_unit_booking_identity'",
        )
      ).rows[0].n,
      '0',
    );
    await db.pool.query('DROP TABLE lumora.deliveries');
    await migrate(isolated.url, 'up', dir);
    assert.deepEqual(await migrate(isolated.url, 'up', dir), []);
    await migrate(isolated.url, 'down', dir);
    await migrate(isolated.url, 'up', dir);
    assert.deepEqual(
      (await db.pool.query('SELECT id FROM lumora.inventory_units ORDER BY id'))
        .rows,
      ids,
    );
    await db.pool.query(
      'CREATE TABLE lumora.later_fulfillment_probe(id integer)',
    );
    await assert.rejects(migrate(isolated.url, 'down', dir), /forward repair/);
  } finally {
    await db.close();
    await isolated.drop();
    await rm(dir, { recursive: true, force: true });
  }
});
