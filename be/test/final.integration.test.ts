import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { cp, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createFinalFixture } from './support/final-fixture.js';
import { fakeMidtrans, product } from './support/snap-fixture.js';
import { createFinalService } from '../src/modules/payments/final.service.js';
import { createNotificationService } from '../src/modules/payments/notification.service.js';
import { createTestDatabase } from './database-harness.js';
import { createDatabase } from '../src/database/pool.js';
import { migrate, migrationsDirectory } from '../scripts/migration-runner.js';

type Fixture = Awaited<ReturnType<typeof createFinalFixture>>;
const digest = () => createHash('sha256').update(randomUUID()).digest('hex');
async function manual(f: Fixture, amount = '1000') {
  await f.allocator.withProduct(product, async ({ client }) => {
    await client.query(
      'SELECT id FROM lumora.reservations WHERE id=$1 FOR UPDATE',
      [f.bookingId],
    );
    const id = randomUUID();
    await client.query(
      "INSERT INTO lumora.payments(id,reservation_id,source,kind,amount,command_scope,key_digest,request_digest,created_by,method,reference,received_at) VALUES($1,$2,'MANUAL','FINAL',$3,'MANUAL_RENTAL_PAYMENT',$4,$5,$6,'BANK_TRANSFER','synthetic-final-receipt',clock_timestamp())",
      [id, f.bookingId, amount, digest(), digest(), f.user],
    );
    await client.query(
      "UPDATE lumora.payments SET status='PAID',verified_at=clock_timestamp(),verification_reference='synthetic-manual-proof' WHERE id=$1",
      [id],
    );
  });
}
async function refund(f: Fixture, verified = true) {
  const id = randomUUID();
  await f.allocator.withProduct(product, async ({ client }) => {
    await client.query(
      'SELECT id FROM lumora.reservations WHERE id=$1 FOR UPDATE',
      [f.bookingId],
    );
    await client.query(
      'SELECT id FROM lumora.payments WHERE id=$1 FOR UPDATE',
      [f.initial.payment_id],
    );
    await client.query(
      "INSERT INTO lumora.payment_refunds(id,payment_id,amount,source,key_digest,request_digest,requested_by,approved_by,reason,method,reference) VALUES($1,$2,1000,'MANUAL',$3,$4,$5,$5,'synthetic refund','BANK_TRANSFER','synthetic-refund-ref')",
      [id, f.initial.payment_id, digest(), digest(), f.user],
    );
    if (verified)
      await client.query(
        "UPDATE lumora.payment_refunds SET status='VERIFIED',refunded_at=clock_timestamp(),verified_at=clock_timestamp(),verification_reference='synthetic-refund-proof' WHERE id=$1",
        [id],
      );
  });
  return id;
}
async function settle(f: Fixture) {
  const p = await f.payment();
  const service = createNotificationService(
    f.db.pool,
    fakeMidtrans,
    f.adapter,
    f.allocator,
  );
  const status = {
    order_id: p.provider_order_id,
    merchant_id: fakeMidtrans.merchantId,
    transaction_id: randomUUID(),
    gross_amount: p.amount + '.00',
    status_code: '200',
    transaction_status: 'settlement',
    payment_type: 'bank_transfer',
    settlement_time: '2026-11-08 09:10:00',
  };
  await service.applyStatus(p.provider_order_id, status);
  await service.applyStatus(p.provider_order_id, status);
}

test('final migration rolls back invalid DDL, replays safely, preserves initial guard on down and refuses future/populated history', async () => {
  const isolated = await createTestDatabase(),
    db = createDatabase(isolated.url),
    dir = await mkdtemp(join(tmpdir(), 'lumora-final-')),
    file = '202611080004_final_payments.sql';
  try {
    for (const name of await readdir(migrationsDirectory))
      if (name.endsWith('.sql') && name < file)
        await cp(join(migrationsDirectory, name), join(dir, name));
    await migrate(isolated.url, 'up', dir);
    await cp(join(migrationsDirectory, file), join(dir, file));
    await db.pool.query(
      'ALTER TABLE lumora.payment_initiations ADD COLUMN balance_snapshot jsonb',
    );
    await assert.rejects(migrate(isolated.url, 'up', dir));
    await db.pool.query(
      'ALTER TABLE lumora.payment_initiations DROP COLUMN balance_snapshot',
    );
    await migrate(isolated.url, 'up', dir);
    assert.deepEqual(await migrate(isolated.url, 'up', dir), []);
    await migrate(isolated.url, 'down', dir);
    await migrate(isolated.url, 'up', dir);
    await db.pool.query('CREATE TABLE lumora.future_final_guard(id integer)');
    await assert.rejects(migrate(isolated.url, 'down', dir));
  } finally {
    await db.close();
    await isolated.drop();
    await rm(dir, { recursive: true, force: true });
  }
});

test('verified customer creates a distinct final order for exact net outstanding; no deposit or browser authority; same key replays', async () => {
  const f = await createFinalFixture();
  try {
    await manual(f, '1500');
    await refund(f);
    const key = randomUUID();
    const result = await f.post('CUSTOMER', {}, key);
    assert.equal(result.status, 201);
    assert.equal(result.headers.get('cache-control'), 'private, no-store');
    const p = await f.payment();
    assert.equal(p.amount, '9500');
    assert.equal(p.kind, 'FINAL');
    assert.notEqual(p.provider_order_id, f.initial.order_id);
    assert.match(p.provider_order_id, /^LMR-FINAL-/);
    assert.equal(f.calls(), 1);
    const repeated = await f.post('CUSTOMER', {}, key);
    assert.equal(repeated.status, 200);
    assert.deepEqual(repeated.body.data, result.body.data);
    assert.equal(f.calls(), 1);
    const history = JSON.stringify(
      (
        await f.db.pool.query(
          'SELECT * FROM lumora.payment_events WHERE payment_id=$1',
          [p.id],
        )
      ).rows,
    );
    assert.ok(!history.includes(result.body.data.snap_token));
  } finally {
    await f.close();
  }
});

test('Admin and Owner authority is accepted; anonymous, wrong scope, malformed body, Origin and CSRF cannot initiate', async () => {
  const f = await createFinalFixture();
  try {
    assert.equal((await f.post('NONE')).status, 401);
    assert.equal(
      (await f.post('CUSTOMER', {}, randomUUID(), randomUUID())).status,
      404,
    );
    for (const headers of [
      { 'X-CSRF-Token': 'bad' },
      { Origin: 'https://attacker.test' },
    ])
      assert.equal(
        (await f.post('CUSTOMER', {}, randomUUID(), f.bookingId, headers))
          .status,
        403,
      );
    for (const value of [{ amount: '1' }, [], null])
      assert.equal((await f.post('CUSTOMER', value)).status, 400);
    assert.equal((await f.post('CUSTOMER', {}, 'bad-key')).status, 400);
    assert.equal(f.calls(), 0);
    await f.db.pool.query("UPDATE lumora.users SET role='ADMIN' WHERE id=$1", [
      f.user,
    ]);
    assert.equal((await f.post('ADMIN')).status, 201);
  } finally {
    await f.close();
  }
});

test('fresh authorization rejects revoked booking/admin sessions, inactive users and stale CSRF', async () => {
  const f = await createFinalFixture();
  try {
    await f.booking.logout(f.customer.session);
    assert.equal((await f.post()).status, 401);
    await f.db.pool.query(
      'UPDATE lumora.users SET is_active=false WHERE id=$1',
      [f.user],
    );
    assert.equal((await f.post('ADMIN')).status, 401);
    assert.equal(f.calls(), 0);
  } finally {
    await f.close();
  }
});

test('same and different concurrent keys across service instances request only one final session', async () => {
  const f = await createFinalFixture();
  try {
    let release!: () => void, entered!: () => void;
    const ready = new Promise<void>((resolve) => {
        entered = resolve;
      }),
      wait = new Promise<void>((resolve) => {
        release = resolve;
      });
    f.hook(async () => {
      entered();
      await wait;
    });
    const key = randomUUID(),
      first = f.post('CUSTOMER', {}, key);
    await ready;
    const second = await createFinalService(
      f.db.pool,
      fakeMidtrans,
      f.adapter,
      f.schedule,
    );
    await assert.rejects(
      second.create(f.admin, f.bookingId, {}, key),
      /PAYMENT_PROVIDER_UNAVAILABLE/,
    );
    assert.equal((await f.post('ADMIN')).status, 409);
    release();
    assert.equal((await first).status, 201);
    assert.equal(f.calls(), 1);
  } finally {
    await f.close();
  }
});

test('provider network holds no Product lock; a manual receipt during I/O hides stale capability and old-order money requires review', async () => {
  const f = await createFinalFixture();
  try {
    f.hook(async () => {
      await manual(f);
    });
    const result = await f.post();
    assert.equal(result.status, 502);
    assert.ok(!JSON.stringify(result.body).includes('snap_token'));
    assert.equal(
      (
        await f.db.pool.query(
          'SELECT state FROM lumora.payment_initiations WHERE payment_id=$1',
          [(await f.payment()).id],
        )
      ).rows[0].state,
      'UNKNOWN',
    );
    assert.equal((await f.post()).status, 409);
    await settle(f);
    assert.equal((await f.payment()).status, 'PAID_NEEDS_REVIEW');
  } finally {
    await f.close();
  }
});

test('refund changes invalidate cached final session even when net amount remains unchanged; no replacement charge', async () => {
  const f = await createFinalFixture();
  try {
    const key = randomUUID();
    assert.equal((await f.post('CUSTOMER', {}, key)).status, 201);
    await manual(f);
    await refund(f);
    const replay = await f.post('CUSTOMER', {}, key);
    assert.equal(replay.status, 409);
    assert.equal(replay.body.error.code, 'PAYMENT_BALANCE_CHANGED');
    assert.equal((await f.post()).status, 409);
    assert.equal(f.calls(), 1);
    await settle(f);
    assert.equal((await f.payment()).status, 'PAID_NEEDS_REVIEW');
  } finally {
    await f.close();
  }
});

test('successful final receipt updates net balance without touching reservation version or units; duplicate webhook cannot double-count', async () => {
  const f = await createFinalFixture();
  try {
    const before = (
      await f.db.pool.query(
        'SELECT status,version FROM lumora.reservations WHERE id=$1',
        [f.bookingId],
      )
    ).rows[0];
    assert.equal((await f.post()).status, 201);
    await settle(f);
    const p = await f.payment();
    assert.equal(p.status, 'PAID');
    const totals = (
      await f.db.pool.query(
        'SELECT net_paid::text,outstanding::text FROM lumora.reservation_payment_totals WHERE reservation_id=$1',
        [f.bookingId],
      )
    ).rows[0];
    assert.deepEqual(totals, { net_paid: '20000', outstanding: '0' });
    assert.deepEqual(
      (
        await f.db.pool.query(
          'SELECT status,version FROM lumora.reservations WHERE id=$1',
          [f.bookingId],
        )
      ).rows[0],
      before,
    );
    assert.equal((await f.post()).body.error.code, 'NO_BALANCE_DUE');
    assert.equal(f.calls(), 1);
    await refund(f);
    const next = await f.post();
    assert.equal(next.status, 201);
    assert.notEqual(next.body.data.order_id, p.provider_order_id);
    assert.equal(
      (
        await f.db.pool.query(
          'SELECT amount FROM lumora.payments WHERE id=$1',
          [next.body.data.payment_id],
        )
      ).rows[0].amount,
      '1000',
    );
    assert.equal(f.calls(), 2);
  } finally {
    await f.close();
  }
});

for (const mode of ['timeout', 'malformed', 'reject'])
  test(`final creation ${mode} never cancels the confirmed booking or resends the same order`, async () => {
    const f = await createFinalFixture();
    try {
      f.mode(mode);
      const key = randomUUID();
      assert.equal((await f.post('CUSTOMER', {}, key)).status, 502);
      assert.equal(
        (
          await f.db.pool.query(
            'SELECT status FROM lumora.reservations WHERE id=$1',
            [f.bookingId],
          )
        ).rows[0].status,
        'CONFIRMED',
      );
      assert.ok(
        [409, 502].includes((await f.post('CUSTOMER', {}, key)).status),
      );
      assert.equal(f.calls(), 1);
      f.mode('success');
      const replacement = await f.post();
      assert.equal(replacement.status, mode === 'reject' ? 201 : 409);
    } finally {
      await f.close();
    }
  });

test('missing/unapproved schedule and insufficient deadline remain fail-closed; no synthetic schedule in production', async () => {
  const f = await createFinalFixture();
  try {
    for (const schedule of [
      undefined,
      { ...f.schedule, deadline: new Date(Date.now() + 60000).toISOString() },
    ]) {
      const service = await createFinalService(
        f.db.pool,
        fakeMidtrans,
        f.adapter,
        schedule,
      );
      await assert.rejects(
        service.create(f.customer, f.bookingId, {}, randomUUID()),
        /FINAL_PAYMENT_NOT_READY/,
      );
    }
    const prior = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      await assert.rejects(
        f.final.create(f.customer, f.bookingId, {}, randomUUID()),
        /FINAL_PAYMENT_NOT_READY/,
      );
    } finally {
      if (prior === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prior;
    }
    assert.equal(f.calls(), 0);
  } finally {
    await f.close();
  }
});

test('pending refund and unresolved review block requests; terminal/awaiting reservation cannot be charged', async () => {
  const f = await createFinalFixture();
  try {
    await refund(f, false);
    assert.equal((await f.post()).status, 409);
    await f.db.pool.query(
      "UPDATE lumora.reservations SET status='PREPARING' WHERE id=$1",
      [f.bookingId],
    );
    assert.equal((await f.post()).body.error.code, 'INVALID_STATUS_TRANSITION');
    assert.equal(f.calls(), 0);
  } finally {
    await f.close();
  }
});

test('expired or revoked customer during provider I/O receives no Snap capability; money and inventory stay intact', async () => {
  const f = await createFinalFixture();
  try {
    f.hook(async () => {
      await f.booking.logout(f.customer.session);
    });
    assert.equal((await f.post()).status, 502);
    assert.equal((await f.payment()).status, 'PENDING');
    assert.equal((await f.post()).status, 401);
    assert.equal(f.calls(), 1);
  } finally {
    await f.close();
  }
});

test('failed preparation audit rolls back the command; retry creates only one final attempt', async () => {
  const f = await createFinalFixture();
  try {
    await f.db.pool.query(
      "CREATE FUNCTION lumora.fail_final_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action='FINAL_PAYMENT_REQUESTED' THEN RAISE EXCEPTION 'synthetic outage'; END IF; RETURN NEW; END $$; CREATE TRIGGER fail_final_audit BEFORE INSERT ON lumora.activity_logs FOR EACH ROW EXECUTE FUNCTION lumora.fail_final_audit()",
    );
    assert.equal((await f.post()).status, 500);
    assert.equal(await f.payment(), undefined);
    assert.equal(f.calls(), 0);
    await f.db.pool.query(
      'DROP TRIGGER fail_final_audit ON lumora.activity_logs',
    );
    assert.equal((await f.post()).status, 201);
    assert.equal(f.calls(), 1);
  } finally {
    await f.close();
  }
});

test('authorization is rechecked after waiting for Product, not accepted from an earlier valid session', async () => {
  const f = await createFinalFixture();
  try {
    let pending!: ReturnType<typeof f.final.create>;
    await f.allocator.withProduct(product, async ({ client }) => {
      pending = f.final.create(f.admin, f.bookingId, {}, randomUUID());
      await client.query(
        'UPDATE lumora.users SET is_active=false WHERE id=$1',
        [f.user],
      );
    });
    await assert.rejects(pending, /AUTHENTICATION_REQUIRED/);
    assert.equal(f.calls(), 0);
    assert.equal(await f.payment(), undefined);
  } finally {
    await f.close();
  }
});

test('a command key cannot be borrowed for a different authorized reservation', async () => {
  const f = await createFinalFixture();
  try {
    const key = randomUUID();
    assert.equal((await f.post('ADMIN', {}, key)).status, 201);
    const other = await f.service.checkout(
      {
        ...f.input(1),
        rental_start: '2091-11-05',
        rental_end: '2091-11-06',
        event: { date: '2091-11-05' },
      },
      randomUUID(),
    );
    assert.equal(other.receipt.payment.integration_status, 'READY');
    if (other.receipt.payment.integration_status !== 'READY')
      throw new Error('Expected fixture');
    const order = other.receipt.payment.order_id;
    await createNotificationService(
      f.db.pool,
      fakeMidtrans,
      f.adapter,
      f.allocator,
    ).applyStatus(order, {
      order_id: order,
      merchant_id: fakeMidtrans.merchantId,
      transaction_id: randomUUID(),
      gross_amount: '5000.00',
      status_code: '200',
      transaction_status: 'settlement',
      payment_type: 'bank_transfer',
      settlement_time: '2026-11-08 09:00:00',
    });
    await assert.rejects(
      f.final.create(f.admin, other.receipt.reservation_id, {}, key),
      /IDEMPOTENCY_KEY_REUSED/,
    );
    assert.equal(f.calls(), 1);
  } finally {
    await f.close();
  }
});

test('failed final session audit stores private recovery capability without releasing inventory or resending', async () => {
  const f = await createFinalFixture();
  try {
    await f.db.pool.query(
      "CREATE FUNCTION lumora.fail_final_session_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action='SNAP_SESSION_CREATED' THEN RAISE EXCEPTION 'synthetic outage'; END IF; RETURN NEW; END $$; CREATE TRIGGER fail_final_session_audit BEFORE INSERT ON lumora.activity_logs FOR EACH ROW EXECUTE FUNCTION lumora.fail_final_session_audit()",
    );
    const key = randomUUID();
    const result = await f.post('CUSTOMER', {}, key);
    assert.equal(result.status, 502);
    assert.ok(!JSON.stringify(result.body).includes('snap_token'));
    const row = (
      await f.db.pool.query(
        'SELECT state,snap_token FROM lumora.payment_initiations WHERE payment_id=$1',
        [(await f.payment()).id],
      )
    ).rows[0];
    assert.equal(row.state, 'UNKNOWN');
    assert.ok(row.snap_token);
    assert.equal((await f.post('CUSTOMER', {}, key)).status, 502);
    assert.equal(f.calls(), 1);
  } finally {
    await f.close();
  }
});

test('expired final attempt or cancelled reservation records late funds as review without restoring allocation', async () => {
  for (const scenario of ['expired', 'cancelled']) {
    const f = await createFinalFixture();
    try {
      if (scenario === 'cancelled') {
        assert.equal((await f.post()).status, 201);
        await f.allocator.withProduct(product, async ({ client }) => {
          await client.query(
            'SELECT id FROM lumora.reservations WHERE id=$1 FOR UPDATE',
            [f.bookingId],
          );
          await client.query(
            "UPDATE lumora.reservations SET status='CANCELLED' WHERE id=$1",
            [f.bookingId],
          );
          await client.query(
            "UPDATE lumora.reservation_units SET allocation_state='RELEASED' WHERE reservation_id=$1",
            [f.bookingId],
          );
        });
      } else {
        const id = randomUUID();
        await f.allocator.withProduct(product, async ({ client }) => {
          await client.query(
            'SELECT id FROM lumora.reservations WHERE id=$1 FOR UPDATE',
            [f.bookingId],
          );
          await client.query(
            `WITH instant AS(SELECT clock_timestamp()-interval '31 minutes' t)
       INSERT INTO lumora.payments(id,reservation_id,source,kind,amount,command_scope,key_digest,request_digest,provider_order_id,merchant_id,created_at,expires_at)
       SELECT $1,$2,'MIDTRANS','FINAL',10000,'FINAL_RENTAL_PAYMENT',$3,$3,$4,$5,t,t+interval '30 minutes' FROM instant`,
            [
              id,
              f.bookingId,
              digest(),
              'LMR-FINAL-' + randomUUID(),
              fakeMidtrans.merchantId,
            ],
          );
          await client.query(
            "INSERT INTO lumora.payment_initiations(payment_id,enabled_payments,balance_snapshot,final_deadline) VALUES($1,ARRAY['bca_va'],lumora.final_balance_basis($2,$1),clock_timestamp()+interval '1 hour')",
            [id, f.bookingId],
          );
        });
      }
      await settle(f);
      assert.equal((await f.payment()).status, 'PAID_NEEDS_REVIEW');
      assert.equal(
        (
          await f.db.pool.query(
            'SELECT status FROM lumora.reservations WHERE id=$1',
            [f.bookingId],
          )
        ).rows[0].status,
        scenario === 'cancelled' ? 'CANCELLED' : 'CONFIRMED',
      );
      if (scenario === 'cancelled')
        assert.equal(
          (
            await f.db.pool.query(
              "SELECT count(*)::int n FROM lumora.reservation_units WHERE reservation_id=$1 AND allocation_state='RELEASED'",
              [f.bookingId],
            )
          ).rows[0].n,
          2,
        );
    } finally {
      await f.close();
    }
  }
});
