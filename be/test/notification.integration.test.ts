import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import test from 'node:test';
import { createNotificationService } from '../src/modules/payments/notification.service.js';
import { createRentalPackageService } from '../src/modules/catalog/rental-package.service.js';
import { createBookingService } from '../src/modules/reservations/booking.service.js';
import {
  createSnapFixture,
  fakeMidtrans,
  product,
} from './support/snap-fixture.js';

type Fixture = Awaited<ReturnType<typeof createSnapFixture>>;
const session = {
  token: '11111111-1111-4111-8111-111111111111',
  redirect_url:
    'https://app.sandbox.midtrans.com/snap/v4/redirection/22222222-2222-4222-8222-222222222222',
};
type Body = Record<string, unknown>;
function signed(body: Body) {
  return {
    ...body,
    signature_key: createHash('sha512')
      .update(
        String(body.order_id) +
          String(body.status_code) +
          String(body.gross_amount) +
          fakeMidtrans.serverKey,
      )
      .digest('hex'),
  };
}
async function fixture() {
  let current: Body | Response | Error = {},
    gets = 0;
  let beforeStatus: (() => Promise<void>) | undefined;
  const f = await createSnapFixture(async (_url, init) => {
    if (init?.method === 'POST') return Response.json(session, { status: 201 });
    gets++;
    await beforeStatus?.();
    if (current instanceof Error) throw current;
    return current instanceof Response ? current : Response.json(current);
  });
  const create = async (quantity = 1, choice = 'DP', overrides = {}) => {
    const result = await f.service.checkout(
      { ...f.input(quantity), payment_choice: choice, ...overrides },
      randomUUID(),
    );
    assert.equal(result.receipt.payment.integration_status, 'READY');
    if (result.receipt.payment.integration_status !== 'READY')
      throw new Error('Expected sandbox fixture');
    const payment = (
      await f.db.pool.query('SELECT * FROM lumora.payments WHERE id=$1', [
        result.receipt.payment.payment_id,
      ])
    ).rows[0];
    const status: Body = {
      order_id: payment.provider_order_id,
      merchant_id: fakeMidtrans.merchantId,
      transaction_id: randomUUID(),
      gross_amount: payment.amount + '.00',
      status_code: '200',
      transaction_status: 'settlement',
      payment_type: 'bank_transfer',
      settlement_time: '2026-11-08 09:00:00',
      transaction_time: '2026-11-08 08:58:00',
      currency: 'IDR',
    };
    current = status;
    return { payment, status, booking: result.receipt.reservation_id };
  };
  return {
    ...f,
    create,
    set: (value: Body | Response | Error) => {
      current = value;
    },
    gets: () => gets,
    beforeStatus: (callback: () => Promise<void>) => {
      beforeStatus = callback;
    },
  };
}

test('package-specific amount is verified and a protected booking retains its approved bundle after archive', async () => {
  const f = await fixture();
  try {
    const packages = await createRentalPackageService(f.db.pool);
    const draft = await packages.create(f.session, {
      package: {
        purpose: 'PRODUCTION',
        name: 'Synthetic four-day bundle',
        items: [{ name: 'Synthetic box', quantity: 2 }],
        rates: [{ days: 4, amount: '31001' }],
      },
    });
    await packages.approve(f.session, draft.id, {
      version: draft.version,
      revision_id: draft.draft.id,
      approved: true,
    });
    const { status, booking, payment } = await f.create(2, 'DP', {
      rental_end: '2090-11-09',
      package: { id: draft.id, revision_id: draft.draft.id },
    });
    assert.equal(payment.amount, '31001');
    const agreement = (
      await f.db.pool.query(
        'SELECT code,pricing_snapshot,package_id,package_revision_id,rental_total FROM lumora.reservations WHERE id=$1',
        [booking],
      )
    ).rows[0];
    assert.equal(agreement.rental_total, '62002');
    assert.equal(agreement.pricing_snapshot.schema_version, 2);
    assert.equal(agreement.package_id, draft.id);
    assert.equal(agreement.package_revision_id, draft.draft.id);
    await packages.archive(f.session, draft.id, { version: draft.version + 1 });
    assert.equal((await f.notify(signed(status))).status, 200);
    assert.equal((await f.notify(signed(status))).status, 200);
    const [row] = await state(f);
    assert.equal(row.booking, 'CONFIRMED');
    assert.equal(row.net_paid, '31001');
    assert.equal(row.reserved, 2);
    const reader = await createBookingService(f.db.pool, {
      publicOrigin: 'https://snap.example.test',
      sessionSecret: 'booking-fixture-only-secret-longer-than-32-bytes',
      secureCookie: true,
    });
    await assert.rejects(reader.authenticate(null), {
      code: 'AUTHENTICATION_REQUIRED',
    });
    const look = await reader.lookup(
      { booking_code: agreement.code, whatsapp: '081111111111' },
      'fixture',
      null,
    );
    const view = await reader.read(
      await reader.authenticate(look.token),
      booking,
    );
    assert.deepEqual(view.package, {
      id: draft.id,
      revision_id: draft.draft.id,
      name: 'Synthetic four-day bundle',
      items: [{ name: 'Synthetic box', quantity: 2 }],
    });
  } finally {
    await f.close();
  }
});
async function state(f: Fixture) {
  return (
    await f.db.pool
      .query(`SELECT p.status payment,r.status booking,p.received_at,p.verified_at,p.provider_transaction_id,
    (SELECT count(*)::int FROM lumora.reservation_units u WHERE u.reservation_id=r.id AND u.allocation_state='RESERVED') reserved,
    (SELECT count(*)::int FROM lumora.reservation_units u WHERE u.reservation_id=r.id AND u.allocation_state='HELD') held,
    t.net_paid,t.unresolved_received_funds FROM lumora.payments p JOIN lumora.reservations r ON r.id=p.reservation_id
    JOIN lumora.reservation_payment_totals t ON t.reservation_id=r.id ORDER BY p.created_at`)
  ).rows;
}

test('verified sandbox-shaped settlement confirms the same two held units; network is outside Product lock and public acknowledgement is private', async () => {
  const f = await fixture();
  try {
    const { status, booking } = await f.create(2);
    const units = (
      await f.db.pool.query(
        'SELECT unit_id FROM lumora.reservation_units WHERE reservation_id=$1 ORDER BY unit_id',
        [booking],
      )
    ).rows;
    f.beforeStatus(async () => {
      await f.allocator.withProduct(product, async () => {});
    });
    const result = await f.notify(
      signed({
        ...status,
        customer_details: { email: 'private@example.test' },
      }),
    );
    assert.equal(result.status, 200);
    assert.deepEqual(result.body, { received: true });
    assert.equal(result.headers.get('cache-control'), 'no-store');
    const [row] = await state(f);
    assert.equal(row.payment, 'PAID');
    assert.equal(row.booking, 'CONFIRMED');
    assert.equal(row.reserved, 2);
    assert.equal(row.held, 0);
    assert.equal(row.net_paid, '10000');
    assert.match(row.received_at, /2026-11-08 02:00:00/);
    assert.deepEqual(
      (
        await f.db.pool.query(
          'SELECT unit_id FROM lumora.reservation_units WHERE reservation_id=$1 ORDER BY unit_id',
          [booking],
        )
      ).rows,
      units,
    );
    const events = JSON.stringify(
      (await f.db.pool.query('SELECT * FROM lumora.payment_events')).rows,
    );
    for (const secret of [
      'private@example.test',
      signed(status).signature_key,
      session.token,
      fakeMidtrans.serverKey,
    ])
      assert.ok(!events.includes(secret));
  } finally {
    await f.close();
  }
});

test('elapsed hold still in AWAITING_PAYMENT cannot confirm even if provider receipt predates expiry', async () => {
  const f = await fixture();
  try {
    const original = await f.create();
    const booking = randomUUID(),
      payment = randomUUID(),
      order = 'LMR-DP-' + randomUUID();
    await f.allocator.withProduct(product, async ({ client }) => {
      await client.query(
        'SELECT id FROM lumora.reservations WHERE id=$1 FOR UPDATE',
        [original.booking],
      );
      await client.query(
        "UPDATE lumora.reservations SET status='CANCELLED' WHERE id=$1",
        [original.booking],
      );
      await client.query(
        "UPDATE lumora.reservation_units SET allocation_state='RELEASED' WHERE reservation_id=$1",
        [original.booking],
      );
      await client.query(
        `WITH instant AS (SELECT clock_timestamp()-interval '31 minutes' t)
        INSERT INTO lumora.reservations(id,code,product_id,customer_id,customer_name_snapshot,customer_whatsapp_snapshot,rental_start,rental_end,quantity,status,
        created_at,hold_expires_at,event_date,fulfillment,configuration_version,pricing_snapshot,policy_snapshot)
        SELECT $1::uuid,$1::text,r.product_id,r.customer_id,r.customer_name_snapshot,r.customer_whatsapp_snapshot,r.rental_start,r.rental_end,r.quantity,'AWAITING_PAYMENT',
        i.t,i.t+interval '30 minutes',r.event_date,r.fulfillment,r.configuration_version,r.pricing_snapshot,r.policy_snapshot FROM lumora.reservations r CROSS JOIN instant i WHERE r.id=$2`,
        [booking, original.booking],
      );
      await client.query(
        "INSERT INTO lumora.reservation_units(id,product_id,reservation_id,unit_id,allocation_state) SELECT $1,product_id,$2,unit_id,'HELD' FROM lumora.reservation_units WHERE reservation_id=$3",
        [randomUUID(), booking, original.booking],
      );
      await client.query(
        `INSERT INTO lumora.payments(id,reservation_id,source,kind,amount,command_scope,key_digest,request_digest,provider_order_id,merchant_id,created_at,expires_at)
        SELECT $1,r.id,'MIDTRANS','DP',p.amount,'INITIAL_RENTAL_PAYMENT',$3,$3,$4,p.merchant_id,r.created_at,r.hold_expires_at FROM lumora.reservations r CROSS JOIN lumora.payments p WHERE r.id=$2 AND p.id=$5`,
        [
          payment,
          booking,
          createHash('sha256').update(randomUUID()).digest('hex'),
          order,
          original.payment.id,
        ],
      );
    });
    const created = (
      await f.db.pool.query(
        'SELECT created_at FROM lumora.reservations WHERE id=$1',
        [booking],
      )
    ).rows[0].created_at;
    const receipt = new Date(Date.parse(created) + 10 * 60000 + 7 * 3600000)
      .toISOString()
      .slice(0, 19)
      .replace('T', ' ');
    const status = {
      ...original.status,
      order_id: order,
      settlement_time: receipt,
    };
    f.set(status);
    assert.equal((await f.notify(signed(status))).status, 200);
    const row = (
      await f.db.pool.query('SELECT status FROM lumora.payments WHERE id=$1', [
        payment,
      ])
    ).rows[0];
    assert.equal(row.status, 'PAID_NEEDS_REVIEW');
    assert.equal(
      (
        await f.db.pool.query(
          'SELECT status FROM lumora.reservations WHERE id=$1',
          [booking],
        )
      ).rows[0].status,
      'AWAITING_PAYMENT',
    );
  } finally {
    await f.close();
  }
});

test('cancellation or manual funds committed during status I/O are seen after the Product lock', async () => {
  for (const change of ['cancel', 'manual']) {
    const f = await fixture();
    try {
      const { status, booking } = await f.create();
      let changed = false;
      f.beforeStatus(async () => {
        if (changed) return;
        changed = true;
        await f.allocator.withProduct(product, async ({ client }) => {
          await client.query(
            'SELECT id FROM lumora.reservations WHERE id=$1 FOR UPDATE',
            [booking],
          );
          if (change === 'cancel') {
            await client.query(
              "UPDATE lumora.reservations SET status='CANCELLED' WHERE id=$1",
              [booking],
            );
            await client.query(
              "UPDATE lumora.reservation_units SET allocation_state='RELEASED' WHERE reservation_id=$1",
              [booking],
            );
          } else {
            const id = randomUUID(),
              digest = createHash('sha256').update(randomUUID()).digest('hex');
            await client.query(
              "INSERT INTO lumora.payments(id,reservation_id,source,kind,amount,command_scope,key_digest,request_digest,created_by,method,reference,received_at) SELECT $1,$2,'MANUAL','DP',5000,'MANUAL_RENTAL_PAYMENT',$3,$3,id,'BANK_TRANSFER','synthetic-manual',clock_timestamp() FROM lumora.users LIMIT 1",
              [id, booking, digest],
            );
            await client.query(
              "UPDATE lumora.payments SET status='PAID',verified_at=clock_timestamp(),verification_reference='synthetic-proof' WHERE id=$1",
              [id],
            );
          }
        });
      });
      assert.equal((await f.notify(signed(status))).status, 200);
      assert.equal((await state(f))[0].payment, 'PAID_NEEDS_REVIEW');
    } finally {
      await f.close();
    }
  }
});

test('pending and authorize never confirm; challenged capture cannot credit, eligible capture and later settlement preserve the first receipt', async () => {
  const f = await fixture();
  try {
    const { status } = await f.create(1, 'FULL');
    for (const patch of [
      { transaction_status: 'pending', status_code: '201' },
      { transaction_status: 'settlement', fraud_status: 'deny' },
      { transaction_status: 'settlement', fraud_status: 'challenge' },
      { transaction_status: 'settlement', status_code: '201' },
      { transaction_status: 'capture', payment_type: 'credit_card' },
      {
        transaction_status: 'capture',
        payment_type: 'bank_transfer',
        fraud_status: 'accept',
      },
      { transaction_status: 'authorize' },
      {
        transaction_status: 'capture',
        payment_type: 'credit_card',
        fraud_status: 'challenge',
      },
    ]) {
      const body = { ...status, ...patch };
      f.set(body);
      assert.equal((await f.notify(signed(body))).status, 200);
      assert.equal((await state(f))[0].payment, 'PENDING');
    }
    const capture = {
      ...status,
      transaction_status: 'capture',
      payment_type: 'credit_card',
      fraud_status: 'accept',
    };
    f.set(capture);
    assert.equal((await f.notify(signed(capture))).status, 200);
    const [first] = await state(f);
    assert.equal(first.payment, 'PAID');
    assert.equal(first.net_paid, '10000');
    assert.match(first.received_at, /01:58:00/);
    const settled = { ...capture, transaction_status: 'settlement' };
    f.set(settled);
    assert.equal((await f.notify(signed(settled))).status, 200);
    assert.deepEqual((await state(f))[0], first);
  } finally {
    await f.close();
  }
});

test('forged, malformed and oversized HTTP notifications do not invoke the provider or credit money; cookies grant no authority', async () => {
  const f = await fixture();
  try {
    const { status } = await f.create();
    for (const body of [
      null,
      [],
      {},
      '{bad',
      signed({ ...status, gross_amount: '5000.01' }),
      { ...signed(status), signature_key: 'a'.repeat(128) },
    ])
      assert.ok(
        [400, 401].includes(
          (
            await f.notify(body, {
              'Content-Type': 'application/json',
              Cookie: 'lumora_admin=forged',
            })
          ).status,
        ),
      );
    assert.equal(
      (await f.notify(signed(status), { 'Content-Type': 'text/plain' })).status,
      400,
    );
    assert.equal(
      (await f.notify({ ...signed(status), junk: 'x'.repeat(17000) })).status,
      400,
    );
    assert.equal(f.gets(), 0);
    assert.equal((await state(f))[0].payment, 'PENDING');
    assert.equal(
      (await f.notify(signed({ ...status, merchant_id: 'WRONG' }))).status,
      422,
    );
    assert.equal(f.gets(), 0);
    // The signature does not cover transaction_status. Always use fetched truth.
    f.set({ ...status, transaction_status: 'pending', status_code: '201' });
    assert.equal((await f.notify(signed(status))).status, 200);
    assert.equal((await state(f))[0].payment, 'PENDING');
  } finally {
    await f.close();
  }
});

test('unavailable, 404, oversized, malformed or mismatched authoritative status never changes money and can be retried', async () => {
  const f = await fixture();
  try {
    const { status } = await f.create();
    for (const value of [
      new Error('private-network-detail'),
      Response.json({ status_code: '404' }, { status: 404 }),
      new Response('bad-json'),
      new Response('x'.repeat(17000)),
      Response.json({}, { status: 500 }),
      { ...status, currency: 'USD' },
      { ...status, settlement_time: '2026-02-30 10:00:00' },
    ]) {
      f.set(value);
      const result = await f.notify(signed(status));
      assert.equal(result.status, 503);
      assert.ok(
        !JSON.stringify(result.body).includes('private-network-detail'),
      );
      assert.equal((await state(f))[0].payment, 'PENDING');
    }
    for (const patch of [
      { merchant_id: 'WRONG' },
      { order_id: 'WRONG' },
      { transaction_id: 'WRONG' },
      { gross_amount: '1.00' },
    ]) {
      f.set({ ...status, ...patch });
      assert.equal((await f.notify(signed(status))).status, 422);
    }
    f.set(status);
    assert.equal((await f.notify(signed(status))).status, 200);
    assert.equal((await state(f))[0].payment, 'PAID');
  } finally {
    await f.close();
  }
});

test('simultaneous duplicate deliveries across service instances produce one receipt, normalized event and audit; stale pending cannot regress money', async () => {
  const f = await fixture();
  try {
    const { status } = await f.create();
    const second = createNotificationService(
      f.db.pool,
      fakeMidtrans,
      { merchantId: fakeMidtrans.merchantId, status: async () => status },
      f.allocator,
    );
    await Promise.all([
      f
        .notify(signed(status))
        .then((result) => assert.equal(result.status, 200)),
      second.handle(signed(status)),
      second.handle(signed(status)),
    ]);
    assert.equal(
      (
        await f.db.pool.query(
          "SELECT count(*)::int n FROM lumora.payment_events WHERE source='WEBHOOK'",
        )
      ).rows[0].n,
      1,
    );
    assert.equal(
      (
        await f.db.pool.query(
          "SELECT count(*)::int n FROM lumora.activity_logs WHERE action='MIDTRANS_PAYMENT_CONFIRMED'",
        )
      ).rows[0].n,
      1,
    );
    const [before] = await state(f);
    f.set({ ...status, transaction_status: 'pending', status_code: '201' });
    await f.notify(signed(status));
    assert.deepEqual((await state(f))[0], before);
  } finally {
    await f.close();
  }
});

for (const [provider, expected] of [
  ['deny', 'FAILED'],
  ['failure', 'FAILED'],
  ['expire', 'EXPIRED'],
  ['cancel', 'CANCELLED'],
])
  test(`verified ${provider} maps to ${expected}; late success records review funds without releasing or resurrecting stock`, async () => {
    const f = await fixture();
    try {
      const { status } = await f.create();
      const terminal = {
        ...status,
        transaction_status: provider,
        status_code: '202',
      };
      f.set(terminal);
      assert.equal((await f.notify(signed(terminal))).status, 200);
      const [row] = await state(f);
      assert.equal(row.payment, expected);
      assert.equal(row.held, 1);
      assert.equal(row.booking, 'AWAITING_PAYMENT');
      f.set(status);
      assert.equal((await f.notify(signed(status))).status, 200);
      const [late] = await state(f);
      assert.equal(late.payment, 'PAID_NEEDS_REVIEW');
      assert.equal(late.net_paid, '0');
      assert.equal(late.unresolved_received_funds, '5000');
      assert.equal(late.held, 1);
      assert.equal(late.booking, 'AWAITING_PAYMENT');
    } finally {
      await f.close();
    }
  });

test('released and reassigned allocation is never resurrected by late verified payment', async () => {
  const f = await fixture();
  try {
    const { status, booking } = await f.create(2);
    await f.allocator.withProduct(product, async ({ client }) => {
      await client.query(
        'SELECT id FROM lumora.reservations WHERE id=$1 FOR UPDATE',
        [booking],
      );
      await client.query(
        "UPDATE lumora.reservations SET status='EXPIRED' WHERE id=$1",
        [booking],
      );
      await client.query(
        "UPDATE lumora.reservation_units SET allocation_state='RELEASED' WHERE reservation_id=$1",
        [booking],
      );
    });
    const winner = await f.create(2);
    f.set(status);
    assert.equal((await f.notify(signed(status))).status, 200);
    const rows = await state(f);
    assert.equal(rows[0].payment, 'PAID_NEEDS_REVIEW');
    assert.equal(rows[0].booking, 'EXPIRED');
    assert.equal(rows[0].held, 0);
    assert.equal(rows[1].payment, 'PENDING');
    assert.equal(rows[1].held, 2);
    assert.notEqual(winner.booking, booking);
  } finally {
    await f.close();
  }
});

test('unit flags, maintenance, conflicting allocations and physical handoff are rechecked; no replacement unit is selected', async () => {
  for (const hazard of [
    'inactive',
    'damaged',
    'maintenance',
    'physical',
    'overlap',
  ]) {
    const f = await fixture();
    try {
      const { status, booking } = await f.create();
      const unit = (
        await f.db.pool.query(
          'SELECT unit_id FROM lumora.reservation_units WHERE reservation_id=$1',
          [booking],
        )
      ).rows[0].unit_id;
      await f.allocator.withProduct(product, async ({ client }) => {
        if (hazard === 'inactive')
          await client.query(
            'UPDATE lumora.inventory_units SET is_active=false WHERE id=$1',
            [unit],
          );
        if (hazard === 'damaged')
          await client.query(
            "UPDATE lumora.inventory_units SET condition='DAMAGED' WHERE id=$1",
            [unit],
          );
        if (hazard === 'physical')
          await client.query(
            "UPDATE lumora.reservation_units SET allocation_state='HANDED_OVER',handed_over_at=clock_timestamp() WHERE reservation_id=$1",
            [booking],
          );
        if (hazard === 'maintenance')
          await client.query(
            "INSERT INTO lumora.maintenance_blocks(id,product_id,unit_id,start_date,end_date,status,reason,created_by) SELECT $1,$2,$3,'2090-11-05','2090-11-06','ACTIVE','synthetic hazard',id FROM lumora.users LIMIT 1",
            [randomUUID(), product, unit],
          );
      });
      if (hazard === 'overlap') {
        const other = await f.create();
        // Privileged corruption fixture: official writers reject this conflict.
        await f.allocator.withProduct(product, async ({ client }) => {
          await client.query(
            'UPDATE lumora.reservation_units SET unit_id=$1 WHERE reservation_id=$2',
            [unit, other.booking],
          );
        });
      }
      f.set(status);
      assert.equal((await f.notify(signed(status))).status, 200);
      assert.equal((await state(f))[0].payment, 'PAID_NEEDS_REVIEW');
      assert.equal(
        (
          await f.db.pool.query(
            'SELECT unit_id FROM lumora.reservation_units WHERE reservation_id=$1',
            [booking],
          )
        ).rows[0].unit_id,
        unit,
      );
    } finally {
      await f.close();
    }
  }
});

test('failed final financial audit rolls back confirmation, receipt and dedup; delivery retry succeeds', async () => {
  const f = await fixture();
  try {
    const { status } = await f.create(2);
    await f.db.pool.query(
      "CREATE FUNCTION lumora.fail_notification_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action LIKE 'MIDTRANS_PAYMENT_%' THEN RAISE EXCEPTION 'synthetic audit outage'; END IF; RETURN NEW; END $$; CREATE TRIGGER fail_notification_audit BEFORE INSERT ON lumora.activity_logs FOR EACH ROW EXECUTE FUNCTION lumora.fail_notification_audit()",
    );
    assert.equal((await f.notify(signed(status))).status, 500);
    const [row] = await state(f);
    assert.equal(row.payment, 'PENDING');
    assert.equal(row.held, 2);
    assert.equal(row.booking, 'AWAITING_PAYMENT');
    assert.equal(
      (
        await f.db.pool.query(
          "SELECT count(*)::int n FROM lumora.payment_events WHERE source='WEBHOOK'",
        )
      ).rows[0].n,
      0,
    );
    await f.db.pool.query(
      'DROP TRIGGER fail_notification_audit ON lumora.activity_logs',
    );
    assert.equal((await f.notify(signed(status))).status, 200);
    assert.equal((await state(f))[0].payment, 'PAID');
  } finally {
    await f.close();
  }
});

test('unexpected reversal/refund signals quarantine rental credit and preserve original receipt; no automatic refund or inventory release', async () => {
  for (const signal of ['deny', 'refund', 'partial_refund', 'adverse_fraud']) {
    const f = await fixture();
    try {
      const { status } = await f.create();
      assert.equal((await f.notify(signed(status))).status, 200);
      const [first] = await state(f);
      const reversal =
        signal === 'adverse_fraud'
          ? { ...status, fraud_status: 'deny' }
          : { ...status, transaction_status: signal };
      f.set(reversal);
      assert.equal((await f.notify(signed(reversal))).status, 200);
      const [review] = await state(f);
      assert.equal(review.payment, 'PAID_NEEDS_REVIEW');
      assert.equal(review.booking, 'CONFIRMED');
      assert.equal(review.reserved, 1);
      assert.equal(review.received_at, first.received_at);
      assert.equal(review.net_paid, '0');
      assert.equal(review.unresolved_received_funds, '5000');
      assert.equal(
        (
          await f.db.pool.query(
            'SELECT count(*)::int n FROM lumora.payment_refunds',
          )
        ).rows[0].n,
        0,
      );
      f.set(status);
      await f.notify(signed(status));
      assert.equal((await state(f))[0].payment, 'PAID_NEEDS_REVIEW');
    } finally {
      await f.close();
    }
  }
});

test('missing approved scheduling can record real money only as review; known transaction IDs cannot attach to another attempt', async () => {
  const f = await fixture();
  try {
    const first = await f.create();
    const service = createNotificationService(f.db.pool, fakeMidtrans, {
      merchantId: fakeMidtrans.merchantId,
      status: async () => first.status,
    });
    await service.handle(signed(first.status));
    assert.equal((await state(f))[0].payment, 'PAID_NEEDS_REVIEW');
    const second = await f.create();
    const duplicate = {
      ...second.status,
      transaction_id: first.status.transaction_id,
    };
    f.set(duplicate);
    assert.equal((await f.notify(signed(duplicate))).status, 422);
    assert.equal((await state(f))[1].payment, 'PENDING');
    const unknown = signed({ ...first.status, order_id: 'unknown-order' });
    const gets = f.gets();
    assert.deepEqual((await f.notify(unknown)).body, { received: true });
    assert.equal(f.gets(), gets);
  } finally {
    await f.close();
  }
});
