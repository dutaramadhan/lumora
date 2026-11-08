import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { createManualFinanceFixture } from './support/manual-finance-fixture.js';
import { createLedgerRepository } from '../src/modules/payments/ledger.repository.js';
type Fixture = Awaited<ReturnType<typeof createManualFinanceFixture>>;
const filter = { source: null, status: null, code: null, after: null };
async function receipt(f: Fixture, amount = '10000') {
  return f.finance.receipt(
    f.owner,
    f.bookingId,
    f.receipt(amount),
    randomUUID(),
  );
}

test('Admin and Owner read private ledger and exact booking balances without exposing capabilities, secrets or customer data', async () => {
  const f = await createManualFinanceFixture();
  try {
    const created = await receipt(f, '9007199254740993'),
      id = created.payment.id;
    const list = await f.get('/payments', 'ADMIN');
    assert.equal(list.status, 200);
    assert.equal(list.headers.get('cache-control'), 'private, no-store');
    assert.equal(list.body.data.items[0].amount, '9007199254740993');
    const detail = await f.get('/payments/' + id);
    assert.equal(detail.status, 200);
    assert.equal(detail.body.data.balance.net_paid, '9007199254740993');
    assert.equal(detail.body.data.payment.created_by, f.user);
    assert.ok(detail.body.data.payment.reference);
    const code = detail.body.data.reservation.code;
    assert.equal(
      (await f.get('/payment-bookings/' + code, 'ADMIN')).body.data.balance
        .net_paid,
      '9007199254740993',
    );
    assert.doesNotMatch(
      JSON.stringify(detail.body),
      /snap_token|redirect_url|token_hash|key_digest|request_digest|verification_reference|whatsapp|customer_email|provider_transaction_id/,
    );
    assert.equal((await f.get('/payments', 'NONE')).status, 401);
    assert.equal((await f.get('/payments/' + randomUUID())).status, 404);
  } finally {
    await f.close();
  }
});
test('payment list filters and keyset cursor bind to their filter, reject malformed inputs and avoid duplicated records', async () => {
  const f = await createManualFinanceFixture();
  try {
    for (let n = 0; n < 27; n++) await receipt(f, '100');
    const first = await f.get('/payments?source=MANUAL');
    assert.equal(first.status, 200);
    assert.equal(first.body.data.items.length, 25);
    const next = await f.get(
      '/payments?source=MANUAL&after=' + first.body.data.next_cursor,
    );
    assert.equal(next.body.data.items.length, 2);
    assert.equal(
      new Set(
        [...first.body.data.items, ...next.body.data.items].map((p) => p.id),
      ).size,
      27,
    );
    assert.equal(
      (await f.get('/payments?source=MIDTRANS')).body.data.items.length,
      0,
    );
    assert.equal(
      (await f.get('/payments?status=PENDING')).body.data.items.length,
      0,
    );
    assert.equal(
      (await f.get('/payments?after=' + first.body.data.next_cursor)).status,
      400,
    );
    for (const query of [
      'source=UNKNOWN',
      'status=REFUNDED',
      'after=not-a-cursor',
      'limit=10000',
      'status[]=PAID',
      'booking_code=../private',
    ])
      assert.equal((await f.get('/payments?' + query)).status, 400);
  } finally {
    await f.close();
  }
});
test('bounded events and refund pages preserve original payment scope, actors and only verified refund deductions', async () => {
  const f = await createManualFinanceFixture();
  try {
    const p = (await receipt(f)).payment.id;
    for (let n = 0; n < 27; n++)
      await f.finance.request(
        f.owner,
        p,
        f.request('MANUAL', '10'),
        randomUUID(),
      );
    await f.db.pool.query(
      `INSERT INTO lumora.payment_events(id,payment_id,event_digest,source,outcome,reason_code) SELECT gen_random_uuid(),$1,encode(sha256(convert_to('ledger-event-'||n::text,'UTF8')),'hex'),'RECONCILIATION','IGNORED','DUPLICATE' FROM generate_series(1,60)n`,
      [p],
    );
    const first = await f.get('/payments/' + p);
    const totalEvents = (
      await f.db.pool.query(
        'SELECT count(*)::int n FROM lumora.payment_events WHERE payment_id=$1',
        [p],
      )
    ).rows[0].n as number;
    assert.equal(first.body.data.events.items.length, 50);
    assert.equal(first.body.data.refunds.items.length, 25);
    assert.equal(first.body.data.balance.verified_refunds, '0');
    const e = first.body.data.events.next_cursor,
      r = first.body.data.refunds.next_cursor;
    const second = await f.get(
      `/payments/${p}?events_after=${e}&refunds_after=${r}`,
    );
    assert.equal(second.body.data.events.items.length, totalEvents - 50);
    assert.equal(second.body.data.refunds.items.length, 2);
    const all = [
      ...first.body.data.events.items,
      ...second.body.data.events.items,
    ];
    assert.equal(new Set(all.map((row) => row.id)).size, totalEvents);
    const refund = first.body.data.refunds.items[0];
    assert.equal(refund.approved_by, f.user);
    await f.finance.verify(f.owner, p, refund.id, f.proof(), randomUUID());
    const fresh = await f.get('/payments/' + p);
    assert.equal(fresh.body.data.balance.verified_refunds, '10');
    assert.equal(fresh.body.data.balance.net_paid, '9990');
    const changed = fresh.body.data.refunds.items.find(
      (row: { id: string }) => row.id === refund.id,
    );
    assert.equal(changed.verified_by, f.user);
    assert.ok(changed.verification_reference);
    const other = (await receipt(f)).payment.id;
    assert.equal(
      (await f.get(`/payments/${other}?events_after=${e}`)).status,
      400,
    );
    assert.equal(
      (await f.get(`/payments/${p}?refunds_after=${e}`)).status,
      400,
    );
  } finally {
    await f.close();
  }
});
test('fresh session authority denies stale readers and legacy bookings with no payments remain discoverable', async () => {
  const f = await createManualFinanceFixture();
  try {
    const code = (
      await f.db.pool.query(
        'SELECT code FROM lumora.reservations WHERE id=$1',
        [f.bookingId],
      )
    ).rows[0].code;
    const empty = await f.get('/payment-bookings/' + code);
    assert.equal(empty.status, 200);
    assert.equal(empty.body.data.balance.net_paid, '0');
    assert.equal((await f.get('/payments')).body.data.items.length, 0);
    const repository = createLedgerRepository(f.db.pool);
    await f.db.pool.query(
      'UPDATE lumora.admin_sessions SET revoked_at=clock_timestamp() WHERE token_hash=$1',
      [f.owner.token_hash],
    );
    await assert.rejects(repository.list(f.owner, filter), {
      code: 'AUTHENTICATION_REQUIRED',
    });
    assert.equal((await f.get('/payments')).status, 401);
    await f.db.pool.query(
      'UPDATE lumora.users SET is_active=false WHERE id=$1',
      [f.adminId],
    );
    assert.equal((await f.get('/payments', 'ADMIN')).status, 401);
  } finally {
    await f.close();
  }
});
test('gateway read exposes only required order reference, never persisted Snap capability or provider verification body', async () => {
  const f = await createManualFinanceFixture(true);
  try {
    const result = await f.get('/payments?source=MIDTRANS');
    assert.equal(result.status, 200);
    assert.equal(result.body.data.items.length, 1);
    assert.ok(result.body.data.items[0].provider_order_id);
    const detail = await f.get('/payments/' + f.gatewayPayment);
    assert.equal(detail.body.data.payment.status, 'PAID');
    assert.doesNotMatch(
      JSON.stringify(detail.body),
      /snap_token|redirect_url|merchant_id|provider_transaction_id|signature|serverKey|card_number/,
    );
  } finally {
    await f.close();
  }
});
