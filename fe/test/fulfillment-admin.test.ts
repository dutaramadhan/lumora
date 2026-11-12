import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createFulfillmentAdminClient,
  decodeFulfillmentDetail,
  decodeFulfillmentList,
  decodeDepositRead,
  definitiveFulfillmentFailure,
  fulfillmentMoney,
  wibInstant,
} from '../src/lib/api/fulfillment-admin';
import { createPrivateEvidenceClient } from '../src/lib/api/private-evidence';
import { AdminApiError } from '../src/lib/api/admin';
import { canVisitAdmin } from '../src/lib/admin-navigation';
import {
  detail,
  deposits,
  row,
  ids,
  csrf,
  stage,
  envelope,
} from './support/fulfillment.mjs';
test('fulfillment projections reject cross-scope records, incomplete assignments, invented readiness and stale pages', () => {
  const d = detail();
  assert.equal(
    decodeFulfillmentDetail({ data: d }, ids.booking).reservation.dp_due,
    '2000',
  );
  for (const change of [
    { reservation: { ...d.reservation, id: ids.other } },
    { units: [d.units[0]] },
    { units: [d.units[0], d.units[0]] },
    { physical_readiness: 'READY' },
    { payments: { ...d.payments, reservation_id: ids.other } },
    { history: { ...d.history, page: 2 } },
  ])
    assert.throws(() =>
      decodeFulfillmentDetail({ data: { ...d, ...change } }, ids.booking),
    );
  assert.throws(() =>
    decodeFulfillmentDetail(
      {
        data: {
          ...d,
          units: d.units.map((u) => ({ ...u, condition: 'AVAILABLE' })),
        },
      },
      ids.booking,
    ),
  );
  assert.equal(
    decodeFulfillmentList({
      data: {
        items: [row(d)],
        pagination: envelope([]),
        is_availability: false,
      },
    }).items.length,
    1,
  );
  for (const extra of [
    { is_availability: true },
    { items: [row(d), row(d)] },
    { pagination: { ...envelope([]), page: 2 } },
  ])
    assert.throws(() =>
      decodeFulfillmentList({
        data: {
          items: [row(d)],
          pagination: envelope([]),
          is_availability: false,
          ...extra,
        },
      }),
    );
  assert.equal(fulfillmentMoney('9007199254740993'), '9007199254740993');
  assert.throws(() => fulfillmentMoney(Number.MAX_SAFE_INTEGER + 2));
  assert.throws(() => fulfillmentMoney('01'));
  const p = deposits();
  assert.equal(decodeDepositRead({ data: p }, ids.booking).ledger.held, '0');
  for (const ledger of [
    { ...p.ledger, held: '1' },
    { ...p.ledger, reservation_id: ids.other },
    { ...p.ledger, collected: '2000', held: '2000' },
  ])
    assert.throws(() =>
      decodeDepositRead({ data: { ...p, ledger } }, ids.booking),
    );
});
test('handover and deposit commands preserve exact body/key, scope and immutable receipts', async () => {
  const d = detail();
  const body = {
    version: 2,
    reason: 'Synthetic',
    units: d.units.map((u) => ({
      reservation_unit_id: u.id,
      recipient: 'Synthetic recipient',
      occurred_at: '2026-11-09T05:00:00.000Z',
      evidence_id: ids.terms,
    })),
  };
  const receipt = stage(d, 'handover', body),
    calls: { url: string; options: RequestInit }[] = [];
  const client = createFulfillmentAdminClient(async (url, options) => {
    calls.push({ url: String(url), options: options! });
    return Response.json({ data: receipt });
  });
  await client.command('handover', ids.booking, body, ids.actor, csrf);
  await client.command('handover', ids.booking, body, ids.actor, csrf);
  assert.equal(calls[0]!.options.body, calls[1]!.options.body);
  assert.equal(
    (calls[0]!.options.headers as Record<string, string>)['Idempotency-Key'],
    ids.actor,
  );
  assert.equal(
    (calls[0]!.options.headers as Record<string, string>)['X-CSRF-Token'],
    csrf,
  );
  assert.equal(calls[0]!.options.cache, 'no-store');
  for (const broken of [
    { ...receipt, reservation: { ...receipt.reservation, id: ids.other } },
    { ...receipt, movements: [receipt.movements[0]] },
    {
      ...receipt,
      movements: receipt.movements.map((m: Record<string, unknown>) => ({
        ...m,
        recipient: 'wrong',
      })),
    },
  ])
    await assert.rejects(
      createFulfillmentAdminClient(async () =>
        Response.json({ data: broken }),
      ).command('handover', ids.booking, body, ids.actor, csrf),
    );
  const p = deposits();
  const ledger = {
    ...p.ledger,
    id: ids.other,
    version: 1,
    collected: '2000',
    held: '2000',
    status: 'HELD',
  };
  await createFulfillmentAdminClient(async () =>
    Response.json({ data: { ledger, recorded_ids: [ids.event] } }),
  ).command('collect', ids.booking, { ledger_version: 0 }, ids.actor, csrf);
  await assert.rejects(
    createFulfillmentAdminClient(async () =>
      Response.json({
        data: { ledger: { ...ledger, version: 2 }, recorded_ids: [ids.event] },
      }),
    ).command('collect', ids.booking, { ledger_version: 0 }, ids.actor, csrf),
  );
});
test('WIB conversion is calendar-safe and navigation remains allowlisted', () => {
  assert.equal(wibInstant('2026-11-09T12:30'), '2026-11-09T05:30:00.000Z');
  for (const s of ['2026-02-30T12:00', '2026-11-09T25:00', '2026-11-09T12:00Z'])
    assert.throws(() => wibInstant(s));
  assert.equal(
    canVisitAdmin(`/admin/deliveries/${ids.booking}`, 'ADMIN'),
    true,
  );
  for (const p of [
    '/admin/deliveries/arbitrary',
    `/admin/deliveries/${ids.booking}/edit`,
    '/admin/deliveriesevil',
  ])
    assert.equal(canVisitAdmin(p, 'OWNER'), false);
});
test('only known rejections release a command; upload is private, bounded and explicitly staged', async () => {
  for (const e of [
    new Error('Network'),
    new TypeError('Malformed receipt'),
    new AdminApiError(500, 'INTERNAL_ERROR'),
    new AdminApiError(409, 'IDEMPOTENCY_KEY_REUSED'),
  ])
    assert.equal(definitiveFulfillmentFailure(e), false);
  assert.equal(
    definitiveFulfillmentFailure(new AdminApiError(409, 'DEPOSIT_REQUIRED')),
    true,
  );
  let count = 0;
  const client = createPrivateEvidenceClient(async () => {
    count++;
    return Response.json({
      data: {
        id: ids.terms,
        kind: 'EVIDENCE',
        archived: false,
        published: false,
      },
    });
  });
  await assert.rejects(
    client.upload(new File(['x'], 'x.svg', { type: 'image/svg+xml' }), csrf),
  );
  assert.equal(count, 0);
  assert.equal(
    await client.upload(
      new File(['png'], 'x.png', { type: 'image/png' }),
      csrf,
    ),
    ids.terms,
  );
  assert.equal(count, 1);
  await assert.rejects(
    createPrivateEvidenceClient(async () =>
      Response.json({
        data: {
          id: ids.terms,
          kind: 'PRODUCT',
          archived: false,
          published: true,
        },
      }),
    ).upload(new File(['png'], 'x.png', { type: 'image/png' }), csrf),
  );
});
