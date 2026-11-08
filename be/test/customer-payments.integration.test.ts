import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { createManualFinanceFixture } from './support/manual-finance-fixture.js';
import { createBookingService } from '../src/modules/reservations/booking.service.js';

async function fixture() {
  const f = await createManualFinanceFixture();
  try {
    const booking = await createBookingService(f.db.pool, {
      publicOrigin: 'https://payments.example.test',
      secureCookie: true,
      sessionSecret: 'customer-payments-synthetic-secret-over-32-bytes',
    });
    const code = (
      await f.db.pool.query(
        'SELECT code FROM lumora.reservations WHERE id=$1',
        [f.bookingId],
      )
    ).rows[0].code;
    const lookup = await booking.lookup(
        { booking_code: code, whatsapp: '081111111111' },
        'synthetic-payment-scope',
        null,
      ),
      session = await booking.authenticate(lookup.token);
    return {
      ...f,
      booking,
      session,
      read: () => booking.read(session, f.bookingId),
    };
  } catch (e) {
    await f.close();
    throw e;
  }
}
test('protected booking exposes exact current rental ledger/refunds, keeps deposits unavailable and rejects another scope', async () => {
  const f = await fixture();
  try {
    const before = await f.read();
    assert.equal(before.rental_payments.net_paid, '0');
    assert.equal(before.status, 'AWAITING_PAYMENT');
    const receipt = await f.finance.receipt(
      f.owner,
      f.bookingId,
      f.receipt('9007199254740993'),
      randomUUID(),
    );
    const paid = await f.read();
    assert.equal(paid.rental_payments.net_paid, '9007199254740993');
    assert.equal(paid.status, 'CONFIRMED');
    assert.equal(paid.financials.deposit_collected, null);
    assert.match(paid.server_time!, /Z$/);
    const request = await f.finance.request(
      f.owner,
      receipt.payment.id,
      f.request('MANUAL', '1000'),
      randomUUID(),
    );
    assert.equal((await f.read()).rental_payments.verified_refunds, '0');
    await f.finance.verify(
      f.owner,
      receipt.payment.id,
      request.refund.id,
      f.proof(),
      randomUUID(),
    );
    const refunded = await f.read();
    assert.equal(refunded.rental_payments.verified_refunds, '1000');
    assert.equal(refunded.rental_payments.net_paid, '9007199254739993');
    assert.doesNotMatch(
      JSON.stringify(refunded),
      /provider_order_id|snap_token|reference|whatsapp|receipt_reason|method|evidence_id/,
    );
    await assert.rejects(f.booking.read(f.session, randomUUID()), {
      code: 'NOT_FOUND',
    });
    await f.booking.logout(f.session);
    await assert.rejects(f.read(), { code: 'AUTHENTICATION_REQUIRED' });
  } finally {
    await f.close();
  }
});
test('late review funds remain distinct from rental credit and pending/failed attempts cannot confirm from a read', async () => {
  const f = await fixture();
  try {
    await f.db.pool.query(
      "BEGIN; UPDATE lumora.reservation_units SET allocation_state='RELEASED'; UPDATE lumora.reservations SET status='EXPIRED'; COMMIT",
    );
    await f.finance.receipt(f.owner, f.bookingId, f.receipt(), randomUUID());
    for (let n = 0; n < 12; n++)
      await f.db.pool.query(
        "INSERT INTO lumora.payments(id,reservation_id,source,kind,amount,command_scope,key_digest,request_digest,provider_order_id,merchant_id) VALUES($1,$2,'MIDTRANS','FINAL',1000,'FINAL_RENTAL_PAYMENT',$3,$3,$4,'SYNTHETIC')",
        [
          randomUUID(),
          f.bookingId,
          n.toString(16).padStart(64, 'a'),
          'synthetic-' + randomUUID(),
        ],
      );
    const b = await f.read(),
      p = b.rental_payments;
    assert.equal(b.status, 'EXPIRED');
    assert.equal(p.net_paid, '0');
    assert.equal(p.unresolved_received_funds, '10000');
    assert.equal(p.pending_attempts, '12');
    assert.equal((p.attempts as unknown[]).length, 10);
    assert.doesNotMatch(
      JSON.stringify(p),
      /synthetic-|provider_|merchant|snap/,
    );
  } finally {
    await f.close();
  }
});
