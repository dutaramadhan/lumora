import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import type { Pool, PoolClient } from 'pg';
import { createAdminReservationFixture } from './support/admin-reservation-fixture.js';
import { createOperationalService } from '../src/modules/reservations/operational.service.js';
import { createOperationalRepository } from '../src/modules/reservations/operational.repository.js';
import { utc } from '../src/modules/reservations/operational.validation.js';
import { product, fakeMidtrans } from './support/snap-fixture.js';
import { createCheckoutService } from '../src/modules/reservations/checkout.service.js';
import { createNotificationService } from '../src/modules/payments/notification.service.js';
import { createBusinessConfigService } from '../src/modules/catalog/business-config.service.js';

type Fixture = Awaited<ReturnType<typeof createAdminReservationFixture>>;
const day = (date: string, n: number) =>
  new Date(Date.parse(date + 'T00:00:00Z') + n * 86400000)
    .toISOString()
    .slice(0, 10);
async function manual(
  f: Fixture,
  start = '2091-11-05',
  end = day(start, 1),
  quantity = 1,
) {
  const created = await f.service.create(
    f.admin,
    f.manual(quantity, start, end),
    randomUUID(),
  );
  return (created.receipt as { reservation: { id: string } }).reservation.id;
}

test('customer directory normalizes contact search and scopes paginated history to one profile', async () => {
  const f = await createAdminReservationFixture();
  try {
    for (let n = 0; n < 26; n++) {
      const start = day('2091-01-01', n);
      const body = f.manual(1, start, day(start, 1));
      body.booking.customer.whatsapp =
        n % 2 ? '081111111111' : '+62 (811) 1111-1111';
      const r = await f.postAdmin('/reservations', body);
      assert.equal(r.status, 201, JSON.stringify(r.body));
    }
    const read = async (path: string, role: 'ADMIN' | 'OWNER' = 'ADMIN') => {
      const r = await f.getAdmin(path, role);
      assert.equal(r.status, 200, JSON.stringify(r.body));
      assert.match(r.headers.get('cache-control') ?? '', /no-store/);
      return r.body.data;
    };
    const results = await Promise.all(
      ['081111111111', '6281111111111', '+62 (811) 1111-1111'].map((phone) =>
        read('/customers?' + new URLSearchParams({ whatsapp: phone })),
      ),
    );
    assert.deepEqual(results[0], results[1]);
    assert.deepEqual(results[1], results[2]);
    assert.equal(results[0].items.length, 1);
    const customer = results[0].items[0];
    assert.equal(customer.whatsapp, '+6281111111111');
    assert.deepEqual(Object.keys(customer).sort(), [
      'created_at',
      'email',
      'full_name',
      'id',
      'whatsapp',
    ]);
    assert.equal((await read('/customers?name=%25')).items.length, 0);
    const foreign = randomUUID();
    await f.db.pool.query(
      "INSERT INTO lumora.customers(id,full_name,whatsapp_normalized) VALUES($1,'Synthetic other profile','+628222222222')",
      [foreign],
    );
    const path = '/customers/' + customer.id + '/history';
    const first = await read(path, 'OWNER');
    assert.equal(first.items.length, 25);
    assert.ok(first.next_cursor);
    assert.deepEqual(Object.keys(first.items[0]).sort(), [
      'code',
      'created_at',
      'fulfillment',
      'id',
      'quantity',
      'rental_end',
      'rental_start',
      'status',
    ]);
    const query = '?after=' + first.next_cursor;
    const second = await read(path + query);
    assert.ok(second.items.length > 0);
    assert.equal(
      new Set([...first.items, ...second.items].map((r) => r.id)).size,
      first.items.length + second.items.length,
    );
    assert.equal(second.next_cursor, null);
    assert.equal(
      (await f.getAdmin('/customers/' + foreign + '/history' + query)).body
        .error.code,
      'INVALID_CURSOR',
    );
    assert.equal(
      (await read('/customers/' + foreign + '/history')).items.length,
      0,
    );
    assert.equal(
      (await f.getAdmin('/customers/' + randomUUID() + '/history')).status,
      404,
    );
    assert.equal((await f.getAdmin('/customers?whatsapp=invalid')).status, 400);
    assert.equal((await f.getAdmin('/customers?name=A&name=B')).status, 400);
    for (const target of ['/customers?whatsapp=081111111111', path]) {
      const denied = await f.getAdmin(target, 'NONE');
      assert.equal(denied.status, 401);
      assert.equal(denied.body.data, undefined);
      assert.doesNotMatch(
        JSON.stringify(denied.body),
        /6281111111111|081111111111|full_name/,
      );
    }
    assert.equal(
      (await f.postAdmin('/customers', { full_name: 'Synthetic' })).status,
      404,
    );
    await f.db.pool.query(
      `INSERT INTO lumora.customers(id,full_name,whatsapp_normalized)
       SELECT gen_random_uuid(),'Synthetic pagination', '+62830000'||n FROM generate_series(1,26) n`,
    );
    const directory = await read('/customers?name=pagination');
    assert.equal(directory.items.length, 25);
    assert.ok(directory.next_cursor);
    const rest = await read(
      '/customers?name=pagination&after=' + directory.next_cursor,
    );
    assert.equal(rest.items.length, 1);
    assert.equal(rest.next_cursor, null);
    assert.ok(
      directory.items.every(
        (row: { id: string }) => row.id !== rest.items[0].id,
      ),
    );
    assert.equal(
      (await f.getAdmin('/customers?after=' + directory.next_cursor)).body.error
        .code,
      'INVALID_CURSOR',
    );
  } finally {
    await f.close();
  }
});

test('reservation list filters exact scope, literal name/phone/period/unit and paginates without duplicates', async () => {
  const f = await createAdminReservationFixture();
  try {
    const ids = [];
    for (let n = 0; n < 27; n++)
      ids.push(await manual(f, day('2091-01-01', n)));
    const first = await f.getAdmin('/reservations');
    assert.equal(first.status, 200);
    assert.equal(first.body.data.items.length, 25);
    assert.ok(first.body.data.next_cursor);
    const second = await f.getAdmin(
      '/reservations?after=' + first.body.data.next_cursor,
    );
    const all = [...first.body.data.items, ...second.body.data.items];
    assert.equal(all.length, 28);
    assert.equal(new Set(all.map((r) => r.id)).size, 28);
    assert.equal(second.body.data.next_cursor, null);
    const row = first.body.data.items[0];
    const exact = await f.getAdmin('/reservations?booking_code=' + row.code);
    assert.equal(exact.body.data.items.length, 1);
    assert.equal(exact.body.data.items[0].deposit.available, false);
    assert.equal(exact.body.data.items[0].deposit.collected, null);
    assert.equal(exact.body.data.items[0].aggregate_payment_state, 'UNPAID');
    assert.ok(
      !JSON.stringify(exact.body).includes('customer_whatsapp_snapshot'),
    );
    const range = await f.getAdmin(
      '/reservations?start=2091-01-01&end=2091-01-02',
    );
    assert.equal(range.body.data.items.length, 1);
    assert.equal(range.body.data.items[0].id, ids[0]);
    assert.equal(
      (await f.getAdmin('/reservations?name=%25')).body.data.items.length,
      0,
    );
    assert.equal(
      (await f.getAdmin('/reservations?whatsapp=081111111111')).body.data.items
        .length,
      25,
    );
    assert.equal(
      (await f.getAdmin('/reservations?unit_id=' + row.units[0].id)).body.data
        .items.length,
      25,
    );
    assert.equal(
      (await f.getAdmin('/reservations?payment_state=PAID')).body.data.items
        .length,
      0,
    );
    assert.equal(
      (await f.getAdmin('/reservations?status=CANCELLED')).body.data.items
        .length,
      0,
    );
    assert.equal(
      (
        await f.getAdmin(
          '/reservations?name=changed&after=' + first.body.data.next_cursor,
        )
      ).status,
      400,
    );
  } finally {
    await f.close();
  }
});

test('detail retains booking-time contact/agreement, current allocations and independent actual ledger with unavailable deposits', async () => {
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
    await f.service.command(
      f.admin,
      f.bookingId,
      'reschedule',
      { ...f.command(2), rental_start: '2092-11-05', rental_end: '2092-11-06' },
      randomUUID(),
    );
    await f.db.pool.query(
      "UPDATE lumora.customers SET full_name='Changed profile',email='changed@example.test'",
    );
    const r = await f.getAdmin('/reservations/' + f.bookingId),
      d = r.body.data;
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('cache-control'), 'private, no-store');
    assert.equal(d.reservation.rental_start, '2092-11-05');
    assert.equal(d.agreement.pricing_snapshot.rental_start, '2090-11-05');
    assert.equal(d.customer.full_name, 'Synthetic Snap guest');
    assert.equal(d.customer.is_booking_snapshot, true);
    assert.equal(d.payments.net_paid, '10000');
    assert.equal(d.payments.outstanding, '10000');
    assert.equal(d.reservation.status, 'CONFIRMED');
    assert.equal(d.deposit.expected_amount, '802');
    assert.equal(d.deposit.state, null);
    assert.equal(d.deposit.collected, null);
    assert.equal(d.allocations.length, 2);
    assert.ok(
      d.allocations.every(
        (u: { allocation_state: string }) => u.allocation_state === 'RESERVED',
      ),
    );
    const kinds = new Set(
      d.timeline.items.map((e: { kind: string }) => e.kind),
    );
    for (const k of ['BOOKING_CREATED', 'COMMAND', 'PAYMENT_EVENT', 'ACTIVITY'])
      assert.ok(kinds.has(k));
    for (const secret of [
      'serverKey',
      'signature_key',
      'snap_token',
      'redirect_url',
      'password_hash',
      'token_hash',
      'provider_transaction_id',
    ])
      assert.ok(!JSON.stringify(d).includes(secret));
    assert.equal(
      (await f.getAdmin('/reservations/' + randomUUID())).status,
      404,
    );
  } finally {
    await f.close();
  }
});

test('timeline keysets handle equal timestamps and bind cursors to the booking', async () => {
  const f = await createAdminReservationFixture();
  try {
    const stamp = (await f.db.pool.query('SELECT clock_timestamp()::text t'))
      .rows[0].t;
    for (let n = 0; n < 55; n++)
      await f.db.pool.query(
        "INSERT INTO lumora.reservation_events(id,reservation_id,actor_id,action,reason,policy_reference,before_state,after_state,created_at) VALUES($1,$2,$3,'RESCHEDULED','Synthetic pagination history','Synthetic','{}','{}',$4)",
        [randomUUID(), f.bookingId, f.user, stamp],
      );
    const a = await f.getAdmin('/reservations/' + f.bookingId);
    assert.equal(a.body.data.timeline.items.length, 50);
    const cursor = a.body.data.timeline.next_cursor;
    const b = await f.getAdmin(
      `/reservations/${f.bookingId}?timeline_after=${cursor}`,
    );
    assert.equal(b.body.data.timeline.items.length, 7);
    assert.equal(b.body.data.timeline.next_cursor, null);
    const combined = [
      ...a.body.data.timeline.items,
      ...b.body.data.timeline.items,
    ];
    assert.equal(new Set(combined.map((e) => e.kind + ':' + e.id)).size, 57);
    const other = await manual(f);
    assert.equal(
      (await f.getAdmin(`/reservations/${other}?timeline_after=${cursor}`)).body
        .error.code,
      'INVALID_CURSOR',
    );
  } finally {
    await f.close();
  }
});

test('calendar shows month overlap, per-unit booking and maintenance without physical readiness or cancelled allocations', async () => {
  const f = await createAdminReservationFixture();
  try {
    const id = await manual(f, '2091-11-30', '2091-12-02', 2);
    const units = (
      await f.db.pool.query(
        'SELECT unit_id FROM lumora.reservation_units WHERE reservation_id=$1 ORDER BY unit_id',
        [id],
      )
    ).rows;
    await f.db.pool.query(
      "INSERT INTO lumora.maintenance_blocks(id,product_id,unit_id,start_date,end_date,status,reason,created_by) VALUES($1,$2,$3,'2091-12-02','2091-12-03','ACTIVE','Synthetic service block',$4)",
      [randomUUID(), product, units[0].unit_id, f.user],
    );
    const cancelled = await manual(f, '2091-12-04');
    await f.service.command(
      f.admin,
      cancelled,
      'cancel',
      f.command(),
      randomUUID(),
    );
    const r = await f.getAdmin('/calendar?month=2091-12');
    assert.equal(r.status, 200);
    assert.equal(r.body.data.units.length, 2);
    assert.equal(r.body.data.items.length, 3);
    assert.equal(r.body.data.is_availability, false);
    assert.equal(r.body.data.physical_readiness, 'NOT_ASSERTED');
    assert.equal(
      r.body.data.items.filter((e: { kind: string }) => e.kind === 'BOOKING')
        .length,
      2,
    );
    assert.equal(r.body.data.items[0].start_date, '2091-11-30');
    assert.ok(!JSON.stringify(r.body).includes('whatsapp'));
    const single = await f.getAdmin(
      '/calendar?month=2091-12&unit_id=' + units[0].unit_id,
    );
    assert.equal(single.body.data.units.length, 1);
    assert.equal(single.body.data.items.length, 2);
    assert.equal(
      (await f.getAdmin('/calendar?month=2091-12&unit_id=' + randomUUID()))
        .status,
      404,
    );
    assert.equal(
      (await f.getAdmin('/calendar?month=2091-11')).body.data.items.length,
      2,
    );
  } finally {
    await f.close();
  }
});

test('calendar remains bounded with imported duplicate maintenance history and filter-scoped cursor pagination', async () => {
  const f = await createAdminReservationFixture();
  try {
    const unit = (
      await f.db.pool.query(
        'SELECT id FROM lumora.inventory_units ORDER BY id LIMIT 1',
      )
    ).rows[0].id;
    // Imported overlapping maintenance blocks only over-block stock; they do not
    // seed conflicting live unit allocations or bypass a booking safety check.
    for (let n = 0; n < 101; n++)
      await f.db.pool.query(
        "INSERT INTO lumora.maintenance_blocks(id,product_id,unit_id,start_date,end_date,status,reason,created_by) VALUES($1,$2,$3,'2091-12-01','2091-12-02','ACTIVE','Synthetic imported history',$4)",
        [randomUUID(), product, unit, f.user],
      );
    const a = await f.getAdmin('/calendar?month=2091-12');
    assert.equal(a.body.data.items.length, 100);
    const b = await f.getAdmin(
      '/calendar?month=2091-12&after=' + a.body.data.next_cursor,
    );
    assert.equal(b.body.data.items.length, 1);
    assert.equal(
      new Set([...a.body.data.items, ...b.body.data.items].map((e) => e.id))
        .size,
      101,
    );
    assert.equal(
      (
        await f.getAdmin(
          '/calendar?month=2092-01&after=' + a.body.data.next_cursor,
        )
      ).status,
      400,
    );
  } finally {
    await f.close();
  }
});

test('dashboard uses physical handoff, current schedules, actual pending attempts and provisional shared eligibility', async () => {
  const f = await createAdminReservationFixture();
  try {
    const today = (
      await f.db.pool.query(
        "SELECT (clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date today",
      )
    ).rows[0].today as string;
    const units = (
      await f.db.pool.query(
        'SELECT unit_id FROM lumora.reservation_units WHERE reservation_id=$1 ORDER BY unit_id',
        [f.bookingId],
      )
    ).rows;
    await f.allocator.withProduct(product, async ({ client }) => {
      await client.query(
        "UPDATE lumora.reservations SET rental_start=$2,rental_end=$3,status='ON_RENT' WHERE id=$1",
        [f.bookingId, day(today, -1), today],
      );
      await client.query(
        "UPDATE lumora.reservation_units SET allocation_state='HANDED_OVER',handed_over_at=clock_timestamp() WHERE reservation_id=$1 AND unit_id=$2",
        [f.bookingId, units[0].unit_id],
      );
    });
    const first = (await f.getAdmin('/dashboard')).body.data;
    assert.equal(first.available_today.quantity, 1);
    assert.equal(first.on_rent_units, '1');
    assert.equal(first.today_tasks.returns.total_count, '1');
    assert.equal(first.today_tasks.returns.is_schedule, true);
    assert.equal(first.operational_events_available, false);
    const current = await manual(f, today);
    await f.service.command(
      f.owner,
      current,
      'approve-without-payment',
      { ...f.command(), approved: true },
      randomUUID(),
    );
    await manual(f, day(today, 8));
    const d = (await f.getAdmin('/dashboard')).body.data;
    assert.equal(d.business_date, today);
    assert.equal(d.timezone, 'Asia/Jakarta');
    assert.equal(d.available_today.quantity, 0);
    assert.equal(d.available_today.is_provisional, true);
    assert.equal(d.on_rent_units, '1');
    assert.equal(d.future_bookings, '1');
    assert.equal(d.awaiting_payment_bookings, '1');
    assert.equal(d.pending_payment_attempts, '0');
    assert.equal(d.today_tasks.handoffs.total_count, '1');
    assert.equal(d.today_tasks.deliveries.total_count, '0');
    assert.equal(d.monthly_cash.rental_receipts, '0');
    assert.equal(d.deposit_ledger_available, false);
    const calendar = (await f.getAdmin('/calendar?month=' + today.slice(0, 7)))
      .body.data;
    assert.equal(
      calendar.units.find((u: { id: string }) => u.id === units[0].unit_id)
        .unresolved_physical_history,
      true,
    );
  } finally {
    await f.close();
  }
});

test('monthly Jakarta cash uses actual movement instants, verified refunds and exact integer arithmetic independently of reservation status', async () => {
  const f = await createAdminReservationFixture();
  try {
    const boundary = (
      await f.db.pool
        .query(`SELECT (date_trunc('month',clock_timestamp() AT TIME ZONE 'Asia/Jakarta') AT TIME ZONE 'Asia/Jakarta')::text start,
     ((date_trunc('month',clock_timestamp() AT TIME ZONE 'Asia/Jakarta') AT TIME ZONE 'Asia/Jakarta')-interval '1 microsecond')::text before`)
    ).rows[0];
    const a = await f.post(`/reservations/${f.bookingId}/manual-payments`, {
      ...f.receipt(),
      received_at: utc(boundary.before),
    });
    assert.equal(a.status, 201);
    const b = await f.post(`/reservations/${f.bookingId}/manual-payments`, {
      ...f.receipt('9007199254740993'),
      kind: 'FINAL',
      received_at: utc(boundary.start),
    });
    assert.equal(b.status, 201);
    const requested = await f.post(
      `/payments/${a.body.data.payment.id}/refunds`,
      f.request('MANUAL', '1000'),
    );
    assert.equal(requested.status, 201);
    assert.equal(
      (await f.getAdmin('/dashboard')).body.data.monthly_cash.rental_refunds,
      '0',
    );
    assert.equal(
      (
        await f.post(
          `/payments/${a.body.data.payment.id}/refunds/${requested.body.data.refund.id}/verify`,
          { ...f.proof(), refunded_at: utc(boundary.start) },
        )
      ).status,
      200,
    );
    await f.service.command(
      f.admin,
      f.bookingId,
      'cancel',
      f.command(2),
      randomUUID(),
    );
    const cash = (await f.getAdmin('/dashboard')).body.data.monthly_cash;
    assert.equal(cash.rental_receipts, '9007199254740993');
    assert.equal(cash.rental_refunds, '1000');
    assert.equal(cash.net_rental_cash, '9007199254739993');
    assert.equal(cash.excludes_deposits, true);
    assert.equal(cash.review_received, '0');
  } finally {
    await f.close();
  }
});

test('dashboard separates a real pending attempt from hold-only bookings and received review funds from rental cash', async () => {
  const f = await createAdminReservationFixture();
  try {
    const checkout = await createCheckoutService(
      f.db.pool,
      f.allocator,
      f.snap,
    );
    const booked = await checkout.checkout(f.manual().booking, randomUUID()),
      p = booked.receipt.payment;
    assert.equal(p.integration_status, 'READY');
    if (p.integration_status !== 'READY') throw new Error('Expected fixture');
    const before = (await f.getAdmin('/dashboard')).body.data;
    assert.equal(before.awaiting_payment_bookings, '2');
    assert.equal(before.pending_payment_attempts, '1');
    await f.service.command(
      f.admin,
      booked.receipt.reservation_id,
      'cancel',
      f.command(),
      randomUUID(),
    );
    await createNotificationService(
      f.db.pool,
      fakeMidtrans,
      f.adapter,
      f.allocator,
    ).applyStatus(p.order_id, {
      order_id: p.order_id,
      merchant_id: fakeMidtrans.merchantId,
      transaction_id: randomUUID(),
      gross_amount: '10000.00',
      status_code: '200',
      transaction_status: 'settlement',
      payment_type: 'bank_transfer',
      settlement_time: (
        await f.db.pool.query(
          "SELECT to_char(clock_timestamp() AT TIME ZONE 'Asia/Jakarta','YYYY-MM-DD HH24:MI:SS') t",
        )
      ).rows[0].t,
    });
    const after = (await f.getAdmin('/dashboard')).body.data;
    assert.equal(after.pending_payment_attempts, '0');
    assert.equal(after.monthly_cash.rental_receipts, '0');
    assert.equal(after.monthly_cash.review_received, '10000');
    const d = (
      await f.getAdmin('/reservations/' + booked.receipt.reservation_id)
    ).body.data;
    assert.equal(d.reservation.status, 'CANCELLED');
    assert.equal(d.payments.net_paid, '0');
    assert.equal(d.payments.unresolved_received_funds, '10000');
  } finally {
    await f.close();
  }
});

test('today delivery tasks come from the agreed Jakarta preferred time and stop being scheduled after actual handoff', async () => {
  const f = await createAdminReservationFixture();
  try {
    const today = (
      await f.db.pool.query(
        "SELECT (clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date today",
      )
    ).rows[0].today;
    const settings = await createBusinessConfigService(f.db.pool),
      current = await settings.get(f.owner);
    const draft = await settings.update(f.owner, {
      version: current.version,
      configuration: {
        purpose: 'PRODUCTION',
        min_days: 1,
        max_days: 4,
        dp_percent: 50,
        deposit_per_unit: '401',
        pickup_enabled: true,
        rates: [1, 2, 3, 4].map((days) => ({ days, amount: '10000' })),
        regions: [
          { code: 'synthetic', label: 'Synthetic region', fee: '1000' },
        ],
        terms: {
          rental: 'Synthetic',
          deposit: 'Synthetic',
          cancellation: 'Synthetic',
          privacy: 'Synthetic',
        },
      },
    });
    const approved = await settings.approve(f.owner, {
      version: draft.version,
      revision_id: draft.draft!.id,
      approved: true,
    });
    const input = f.manual(1, today, day(today, 1));
    const created = await f.service.create(
      f.admin,
      {
        ...input,
        booking: {
          ...input.booking,
          accepted_terms_version: approved.published_revision,
          fulfillment: {
            type: 'DELIVERY',
            region: 'synthetic',
            address: 'Synthetic delivery location',
            preferred_time: today + 'T10:00:00+07:00',
          },
        },
      },
      randomUUID(),
    );
    const id = (created.receipt as { reservation: { id: string } }).reservation
      .id;
    await f.service.command(
      f.owner,
      id,
      'approve-without-payment',
      { ...f.command(), approved: true },
      randomUUID(),
    );
    const a = (await f.getAdmin('/dashboard')).body.data;
    assert.equal(a.today_tasks.deliveries.total_count, '1');
    assert.equal(a.today_tasks.deliveries.items[0].reservation_id, id);
    assert.ok(!JSON.stringify(a).includes('Synthetic delivery location'));
    assert.equal(
      (await f.getAdmin('/reservations/' + id)).body.data.fulfillment
        .preferred_time,
      today + 'T03:00:00Z',
    );
    await f.allocator.withProduct(product, async ({ client }) => {
      await client.query(
        "UPDATE lumora.reservations SET status='ON_RENT' WHERE id=$1",
        [id],
      );
      await client.query(
        "UPDATE lumora.reservation_units SET allocation_state='HANDED_OVER',handed_over_at=clock_timestamp() WHERE reservation_id=$1",
        [id],
      );
    });
    const b = (await f.getAdmin('/dashboard')).body.data;
    assert.equal(b.today_tasks.deliveries.total_count, '0');
    assert.equal(b.on_rent_units, '1');
    assert.equal(b.operational_events_available, false);
  } finally {
    await f.close();
  }
});

test('normal/prod dashboard cannot infer available stock without approved scheduling, while other facts remain readable', async () => {
  const f = await createAdminReservationFixture(),
    previous = process.env.NODE_ENV;
  try {
    const gated = await createOperationalService(f.db.pool);
    const a = await gated.dashboard(f.admin, {});
    assert.equal(a.available_today.quantity, null);
    assert.equal(a.available_today.reason, 'BUSINESS_CONFIGURATION_REQUIRED');
    assert.equal(a.future_bookings, '1');
    process.env.NODE_ENV = 'production';
    const b = await f.reads.dashboard(f.owner, {});
    assert.equal(b.available_today.available, false);
    assert.equal(b.available_today.quantity, null);
  } finally {
    if (previous === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous;
    await f.close();
  }
});

test('all read routes deny anonymous/booking scope, malformed/unknown filters, invalid cursors and freshly revoked contexts', async () => {
  const f = await createAdminReservationFixture();
  try {
    for (const url of [
      '/reservations',
      '/reservations/' + f.bookingId,
      '/calendar?month=2091-12',
      '/dashboard',
    ]) {
      assert.equal((await f.getAdmin(url, 'NONE')).status, 401);
      assert.equal(
        (
          await f.getAdmin(url, 'NONE', {
            Cookie: 'lumora_booking=' + '0'.repeat(64),
          })
        ).status,
        401,
      );
      assert.equal((await f.getAdmin(url, 'OWNER')).status, 200);
    }
    for (const url of [
      '/reservations?status=UNKNOWN',
      '/reservations?status=READY&status=CANCELLED',
      '/reservations?name[x]=bad',
      '/reservations?start=2091-01-01',
      '/reservations?start=2091-02-30&end=2091-03-01',
      '/reservations?after=bad',
      '/reservations?payment_state=PENDING',
      '/calendar?month=2091-13',
      '/calendar?month=2091-12&unknown=1',
      '/calendar?month=2091-12&after=bad',
      '/dashboard?date=2091-01-01',
      '/reservations/' + f.bookingId + '?extra=1',
    ])
      assert.equal((await f.getAdmin(url)).status, 400, url);
    await f.db.pool.query(
      'UPDATE lumora.admin_sessions SET revoked_at=clock_timestamp() WHERE user_id=$1',
      [f.adminId],
    );
    await assert.rejects(f.reads.list(f.admin, {}), {
      code: 'AUTHENTICATION_REQUIRED',
    });
    assert.equal((await f.getAdmin('/dashboard')).status, 401);
  } finally {
    await f.close();
  }
});

test('one repeatable snapshot keeps status, units and money consistent when payment commits during a detail read', async () => {
  const f = await createAdminReservationFixture();
  try {
    let fired = false;
    const intercepted = {
      connect: async () => {
        const c = await f.db.pool.connect();
        return {
          query: async (sql: string, params?: unknown[]) => {
            if (sql.startsWith('SELECT u.id,u.unit_id') && !fired) {
              fired = true;
              assert.equal(
                (
                  await f.post(
                    `/reservations/${f.bookingId}/manual-payments`,
                    f.receipt(),
                  )
                ).status,
                201,
              );
            }
            return c.query(sql, params);
          },
          release: () => c.release(),
        } as unknown as PoolClient;
      },
    } as unknown as Pool;
    const read = await createOperationalRepository(intercepted).detail(
      f.admin,
      f.bookingId,
      null,
    );
    assert.ok(fired);
    assert.equal(read.reservation.status, 'AWAITING_PAYMENT');
    assert.equal(read.payments.net_paid, '0');
    assert.ok(read.allocations.every((u) => u.allocation_state === 'HELD'));
    const current = (await f.getAdmin('/reservations/' + f.bookingId)).body
      .data;
    assert.equal(current.reservation.status, 'CONFIRMED');
    assert.equal(current.payments.net_paid, '10000');
    assert.ok(
      current.allocations.every(
        (u: { allocation_state: string }) => u.allocation_state === 'RESERVED',
      ),
    );
  } finally {
    await f.close();
  }
});
