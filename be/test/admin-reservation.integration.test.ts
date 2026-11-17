import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { cp, mkdtemp, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { createAdminReservationFixture } from './support/admin-reservation-fixture.js';
import { createAdminReservationService } from '../src/modules/reservations/admin-reservation.service.js';
import { createBusinessConfigService } from '../src/modules/catalog/business-config.service.js';
import { createRentalPackageService } from '../src/modules/catalog/rental-package.service.js';
import { createCheckoutService } from '../src/modules/reservations/checkout.service.js';
import { createInventoryService } from '../src/modules/inventory/inventory.service.js';
import { createNotificationService } from '../src/modules/payments/notification.service.js';
import { fakeMidtrans, product } from './support/snap-fixture.js';
import { createTestDatabase } from './database-harness.js';
import { createDatabase } from '../src/database/pool.js';
import { migrate, migrationsDirectory } from '../scripts/migration-runner.js';

type Fixture = Awaited<ReturnType<typeof createAdminReservationFixture>>;
const path = (id: string, action: string) => `/reservations/${id}/${action}`;
async function state(f: Fixture, id = f.bookingId) {
  return (
    await f.db.pool.query(
      `SELECT r.id,r.status,r.version,r.rental_start,r.rental_end,r.created_at,r.hold_expires_at,r.pricing_snapshot,r.policy_snapshot,
     t.net_paid::text,t.outstanding::text,t.verified_refunds::text,t.unresolved_received_funds::text,
     (SELECT jsonb_agg(jsonb_build_object('unit_id',u.unit_id,'allocation_state',u.allocation_state,'handed_over_at',u.handed_over_at) ORDER BY u.unit_id)
      FROM lumora.reservation_units u WHERE u.reservation_id=r.id) units
     FROM lumora.reservations r JOIN lumora.reservation_payment_totals t ON t.reservation_id=r.id WHERE r.id=$1`,
      [id],
    )
  ).rows[0];
}
async function create(f: Fixture, quantity = 2) {
  const r = await f.postAdmin('/reservations', f.manual(quantity));
  assert.equal(r.status, 201);
  return r.body.data.reservation.id as string;
}

test('manual packages use approved exact tariffs with an unrated shared policy and replay after archive', async () => {
  const f = await createAdminReservationFixture();
  try {
    const settings = await createBusinessConfigService(f.db.pool);
    const current = await settings.get(f.owner);
    assert.ok(current.published);
    const { id: oldRevision, ...shared } = current.published;
    assert.notEqual((await state(f)).pricing_snapshot.schema_version, 2);
    const settingsDraft = await settings.update(f.owner, {
      version: current.version,
      configuration: { ...shared, rates: [] },
    });
    assert.deepEqual(settingsDraft.draft_missing, []);
    const policy = await settings.approve(f.owner, {
      version: settingsDraft.version,
      revision_id: settingsDraft.draft.id,
      approved: true,
    });
    assert.equal(policy.readiness.commercial_ready, true);
    assert.notEqual(policy.published_revision, oldRevision);

    const packages = await createRentalPackageService(f.db.pool);
    const draft = await packages.create(f.owner, {
      package: {
        purpose: 'PRODUCTION',
        name: 'Standing dan box fixture',
        items: [{ name: 'Box sintetis', quantity: 2 }],
        rates: [{ days: 1, amount: '17000' }],
      },
    });
    const approved = await packages.approve(f.owner, draft.id, {
      version: draft.version,
      revision_id: draft.draft.id,
      approved: true,
    });
    const input = f.manual();
    const booking = {
      ...input.booking,
      accepted_terms_version: policy.published_revision,
    };
    const legacy = await f.postAdmin('/reservations', { ...input, booking });
    assert.equal(legacy.status, 503);
    const withPackage = (revision_id: string) => ({
      ...input,
      booking: { ...booking, package: { id: draft.id, revision_id } },
    });
    const stale = await f.postAdmin('/reservations', withPackage(randomUUID()));
    assert.equal(stale.status, 409);
    assert.equal(stale.body.error.code, 'PACKAGE_VERSION_CONFLICT');
    const body = withPackage(draft.draft.id);
    const published = await packages.publicList('standing-rotary-premium');
    assert.equal(published.packages[0]?.id, draft.id);
    const quoted = await packages.publicQuote(
      'standing-rotary-premium',
      draft.id,
      {
        revision_id: draft.draft.id,
        quote: {
          rental_start: booking.rental_start,
          rental_end: booking.rental_end,
          quantity: booking.quantity,
          payment_choice: booking.payment_choice,
          fulfillment: { method: 'PICKUP' },
        },
      },
    );
    const key = randomUUID();
    const first = await f.postAdmin('/reservations', body, 'ADMIN', key);
    assert.equal(first.status, 201);
    const stored = await state(f, first.body.data.reservation.id);
    assert.deepEqual(stored.pricing_snapshot, quoted.snapshot);
    assert.equal(stored.pricing_snapshot.rental_total, '34000');
    assert.equal(stored.pricing_snapshot.dp_due, '17000');
    assert.equal(stored.pricing_snapshot.deposit_expected, '802');
    assert.deepEqual(stored.pricing_snapshot.package, {
      id: draft.id,
      revision_id: draft.draft.id,
      name: 'Standing dan box fixture',
      items: [{ name: 'Box sintetis', quantity: 2 }],
    });
    assert.equal(stored.units.length, 2);
    assert.equal(stored.net_paid, '0');

    await packages.archive(f.owner, draft.id, { version: approved.version });
    const archived = await f.postAdmin('/reservations', body);
    assert.equal(archived.status, 409);
    assert.equal(archived.body.error.code, 'PACKAGE_VERSION_CONFLICT');
    const replay = await f.postAdmin('/reservations', body, 'ADMIN', key);
    assert.equal(replay.status, 200);
    assert.deepEqual(replay.body.data, first.body.data);
    assert.deepEqual(
      (await state(f, stored.id)).pricing_snapshot,
      stored.pricing_snapshot,
    );
  } finally {
    await f.close();
  }
});

test('admin reservation migration is atomic, repeatable, reversible only before history and rejects future tables', async () => {
  const isolated = await createTestDatabase(),
    db = createDatabase(isolated.url),
    directory = await mkdtemp(join(tmpdir(), 'lumora-admin-reservations-')),
    file = '202611080007_admin_reservations.sql';
  try {
    for (const name of await readdir(migrationsDirectory))
      if (name.endsWith('.sql') && name < file)
        await cp(join(migrationsDirectory, name), join(directory, name));
    await migrate(isolated.url, 'up', directory);
    await cp(join(migrationsDirectory, file), join(directory, file));
    await db.pool.query(
      'CREATE TABLE lumora.reservation_command_keys(id integer)',
    );
    await assert.rejects(migrate(isolated.url, 'up', directory));
    assert.equal(
      (
        await db.pool.query(
          "SELECT to_regclass('lumora.reservation_events') missing",
        )
      ).rows[0].missing,
      null,
    );
    await db.pool.query('DROP TABLE lumora.reservation_command_keys');
    await migrate(isolated.url, 'up', directory);
    assert.deepEqual(await migrate(isolated.url, 'up', directory), []);
    await migrate(isolated.url, 'down', directory);
    await migrate(isolated.url, 'up', directory);
    await db.pool.query(
      'CREATE TABLE lumora.future_reservation_test(id integer)',
    );
    await assert.rejects(migrate(isolated.url, 'down', directory));
  } finally {
    await db.close();
    await isolated.drop();
    await rm(directory, { recursive: true, force: true });
  }
});

test('manual creation snapshots current quote, holds two units atomically for 30 minutes, scopes keys and never fabricates payment', async () => {
  const f = await createAdminReservationFixture();
  try {
    const body = f.manual(),
      key = randomUUID();
    const both = await Promise.all([
      f.postAdmin('/reservations', body, 'ADMIN', key),
      f.postAdmin('/reservations', body, 'ADMIN', key),
    ]);
    assert.deepEqual(both.map((r) => r.status).sort(), [200, 201]);
    assert.deepEqual(both[0].body.data, both[1].body.data);
    const id = both[0].body.data.reservation.id as string,
      s = await state(f, id);
    assert.equal(s.status, 'AWAITING_PAYMENT');
    assert.equal(s.units.length, 2);
    assert.ok(
      s.units.every(
        (u: { allocation_state: string }) => u.allocation_state === 'HELD',
      ),
    );
    assert.equal(s.net_paid, '0');
    assert.equal(s.outstanding, '20000');
    assert.equal(
      Date.parse(s.hold_expires_at) - Date.parse(s.created_at),
      30 * 60000,
    );
    assert.equal(s.pricing_snapshot.initial_payment, '10000');
    assert.equal(s.pricing_snapshot.deposit_expected, '802');
    assert.equal(
      (await f.db.pool.query('SELECT count(*)::int n FROM lumora.payments'))
        .rows[0].n,
      0,
    );
    assert.equal(
      (
        await f.postAdmin(
          '/reservations',
          { ...body, reason: 'Different intent' },
          'ADMIN',
          key,
        )
      ).status,
      409,
    );
    assert.equal(
      (
        await f.db.pool.query(
          'SELECT count(*)::int n FROM lumora.reservation_events',
        )
      ).rows[0].n,
      1,
    );
    const event = (
      await f.db.pool.query('SELECT * FROM lumora.reservation_events')
    ).rows[0];
    assert.equal(event.actor_id, f.adminId);
    assert.equal(event.action, 'MANUAL_CREATED');
    assert.ok(!JSON.stringify(both[0].body).includes('whatsapp'));
    assert.equal(both[0].headers.get('cache-control'), 'private, no-store');
    await assert.rejects(
      f.db.pool.query('DELETE FROM lumora.reservation_events'),
    );
    await assert.rejects(
      f.db.pool.query(
        'UPDATE lumora.reservation_command_keys SET created_at=clock_timestamp()',
      ),
    );
    await assert.rejects(migrate(f.isolated.url, 'down'));
  } finally {
    await f.close();
  }
});

test('manual commands reject invalid dates/body/terms, anonymous scope, JSON/Origin/CSRF and expired sessions without writes', async () => {
  const f = await createAdminReservationFixture();
  try {
    const good = f.manual();
    for (const booking of [
      { ...good.booking, quantity: 0 },
      { ...good.booking, rental_end: good.booking.rental_start },
      { ...good.booking, rental_start: '2091-02-30' },
      { ...good.booking, price: '1' },
      { ...good.booking, fulfillment: { type: 'DELIVERY', region: 'test' } },
    ])
      assert.equal(
        (await f.postAdmin('/reservations', { ...good, booking })).status,
        400,
      );
    assert.equal(
      (
        await f.postAdmin('/reservations', {
          ...good,
          booking: { ...good.booking, accepted_terms_version: randomUUID() },
        })
      ).status,
      409,
    );
    assert.equal(
      (await f.postAdmin('/reservations', good, 'NONE')).status,
      401,
    );
    for (const headers of [
      { Origin: 'https://evil.example.test' },
      { 'X-CSRF-Token': '0'.repeat(64) },
      { 'Content-Type': 'text/plain' },
    ])
      assert.ok(
        [400, 403].includes(
          (
            await f.postAdmin(
              '/reservations',
              good,
              'ADMIN',
              randomUUID(),
              headers,
            )
          ).status,
        ),
      );
    assert.equal(
      (await f.postAdmin('/reservations', good, 'ADMIN', 'short')).status,
      400,
    );
    await f.db.pool.query(
      "UPDATE lumora.admin_sessions SET created_at=clock_timestamp()-interval '1 day',expires_at=clock_timestamp()-interval '1 second' WHERE user_id=$1",
      [f.adminId],
    );
    assert.equal((await f.postAdmin('/reservations', good)).status, 401);
    assert.equal(
      (
        await f.db.pool.query(
          'SELECT count(*)::int n FROM lumora.reservation_events',
        )
      ).rows[0].n,
      0,
    );
  } finally {
    await f.close();
  }
});

test('only freshly authorized Owner can approve unpaid original safe holds; payment balance stays unpaid and replay remains scoped', async () => {
  const f = await createAdminReservationFixture();
  try {
    const body = { ...f.command(), approved: true },
      p = path(f.bookingId, 'approve-without-payment'),
      key = randomUUID(),
      before = await state(f);
    assert.equal((await f.postAdmin(p, body, 'ADMIN')).status, 403);
    assert.equal(
      (await f.postAdmin(p, { ...body, approved: false }, 'OWNER')).status,
      400,
    );
    assert.equal((await f.postAdmin(p, body, 'OWNER', key)).status, 200);
    assert.equal((await f.postAdmin(p, body, 'OWNER', key)).status, 200);
    const after = await state(f);
    assert.equal(after.status, 'CONFIRMED');
    assert.equal(after.version, 2);
    assert.equal(after.net_paid, '0');
    assert.equal(after.outstanding, '20000');
    assert.deepEqual(
      after.units.map((u: { unit_id: string }) => u.unit_id),
      before.units.map((u: { unit_id: string }) => u.unit_id),
    );
    assert.ok(
      after.units.every(
        (u: { allocation_state: string }) => u.allocation_state === 'RESERVED',
      ),
    );
    await f.db.pool.query("UPDATE lumora.users SET role='ADMIN' WHERE id=$1", [
      f.user,
    ]);
    await assert.rejects(
      f.service.command(
        f.owner,
        f.bookingId,
        'approve-without-payment',
        body,
        key,
      ),
      { code: 'ACCESS_DENIED' },
    );
    assert.equal(
      (await f.postAdmin(p, { ...body, version: 2 }, 'OWNER')).status,
      403,
    );
  } finally {
    await f.close();
  }
});

test('unpaid approval rechecks damaged units, maintenance and missing scheduling without replacing held stock', async () => {
  const f = await createAdminReservationFixture();
  try {
    const before = await state(f),
      body = { ...f.command(), approved: true },
      p = path(f.bookingId, 'approve-without-payment');
    await f.db.pool.query(
      "UPDATE lumora.inventory_units SET condition='DAMAGED' WHERE id=$1",
      [before.units[0].unit_id],
    );
    assert.equal((await f.postAdmin(p, body, 'OWNER')).status, 409);
    assert.deepEqual(await state(f), before);
    await f.db.pool.query("UPDATE lumora.inventory_units SET condition='GOOD'");
    await f.db.pool.query(
      "INSERT INTO lumora.maintenance_blocks(id,product_id,unit_id,start_date,end_date,status,reason,created_by) VALUES($1,$2,$3,'2090-11-05','2090-11-06','ACTIVE','Synthetic',$4)",
      [randomUUID(), product, before.units[0].unit_id, f.user],
    );
    assert.equal((await f.postAdmin(p, body, 'OWNER')).status, 409);
    assert.deepEqual(await state(f), before);
    const gated = await createAdminReservationService(f.db.pool);
    await assert.rejects(
      gated.command(
        f.owner,
        f.bookingId,
        'approve-without-payment',
        body,
        randomUUID(),
      ),
      { code: 'BUSINESS_CONFIGURATION_REQUIRED' },
    );
  } finally {
    await f.close();
  }
});

test('same-duration synthetic reschedule preserves immutable agreement, original deadline and money, replays and frees the old interval', async () => {
  const f = await createAdminReservationFixture();
  try {
    const id = await create(f),
      before = await state(f, id),
      key = randomUUID(),
      body = {
        ...f.command(),
        rental_start: '2092-11-05',
        rental_end: '2092-11-06',
      };
    const a = await f.postAdmin(path(id, 'reschedule'), body, 'ADMIN', key);
    assert.equal(a.status, 200);
    assert.deepEqual(
      (await f.postAdmin(path(id, 'reschedule'), body, 'ADMIN', key)).body.data,
      a.body.data,
    );
    const after = await state(f, id);
    assert.equal(after.rental_start, '2092-11-05');
    assert.equal(after.version, 2);
    for (const field of [
      'pricing_snapshot',
      'policy_snapshot',
      'hold_expires_at',
      'created_at',
      'units',
      'net_paid',
      'outstanding',
    ])
      assert.deepEqual(after[field], before[field]);
    assert.equal(
      (
        await f.postAdmin(path(id, 'reschedule'), {
          ...body,
          rental_start: '2093-11-05',
          rental_end: '2093-11-06',
        })
      ).body.error.code,
      'RESERVATION_VERSION_CONFLICT',
    );
    assert.equal((await f.postAdmin('/reservations', f.manual())).status, 201);
    const events = (
      await f.db.pool.query(
        "SELECT before_state,after_state FROM lumora.reservation_events WHERE reservation_id=$1 AND action='RESCHEDULED'",
        [id],
      )
    ).rows[0];
    assert.equal(events.before_state.rental_start, '2091-11-05');
    assert.equal(events.after_state.rental_start, '2092-11-05');
  } finally {
    await f.close();
  }
});

test('reschedule policy/duration/past/maintenance failures retain the entire original assignment and snapshot', async () => {
  const f = await createAdminReservationFixture();
  try {
    const id = await create(f),
      before = await state(f, id),
      body = {
        ...f.command(),
        rental_start: '2092-11-05',
        rental_end: '2092-11-06',
      };
    const gated = await createAdminReservationService(f.db.pool, f.allocator);
    await assert.rejects(
      gated.command(f.admin, id, 'reschedule', body, randomUUID()),
      { code: 'RESCHEDULE_POLICY_REQUIRED' },
    );
    assert.equal(
      (
        await f.postAdmin(path(id, 'reschedule'), {
          ...body,
          rental_end: '2092-11-07',
        })
      ).status,
      409,
    );
    assert.equal(
      (
        await f.postAdmin(path(id, 'reschedule'), {
          ...body,
          rental_start: '2000-11-05',
          rental_end: '2000-11-06',
        })
      ).status,
      409,
    );
    await f.db.pool.query(
      "INSERT INTO lumora.maintenance_blocks(id,product_id,unit_id,start_date,end_date,status,reason,created_by) VALUES($1,$2,$3,'2092-11-05','2092-11-06','ACTIVE','Synthetic',$4)",
      [randomUUID(), product, before.units[0].unit_id, f.user],
    );
    const r = await f.postAdmin(path(id, 'reschedule'), body);
    assert.equal(r.status, 409);
    assert.equal(r.body.error.code, 'INVENTORY_NOT_AVAILABLE');
    assert.deepEqual(await state(f, id), before);
  } finally {
    await f.close();
  }
});

test('cancelling a paid booking releases future units, records policy/reason, preserves receipts and never creates a refund', async () => {
  const f = await createAdminReservationFixture();
  try {
    assert.equal(
      (
        await f.post(
          `/reservations/${f.bookingId}/manual-payments`,
          f.receipt(),
        )
      ).status,
      201,
    );
    const original = await state(f);
    assert.equal(
      (
        await f.postAdmin(path(f.bookingId, 'reschedule'), {
          ...f.command(original.version),
          rental_start: '2092-11-05',
          rental_end: '2092-11-06',
        })
      ).status,
      200,
    );
    const before = await state(f);
    assert.equal(before.status, 'CONFIRMED');
    assert.equal(before.net_paid, original.net_paid);
    assert.deepEqual(before.pricing_snapshot, original.pricing_snapshot);
    assert.ok(
      before.units.every(
        (u: { allocation_state: string }) => u.allocation_state === 'RESERVED',
      ),
    );
    const body = f.command(before.version),
      key = randomUUID(),
      p = path(f.bookingId, 'cancel');
    assert.equal((await f.postAdmin(p, body, 'ADMIN', key)).status, 200);
    assert.equal((await f.postAdmin(p, body, 'ADMIN', key)).status, 200);
    const after = await state(f);
    assert.equal(after.status, 'CANCELLED');
    assert.equal(after.net_paid, '10000');
    assert.equal(after.verified_refunds, '0');
    assert.equal(after.outstanding, before.outstanding);
    assert.ok(
      after.units.every(
        (u: { allocation_state: string }) => u.allocation_state === 'RELEASED',
      ),
    );
    assert.equal(
      (
        await f.db.pool.query(
          'SELECT count(*)::int n FROM lumora.payment_refunds',
        )
      ).rows[0].n,
      0,
    );
    const event = (
      await f.db.pool.query(
        "SELECT actor_id,reason,policy_reference FROM lumora.reservation_events WHERE action='CANCELLED'",
      )
    ).rows[0];
    assert.deepEqual(event, {
      actor_id: f.adminId,
      reason: body.reason,
      policy_reference: body.policy_reference,
    });
    assert.equal((await f.postAdmin(p, f.command(after.version))).status, 409);
  } finally {
    await f.close();
  }
});

test('cancellation during an unpaid gateway attempt leaves late genuine funds in review and never resurrects units', async () => {
  const f = await createAdminReservationFixture();
  try {
    const checkout = await createCheckoutService(
      f.db.pool,
      f.allocator,
      f.snap,
    );
    const booked = await checkout.checkout(f.manual().booking, randomUUID()),
      receipt = booked.receipt;
    assert.equal(receipt.payment.integration_status, 'READY');
    if (receipt.payment.integration_status !== 'READY')
      throw new Error('Expected fixture');
    const id = receipt.reservation_id,
      command = f.command();
    for (const action of ['reschedule', 'approve-without-payment'] as const) {
      const b =
        action === 'reschedule'
          ? { ...command, rental_start: '2092-11-05', rental_end: '2092-11-06' }
          : { ...command, approved: true };
      assert.equal(
        (await f.postAdmin(path(id, action), b, 'OWNER')).body.error.code,
        'PAYMENT_REVIEW_REQUIRED',
      );
    }
    assert.equal((await f.postAdmin(path(id, 'cancel'), command)).status, 200);
    await createNotificationService(
      f.db.pool,
      fakeMidtrans,
      f.adapter,
      f.allocator,
    ).applyStatus(receipt.payment.order_id, {
      order_id: receipt.payment.order_id,
      merchant_id: fakeMidtrans.merchantId,
      transaction_id: randomUUID(),
      gross_amount: '10000.00',
      status_code: '200',
      transaction_status: 'settlement',
      payment_type: 'bank_transfer',
      settlement_time: '2026-11-08 09:00:00',
    });
    const after = await state(f, id);
    assert.equal(after.status, 'CANCELLED');
    assert.equal(after.net_paid, '0');
    assert.equal(after.unresolved_received_funds, '10000');
    assert.ok(
      after.units.every(
        (u: { allocation_state: string }) => u.allocation_state === 'RELEASED',
      ),
    );
  } finally {
    await f.close();
  }
});

test('actual handoff and terminal history cannot be erased by any reservation command, including Owner override', async () => {
  const f = await createAdminReservationFixture();
  try {
    await f.allocator.withProduct(product, async ({ client }) => {
      await client.query(
        "UPDATE lumora.reservations SET status='READY' WHERE id=$1",
        [f.bookingId],
      );
      await client.query(
        "UPDATE lumora.reservation_units SET allocation_state='HANDED_OVER',handed_over_at=clock_timestamp() WHERE reservation_id=$1",
        [f.bookingId],
      );
    });
    const before = await state(f);
    for (const action of [
      'reschedule',
      'cancel',
      'approve-without-payment',
    ] as const) {
      const body =
        action === 'reschedule'
          ? {
              ...f.command(),
              rental_start: '2092-11-05',
              rental_end: '2092-11-06',
            }
          : action === 'cancel'
            ? f.command()
            : { ...f.command(), approved: true };
      assert.equal(
        (await f.postAdmin(path(f.bookingId, action), body, 'OWNER')).status,
        409,
      );
      assert.deepEqual(await state(f), before);
    }
  } finally {
    await f.close();
  }
});

test('expired holds cannot be extended by unpaid approval or date edits, while explicit cancellation can release them', async () => {
  const f = await createAdminReservationFixture();
  try {
    assert.equal(
      (await f.postAdmin(path(f.bookingId, 'cancel'), f.command())).status,
      200,
    );
    const id = randomUUID();
    await f.allocator.withProduct(product, async ({ client }) => {
      await client.query(
        `WITH instant AS(SELECT clock_timestamp()-interval '31 minutes' t)
         INSERT INTO lumora.reservations(id,code,product_id,customer_id,customer_name_snapshot,customer_whatsapp_snapshot,customer_email_snapshot,
          rental_start,rental_end,quantity,status,created_at,updated_at,hold_expires_at,event_date,fulfillment,delivery_address,preferred_time,notes,configuration_version,pricing_snapshot,policy_snapshot)
         SELECT $1::uuid,$1::text,product_id,customer_id,customer_name_snapshot,customer_whatsapp_snapshot,customer_email_snapshot,
          rental_start,rental_end,quantity,'AWAITING_PAYMENT',t,t,t+interval '30 minutes',event_date,fulfillment,delivery_address,preferred_time,notes,configuration_version,pricing_snapshot,policy_snapshot
         FROM lumora.reservations CROSS JOIN instant WHERE id=$2`,
        [id, f.bookingId],
      );
      const units = (
        await client.query(
          'SELECT unit_id FROM lumora.reservation_units WHERE reservation_id=$1 ORDER BY unit_id',
          [f.bookingId],
        )
      ).rows;
      for (const u of units)
        await client.query(
          "INSERT INTO lumora.reservation_units(id,product_id,reservation_id,unit_id,allocation_state) VALUES($1,$2,$3,$4,'HELD')",
          [randomUUID(), product, id, u.unit_id],
        );
    });
    const before = await state(f, id);
    assert.equal(
      (
        await f.postAdmin(
          path(id, 'approve-without-payment'),
          { ...f.command(), approved: true },
          'OWNER',
        )
      ).body.error.code,
      'PAYMENT_EXPIRED',
    );
    assert.equal(
      (
        await f.postAdmin(path(id, 'reschedule'), {
          ...f.command(),
          rental_start: '2092-11-05',
          rental_end: '2092-11-06',
        })
      ).body.error.code,
      'PAYMENT_EXPIRED',
    );
    assert.deepEqual(await state(f, id), before);
    assert.equal(
      (await f.postAdmin(path(id, 'cancel'), f.command())).status,
      200,
    );
    assert.equal((await state(f, id)).status, 'CANCELLED');
  } finally {
    await f.close();
  }
});

test('synthetic policies never enable production allocation/date changes; invalid terminal states reject', async () => {
  const f = await createAdminReservationFixture();
  const previous = process.env.NODE_ENV;
  try {
    const before = await state(f);
    process.env.NODE_ENV = 'production';
    assert.equal((await f.postAdmin('/reservations', f.manual())).status, 503);
    assert.equal(
      (
        await f.postAdmin(path(f.bookingId, 'reschedule'), {
          ...f.command(),
          rental_start: '2092-11-05',
          rental_end: '2092-11-06',
        })
      ).status,
      503,
    );
    assert.equal(
      (
        await f.postAdmin(
          path(f.bookingId, 'approve-without-payment'),
          { ...f.command(), approved: true },
          'OWNER',
        )
      ).status,
      503,
    );
    if (previous === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous;
    assert.deepEqual(await state(f), before);
    // Seed a cleared terminal history rather than permitting an operational API
    // to manufacture or erase handoff/return events (owned by #52/#54).
    await f.allocator.withProduct(product, async ({ client }) => {
      await client.query(
        "UPDATE lumora.reservations SET status='EXPIRED' WHERE id=$1",
        [f.bookingId],
      );
      await client.query(
        "UPDATE lumora.reservation_units SET allocation_state='RELEASED' WHERE reservation_id=$1",
        [f.bookingId],
      );
    });
    for (const action of [
      'cancel',
      'reschedule',
      'approve-without-payment',
    ] as const) {
      const body =
        action === 'reschedule'
          ? {
              ...f.command(),
              rental_start: '2092-11-05',
              rental_end: '2092-11-06',
            }
          : action === 'cancel'
            ? f.command()
            : { ...f.command(), approved: true };
      assert.equal(
        (await f.postAdmin(path(f.bookingId, action), body, 'OWNER')).status,
        409,
      );
    }
  } finally {
    if (previous === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous;
    await f.close();
  }
});

test('manual and public contenders for the last unit serialize on the same Product with exactly one winner', async () => {
  const f = await createAdminReservationFixture();
  try {
    await f.db.pool.query(
      'UPDATE lumora.inventory_units SET is_active=false WHERE id=(SELECT id FROM lumora.inventory_units ORDER BY id LIMIT 1)',
    );
    const checkout = await createCheckoutService(f.db.pool, f.allocator),
      body = f.manual(1);
    const results = await Promise.allSettled([
      f.service.create(f.admin, body, randomUUID()),
      checkout.checkout(body.booking, randomUUID()),
    ]);
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
    const denied = results.find((r) => r.status === 'rejected');
    assert.ok(denied?.status === 'rejected');
    assert.equal(denied.reason.code, 'INVENTORY_NOT_AVAILABLE');
    assert.equal(
      (
        await f.db.pool.query(
          "SELECT count(*)::int n FROM lumora.reservations WHERE rental_start='2091-11-05'",
        )
      ).rows[0].n,
      1,
    );
  } finally {
    await f.close();
  }
});

test('reschedule and maintenance race cannot commit overlapping or partial quantity-two assignments', async () => {
  const f = await createAdminReservationFixture();
  try {
    const id = await create(f),
      before = await state(f, id),
      inventory = await createInventoryService(f.db.pool, f.allocator);
    const results = await Promise.allSettled([
      f.service.command(
        f.admin,
        id,
        'reschedule',
        {
          ...f.command(),
          rental_start: '2092-11-05',
          rental_end: '2092-11-06',
        },
        randomUUID(),
      ),
      inventory.command(
        f.owner,
        before.units[0].unit_id,
        'maintenance_create',
        {
          version: 1,
          start_date: '2092-11-05',
          end_date: '2092-11-06',
          reason: 'Synthetic safety block',
        },
        randomUUID(),
      ),
    ]);
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
    const after = await state(f, id);
    assert.equal(after.units.length, 2);
    if (results[0].status === 'rejected') assert.deepEqual(after, before);
    else assert.equal(after.rental_start, '2092-11-05');
  } finally {
    await f.close();
  }
});

test('session revocation while waiting for Product prevents writes, including command replay', async () => {
  const f = await createAdminReservationFixture();
  let unlock: () => void = () => {};
  try {
    let acquired: () => void = () => {};
    const ready = new Promise<void>((r) => {
        acquired = r;
      }),
      release = new Promise<void>((r) => {
        unlock = r;
      });
    const blocker = f.allocator.withProduct(product, async () => {
      acquired();
      await release;
    });
    await ready;
    const request = f.service.create(f.admin, f.manual(), randomUUID());
    // Observe the actual DB lock wait, rather than assuming a delay acquired it.
    let waiting = false;
    for (let n = 0; n < 50; n++) {
      waiting = !!(
        await f.db.pool.query(
          "SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid() AND wait_event_type='Lock'",
        )
      ).rowCount;
      if (waiting) break;
      await delay(10);
    }
    assert.ok(waiting);
    await f.db.pool.query(
      'UPDATE lumora.admin_sessions SET revoked_at=clock_timestamp() WHERE user_id=$1',
      [f.adminId],
    );
    unlock();
    await blocker;
    await assert.rejects(request, { code: 'AUTHENTICATION_REQUIRED' });
    assert.equal(
      (
        await f.db.pool.query(
          'SELECT count(*)::int n FROM lumora.reservation_command_keys',
        )
      ).rows[0].n,
      0,
    );
  } finally {
    unlock();
    await f.close();
  }
});

test('failed audit rolls back create/date/status/units/event/key atomically and same-key retry can succeed', async () => {
  const f = await createAdminReservationFixture();
  try {
    const before = await state(f),
      createBody = f.manual(),
      createKey = randomUUID();
    await f.db.pool
      .query(`CREATE FUNCTION lumora.reject_admin_reservation_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF NEW.action LIKE 'ADMIN_RESERVATION_%' THEN RAISE EXCEPTION 'Synthetic audit failure'; END IF; RETURN NEW; END $$;
      CREATE TRIGGER fail_admin_reservation_audit BEFORE INSERT ON lumora.activity_logs FOR EACH ROW EXECUTE FUNCTION lumora.reject_admin_reservation_audit()`);
    assert.equal(
      (await f.postAdmin('/reservations', createBody, 'ADMIN', createKey))
        .status,
      500,
    );
    for (const action of [
      'reschedule',
      'approve-without-payment',
      'cancel',
    ] as const) {
      const body =
        action === 'reschedule'
          ? {
              ...f.command(),
              rental_start: '2092-11-05',
              rental_end: '2092-11-06',
            }
          : action === 'cancel'
            ? f.command()
            : { ...f.command(), approved: true };
      assert.equal(
        (await f.postAdmin(path(f.bookingId, action), body, 'OWNER')).status,
        500,
      );
      assert.deepEqual(await state(f), before);
    }
    assert.equal(
      (
        await f.db.pool.query(
          'SELECT count(*)::int n FROM lumora.reservation_command_keys',
        )
      ).rows[0].n,
      0,
    );
    await f.db.pool.query(
      'DROP TRIGGER fail_admin_reservation_audit ON lumora.activity_logs; DROP FUNCTION lumora.reject_admin_reservation_audit()',
    );
    assert.equal(
      (await f.postAdmin('/reservations', createBody, 'ADMIN', createKey))
        .status,
      201,
    );
  } finally {
    await f.close();
  }
});
