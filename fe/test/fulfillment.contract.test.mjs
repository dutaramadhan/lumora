import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { createAdminReservationFixture } from '../../be/test/support/admin-reservation-fixture.ts';
import { createBusinessConfigService } from '../../be/src/modules/catalog/business-config.service.ts';
import { createFulfillmentAdminClient } from '../src/lib/api/fulfillment-admin.ts';
function clientFor(f, role = 'ADMIN') {
  return createFulfillmentAdminClient(async (url, options = {}) => {
    const path = String(url).slice('/api/admin'.length),
      h = new Headers(options.headers);
    const r =
      options.method === 'POST'
        ? await f.postAdmin(
            path,
            JSON.parse(options.body),
            role,
            h.get('Idempotency-Key'),
            { 'X-CSRF-Token': h.get('X-CSRF-Token') ?? '' },
          )
        : await f.getAdmin(path, role);
    return Response.json(r.body, { status: r.status });
  });
}
async function fixture(method, window = true) {
  const f = await createAdminReservationFixture(
    window
      ? {
          purpose: 'SYNTHETIC',
          before_start_days: 0,
          after_start_days: 0,
          reference: 'Synthetic FE contract only',
        }
      : undefined,
  );
  try {
    const settings = await createBusinessConfigService(f.db.pool),
      state = await settings.get(f.owner),
      { id: prior, ...configuration } = state.published;
    assert.ok(prior);
    const draft = await settings.update(f.owner, {
      version: state.version,
      configuration: {
        ...configuration,
        regions: [{ code: 'synthetic', label: 'Synthetic only', fee: '400' }],
      },
    });
    const approval = await settings.approve(f.owner, {
      version: draft.version,
      revision_id: draft.draft.id,
      approved: true,
    });
    const dates = (
        await f.db.pool.query(
          "SELECT (clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date today,((clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date+1) tomorrow",
        )
      ).rows[0],
      body = f.manual(2, dates.today, dates.tomorrow);
    body.booking.accepted_terms_version = approval.published_revision;
    body.booking.fulfillment =
      method === 'PICKUP'
        ? { type: 'PICKUP' }
        : {
            type: 'DELIVERY',
            region: 'synthetic',
            address: 'Synthetic private delivery address',
            preferred_time: new Date().toISOString(),
          };
    const created = await f.postAdmin('/reservations', body);
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const id = created.body.data.reservation.id,
      path = `/reservations/${id}`;
    assert.equal(
      (
        await f.postAdmin(
          path + '/approve-without-payment',
          { ...f.command(), approved: true },
          'OWNER',
        )
      ).status,
      200,
    );
    const evidence = await f.image();
    async function stamp() {
      return (await f.db.pool.query('SELECT clock_timestamp() at')).rows[0].at
        .replace(' ', 'T')
        .replace(/\+00(?::00)?$/, 'Z');
    }
    return { ...f, id, path, evidence, dates, stamp, client: clientFor(f) };
  } catch (e) {
    await f.close();
    throw e;
  }
}
for (const method of ['PICKUP', 'DELIVERY'])
  test(`${method} frontend contract uses actual snapshots, financial gates, atomic handoff and immutable retries`, async () => {
    const f = await fixture(method);
    try {
      const client = f.client,
        id = f.id,
        csrf = f.admin.csrf_token;
      let d = await client.detail(id);
      assert.ok(BigInt(d.reservation.dp_due) > 0n);
      assert.equal(d.reservation.quantity, 2);
      const list = await client.list(
        new URLSearchParams({
          start: f.dates.today,
          end: f.dates.tomorrow,
          method,
        }),
      );
      assert.ok(list.items.some((r) => r.id === id));
      const payload = async () => ({
        version: d.reservation.version,
        reason: 'Synthetic handover contract',
        units: d.units.map((u) => ({
          reservation_unit_id: u.id,
          recipient: 'Synthetic recipient',
          occurred_at: '',
          evidence_id: f.evidence.id,
        })),
      });
      const sendHandover = async () => {
        const b = await payload(),
          at = await f.stamp();
        b.units.forEach((u) => (u.occurred_at = at));
        return client.command('handover', id, b, randomUUID(), csrf);
      };
      if (method === 'DELIVERY') {
        await assert.rejects(sendHandover(), {
          code: 'INVALID_STATUS_TRANSITION',
        });
        await client.command(
          'prepare',
          id,
          { version: d.reservation.version, reason: 'Synthetic preparation' },
          randomUUID(),
          csrf,
        );
        d = await client.detail(id);
        await client.command(
          'ready',
          id,
          { version: d.reservation.version, reason: 'Synthetic ready' },
          randomUUID(),
          csrf,
        );
        d = await client.detail(id);
      }
      await assert.rejects(sendHandover(), { code: 'PAYMENT_REQUIRED' });
      const pay = await f.postAdmin(f.path + '/manual-payments', {
        kind: 'DP',
        amount: d.reservation.dp_due,
        method: 'BANK_TRANSFER',
        received_at: await f.stamp(),
        reference: randomUUID(),
        evidence_id: f.evidence.id,
        reason: 'Synthetic verified DP',
        confirmed_received: true,
      });
      assert.equal(pay.status, 201, JSON.stringify(pay.body));
      d = await client.detail(id);
      assert.ok(BigInt(d.payments.outstanding) > 0n);
      await assert.rejects(sendHandover(), { code: 'DEPOSIT_REQUIRED' });
      const ledger = await client.deposit(id),
        body = {
          ledger_version: ledger.ledger.version,
          amount: d.deposit.expected_amount,
          method: 'CASH',
          reference: randomUUID(),
          evidence_id: f.evidence.id,
          occurred_at: await f.stamp(),
          reason: 'Synthetic actual deposit',
          confirmed_received: true,
        },
        key = randomUUID();
      const result = await client.command('collect', id, body, key, csrf);
      assert.deepEqual(
        await client.command('collect', id, body, key, csrf),
        result,
      );
      const actual = await client.deposit(id);
      assert.equal(actual.ledger.held, d.deposit.expected_amount);
      assert.equal(actual.history.items.length, 1);
      d = await client.detail(id);
      const handover = await payload(),
        at = await f.stamp();
      handover.units.forEach((u) => (u.occurred_at = at));
      const commandKey = randomUUID(),
        receipt = await client.command(
          'handover',
          id,
          handover,
          commandKey,
          csrf,
        );
      assert.deepEqual(
        await client.command('handover', id, handover, commandKey, csrf),
        receipt,
      );
      const after = await client.detail(id);
      assert.equal(after.reservation.status, 'ON_RENT');
      assert.equal(after.movements.length, 2);
      assert.ok(after.units.every((u) => u.handed_over_at));
      assert.equal(after.payments.outstanding, d.payments.outstanding);
      assert.equal(after.history.items[0].action, 'HANDED_OVER');
      if (method === 'PICKUP')
        assert.deepEqual(after.history.items[0].skipped_statuses, [
          'PREPARING',
          'READY',
        ]);
      await assert.rejects(
        client.command(
          'handover',
          id,
          { ...handover, reason: 'Changed' },
          commandKey,
          csrf,
        ),
        { code: 'IDEMPOTENCY_KEY_REUSED' },
      );
      await assert.rejects(clientFor(f, 'NONE').detail(id), { status: 401 });
    } finally {
      await f.close();
    }
  });
test('frontend surfaces missing handover policy without changing state', async () => {
  const f = await fixture('PICKUP', false);
  try {
    const d = await f.client.detail(f.id),
      at = await f.stamp();
    await assert.rejects(
      f.client.command(
        'handover',
        f.id,
        {
          version: d.reservation.version,
          reason: 'Synthetic pickup',
          units: d.units.map((u) => ({
            reservation_unit_id: u.id,
            recipient: 'Synthetic recipient',
            occurred_at: at,
            evidence_id: f.evidence.id,
          })),
        },
        randomUUID(),
        f.admin.csrf_token,
      ),
      { code: 'BUSINESS_CONFIGURATION_REQUIRED' },
    );
    const current = await f.client.detail(f.id);
    assert.equal(current.reservation.status, 'CONFIRMED');
    assert.deepEqual(current.movements, []);
  } finally {
    await f.close();
  }
});
