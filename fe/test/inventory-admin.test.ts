import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createInventoryAdminClient,
  decodeInventoryPage,
  decodeInventoryUnit,
  decodeUnitSummary,
  definitiveInventoryFailure,
} from '../src/lib/api/inventory-admin';
import { AdminApiError } from '../src/lib/api/admin';
import {
  ids,
  unit,
  maintenance,
  summary,
  envelope,
} from './support/inventory.mjs';
test('inventory projections reject wrong unit scope, invented availability and malformed pages', () => {
  assert.deepEqual(decodeInventoryUnit(unit), unit);
  assert.equal(
    decodeUnitSummary({ data: summary() }, ids.unit).next?.booking_code,
    'LM-SYNTHETIC',
  );
  assert.throws(() => decodeUnitSummary({ data: summary() }, ids.second));
  assert.throws(() =>
    decodeUnitSummary(
      {
        data: {
          ...summary(),
          schedule: { ...summary().schedule, is_availability: true },
        },
      },
      ids.unit,
    ),
  );
  assert.throws(() => decodeInventoryUnit({ ...unit, condition: 'AVAILABLE' }));
  assert.throws(() =>
    decodeInventoryPage(envelope([unit, unit]), decodeInventoryUnit, 1),
  );
  assert.throws(() =>
    decodeInventoryPage(envelope([unit], 2), decodeInventoryUnit, 1),
  );
});
test('commands send same CSRF/key/body and validate immutable maintenance receipt scope', async () => {
  const calls: { url: string; options: RequestInit }[] = [];
  const client = createInventoryAdminClient(async (url, options) => {
    calls.push({ url: String(url), options: options! });
    return Response.json({
      data: {
        unit: { ...unit, version: 2 },
        maintenance: { ...maintenance, unit_id: ids.unit },
      },
    });
  });
  const body = {
      version: 1,
      start_date: maintenance.start_date,
      end_date: maintenance.end_date,
      reason: maintenance.reason,
    },
    key = '99999999-9999-4999-8999-999999999999',
    csrf = 'a'.repeat(64);
  await client.command('maintenance', ids.unit, null, body, key, csrf);
  await client.command('maintenance', ids.unit, null, body, key, csrf);
  assert.equal(calls[0]!.options.body, calls[1]!.options.body);
  const headers = calls[0]!.options.headers as Record<string, string>;
  assert.equal(headers['Idempotency-Key'], key);
  assert.equal(headers['X-CSRF-Token'], csrf);
  assert.equal(calls[0]!.options.cache, 'no-store');
  const malformed = createInventoryAdminClient(async () =>
    Response.json({
      data: {
        unit: { ...unit, version: 2 },
        maintenance: { ...maintenance, unit_id: ids.second },
      },
    }),
  );
  await assert.rejects(
    malformed.command('maintenance', ids.unit, null, body, key, csrf),
  );
});
test('unknown outcomes cannot unlock an inventory mutation for a new key', () => {
  assert.equal(
    definitiveInventoryFailure(
      new AdminApiError(409, 'INVENTORY_VERSION_CONFLICT'),
    ),
    true,
  );
  assert.equal(
    definitiveInventoryFailure(
      new AdminApiError(409, 'IDEMPOTENCY_KEY_REUSED'),
    ),
    false,
  );
  assert.equal(
    definitiveInventoryFailure(new AdminApiError(500, 'INTERNAL_ERROR')),
    false,
  );
  assert.equal(definitiveInventoryFailure(new TypeError('Network')), false);
});
