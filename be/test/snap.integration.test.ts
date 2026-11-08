import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { cp, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  createSnapFixture,
  fakeMidtrans,
  product,
} from './support/snap-fixture.js';
import { createCheckoutService } from '../src/modules/reservations/checkout.service.js';
import { createSnapService } from '../src/modules/payments/snap.service.js';
import { createMidtransSandboxAdapter } from '../src/modules/payments/midtrans.adapter.js';
import { createSnapRepository } from '../src/modules/payments/snap.repository.js';
import { createTestDatabase } from './database-harness.js';
import { createDatabase } from '../src/database/pool.js';
import { migrate, migrationsDirectory } from '../scripts/migration-runner.js';

const session = {
  token: '11111111-1111-4111-8111-111111111111',
  redirect_url:
    'https://app.sandbox.midtrans.com/snap/v4/redirection/22222222-2222-4222-8222-222222222222',
};
const response = () =>
  Response.json(
    { ...session, private_provider_payload: 'never-forward' },
    { status: 201 },
  );
async function counts(f: Awaited<ReturnType<typeof createSnapFixture>>) {
  return (
    await f.db.pool
      .query(`SELECT (SELECT count(*) FROM lumora.reservations) bookings,(SELECT count(*) FROM lumora.payments) payments,
    (SELECT count(*) FROM lumora.reservation_units WHERE allocation_state='HELD') held,(SELECT count(*) FROM lumora.checkout_idempotency_keys) keys`)
  ).rows[0];
}
test('Snap migration rolls back failed DDL, preserves empty foundation through down/replay and refuses later tables', async () => {
  const isolated = await createTestDatabase(),
    db = createDatabase(isolated.url),
    dir = await mkdtemp(join(tmpdir(), 'lumora-snap-before-'));
  const file = '202611080002_snap_initiation.sql';
  try {
    for (const name of await readdir(migrationsDirectory))
      if (name.endsWith('.sql') && name < file)
        await cp(join(migrationsDirectory, name), join(dir, name));
    await migrate(isolated.url, 'up', dir);
    await cp(join(migrationsDirectory, file), join(dir, file));
    await db.pool.query('CREATE TABLE lumora.payment_initiations(id integer)');
    await assert.rejects(migrate(isolated.url, 'up', dir));
    await db.pool.query('DROP TABLE lumora.payment_initiations');
    await migrate(isolated.url, 'up', dir);
    assert.deepEqual(await migrate(isolated.url, 'up', dir), []);
    await migrate(isolated.url, 'down', dir);
    await migrate(isolated.url, 'up', dir);
    await db.pool.query('CREATE TABLE lumora.future_snap_probe(id integer)');
    await assert.rejects(migrate(isolated.url, 'down', dir));
  } finally {
    await db.close();
    await isolated.drop();
    await rm(dir, { recursive: true, force: true });
  }
});
test('booking, exact hold and unique attempt commit before Snap HTTP; provider has no inventory DB locks and public result omits private fields', async () => {
  let calls = 0;
  const f: Awaited<ReturnType<typeof createSnapFixture>> =
    await createSnapFixture(async (_url, init) => {
      calls++;
      assert.deepEqual(await counts(f), {
        bookings: '1',
        payments: '1',
        held: '2',
        keys: '1',
      });
      const lock = await f.db.pool.connect();
      try {
        await lock.query('BEGIN');
        await lock.query("SET LOCAL lock_timeout='250ms'");
        await lock.query(
          'SELECT id FROM lumora.products WHERE id=$1 FOR UPDATE',
          [product],
        );
        await lock.query('ROLLBACK');
      } finally {
        lock.release();
      }
      const body = JSON.parse(String(init?.body));
      assert.equal(body.transaction_details.gross_amount, 10000);
      assert.deepEqual(body.enabled_payments, ['bca_va']);
      assert.equal(body.expiry.duration, 30);
      assert.doesNotMatch(
        String(init?.body),
        /Synthetic Snap guest|whatsapp|deposit/,
      );
      return response();
    });
  try {
    const key = randomUUID(),
      result = await f.post(f.input(2), key);
    assert.equal(result.status, 201);
    assert.equal(result.body.data.payment.integration_status, 'READY');
    assert.equal(result.body.data.payment.status, 'PENDING');
    assert.equal(result.body.data.payment.snap_token, session.token);
    assert.doesNotMatch(
      JSON.stringify(result.body),
      /private_provider_payload|merchant_id|SYNTHETIC-MERCHANT|serverKey|user_id/,
    );
    const again = await f.post(f.input(2), key);
    assert.equal(again.status, 200);
    assert.deepEqual(again.body.data, result.body.data);
    assert.equal(calls, 1);
    assert.equal(
      (
        await f.db.pool.query(
          "SELECT count(*) FROM lumora.payments p JOIN lumora.reservations r ON r.id=p.reservation_id WHERE p.expires_at=r.hold_expires_at AND r.hold_expires_at=r.created_at+interval '30 minutes' AND p.verified_at IS NULL",
        )
      ).rows[0].count,
      '1',
    );
    assert.equal(
      (await f.post({ ...f.input(2), quantity: 1 }, key)).body.error.code,
      'IDEMPOTENCY_KEY_REUSED',
    );
    assert.equal(calls, 1);
    await assert.rejects(migrate(f.isolated.url, 'down'));
  } finally {
    await f.close();
  }
});
test('simultaneous same-key callers send one Snap POST; retry uses the stored session and independent unavailable checkout creates no attempt', async () => {
  let release!: () => void,
    entered!: () => void,
    calls = 0;
  const gate = new Promise<void>((resolve) => {
      release = resolve;
    }),
    ready = new Promise<void>((resolve) => {
      entered = resolve;
    });
  const f = await createSnapFixture(async () => {
    calls++;
    entered();
    await gate;
    return response();
  });
  let first: ReturnType<typeof f.post> | undefined;
  try {
    const key = randomUUID();
    first = f.post(f.input(2), key);
    await ready;
    const second = await f.post(f.input(2), key);
    assert.equal(second.status, 502);
    assert.equal(calls, 1);
    release();
    assert.equal((await first).status, 201);
    const duplicate = await f.post(f.input(2), key);
    assert.equal(duplicate.status, 200);
    assert.equal(calls, 1);
    const unavailable = await f.post(f.input());
    assert.equal(unavailable.status, 409);
    assert.equal(unavailable.body.error.code, 'INVENTORY_NOT_AVAILABLE');
    assert.deepEqual(await counts(f), {
      bookings: '1',
      payments: '1',
      held: '2',
      keys: '1',
    });
  } finally {
    release();
    await first?.catch(() => {});
    await f.close();
  }
});
test('definitive first-send authentication rejection compensates the hold atomically but keeps attempt/key/audit history', async () => {
  let calls = 0;
  const f = await createSnapFixture(async () => {
    calls++;
    return Response.json(
      { error_messages: ['private provider key invalid'] },
      { status: 401 },
    );
  });
  try {
    const key = randomUUID(),
      result = await f.post(f.input(), key);
    assert.equal(result.status, 502);
    assert.equal(result.body.error.code, 'PAYMENT_PROVIDER_UNAVAILABLE');
    assert.doesNotMatch(
      JSON.stringify(result.body),
      /private provider key invalid/,
    );
    const row = (
      await f.db.pool.query(
        'SELECT r.status reservation,p.status payment,i.state FROM lumora.payments p JOIN lumora.reservations r ON r.id=p.reservation_id JOIN lumora.payment_initiations i ON i.payment_id=p.id',
      )
    ).rows[0];
    assert.deepEqual(row, {
      reservation: 'CANCELLED',
      payment: 'FAILED',
      state: 'COMPENSATED',
    });
    assert.equal((await counts(f)).held, '0');
    assert.equal((await f.post(f.input(), key)).status, 409);
    assert.equal(calls, 1);
    assert.equal(
      (
        await f.db.pool.query(
          "SELECT count(*) FROM lumora.activity_logs WHERE action='SNAP_CREATION_COMPENSATED'",
        )
      ).rows[0].count,
      '1',
    );
  } finally {
    await f.close();
  }
});
for (const mode of ['timeout', '400', 'malformed'] as const)
  test(`ambiguous ${mode} preserves one order and tracked hold; authenticated status 404 never authorizes release`, async () => {
    let creates = 0,
      observations = 0;
    const f = await createSnapFixture(
      async (url, init) => {
        if (String(url).includes('/status')) {
          observations++;
          return Response.json({ status_code: '404' }, { status: 404 });
        }
        creates++;
        if (mode === '400')
          return Response.json(
            { error_messages: ['duplicate or private validation details'] },
            { status: 400 },
          );
        if (mode === 'malformed')
          return Response.json(
            { token: 'bad', redirect_url: 'https://evil.test' },
            { status: 201 },
          );
        return new Promise<Response>((_resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('fallback')), 500);
          init!.signal!.addEventListener('abort', () => {
            clearTimeout(timer);
            reject(new Error('private timeout'));
          });
        });
      },
      fakeMidtrans,
      mode === 'timeout' ? 40 : 5000,
    );
    try {
      const key = randomUUID(),
        one = await f.post(f.input(), key);
      assert.equal(one.status, 502);
      assert.equal((await f.post(f.input(), key)).status, 502);
      assert.equal(creates, 1);
      assert.equal(observations, 1);
      assert.deepEqual(await counts(f), {
        bookings: '1',
        payments: '1',
        held: '1',
        keys: '1',
      });
      const row = (
        await f.db.pool.query(
          'SELECT i.state,i.last_observation,i.next_check_at,p.status,p.verified_at FROM lumora.payment_initiations i JOIN lumora.payments p ON p.id=i.payment_id',
        )
      ).rows[0];
      assert.equal(row.state, 'UNKNOWN');
      assert.equal(row.last_observation, 'NOT_FOUND');
      assert.ok(row.next_check_at);
      assert.equal(row.status, 'PENDING');
      assert.equal(row.verified_at, null);
      await f.post(f.input(), key);
      assert.equal(
        observations,
        1,
        'retry is throttled by the durable observation schedule',
      );
    } finally {
      await f.close();
    }
  });
test('a committed stale SENDING marker survives another service instance and is reconciled without resending the provider POST', async () => {
  let posts = 0;
  const f = await createSnapFixture(async (_url, init) => {
    if (init?.method === 'POST') posts++;
    return Response.json({ status_code: '404' }, { status: 404 });
  });
  try {
    const interrupted = await createCheckoutService(f.db.pool, f.allocator, {
      prepare: f.snap.prepare,
      initiate: async () => {
        throw new Error('simulated process loss before dispatch');
      },
    });
    await assert.rejects(interrupted.checkout(f.input(), randomUUID()));
    const id = (await f.db.pool.query('SELECT id FROM lumora.payments')).rows[0]
      .id as string;
    await createSnapRepository(f.db.pool).claim(id);
    await f.db.pool.query(
      "UPDATE lumora.payment_initiations SET next_check_at=clock_timestamp()-interval '1 second'",
    );
    const restarted = await createSnapService(
      f.db.pool,
      fakeMidtrans,
      createMidtransSandboxAdapter(fakeMidtrans, async () =>
        Response.json({ status_code: '404' }, { status: 404 }),
      ),
    );
    await restarted.reconcile(id);
    assert.equal(posts, 0);
    assert.equal((await counts(f)).held, '1');
    assert.equal(
      (await f.db.pool.query('SELECT state FROM lumora.payment_initiations'))
        .rows[0].state,
      'UNKNOWN',
    );
    await assert.rejects(
      f.db.pool.query(
        "UPDATE lumora.payment_initiations SET state='NEW',dispatch_id=NULL,sent_at=NULL WHERE payment_id=$1",
        [id],
      ),
    );
  } finally {
    await f.close();
  }
});
test('final audit failure withholds the session, stores recoverable private evidence and never sends a duplicate Snap request', async () => {
  let calls = 0;
  const f: Awaited<ReturnType<typeof createSnapFixture>> =
    await createSnapFixture(async (url) => {
      if (String(url).includes('/status'))
        return Response.json({ status_code: '404' }, { status: 404 });
      calls++;
      await f.db.pool.query(
        'ALTER TABLE lumora.activity_logs RENAME TO snap_test_private_audit',
      );
      return response();
    });
  try {
    const key = randomUUID(),
      result = await f.post(f.input(), key);
    assert.equal(result.status, 502);
    assert.doesNotMatch(
      JSON.stringify(result.body),
      /snap_test_private_audit|INSERT|11111111/,
    );
    await f.db.pool.query(
      'ALTER TABLE lumora.snap_test_private_audit RENAME TO activity_logs',
    );
    assert.equal(
      (
        await f.db.pool.query(
          'SELECT state,snap_token FROM lumora.payment_initiations',
        )
      ).rows[0].state,
      'UNKNOWN',
    );
    await f.post(f.input(), key);
    assert.equal(calls, 1);
    assert.equal((await counts(f)).held, '1');
  } finally {
    await f.close();
  }
});
test('a reservation changed during the unlocked provider call is not resurrected and its Snap session is not exposed', async () => {
  const f: Awaited<ReturnType<typeof createSnapFixture>> =
    await createSnapFixture(async () => {
      await f.allocator.withProduct(product, async (tx) => {
        await tx.client.query('SELECT id FROM lumora.reservations FOR UPDATE');
        await tx.client.query(
          "UPDATE lumora.reservations SET status='CANCELLED'",
        );
        await tx.client.query(
          "UPDATE lumora.reservation_units SET allocation_state='RELEASED'",
        );
      });
      return response();
    });
  try {
    const result = await f.post();
    assert.equal(result.status, 502);
    assert.doesNotMatch(
      JSON.stringify(result.body),
      /11111111-1111|redirect_url/,
    );
    assert.equal((await counts(f)).held, '0');
    assert.equal(
      (await f.db.pool.query('SELECT state FROM lumora.payment_initiations'))
        .rows[0].state,
      'UNKNOWN',
    );
  } finally {
    await f.close();
  }
});
test('sandbox credentials do not bypass production/default scheduling gates and failed prepare/audit rolls the entire booking back', async () => {
  let calls = 0;
  const f = await createSnapFixture(async () => {
    calls++;
    return response();
  });
  try {
    const disabled = await createCheckoutService(f.db.pool, undefined, f.snap);
    await assert.rejects(
      disabled.checkout(f.input(), randomUUID()),
      (error) =>
        !!error &&
        typeof error === 'object' &&
        'code' in error &&
        error.code === 'CHECKOUT_NOT_READY',
    );
    await f.db.pool.query(
      'ALTER TABLE lumora.activity_logs RENAME TO snap_test_private_audit',
    );
    assert.equal((await f.post()).status, 500);
    assert.equal(calls, 0);
    assert.deepEqual(await counts(f), {
      bookings: '0',
      payments: '0',
      held: '0',
      keys: '0',
    });
  } finally {
    await f.close();
  }
});

test('adding a provider never retroactively charges a legacy hold-only checkout replay', async () => {
  let calls = 0;
  const f = await createSnapFixture(async () => {
    calls++;
    return response();
  });
  try {
    const legacy = await createCheckoutService(f.db.pool, f.allocator),
      key = randomUUID();
    const original = await legacy.checkout(f.input(), key);
    assert.equal(original.receipt.payment.integration_status, 'NOT_INTEGRATED');
    const replay = await f.post(f.input(), key);
    assert.equal(replay.status, 503);
    assert.equal(replay.body.error.code, 'CHECKOUT_NOT_READY');
    assert.equal(calls, 0);
    assert.equal((await counts(f)).payments, '0');
  } finally {
    await f.close();
  }
});

test('a verified manual receipt during provider I/O prevents exposing a second initial payment session', async () => {
  const f: Awaited<ReturnType<typeof createSnapFixture>> =
    await createSnapFixture(async () => {
      await f.allocator.withProduct(product, async (tx) => {
        const booking = (
          await tx.client.query('SELECT id FROM lumora.reservations FOR UPDATE')
        ).rows[0].id;
        const actor = (
          await tx.client.query('SELECT id FROM lumora.users LIMIT 1')
        ).rows[0].id;
        const id = randomUUID(),
          digest = () =>
            createHash('sha256').update(randomUUID()).digest('hex');
        // Privileged fixture supplies already verified facts, not the #43 API.
        await tx.client.query(
          "INSERT INTO lumora.payments(id,reservation_id,source,kind,amount,command_scope,key_digest,request_digest,created_by,method,reference,received_at) VALUES($1,$2,'MANUAL','DP',5000,'MANUAL_RENTAL_PAYMENT',$3,$4,$5,'BANK_TRANSFER','synthetic-manual-reference',clock_timestamp())",
          [id, booking, digest(), digest(), actor],
        );
        await tx.client.query(
          "UPDATE lumora.payments SET status='PAID',verified_at=clock_timestamp(),verification_reference='synthetic-manual-proof' WHERE id=$1",
          [id],
        );
      });
      return response();
    });
  try {
    const result = await f.post();
    assert.equal(result.status, 502);
    assert.doesNotMatch(JSON.stringify(result.body), /snap_token|redirect_url/);
    assert.equal(
      (await f.db.pool.query('SELECT state FROM lumora.payment_initiations'))
        .rows[0].state,
      'UNKNOWN',
    );
  } finally {
    await f.close();
  }
});
