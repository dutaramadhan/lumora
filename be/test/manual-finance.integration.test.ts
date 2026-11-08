import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { cp, mkdtemp, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import test from 'node:test';
import { createManualFinanceFixture } from './support/manual-finance-fixture.js';
import { createManualFinanceService } from '../src/modules/payments/manual.service.js';
import { product } from './support/snap-fixture.js';
import { createTestDatabase } from './database-harness.js';
import { createDatabase } from '../src/database/pool.js';
import { migrate, migrationsDirectory } from '../scripts/migration-runner.js';

type Fixture = Awaited<ReturnType<typeof createManualFinanceFixture>>;
const receiptPath = (f: Fixture) =>
  `/reservations/${f.bookingId}/manual-payments`;
const requestPath = (id: string) => `/payments/${id}/refunds`;
const verifyPath = (p: string, r: string) =>
  `/payments/${p}/refunds/${r}/verify`;
async function paid(f: Fixture, amount = '10000') {
  const result = await f.post(receiptPath(f), f.receipt(amount));
  assert.equal(result.status, 201);
  return result.body.data.payment.id as string;
}
async function request(
  f: Fixture,
  p: string,
  source = 'MANUAL',
  amount = '1000',
) {
  const result = await f.post(requestPath(p), f.request(source, amount));
  assert.equal(result.status, 201);
  return result.body.data.refund.id as string;
}
async function total(f: Fixture) {
  return (
    await f.db.pool.query(
      'SELECT net_paid::text,verified_refunds::text,unresolved_received_funds::text FROM lumora.reservation_payment_totals WHERE reservation_id=$1',
      [f.bookingId],
    )
  ).rows[0];
}

test('manual-finance migration rolls back failed DDL, replays/down safely and refuses future/populated history', async () => {
  const isolated = await createTestDatabase(),
    db = createDatabase(isolated.url),
    dir = await mkdtemp(join(tmpdir(), 'lumora-manual-finance-')),
    file = '202611080005_manual_finance.sql';
  try {
    for (const name of await readdir(migrationsDirectory))
      if (name.endsWith('.sql') && name < file)
        await cp(join(migrationsDirectory, name), join(dir, name));
    await migrate(isolated.url, 'up', dir);
    await cp(join(migrationsDirectory, file), join(dir, file));
    await db.pool.query(
      'CREATE TABLE lumora.financial_command_keys(id integer)',
    );
    await assert.rejects(migrate(isolated.url, 'up', dir));
    assert.equal(
      (
        await db.pool.query(
          "SELECT count(*)::int n FROM information_schema.columns WHERE table_schema='lumora' AND table_name='payments' AND column_name='receipt_reason'",
        )
      ).rows[0].n,
      0,
    );
    await db.pool.query('DROP TABLE lumora.financial_command_keys');
    await migrate(isolated.url, 'up', dir);
    assert.deepEqual(await migrate(isolated.url, 'up', dir), []);
    await migrate(isolated.url, 'down', dir);
    await migrate(isolated.url, 'up', dir);
    await db.pool.query(
      'CREATE TABLE lumora.future_manual_finance_probe(id integer)',
    );
    await assert.rejects(migrate(isolated.url, 'down', dir));
  } finally {
    await db.close();
    await isolated.drop();
    await rm(dir, { recursive: true, force: true });
  }
});

test('Admin records an exact manual receipt, confirms the original safe units and replays without double counting or key/reference reuse', async () => {
  const f = await createManualFinanceFixture();
  try {
    const input = f.receipt('9007199254740993'),
      key = randomUUID(),
      path = receiptPath(f);
    const created = await f.post(path, input, 'ADMIN', key);
    assert.equal(created.status, 201);
    const p = created.body.data.payment;
    assert.equal(p.amount, '9007199254740993');
    assert.equal(p.status, 'PAID');
    assert.equal(created.headers.get('cache-control'), 'private, no-store');
    const replay = await f.post(path, input, 'OWNER', key);
    assert.equal(replay.status, 200);
    assert.equal(replay.body.data.payment.id, p.id);
    assert.equal(
      (await f.post(path, { ...input, amount: '1' }, 'ADMIN', key)).status,
      409,
    );
    assert.equal(
      (await f.post(path, input)).body.error.code,
      'MANUAL_RECEIPT_ALREADY_RECORDED',
    );
    assert.equal((await total(f)).net_paid, '9007199254740993');
    assert.equal(
      (
        await f.db.pool.query(
          'SELECT status FROM lumora.reservations WHERE id=$1',
          [f.bookingId],
        )
      ).rows[0].status,
      'CONFIRMED',
    );
    assert.equal(
      (
        await f.db.pool.query(
          "SELECT count(*)::int n FROM lumora.reservation_units WHERE reservation_id=$1 AND allocation_state='RESERVED'",
          [f.bookingId],
        )
      ).rows[0].n,
      2,
    );
    assert.equal(
      (
        await f.db.pool.query(
          'SELECT created_by FROM lumora.payments WHERE id=$1',
          [p.id],
        )
      ).rows[0].created_by,
      f.adminId,
    );
  } finally {
    await f.close();
  }
});

test('manual receipt validation requires actual positive integer amount, method, time, reference/evidence and confirmation; unsafe evidence is rejected', async () => {
  const f = await createManualFinanceFixture();
  try {
    const input = f.receipt();
    for (const patch of [
      { amount: 1000 },
      { amount: '0' },
      { amount: '-1' },
      { kind: 'DEPOSIT' },
      { kind: ['DP'] },
      { confirmed_received: false },
      { received_at: '2026-02-30T00:00:00Z' },
      { received_at: new Date(Date.now() + 3600000).toISOString() },
      { reference: undefined },
      { method: '' },
      { reason: '' },
      { status: 'PAID' },
    ])
      assert.equal(
        (await f.post(receiptPath(f), { ...input, ...patch })).status,
        400,
      );
    const media = await f.image('PRODUCT');
    assert.equal(
      (await f.post(receiptPath(f), { ...input, evidence_id: media.id }))
        .status,
      400,
    );
    assert.equal(
      (await f.post(receiptPath(f), { ...input, evidence_id: randomUUID() }))
        .status,
      400,
    );
    assert.equal((await total(f)).net_paid, '0');
  } finally {
    await f.close();
  }
});

test('evidence-only receipts retain immutable private links and reason; archived proof cannot authorize new money', async () => {
  const f = await createManualFinanceFixture();
  try {
    const image = await f.image(),
      input = { ...f.receipt(), reference: undefined, evidence_id: image.id };
    const result = await f.post(receiptPath(f), input);
    assert.equal(result.status, 201);
    const p = result.body.data.payment.id;
    assert.equal(
      (
        await f.db.pool.query(
          'SELECT evidence_id FROM lumora.payments WHERE id=$1',
          [p],
        )
      ).rows[0].evidence_id,
      image.id,
    );
    await assert.rejects(
      f.db.pool.query(
        'UPDATE lumora.payments SET evidence_id=NULL WHERE id=$1',
        [p],
      ),
    );
    await assert.rejects(
      f.db.pool.query(
        "UPDATE lumora.payments SET receipt_reason='rewrite' WHERE id=$1",
        [p],
      ),
    );
    await f.db.pool.query(
      'UPDATE lumora.media_objects SET archived=true WHERE id=$1',
      [image.id],
    );
    assert.equal((await f.post(receiptPath(f), input)).status, 400);
  } finally {
    await f.close();
  }
});

test('expired/unsafe/insufficient initial money is recorded as review, never an unpaid override or replacement allocation', async () => {
  for (const hazard of ['damage', 'partial', 'missing-policy', 'cancelled']) {
    const f = await createManualFinanceFixture();
    try {
      if (hazard === 'damage')
        await f.allocator.withProduct(product, async ({ client }) => {
          await client.query(
            "UPDATE lumora.inventory_units SET condition='DAMAGED'",
          );
        });
      if (hazard === 'cancelled')
        await f.allocator.withProduct(product, async ({ client }) => {
          await client.query(
            "UPDATE lumora.reservations SET status='CANCELLED' WHERE id=$1",
            [f.bookingId],
          );
          await client.query(
            "UPDATE lumora.reservation_units SET allocation_state='RELEASED' WHERE reservation_id=$1",
            [f.bookingId],
          );
        });
      const service =
        hazard === 'missing-policy'
          ? await createManualFinanceService(f.db.pool)
          : f.finance;
      const result = await service.receipt(
        f.admin,
        f.bookingId,
        f.receipt(hazard === 'partial' ? '1' : '10000'),
        randomUUID(),
      );
      assert.equal(result.payment.status, 'PAID_NEEDS_REVIEW');
      assert.equal((await total(f)).net_paid, '0');
      assert.equal(
        (
          await f.db.pool.query(
            'SELECT status FROM lumora.reservations WHERE id=$1',
            [f.bookingId],
          )
        ).rows[0].status,
        hazard === 'cancelled' ? 'CANCELLED' : 'AWAITING_PAYMENT',
      );
    } finally {
      await f.close();
    }
  }
});

test('anonymous/customer cookies, bad Origin/CSRF and Admin refund authority cannot mutate financial state', async () => {
  const f = await createManualFinanceFixture();
  try {
    const input = f.receipt();
    assert.equal((await f.post(receiptPath(f), input, 'NONE')).status, 401);
    assert.equal(
      (
        await f.post(receiptPath(f), input, 'NONE', randomUUID(), {
          Cookie: 'lumora_booking=' + 'a'.repeat(64),
        })
      ).status,
      401,
    );
    for (const h of [
      { Origin: 'https://attacker.test' },
      { 'X-CSRF-Token': 'bad' },
    ])
      assert.equal(
        (await f.post(receiptPath(f), input, 'OWNER', randomUUID(), h)).status,
        403,
      );
    const p = await paid(f);
    assert.equal(
      (await f.post(requestPath(p), f.request(), 'ADMIN')).status,
      403,
    );
    const r = await request(f, p);
    assert.equal(
      (await f.post(verifyPath(p, r), f.proof(), 'ADMIN')).status,
      403,
    );
    assert.equal((await total(f)).verified_refunds, '0');
  } finally {
    await f.close();
  }
});

test('partial/full manual refunds require separate explicit verification and preserve the original receipt and allocation', async () => {
  const f = await createManualFinanceFixture();
  try {
    const p = await paid(f),
      before = (
        await f.db.pool.query(
          'SELECT status,version FROM lumora.reservations WHERE id=$1',
          [f.bookingId],
        )
      ).rows[0];
    const a = await request(f, p),
      proof = f.proof(),
      key = randomUUID();
    assert.equal((await total(f)).net_paid, '10000');
    assert.equal((await total(f)).verified_refunds, '0');
    const verified = await f.post(verifyPath(p, a), proof, 'OWNER', key);
    assert.equal(verified.status, 200);
    assert.equal(verified.body.data.refund.verified_by, f.user);
    assert.equal((await total(f)).net_paid, '9000');
    assert.equal(
      (await f.post(verifyPath(p, a), proof, 'OWNER', key)).status,
      200,
    );
    assert.equal(
      (
        await f.post(
          verifyPath(p, a),
          { ...proof, reference: 'changed' },
          'OWNER',
          key,
        )
      ).status,
      409,
    );
    const b = await request(f, p, 'MANUAL', '9000');
    assert.equal((await f.post(verifyPath(p, b), f.proof())).status, 200);
    assert.equal((await total(f)).net_paid, '0');
    assert.equal((await total(f)).verified_refunds, '10000');
    const row = (
      await f.db.pool.query(
        'SELECT amount,status FROM lumora.payments WHERE id=$1',
        [p],
      )
    ).rows[0];
    assert.deepEqual(row, { amount: '10000', status: 'PAID' });
    assert.deepEqual(
      (
        await f.db.pool.query(
          'SELECT status,version FROM lumora.reservations WHERE id=$1',
          [f.bookingId],
        )
      ).rows[0],
      before,
    );
  } finally {
    await f.close();
  }
});

test('concurrent refund requests reserve budget and verification cannot overdraw or reuse an actual proof', async () => {
  const f = await createManualFinanceFixture();
  try {
    const p = await paid(f),
      input = f.request('MANUAL', '6000');
    const results = await Promise.all([
      f.post(requestPath(p), input),
      f.post(requestPath(p), { ...input, reference: 'another-request' }),
    ]);
    assert.deepEqual(results.map((x) => x.status).sort(), [201, 409]);
    const r = results.find((x) => x.status === 201)!.body.data.refund.id,
      proof = f.proof();
    await f.post(verifyPath(p, r), proof);
    const next = await request(f, p, 'MANUAL', '4000');
    assert.equal(
      (await f.post(verifyPath(p, next), proof)).body.error.code,
      'REFUND_PROOF_ALREADY_RECORDED',
    );
    assert.equal((await total(f)).verified_refunds, '6000');
  } finally {
    await f.close();
  }
});

test('same refund command/verification in competing services counts only once and cannot be rebound', async () => {
  const f = await createManualFinanceFixture();
  try {
    const p = await paid(f),
      body = f.request(),
      key = randomUUID();
    const both = await Promise.all([
      f.post(requestPath(p), body, 'OWNER', key),
      f.post(requestPath(p), body, 'OWNER', key),
    ]);
    assert.deepEqual(both.map((v) => v.status).sort(), [200, 201]);
    const r = both[0]!.body.data.refund.id,
      proof = f.proof(),
      verifyKey = randomUUID();
    const second = await createManualFinanceService(f.db.pool);
    await Promise.all([
      f.finance.verify(f.owner, p, r, proof, verifyKey),
      second.verify(f.owner, p, r, proof, verifyKey),
    ]);
    assert.equal((await total(f)).verified_refunds, '1000');
    assert.equal(
      (await f.post(requestPath(p), { ...body, amount: '2' }, 'OWNER', key))
        .status,
      409,
    );
  } finally {
    await f.close();
  }
});

test('manual pending cancellation releases only budget, not a verified refund or external provider liability', async () => {
  const f = await createManualFinanceFixture();
  try {
    const p = await paid(f),
      r = await request(f, p, 'MANUAL', '10000'),
      path = `/payments/${p}/refunds/${r}/cancel`,
      body = { reason: 'No transfer performed', confirmed_not_disbursed: true },
      key = randomUUID();
    assert.equal((await f.post(path, body, 'OWNER', key)).status, 200);
    assert.equal((await f.post(path, body, 'OWNER', key)).status, 200);
    assert.equal((await total(f)).net_paid, '10000');
    assert.equal((await f.post(verifyPath(p, r), f.proof())).status, 409);
    const next = await request(f, p, 'MANUAL', '10000');
    await f.post(verifyPath(p, next), f.proof());
    assert.equal(
      (await f.post(`/payments/${p}/refunds/${next}/cancel`, body)).status,
      409,
    );
  } finally {
    await f.close();
  }
});

test('booking cancellation creates no refund movement and does not erase manual receipts', async () => {
  const f = await createManualFinanceFixture();
  try {
    await paid(f);
    await f.allocator.withProduct(product, async ({ client }) => {
      await client.query(
        "UPDATE lumora.reservations SET status='CANCELLED' WHERE id=$1",
        [f.bookingId],
      );
      await client.query(
        "UPDATE lumora.reservation_units SET allocation_state='RELEASED' WHERE reservation_id=$1",
        [f.bookingId],
      );
    });
    assert.equal((await total(f)).net_paid, '10000');
    assert.equal((await total(f)).verified_refunds, '0');
    assert.equal(
      (
        await f.db.pool.query(
          'SELECT count(*)::int n FROM lumora.payment_refunds',
        )
      ).rows[0].n,
      0,
    );
  } finally {
    await f.close();
  }
});

test('provider refund uses specific bank-confirmed id/key/amount and server identity outside Product locks; repeats never send funds', async () => {
  const f = await createManualFinanceFixture(true);
  try {
    const p = f.gatewayPayment!,
      r = await request(f, p, 'MIDTRANS');
    f.hook(async () => {
      await f.allocator.withProduct(product, async () => {});
    });
    assert.equal((await f.post(verifyPath(p, r))).status, 200);
    assert.equal((await total(f)).net_paid, '9000');
    assert.equal(f.gets(), 1);
    assert.equal((await f.post(verifyPath(p, r))).status, 200);
    assert.equal(f.gets(), 1);
    assert.equal(
      (await f.post(requestPath(p), f.request('MIDTRANS'))).status,
      409,
    );
  } finally {
    await f.close();
  }
});

test('unconfirmed/mismatched/unavailable provider evidence keeps refund PENDING and money unchanged; request/cancel cannot assert provider completion', async () => {
  const f = await createManualFinanceFixture(true);
  try {
    const p = f.gatewayPayment!,
      r = await request(f, p, 'MIDTRANS'),
      path = verifyPath(p, r);
    f.mode('unconfirmed');
    assert.equal((await f.post(path)).status, 409);
    assert.equal((await total(f)).verified_refunds, '0');
    f.mode('unavailable');
    assert.equal((await f.post(path)).status, 503);
    f.mode('confirmed');
    f.patch({ merchant_id: 'WRONG' });
    assert.equal((await f.post(path)).status, 422);
    f.patch({});
    assert.equal((await f.post(path, { verified: true })).status, 400);
    assert.equal(
      (
        await f.post(`/payments/${p}/refunds/${r}/cancel`, {
          confirmed_not_disbursed: true,
          reason: 'unsafe local cancel',
        })
      ).status,
      409,
    );
    assert.equal((await total(f)).net_paid, '10000');
    assert.equal((await f.post(path)).status, 200);
  } finally {
    await f.close();
  }
});

test('fresh Owner role is required again after provider I/O and after waiting for Product', async () => {
  const f = await createManualFinanceFixture(true);
  try {
    const p = f.gatewayPayment!,
      r = await request(f, p, 'MIDTRANS');
    f.hook(async () => {
      await f.db.pool.query(
        "UPDATE lumora.users SET role='ADMIN' WHERE id=$1",
        [f.user],
      );
    });
    assert.equal((await f.post(verifyPath(p, r))).status, 403);
    assert.equal((await total(f)).verified_refunds, '0');
    let operation!: ReturnType<typeof f.finance.receipt>;
    await f.allocator.withProduct(product, async ({ client }) => {
      operation = f.finance.receipt(
        f.admin,
        f.bookingId,
        f.receipt(),
        randomUUID(),
      );
      await client.query(
        'UPDATE lumora.users SET is_active=false WHERE id=$1',
        [f.adminId],
      );
    });
    await assert.rejects(operation, /AUTHENTICATION_REQUIRED/);
  } finally {
    await f.close();
  }
});

test('failed receipt/refund audit rolls back money, confirmation, proof and command keys; retry succeeds', async () => {
  const f = await createManualFinanceFixture();
  try {
    await f.db.pool.query(
      "CREATE FUNCTION lumora.fail_finance_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action IN ('MANUAL_PAYMENT_RECORDED','REFUND_VERIFIED') THEN RAISE EXCEPTION 'synthetic audit outage'; END IF; RETURN NEW; END $$; CREATE TRIGGER fail_finance_audit BEFORE INSERT ON lumora.activity_logs FOR EACH ROW EXECUTE FUNCTION lumora.fail_finance_audit()",
    );
    assert.equal((await f.post(receiptPath(f), f.receipt())).status, 500);
    assert.equal((await total(f)).net_paid, '0');
    assert.equal(
      (
        await f.db.pool.query(
          'SELECT status FROM lumora.reservations WHERE id=$1',
          [f.bookingId],
        )
      ).rows[0].status,
      'AWAITING_PAYMENT',
    );
    await f.db.pool.query(
      'ALTER TABLE lumora.activity_logs DISABLE TRIGGER fail_finance_audit',
    );
    const p = await paid(f),
      r = await request(f, p);
    await f.db.pool.query(
      'ALTER TABLE lumora.activity_logs ENABLE TRIGGER fail_finance_audit',
    );
    const proof = f.proof(),
      key = randomUUID();
    assert.equal(
      (await f.post(verifyPath(p, r), proof, 'OWNER', key)).status,
      500,
    );
    assert.equal((await total(f)).verified_refunds, '0');
    assert.equal(
      (
        await f.db.pool.query(
          'SELECT count(*)::int n FROM lumora.financial_command_keys',
        )
      ).rows[0].n,
      0,
    );
    await f.db.pool.query(
      'DROP TRIGGER fail_finance_audit ON lumora.activity_logs',
    );
    assert.equal(
      (await f.post(verifyPath(p, r), proof, 'OWNER', key)).status,
      200,
    );
  } finally {
    await f.close();
  }
});
