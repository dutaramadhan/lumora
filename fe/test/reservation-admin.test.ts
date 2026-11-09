import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ids,
  csrf,
  listRow,
  detail,
  calendar,
  receipt,
} from './support/reservations.mjs';
import {
  createReservationAdminClient,
  decodeReservationList,
  decodeReservationDetail,
  decodeUnitCalendar,
  definitiveReservationFailure,
} from '../src/lib/api/reservation-admin';
import { AdminApiError } from '../src/lib/api/admin';
import { canVisitAdmin } from '../src/lib/admin-navigation';

test('reservation projections retain exact money, original agreement and unavailable actual deposit independently of status', () => {
  const row = listRow();
  row.net_paid = '9007199254740993';
  const parsed = decodeReservationList({
    data: { items: [row], next_cursor: null },
  });
  assert.equal(parsed.items[0]?.net_paid, '9007199254740993');
  const d = detail();
  d.reservation.rental_start = '2092-11-05';
  d.reservation.rental_end = '2092-11-09';
  d.reservation.status = 'CONFIRMED';
  const result = decodeReservationDetail({ data: d }, ids.booking);
  assert.equal(result.agreement.start, '2091-11-05');
  assert.equal(result.reservation.rental_start, '2092-11-05');
  assert.equal(result.payments.net_paid, '0');
  assert.equal(result.deposit.expected_amount, '2000');
});
test('malformed or cross-scoped private records and false deposit/readiness projections fail closed', () => {
  for (const mutate of [
    (d: ReturnType<typeof detail>) => {
      d.reservation.id = ids.other;
    },
    (d: ReturnType<typeof detail>) => {
      d.payments.reservation_id = ids.other;
    },
    (d: ReturnType<typeof detail>) => {
      d.allocations[1]!.unit_id = ids.unit;
    },
    (d: ReturnType<typeof detail>) => {
      d.agreement.pricing_snapshot.rental_total = '1.5';
    },
    (d: ReturnType<typeof detail>) => {
      d.deposit.available = true;
    },
  ]) {
    const d = detail();
    mutate(d);
    assert.throws(() => decodeReservationDetail({ data: d }, ids.booking));
  }
  const c = calendar();
  c.is_availability = true;
  assert.throws(() => decodeUnitCalendar({ data: c }));
  const wrong = calendar();
  wrong.items[0]!.unit_id = ids.other;
  assert.throws(() => decodeUnitCalendar({ data: wrong }));
});
test('transport scopes GET and immutable command replay to same origin with CSRF and rejects mismatched command receipts', async () => {
  const seen: RequestInit[] = [],
    client = createReservationAdminClient(async (url, options) => {
      assert.equal(url, `/api/admin/reservations/${ids.booking}/cancel`);
      seen.push(options!);
      const r = listRow();
      r.status = 'CANCELLED';
      return Response.json({ data: receipt(r) });
    });
  const body = {
      version: 1,
      reason: 'Synthetic cancellation',
      policy_reference: 'Synthetic',
    },
    key = ids.event;
  assert.equal(
    (await client.command('cancel', ids.booking, body, key, csrf)).id,
    ids.booking,
  );
  await client.command('cancel', ids.booking, body, key, csrf);
  assert.equal(seen[0]?.body, seen[1]?.body);
  assert.deepEqual(seen[0]?.headers, seen[1]?.headers);
  assert.equal(seen[0]?.credentials, 'same-origin');
  assert.equal(
    (seen[0]?.headers as Record<string, string>)['Idempotency-Key'],
    key,
  );
  assert.equal(
    (seen[0]?.headers as Record<string, string>)['X-CSRF-Token'],
    csrf,
  );
  const bad = createReservationAdminClient(async () =>
    Response.json({ data: receipt() }),
  );
  await assert.rejects(bad.command('cancel', ids.booking, body, key, csrf));
});
test('calendar responses must match requested month and unit, and network/unknown results never become definite rollback', async () => {
  const client = createReservationAdminClient(async () =>
    Response.json({ data: calendar() }),
  );
  assert.equal(
    (await client.calendar(new URLSearchParams({ month: '2091-11' }))).items
      .length,
    2,
  );
  await assert.rejects(
    client.calendar(new URLSearchParams({ month: '2091-12' })),
  );
  await assert.rejects(
    client.calendar(
      new URLSearchParams({ month: '2091-11', unit_id: ids.unit }),
    ),
  );
  assert.equal(definitiveReservationFailure(new TypeError('network')), false);
  assert.equal(
    definitiveReservationFailure(new AdminApiError(500, 'INTERNAL_ERROR')),
    false,
  );
  assert.equal(
    definitiveReservationFailure(
      new AdminApiError(409, 'IDEMPOTENCY_KEY_REUSED'),
    ),
    false,
  );
  assert.equal(
    definitiveReservationFailure(
      new AdminApiError(409, 'RESERVATION_VERSION_CONFLICT'),
    ),
    true,
  );
});
test('detail navigation inherits reservation permissions only for exact UUID routes', () => {
  assert.equal(
    canVisitAdmin('/admin/reservations/' + ids.booking, 'ADMIN'),
    true,
  );
  for (const path of [
    '/admin/reservations/not-an-id',
    '/admin/reservations/' + ids.booking + '/settings',
    '/admin/reservations-new',
    '/admin/settings/' + ids.booking,
  ])
    assert.equal(canVisitAdmin(path, 'ADMIN'), false);
  assert.equal(canVisitAdmin('/admin/reports', 'ADMIN'), false);
});
