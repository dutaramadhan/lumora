import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { createAdminReservationFixture } from './support/admin-reservation-fixture.js';

test('owner report reconciles WIB cash movements and current balances independently', async () => {
  const f = await createAdminReservationFixture();
  try {
    const base = '/reservations/' + f.bookingId;
    const { id: evidence_id } = await f.image();
    const reason = 'Synthetic cash report fixture';
    const at = '2026-01-01T17:00:00Z';
    const after = '2026-01-01T18:00:00Z';
    const proof = {
      evidence_id,
      reason,
      method: 'CASH',
      reference: 'Synthetic collection',
      occurred_at: at,
      confirmed_received: true,
    };
    const post = async (path: string, body: unknown, status = 200) => {
      const result = await f.postAdmin(path, body, 'OWNER');
      assert.equal(result.status, status, JSON.stringify(result.body));
      return result.body.data;
    };
    const paid = await post(
      base + '/manual-payments',
      { ...f.receipt('10000'), received_at: '2026-01-01T16:59:59Z' },
      201,
    );
    const payment = '/payments/' + paid.payment.id;
    const refund = await post(
      payment + '/refunds',
      f.request('MANUAL', '1000'),
      201,
    );
    await post(payment + '/refunds/' + refund.refund.id + '/verify', {
      ...f.proof(),
      refunded_at: at,
    });
    await post(base + '/deposits/collect', {
      ...proof,
      ledger_version: 0,
      amount: '100',
    });
    await post(
      '/expenses',
      { category: 'REPAIR', amount: '9007199254740993', spent_at: at },
      201,
    );
    await post(
      '/expenses',
      { category: 'OTHER', amount: '1', spent_at: '2026-01-02T17:00:00Z' },
      201,
    );
    // Seed historical physical evidence for this reporting fixture.
    await f.db.pool.query(
      "UPDATE lumora.reservations SET status='RETURNED' WHERE id=$1",
      [f.bookingId],
    );
    await f.db.pool.query(
      "UPDATE lumora.reservation_units SET allocation_state='RETURNED_PENDING_INSPECTION',handed_over_at='2026-01-01T17:15:00Z',returned_at='2026-01-01T17:30:00Z' WHERE reservation_id=$1",
      [f.bookingId],
    );
    await f.db.pool.query(
      `INSERT INTO lumora.return_items(id,reservation_unit_id,returned_at,inspected_at,inspector_id,condition,notes,evidence_id)
      SELECT gen_random_uuid(),id,returned_at,'2026-01-01T17:45:00Z',$2,'DAMAGED',$3,$4
      FROM lumora.reservation_units WHERE reservation_id=$1`,
      [f.bookingId, f.owner.user_id, reason, evidence_id],
    );
    await post(base + '/deposits/settle', {
      ledger_version: 1,
      damage_amount: '90',
      assessment_reference: reason,
      policy_reference: reason,
      assessment_evidence_id: evidence_id,
      confirmed_assessment: true,
      reason,
      used: {
        amount: '40',
        reference: 'Applied',
        occurred_at: after,
        evidence_id,
      },
      refunded: {
        amount: '10',
        reference: 'Refunded',
        occurred_at: after,
        evidence_id,
        method: 'CASH',
      },
      confirmed_refunded: true,
    });
    await post(base + '/deposits/damage-receipts', {
      ...proof,
      evidence_id: (await f.image()).id,
      reference: 'Damage receipt',
      occurred_at: after,
      ledger_version: 2,
      amount: '20',
    });
    // Exercise current ledger classification without external provider traffic.
    const reviewId = randomUUID();
    const pendingId = randomUUID();
    await f.db.pool.query(
      `INSERT INTO lumora.payments(id,reservation_id,source,kind,amount,command_scope,key_digest,request_digest,provider_order_id,merchant_id)
      VALUES($1,$2,'MIDTRANS','DP',70,'INITIAL_RENTAL_PAYMENT',$3,$3,'synthetic-review','synthetic'),
            ($4,$2,'MIDTRANS','DP',999,'INITIAL_RENTAL_PAYMENT',$5,$5,'synthetic-pending','synthetic')`,
      [reviewId, f.bookingId, 'f'.repeat(64), pendingId, 'e'.repeat(64)],
    );
    await f.db.pool.query(
      `UPDATE lumora.payments SET status='PAID_NEEDS_REVIEW', received_at=$2,verified_at=clock_timestamp(),
       verification_reference='Synthetic verified review',provider_transaction_id='synthetic-review-tx' WHERE id=$1`,
      [reviewId, at],
    );
    const query = '/reports/cash-summary?start=2026-01-02&end=2026-01-03';
    assert.equal((await f.getAdmin(query, 'NONE')).status, 401);
    assert.equal((await f.getAdmin(query, 'ADMIN')).status, 403);
    assert.equal(
      (await f.getAdmin('/reports/outstanding', 'ADMIN')).status,
      403,
    );
    assert.equal(
      (await f.getAdmin('/reports/cash-summary?start=2026-01-02', 'OWNER'))
        .status,
      400,
    );
    const report = await f.getAdmin(query, 'OWNER');
    assert.equal(report.status, 200, JSON.stringify(report.body));
    assert.match(report.headers.get('cache-control') ?? '', /no-store/);
    const data = report.body.data;
    assert.deepEqual(data.cash, {
      rental_received: '0',
      rental_refunded: '1000',
      net_rental_cash: '-1000',
      review_received: '70',
      review_refunded: '0',
      deposit_collected: '100',
      deposit_used: '40',
      deposit_refunded: '10',
      damage_received: '20',
      expenses: '9007199254740993',
      operational_cash_surplus: String(-1000n + 20n - 9007199254740993n),
    });
    assert.equal(data.current.deposit_held, '50');
    assert.equal(data.current.damage_outstanding, '30');
    assert.equal(data.current.unresolved_received_funds, '70');
    assert.equal(data.current.pending_attempts, '1');
    assert.equal(data.current.review_attempts, '1');
    const rental = await f.db.pool.query<{ total: string }>(
      'SELECT rental_total::text total FROM lumora.reservations WHERE id=$1',
      [f.bookingId],
    );
    assert.equal(
      data.current.rental_outstanding,
      String(BigInt(rental.rows[0]!.total) - 9000n),
    );
    const earlier = await f.getAdmin(
      '/reports/cash-summary?start=2026-01-01&end=2026-01-02',
      'OWNER',
    );
    assert.equal(earlier.body.data.cash.net_rental_cash, '10000');
    assert.deepEqual(earlier.body.data.current, data.current);
    const outstanding = await f.getAdmin('/reports/outstanding', 'OWNER');
    assert.equal(outstanding.status, 200);
    assert.equal(outstanding.body.data.items.length, 1);
    assert.equal(outstanding.body.data.items[0].id, f.bookingId);
    assert.equal(
      outstanding.body.data.items[0].rental_outstanding,
      data.current.rental_outstanding,
    );
    assert.equal(outstanding.body.data.items[0].damage_outstanding, '30');
    assert.equal(outstanding.body.data.next_cursor, null);
    assert.doesNotMatch(
      JSON.stringify(outstanding.body),
      /customer|whatsapp|evidence|provider|request_digest/,
    );
  } finally {
    await f.close();
  }
});
