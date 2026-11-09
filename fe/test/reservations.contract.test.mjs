import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { createAdminReservationFixture } from '../../be/test/support/admin-reservation-fixture.ts';
import { createReservationAdminClient } from '../src/lib/api/reservation-admin.ts';

// Real Express HTTP + disposable PostgreSQL; no browser cookie, app database,
// live Midtrans request or production commercial approval is used.
function clientFor(f, role) {
  return createReservationAdminClient(async (url, options = {}) => {
    const path = String(url).slice('/api/admin'.length);
    const headers = new Headers(options.headers);
    const response =
      options.method === 'POST'
        ? await f.postAdmin(
            path,
            JSON.parse(String(options.body)),
            role,
            headers.get('Idempotency-Key'),
            { 'X-CSRF-Token': headers.get('X-CSRF-Token') ?? '' },
          )
        : await f.getAdmin(path, role);
    return Response.json(response.body, { status: response.status });
  });
}

test('UI client creates and replays an actual manual hold; Owner approval changes booking without inventing money', async () => {
  const f = await createAdminReservationFixture();
  try {
    const admin = clientFor(f, 'ADMIN'),
      owner = clientFor(f, 'OWNER'),
      body = f.manual(2),
      key = randomUUID();
    const a = await admin.command(
        'create',
        null,
        body,
        key,
        f.admin.csrf_token,
      ),
      b = await admin.command('create', null, body, key, f.admin.csrf_token);
    assert.deepEqual(a, b);
    const before = await admin.detail(a.id, null);
    assert.equal(before.reservation.quantity, 2);
    assert.equal(before.reservation.status, 'AWAITING_PAYMENT');
    assert.equal(before.payments.net_paid, '0');
    const approval = { ...f.command(), approved: true };
    await assert.rejects(
      admin.command(
        'approve-without-payment',
        a.id,
        approval,
        randomUUID(),
        f.admin.csrf_token,
      ),
      { status: 403 },
    );
    await owner.command(
      'approve-without-payment',
      a.id,
      approval,
      randomUUID(),
      f.owner.csrf_token,
    );
    const after = await admin.detail(a.id, null);
    assert.equal(after.reservation.status, 'CONFIRMED');
    assert.equal(after.payments.net_paid, '0');
    assert.equal(after.payments.outstanding, '20000');
    assert.deepEqual(
      after.allocations.map((u) => u.id),
      before.allocations.map((u) => u.id),
    );
    assert.ok(
      after.allocations.every((u) => u.allocation_state === 'RESERVED'),
    );
    // The immutable command result replays, then the UI must read current truth.
    assert.deepEqual(
      await admin.command('create', null, body, key, f.admin.csrf_token),
      a,
    );
    assert.equal(
      (await admin.detail(a.id, null)).reservation.status,
      'CONFIRMED',
    );
  } finally {
    await f.close();
  }
});

test('UI decoders accept actual list/calendar/detail and safe reschedule preserves agreement; stale commands reject', async () => {
  const f = await createAdminReservationFixture();
  try {
    const admin = clientFor(f, 'ADMIN'),
      created = await admin.command(
        'create',
        null,
        f.manual(2),
        randomUUID(),
        f.admin.csrf_token,
      );
    assert.ok(
      (
        await admin.list(new URLSearchParams({ booking_code: created.code }))
      ).items.some((r) => r.id === created.id),
    );
    const before = await admin.detail(created.id, null);
    const q = new URLSearchParams({ month: '2091-11' }),
      cal = await admin.calendar(q);
    assert.equal(
      cal.items.filter((e) => e.reservation_id === created.id).length,
      2,
    );
    const change = {
      ...f.command(),
      rental_start: '2092-11-05',
      rental_end: '2092-11-06',
    };
    await admin.command(
      'reschedule',
      created.id,
      change,
      randomUUID(),
      f.admin.csrf_token,
    );
    await assert.rejects(
      admin.command(
        'cancel',
        created.id,
        f.command(),
        randomUUID(),
        f.admin.csrf_token,
      ),
      { code: 'RESERVATION_VERSION_CONFLICT' },
    );
    const after = await admin.detail(created.id, null);
    assert.equal(after.reservation.rental_start, '2092-11-05');
    assert.equal(after.agreement.start, before.agreement.start);
    assert.equal(
      after.agreement.prices.rental_total,
      before.agreement.prices.rental_total,
    );
    assert.ok(after.timeline.items.some((e) => e.action === 'RESCHEDULED'));
    assert.equal(
      (await admin.calendar(q)).items.filter(
        (e) => e.reservation_id === created.id,
      ).length,
      0,
    );
  } finally {
    await f.close();
  }
});

test('UI cancellation contract keeps verified rental funds and unavailable deposit distinct from released stock', async () => {
  const f = await createAdminReservationFixture();
  try {
    const admin = clientFor(f, 'ADMIN');
    assert.equal(
      (
        await f.post(
          `/reservations/${f.bookingId}/manual-payments`,
          f.receipt(),
        )
      ).status,
      201,
    );
    const before = await admin.detail(f.bookingId, null);
    await admin.command(
      'cancel',
      f.bookingId,
      f.command(before.reservation.version),
      randomUUID(),
      f.admin.csrf_token,
    );
    const after = await admin.detail(f.bookingId, null);
    assert.equal(after.reservation.status, 'CANCELLED');
    assert.equal(after.payments.net_paid, '10000');
    assert.equal(after.payments.verified_refunds, '0');
    assert.equal(after.deposit.expected_amount, '802');
    assert.ok(
      after.allocations.every((u) => u.allocation_state === 'RELEASED'),
    );
  } finally {
    await f.close();
  }
});
