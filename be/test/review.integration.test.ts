import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { cp, mkdtemp, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createReviewFixture } from './support/review-fixture.js';
import { createReviewService } from '../src/modules/payments/review.service.js';
import { createNotificationService } from '../src/modules/payments/notification.service.js';
import { createMidtransSandboxAdapter } from '../src/modules/payments/midtrans.adapter.js';
import { fakeMidtrans, product } from './support/snap-fixture.js';
import { createTestDatabase } from './database-harness.js';
import { createDatabase } from '../src/database/pool.js';
import { migrate, migrationsDirectory } from '../scripts/migration-runner.js';

type Fixture = Awaited<ReturnType<typeof createReviewFixture>>;
async function state(f: Fixture) {
  return f.review.detail(f.owner, f.bookingId);
}
async function resolve(f: Fixture, action = 'REBOOK', key = randomUUID()) {
  return f.review.resolve(
    f.owner,
    f.bookingId,
    f.resolution((await state(f)).state_token, action),
    key,
  );
}
async function fullRefund(f: Fixture, payment: string, amount = '10000') {
  const r = await f.finance.request(
    f.owner,
    payment,
    f.request('MANUAL', amount),
    randomUUID(),
  );
  await f.finance.verify(
    f.owner,
    payment,
    r.refund.id,
    f.proof(),
    randomUUID(),
  );
  return r.refund.id;
}

test('review migration failure is atomic, replay/down/up is safe and future/populated history blocks down', async () => {
  const isolated = await createTestDatabase(),
    db = createDatabase(isolated.url),
    dir = await mkdtemp(join(tmpdir(), 'lumora-review-')),
    file = '202611080006_payment_review.sql';
  try {
    for (const name of await readdir(migrationsDirectory))
      if (name.endsWith('.sql') && name < file)
        await cp(join(migrationsDirectory, name), join(dir, name));
    await migrate(isolated.url, 'up', dir);
    await cp(join(migrationsDirectory, file), join(dir, file));
    await db.pool.query(
      'CREATE TABLE lumora.payment_review_resolutions(id integer)',
    );
    await assert.rejects(migrate(isolated.url, 'up', dir));
    await db.pool.query('DROP TABLE lumora.payment_review_resolutions');
    await migrate(isolated.url, 'up', dir);
    assert.deepEqual(await migrate(isolated.url, 'up', dir), []);
    await migrate(isolated.url, 'down', dir);
    await migrate(isolated.url, 'up', dir);
    await db.pool.query('CREATE TABLE lumora.future_review_probe(id integer)');
    await assert.rejects(migrate(isolated.url, 'down', dir));
  } finally {
    await db.close();
    await isolated.drop();
    await rm(dir, { recursive: true, force: true });
  }
});

test('late money is listed privately, remains unconfirmed and Owner explicitly rebooks the original agreement atomically', async () => {
  const f = await createReviewFixture();
  try {
    const p = await f.late(),
      before = await state(f);
    assert.equal(before.reservation.status, 'EXPIRED');
    assert.equal(before.balance.net_paid, '0');
    assert.equal(before.balance.unresolved_received_funds, '10000');
    const list = await f.http();
    assert.equal(list.status, 200);
    assert.equal(list.body.data.items.length, 1);
    assert.equal(list.headers.get('cache-control'), 'private, no-store');
    const detail = await f.http('/' + f.bookingId);
    assert.equal(detail.status, 200);
    assert.ok(!JSON.stringify(detail.body).includes('081111'));
    assert.ok(!JSON.stringify(detail.body).includes('snap_token'));
    const result = await f.http(
      '/' + f.bookingId + '/resolve',
      f.resolution(before.state_token),
    );
    assert.equal(result.status, 201);
    assert.equal(result.body.data.case.state, 'RESOLVED');
    assert.equal(result.body.data.case.reservation.status, 'CONFIRMED');
    assert.equal(result.body.data.case.balance.net_paid, '10000');
    assert.equal(
      result.body.data.case.balance.gross_verified_received,
      '10000',
    );
    assert.equal(result.body.data.case.payments[0].id, p);
    assert.ok(
      result.body.data.case.units.every(
        (u: { allocation_state: string }) => u.allocation_state === 'RESERVED',
      ),
    );
    const history = (
      await f.db.pool.query('SELECT * FROM lumora.payment_review_resolutions')
    ).rows[0];
    assert.equal(history.actor_id, f.user);
    assert.equal(history.context.payments[0], p);
    assert.equal(history.context.before.status, 'EXPIRED');
    await assert.rejects(
      f.db.pool.query(
        "UPDATE lumora.payment_review_resolutions SET reason='erase'",
      ),
    );
    await assert.rejects(migrate(f.isolated.url, 'down'));
  } finally {
    await f.close();
  }
});

test('same-key replay never re-allocates, changed payload conflicts and concurrent service instances produce one outcome', async () => {
  const f = await createReviewFixture();
  try {
    await f.late();
    const body = f.resolution((await state(f)).state_token),
      key = randomUUID();
    const other = await createReviewService(
      f.db.pool,
      undefined,
      undefined,
      f.allocator,
    );
    const [a, b] = await Promise.all([
      f.review.resolve(f.owner, f.bookingId, body, key),
      other.resolve(f.owner, f.bookingId, body, key),
    ]);
    assert.equal(a.resolution_id, b.resolution_id);
    assert.equal(Number(a.replayed) + Number(b.replayed), 1);
    await f.db.pool.query(
      "UPDATE lumora.inventory_units SET condition='DAMAGED'",
    );
    const replay = await other.resolve(f.owner, f.bookingId, body, key);
    assert.equal(replay.replayed, true);
    await assert.rejects(
      other.resolve(f.owner, f.bookingId, { ...body, reason: 'Changed' }, key),
      { code: 'IDEMPOTENCY_KEY_REUSED' },
    );
    assert.equal(
      (
        await f.db.pool.query(
          'SELECT count(*)::int n FROM lumora.payment_review_resolutions',
        )
      ).rows[0].n,
      1,
    );
  } finally {
    await f.close();
  }
});

test('refund resolution requires fully verified refunds, preserves receipt history and never cancels or releases inventory', async () => {
  const f = await createReviewFixture();
  try {
    const p = await f.late();
    await assert.rejects(resolve(f, 'REFUND'), {
      code: 'VERIFIED_FULL_REFUND_REQUIRED',
    });
    const pending = await f.finance.request(
      f.owner,
      p,
      f.request('MANUAL', '4000'),
      randomUUID(),
    );
    await assert.rejects(resolve(f, 'REFUND'), { code: 'REFUND_PENDING' });
    await f.finance.verify(
      f.owner,
      p,
      pending.refund.id,
      f.proof(),
      randomUUID(),
    );
    await assert.rejects(resolve(f, 'REFUND'), {
      code: 'VERIFIED_FULL_REFUND_REQUIRED',
    });
    const refund = await fullRefund(f, p, '6000');
    const result = await resolve(f, 'REFUND');
    assert.equal(result.case.state, 'RESOLVED');
    assert.equal(result.case.reservation.status, 'EXPIRED');
    assert.equal(result.case.balance.verified_refunds, '10000');
    assert.equal(result.case.balance.gross_verified_received, '10000');
    assert.equal(result.case.payments[0]!.status, 'PAID_NEEDS_REVIEW');
    assert.ok(
      result.case.units.every((u) => u.allocation_state === 'RELEASED'),
    );
    assert.ok(
      (
        await f.db.pool.query(
          'SELECT context FROM lumora.payment_review_resolutions',
        )
      ).rows[0].context.refunds.includes(refund),
    );
  } finally {
    await f.close();
  }
});

test('new financial evidence reopens a resolved case and stale optimistic tokens cannot hide it', async () => {
  const f = await createReviewFixture();
  try {
    const p = await f.late();
    await fullRefund(f, p);
    await resolve(f, 'REFUND');
    const prior = await state(f);
    assert.equal(prior.state, 'RESOLVED');
    await f.finance.receipt(
      f.owner,
      f.bookingId,
      f.receipt('5000'),
      randomUUID(),
    );
    const current = await state(f);
    assert.equal(current.state, 'OPEN');
    assert.notEqual(prior.state_token, current.state_token);
    await assert.rejects(
      f.review.resolve(
        f.owner,
        f.bookingId,
        f.resolution(prior.state_token, 'REFUND'),
        randomUUID(),
      ),
      { code: 'REVIEW_CASE_CHANGED' },
    );
    assert.equal((await state(f)).balance.unresolved_received_funds, '5000');
  } finally {
    await f.close();
  }
});

test('quantity two contention uses shared allocation and cannot partially rebook or credit unsafe stock', async () => {
  const f = await createReviewFixture();
  try {
    await f.late();
    const body = f.resolution((await state(f)).state_token);
    const [a, b] = await Promise.allSettled([
      f.review.resolve(f.owner, f.bookingId, body, randomUUID()),
      f.service.checkout(f.input(1), randomUUID()),
    ]);
    assert.equal([a, b].filter((v) => v.status === 'fulfilled').length, 1);
    assert.equal([a, b].filter((v) => v.status === 'rejected').length, 1);
    const overlap = await f.db.pool.query(
      `SELECT count(*)::int n FROM lumora.reservation_units a JOIN lumora.reservation_units b ON a.unit_id=b.unit_id AND a.reservation_id<b.reservation_id JOIN lumora.reservations r ON r.id=a.reservation_id JOIN lumora.reservations s ON s.id=b.reservation_id WHERE a.allocation_state<>'RELEASED' AND b.allocation_state<>'RELEASED' AND r.status NOT IN ('EXPIRED','CANCELLED') AND s.status NOT IN ('EXPIRED','CANCELLED') AND r.rental_start<s.rental_end AND s.rental_start<r.rental_end`,
    );
    assert.equal(overlap.rows[0].n, 0);
  } finally {
    await f.close();
  }
});

test('damage, maintenance, delayed inspection, missing policy and insufficient net funds retain review atomically', async () => {
  for (const mode of [
    'damage',
    'maintenance',
    'inspection',
    'policy',
    'funds',
  ]) {
    const f = await createReviewFixture();
    try {
      const p = await f.late();
      if (mode === 'damage')
        await f.db.pool.query(
          "UPDATE lumora.inventory_units SET condition='DAMAGED' WHERE id=(SELECT id FROM lumora.inventory_units ORDER BY id LIMIT 1)",
        );
      if (mode === 'maintenance')
        await f.db.pool.query(
          "INSERT INTO lumora.maintenance_blocks(id,product_id,unit_id,start_date,end_date,status,reason,created_by) SELECT $1,product_id,id,'2090-11-05','2090-11-06','ACTIVE','Synthetic block',$2 FROM lumora.inventory_units ORDER BY id LIMIT 1",
          [randomUUID(), f.user],
        );
      if (mode === 'inspection') {
        const prior = await f.service.checkout(
          {
            ...f.input(1),
            rental_start: '2090-11-01',
            rental_end: '2090-11-02',
            event: { date: '2090-11-01' },
          },
          randomUUID(),
        );
        await f.db.pool.query(
          "UPDATE lumora.reservations SET status='ON_RENT' WHERE id=$1",
          [prior.receipt.reservation_id],
        );
        await f.db.pool.query(
          "UPDATE lumora.reservation_units SET allocation_state='RETURNED_PENDING_INSPECTION',handed_over_at=clock_timestamp()-interval '2 days',returned_at=clock_timestamp()-interval '1 day' WHERE reservation_id=$1",
          [prior.receipt.reservation_id],
        );
      }
      if (mode === 'funds') await fullRefund(f, p, '1000');
      const service =
        mode === 'policy' ? await createReviewService(f.db.pool) : f.review;
      await assert.rejects(
        service.resolve(
          f.owner,
          f.bookingId,
          f.resolution((await state(f)).state_token),
          randomUUID(),
        ),
        {
          code:
            mode === 'policy'
              ? 'BUSINESS_CONFIGURATION_REQUIRED'
              : mode === 'funds'
                ? 'INITIAL_PAYMENT_REQUIRED'
                : 'INVENTORY_NOT_AVAILABLE',
        },
      );
      assert.equal((await state(f)).reservation.status, 'EXPIRED');
      assert.equal((await state(f)).balance.net_paid, '0');
      assert.equal(
        (
          await f.db.pool.query(
            'SELECT count(*)::int n FROM lumora.payment_review_resolutions',
          )
        ).rows[0].n,
        0,
      );
    } finally {
      await f.close();
    }
  }
});

test('cancelled, past, amended and handed-over agreements cannot be resurrected through review', async () => {
  for (const mode of ['cancelled', 'past', 'amended', 'physical']) {
    const f = await createReviewFixture();
    try {
      await f.late();
      if (mode === 'cancelled')
        await f.db.pool.query(
          "UPDATE lumora.reservations SET status='CANCELLED' WHERE id=$1",
          [f.bookingId],
        );
      if (mode === 'past')
        await f.db.pool.query(
          "UPDATE lumora.reservations SET rental_start='2020-11-05',rental_end='2020-11-06' WHERE id=$1",
          [f.bookingId],
        );
      if (mode === 'amended')
        await f.db.pool.query(
          "UPDATE lumora.reservations SET rental_start='2090-11-06',rental_end='2090-11-07' WHERE id=$1",
          [f.bookingId],
        );
      if (mode === 'physical')
        await f.db.pool.query(
          'UPDATE lumora.reservation_units SET handed_over_at=clock_timestamp(),returned_at=clock_timestamp(),inspection_cleared_at=clock_timestamp() WHERE reservation_id=$1',
          [f.bookingId],
        );
      await assert.rejects(resolve(f), { code: 'REBOOK_NOT_ELIGIBLE' });
    } finally {
      await f.close();
    }
  }
});

test('Owner-only reads/commands enforce authentication, CSRF, input bounds, private evidence and fresh roles', async () => {
  const f = await createReviewFixture();
  try {
    await f.late();
    const body = f.resolution((await state(f)).state_token);
    assert.equal((await f.http('', undefined, 'NONE')).status, 401);
    assert.equal((await f.http('', undefined, 'ADMIN')).status, 403);
    assert.equal(
      (await f.http('/' + f.bookingId + '/resolve', body, 'ADMIN')).status,
      403,
    );
    assert.equal(
      (
        await f.http(
          '/' + f.bookingId + '/resolve',
          body,
          'OWNER',
          randomUUID(),
          { 'X-CSRF-Token': 'bad' },
        )
      ).status,
      403,
    );
    assert.equal(
      (
        await f.http(
          '/' + f.bookingId + '/resolve',
          body,
          'OWNER',
          randomUUID(),
          { Origin: 'https://evil.test' },
        )
      ).status,
      403,
    );
    assert.equal((await f.http('/' + randomUUID())).status, 404);
    assert.equal((await f.http('?after=bad')).status, 400);
    assert.equal((await f.http('?limit=999')).status, 400);
    assert.equal(
      (
        await f.http('/' + f.bookingId + '/resolve', {
          ...body,
          status: 'PAID',
        })
      ).status,
      400,
    );
    const image = await f.image('PRODUCT');
    await assert.rejects(
      f.review.resolve(
        f.owner,
        f.bookingId,
        { ...body, evidence_id: image.id },
        randomUUID(),
      ),
      { code: 'INVALID_EVIDENCE' },
    );
    await f.db.pool.query("UPDATE lumora.users SET role='ADMIN' WHERE id=$1", [
      f.user,
    ]);
    await assert.rejects(
      f.review.resolve(f.owner, f.bookingId, body, randomUUID()),
      { code: 'ACCESS_DENIED' },
    );
  } finally {
    await f.close();
  }
});

test('failed audit rolls back allocation, classification and key, allowing an identical retry', async () => {
  const f = await createReviewFixture();
  try {
    await f.late();
    const body = f.resolution((await state(f)).state_token),
      key = randomUUID();
    await f.db.pool.query(
      "CREATE FUNCTION lumora.fail_review_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action='PAYMENT_REVIEW_REBOOK' THEN RAISE EXCEPTION 'synthetic audit failure'; END IF; RETURN NEW; END $$; CREATE TRIGGER fail_review_audit BEFORE INSERT ON lumora.activity_logs FOR EACH ROW EXECUTE FUNCTION lumora.fail_review_audit()",
    );
    await assert.rejects(f.review.resolve(f.owner, f.bookingId, body, key));
    assert.equal((await state(f)).state_token, body.expected_token);
    assert.equal((await state(f)).balance.net_paid, '0');
    await f.db.pool.query(
      'DROP TRIGGER fail_review_audit ON lumora.activity_logs',
    );
    const result = await f.review.resolve(f.owner, f.bookingId, body, key);
    assert.equal(result.replayed, false);
    assert.equal(result.case.state, 'RESOLVED');
  } finally {
    await f.close();
  }
});

test('provider rebook uses fresh bounded GET outside Product lock and fails closed for refund/fraud/mismatch/outage', async () => {
  const f = await createReviewFixture(true);
  try {
    await f.db.pool.query(
      "UPDATE lumora.payments SET status='PAID_NEEDS_REVIEW'",
    );
    const p = (await f.db.pool.query('SELECT * FROM lumora.payments')).rows[0];
    const status = {
      order_id: p.provider_order_id,
      transaction_id: p.provider_transaction_id,
      merchant_id: fakeMidtrans.merchantId,
      gross_amount: '10000.00',
      status_code: '200',
      transaction_status: 'settlement',
      payment_type: 'credit_card',
      fraud_status: 'accept',
      settlement_time: '2026-11-08 09:00:00',
    };
    let patch: Record<string, unknown> = {},
      calls = 0,
      mode = 'ok';
    const adapter = createMidtransSandboxAdapter(
      fakeMidtrans,
      async (_url, init) => {
        assert.equal(init?.method, 'GET');
        calls++;
        const c = await f.db.pool.connect();
        try {
          await c.query('BEGIN');
          assert.equal(
            (
              await c.query(
                'SELECT id FROM lumora.products WHERE id=$1 FOR UPDATE NOWAIT',
                [product],
              )
            ).rowCount,
            1,
          );
          await c.query('ROLLBACK');
        } finally {
          c.release();
        }
        if (mode === 'outage') return Response.json({}, { status: 503 });
        return Response.json({ ...status, ...patch });
      },
    );
    const service = await createReviewService(
      f.db.pool,
      fakeMidtrans,
      adapter,
      f.allocator,
    );
    for (const [change, code] of [
      [{ transaction_status: 'partial_refund' }, 'PAYMENT_REVIEW_UNRESOLVED'],
      [{ fraud_status: 'challenge' }, 'PAYMENT_REVIEW_UNRESOLVED'],
      [{ gross_amount: '9999.00' }, 'PAYMENT_VERIFICATION_MISMATCH'],
    ] as const) {
      patch = change;
      await assert.rejects(
        service.resolve(
          f.owner,
          f.bookingId,
          f.resolution((await state(f)).state_token),
          randomUUID(),
        ),
        { code },
      );
    }
    patch = {};
    mode = 'outage';
    await assert.rejects(
      service.resolve(
        f.owner,
        f.bookingId,
        f.resolution((await state(f)).state_token),
        randomUUID(),
      ),
      { code: 'PAYMENT_VERIFICATION_UNAVAILABLE' },
    );
    mode = 'ok';
    const body = f.resolution((await state(f)).state_token),
      key = randomUUID();
    const result = await service.resolve(f.owner, f.bookingId, body, key);
    assert.equal(result.case.state, 'RESOLVED');
    const count = calls;
    await service.resolve(f.owner, f.bookingId, body, key);
    assert.equal(calls, count);
  } finally {
    await f.close();
  }
});

test('post-provider role/evidence changes fence stale work and new refund signals reopen the case', async () => {
  const f = await createReviewFixture(true);
  try {
    await f.db.pool.query(
      "UPDATE lumora.payments SET status='PAID_NEEDS_REVIEW'",
    );
    const p = (await f.db.pool.query('SELECT * FROM lumora.payments')).rows[0];
    const status = {
      order_id: p.provider_order_id,
      transaction_id: p.provider_transaction_id,
      merchant_id: fakeMidtrans.merchantId,
      gross_amount: '10000.00',
      status_code: '200',
      transaction_status: 'settlement',
      payment_type: 'credit_card',
      fraud_status: 'accept',
      settlement_time: '2026-11-08 09:00:00',
    };
    let change = 'role';
    const adapter = createMidtransSandboxAdapter(fakeMidtrans, async () => {
      if (change === 'role')
        await f.db.pool.query(
          "UPDATE lumora.users SET role='ADMIN' WHERE id=$1",
          [f.user],
        );
      if (change === 'evidence')
        await f.finance.request(
          f.owner,
          p.id,
          f.request('MANUAL', '1000'),
          randomUUID(),
        );
      return Response.json(status);
    });
    const service = await createReviewService(
      f.db.pool,
      fakeMidtrans,
      adapter,
      f.allocator,
    );
    await assert.rejects(
      service.resolve(
        f.owner,
        f.bookingId,
        f.resolution((await state(f)).state_token),
        randomUUID(),
      ),
      { code: 'ACCESS_DENIED' },
    );
    await f.db.pool.query("UPDATE lumora.users SET role='OWNER' WHERE id=$1", [
      f.user,
    ]);
    change = 'evidence';
    await assert.rejects(
      service.resolve(
        f.owner,
        f.bookingId,
        f.resolution((await state(f)).state_token),
        randomUUID(),
      ),
      { code: 'REVIEW_CASE_CHANGED' },
    );
    const pending = (
      await f.db.pool.query('SELECT id FROM lumora.payment_refunds')
    ).rows[0].id;
    await f.finance.cancel(
      f.owner,
      p.id,
      pending,
      { confirmed_not_disbursed: true, reason: 'Synthetic no transfer' },
      randomUUID(),
    );
    change = 'none';
    await service.resolve(
      f.owner,
      f.bookingId,
      f.resolution((await state(f)).state_token),
      randomUUID(),
    );
    await createNotificationService(
      f.db.pool,
      fakeMidtrans,
      adapter,
      f.allocator,
    ).applyStatus(p.provider_order_id, {
      ...status,
      transaction_status: 'partial_refund',
    });
    assert.equal((await state(f)).state, 'OPEN');
    assert.equal((await state(f)).balance.net_paid, '0');
  } finally {
    await f.close();
  }
});

test('unpaid exhausted task, uncertain provider capability and pending refunds cannot be dismissed as resolved', async () => {
  const f = await createReviewFixture();
  try {
    await f.db.pool.query(
      "INSERT INTO lumora.payment_reconciliation_tasks(reservation_id,state,attempts,next_run_at,last_reason) VALUES($1,'REVIEW',8,NULL,'ATTEMPTS_EXHAUSTED')",
      [f.bookingId],
    );
    assert.equal((await state(f)).state, 'OPEN');
    await assert.rejects(resolve(f, 'REFUND'), {
      code: 'VERIFIED_RECEIPT_REQUIRED',
    });
    await f.late();
    await f.db.pool.query(
      "INSERT INTO lumora.payments(id,reservation_id,source,kind,amount,command_scope,key_digest,request_digest,provider_order_id,merchant_id) VALUES($1,$2,'MIDTRANS','DP',10000,'INITIAL_RENTAL_PAYMENT',$3,$3,$4,$5)",
      [
        randomUUID(),
        f.bookingId,
        'a'.repeat(64),
        'uncertain-' + randomUUID(),
        fakeMidtrans.merchantId,
      ],
    );
    await assert.rejects(resolve(f, 'REFUND'), {
      code: 'PAYMENT_RECONCILIATION_REQUIRED',
    });
  } finally {
    await f.close();
  }
});

test('detail bounds event output but its optimistic token covers the complete immutable history', async () => {
  const f = await createReviewFixture();
  try {
    const payment = await f.late();
    await f.db.pool.query(
      `INSERT INTO lumora.payment_events(id,payment_id,event_digest,source,outcome,reason_code,created_at)
      SELECT gen_random_uuid(),$1,encode(sha256(convert_to('review-pagination-'||n::text,'UTF8')),'hex'),'RECONCILIATION','IGNORED','DUPLICATE',clock_timestamp() FROM generate_series(1,60) n`,
      [payment],
    );
    const before = await state(f);
    assert.equal(before.events.length, 50);
    assert.equal(before.events_truncated, true);
    await f.db.pool.query(
      `INSERT INTO lumora.payment_events(id,payment_id,event_digest,source,outcome,reason_code,created_at)
      VALUES($1,$2,$3,'RECONCILIATION','AMBIGUOUS','REVIEW_REQUIRED',clock_timestamp()-interval '10 days')`,
      [randomUUID(), payment, 'e'.repeat(64)],
    );
    const after = await state(f);
    assert.deepEqual(after.events, before.events);
    assert.notEqual(after.state_token, before.state_token);
    await assert.rejects(
      f.review.resolve(
        f.owner,
        f.bookingId,
        f.resolution(before.state_token),
        randomUUID(),
      ),
      { code: 'REVIEW_CASE_CHANGED' },
    );
  } finally {
    await f.close();
  }
});

test('case list uses stable UUID cursors with a fixed 25-item page and excludes ordinary bookings', async () => {
  const f = await createReviewFixture();
  try {
    assert.equal((await f.review.list(f.owner, undefined)).items.length, 0);
    await f.late();
    for (let day = 1; day <= 26; day++) {
      const start = `2091-01-${String(day).padStart(2, '0')}`,
        end = `2091-01-${String(day + 1).padStart(2, '0')}`;
      const result = await f.service.checkout(
        {
          ...f.input(1),
          rental_start: start,
          rental_end: end,
          event: { date: start },
        },
        randomUUID(),
      );
      await f.db.pool.query(
        "INSERT INTO lumora.payment_reconciliation_tasks(reservation_id,state,attempts,next_run_at,last_reason) VALUES($1,'REVIEW',8,NULL,'ATTEMPTS_EXHAUSTED')",
        [result.receipt.reservation_id],
      );
    }
    const page = await f.review.list(f.owner, undefined);
    assert.equal(page.items.length, 25);
    assert.ok(page.next_cursor);
    const next = await f.review.list(f.owner, page.next_cursor);
    assert.equal(next.items.length, 2);
    assert.equal(next.next_cursor, null);
    assert.equal(
      new Set([...page.items, ...next.items].map((i) => i.reservation.id)).size,
      27,
    );
  } finally {
    await f.close();
  }
});
