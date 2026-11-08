import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { createManualFinanceFixture } from './support/manual-finance-fixture.js';

test('gateway DP, manual final and verified refund preserve independent booking state and exact cross-source balances', async () => {
  const f = await createManualFinanceFixture(true);
  try {
    const snapshot = async () =>
      (
        await f.db.pool.query(
          `SELECT r.status,r.version,t.net_paid::text,t.outstanding::text,
            t.verified_refunds::text,t.unresolved_received_funds::text,
            (SELECT jsonb_agg(jsonb_build_object('unit',u.unit_id,'state',u.allocation_state) ORDER BY u.unit_id)
             FROM lumora.reservation_units u WHERE u.reservation_id=r.id) units
           FROM lumora.reservations r JOIN lumora.reservation_payment_totals t ON t.reservation_id=r.id WHERE r.id=$1`,
          [f.bookingId],
        )
      ).rows[0];
    const initial = await snapshot();
    assert.equal(initial.status, 'CONFIRMED');
    assert.equal(initial.net_paid, '10000');
    assert.equal(initial.outstanding, '10000');
    const body = { ...f.receipt('10000'), kind: 'FINAL' },
      receiptKey = randomUUID(),
      receiptPath = `/reservations/${f.bookingId}/manual-payments`;
    const paid = await f.post(receiptPath, body, 'ADMIN', receiptKey);
    assert.equal(paid.status, 201);
    assert.equal(
      (await f.post(receiptPath, body, 'ADMIN', receiptKey)).status,
      200,
    );
    const payment = paid.body.data.payment.id as string;
    const complete = await snapshot();
    assert.equal(complete.net_paid, '20000');
    assert.equal(complete.outstanding, '0');
    assert.equal(complete.unresolved_received_funds, '0');
    const refundPath = `/payments/${payment}/refunds`;
    const requested = await f.post(refundPath, f.request('MANUAL', '10000'));
    assert.equal(requested.status, 201);
    assert.deepEqual(await snapshot(), complete); // A request is not money sent.
    const verifyPath = `${refundPath}/${requested.body.data.refund.id}/verify`,
      proof = f.proof(),
      proofKey = randomUUID();
    assert.equal(
      (await f.post(verifyPath, proof, 'ADMIN', proofKey)).status,
      403,
    );
    assert.equal(
      (await f.post(verifyPath, proof, 'OWNER', proofKey)).status,
      200,
    );
    assert.equal(
      (await f.post(verifyPath, proof, 'OWNER', proofKey)).status,
      200,
    );
    const refunded = await snapshot();
    assert.equal(refunded.net_paid, '10000');
    assert.equal(refunded.outstanding, '10000');
    assert.equal(refunded.verified_refunds, '10000');
    assert.equal(refunded.unresolved_received_funds, '0');
    assert.equal(refunded.status, initial.status);
    assert.equal(refunded.version, initial.version);
    assert.deepEqual(refunded.units, initial.units);
    assert.deepEqual(
      (
        await f.db.pool.query(
          'SELECT source,kind,amount::text,status FROM lumora.payments WHERE reservation_id=$1 ORDER BY created_at,id',
          [f.bookingId],
        )
      ).rows,
      [
        { source: 'MIDTRANS', kind: 'DP', amount: '10000', status: 'PAID' },
        { source: 'MANUAL', kind: 'FINAL', amount: '10000', status: 'PAID' },
      ],
    );
  } finally {
    await f.close();
  }
});
