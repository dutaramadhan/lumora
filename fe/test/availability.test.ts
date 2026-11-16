import assert from 'node:assert/strict';
import test from 'node:test';
import { usagePeriod, UsageError } from '../src/lib/availability-period.js';
import {
  createAvailabilityClient,
  decodeAvailability,
} from '../src/lib/api/availability.js';
import { ApiError } from '../src/lib/api/client.js';

test('usage days normalize inclusively without converting local dates into handoff instants', () => {
  assert.deepEqual(
    usagePeriod({
      mode: 'single',
      start: '2026-11-05',
      last: '',
      quantity: '1',
    }),
    { start: '2026-11-05', end: '2026-11-06', quantity: 1, days: 1 },
  );
  assert.deepEqual(
    usagePeriod({
      mode: 'range',
      start: '2026-11-05',
      last: '2026-11-08',
      quantity: '2',
    }),
    { start: '2026-11-05', end: '2026-11-09', quantity: 2, days: 4 },
  );
  assert.equal(
    usagePeriod({
      mode: 'range',
      start: '2028-02-28',
      last: '2028-02-29',
      quantity: '1',
    }).end,
    '2028-03-01',
  );
  assert.equal(
    usagePeriod({
      mode: 'single',
      start: '2026-12-31',
      last: '2020-01-01',
      quantity: '1',
    }).end,
    '2027-01-01',
  );
});
test('invalid usage dates, reversed range, calendar overflow and quantities report the responsible field', () => {
  const initial = {
    mode: 'range' as const,
    start: '2026-11-05',
    last: '2026-11-08',
    quantity: '1',
  };
  for (const [patch, field] of [
    [{ start: '' }, 'start'],
    [{ start: '2026-02-30' }, 'start'],
    [{ last: '2026-11-04' }, 'last'],
    [{ last: '9999-12-31' }, 'last'],
    [{ quantity: '0' }, 'quantity'],
    [{ quantity: '0' }, 'quantity'],
    [{ quantity: '01' }, 'quantity'],
  ] as const)
    assert.throws(
      () => usagePeriod({ ...initial, ...patch }),
      (error) => error instanceof UsageError && error.field === field,
    );
});
const request = {
  start: '2026-11-05',
  end: '2026-11-09',
  quantity: 2 as const,
};
const data = {
  start: request.start,
  end: request.end,
  requested_quantity: 2,
  available_quantity: 1,
  can_fulfill: false,
  is_provisional: true,
};
test('availability decoding rejects unsafe/inconsistent/stale responses and strips unknown private fields', () => {
  assert.deepEqual(
    decodeAvailability({ data: { ...data, customer: 'private' } }, request),
    data,
  );
  for (const patch of [
    { start: '2026-11-06' },
    { end: '2026-11-08' },
    { requested_quantity: 1 },
    { available_quantity: 1.5 },
    { available_quantity: '1' },
    { available_quantity: -1 },
    { available_quantity: 0.5 },
    { can_fulfill: true },
    { is_provisional: false },
  ])
    assert.throws(
      () => decodeAvailability({ data: { ...data, ...patch } }, request),
      TypeError,
    );
  for (const value of [null, [], {}, { data: null }])
    assert.throws(() => decodeAvailability(value, request), TypeError);
});
test('availability client sends only same-origin no-store advisory GET with cancellable request', async () => {
  const abort = new AbortController();
  let called = false;
  const fetcher: typeof fetch = async (path, options) => {
    called = true;
    assert.equal(
      path,
      '/api/availability?start=2026-11-05&end=2026-11-09&quantity=2',
    );
    assert.equal(options?.method, 'GET');
    assert.equal(options?.cache, 'no-store');
    assert.equal(options?.credentials, 'same-origin');
    assert.equal(options?.redirect, 'error');
    assert.equal(options?.signal, abort.signal);
    assert.equal(options?.body, undefined);
    return Response.json({ data });
  };
  assert.deepEqual(
    await createAvailabilityClient(fetcher).check(request, abort.signal),
    data,
  );
  assert.equal(called, true);
});
test('availability transport preserves HTTP status for recovery without exposing backend messages', async () => {
  for (const status of [400, 404, 409, 503]) {
    const client = createAvailabilityClient(async () =>
      Response.json(
        { error: { message: 'private server details' } },
        { status },
      ),
    );
    await assert.rejects(
      client.check(request),
      (error) =>
        error instanceof ApiError &&
        error.status === status &&
        !error.message.includes('private'),
    );
  }
});
