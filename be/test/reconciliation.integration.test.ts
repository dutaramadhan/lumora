import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { cp, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createReconciliationFixture } from './support/reconciliation-fixture.js';
import { createReconciliationService } from '../src/modules/payments/reconciliation.service.js';
import { fakeMidtrans, product } from './support/snap-fixture.js';
import { createTestDatabase } from './database-harness.js';
import { createDatabase } from '../src/database/pool.js';
import { migrate, migrationsDirectory } from '../scripts/migration-runner.js';

test('reconciliation migration is atomic, repeatable, guarded on populated history and future schema', async () => {
  const isolated = await createTestDatabase(),
    db = createDatabase(isolated.url),
    dir = await mkdtemp(join(tmpdir(), 'lumora-reconciliation-'));
  const file = '202611080003_payment_reconciliation.sql';
  try {
    for (const name of await readdir(migrationsDirectory))
      if (name.endsWith('.sql') && name < file)
        await cp(join(migrationsDirectory, name), join(dir, name));
    await migrate(isolated.url, 'up', dir);
    await cp(join(migrationsDirectory, file), join(dir, file));
    await db.pool.query(
      'CREATE TABLE lumora.payment_reconciliation_tasks(id integer)',
    );
    await assert.rejects(migrate(isolated.url, 'up', dir));
    await db.pool.query('DROP TABLE lumora.payment_reconciliation_tasks');
    await migrate(isolated.url, 'up', dir);
    assert.deepEqual(await migrate(isolated.url, 'up', dir), []);
    await migrate(isolated.url, 'down', dir);
    await migrate(isolated.url, 'up', dir);
    await db.pool.query(
      'CREATE TABLE lumora.future_reconciliation_guard(id integer)',
    );
    await assert.rejects(migrate(isolated.url, 'down', dir));
  } finally {
    await db.close();
    await isolated.drop();
    await rm(dir, { recursive: true, force: true });
  }
});

test('404 alone never releases: close known Snap capability and recheck status before atomic quantity-two expiry; repeat is a no-op', async () => {
  const f = await createReconciliationFixture();
  try {
    const { booking } = await f.expired();
    f.hook(async () => {
      await f.allocator.withProduct(product, async () => {});
    });
    assert.equal(await f.worker.runBatch(), 1);
    const task = await f.task(booking);
    assert.equal(task.state, 'DONE');
    assert.equal(task.last_reason, 'RELEASED');
    assert.equal(f.calls().snap, 1);
    assert.equal(f.calls().get, 2);
    assert.equal(
      (
        await f.db.pool.query(
          'SELECT status FROM lumora.reservations WHERE id=$1',
          [booking],
        )
      ).rows[0].status,
      'EXPIRED',
    );
    assert.equal(
      (
        await f.db.pool.query(
          "SELECT count(*)::int n FROM lumora.reservation_units WHERE reservation_id=$1 AND allocation_state='RELEASED'",
          [booking],
        )
      ).rows[0].n,
      2,
    );
    const before = f.calls();
    assert.equal(await f.worker.runBatch(), 0);
    assert.deepEqual(f.calls(), before);
    assert.equal(
      (
        await f.db.pool.query(
          "SELECT count(*)::int n FROM lumora.activity_logs WHERE object_id=$1 AND action='HOLD_EXPIRED_AFTER_RECONCILIATION'",
          [booking],
        )
      ).rows[0].n,
      1,
    );
  } finally {
    await f.close();
  }
});

test('pending VA is cancelled then authoritatively verified and Snap revoked before release', async () => {
  const f = await createReconciliationFixture();
  try {
    const { booking, payment } = await f.expired();
    f.mode('pending');
    await f.worker.runBatch();
    assert.equal((await f.task(booking)).last_reason, 'RELEASED');
    assert.equal(f.calls().cancel, 1);
    assert.equal(f.calls().snap, 1);
    assert.equal(
      (
        await f.db.pool.query(
          'SELECT status FROM lumora.payments WHERE id=$1',
          [payment],
        )
      ).rows[0].status,
      'CANCELLED',
    );
  } finally {
    await f.close();
  }
});

test('late settled money uses the shared verifier, records review funds and cannot expire or reassign the held units', async () => {
  const f = await createReconciliationFixture();
  try {
    const { booking, payment } = await f.expired();
    f.mode('settlement');
    await f.worker.runBatch();
    assert.equal((await f.task(booking)).state, 'REVIEW');
    assert.equal(f.calls().snap, 0);
    assert.equal(
      (
        await f.db.pool.query(
          'SELECT status FROM lumora.payments WHERE id=$1',
          [payment],
        )
      ).rows[0].status,
      'PAID_NEEDS_REVIEW',
    );
    assert.equal(
      (
        await f.db.pool.query(
          "SELECT count(*)::int n FROM lumora.reservation_units WHERE reservation_id=$1 AND allocation_state='HELD'",
          [booking],
        )
      ).rows[0].n,
      2,
    );
    assert.equal(
      (
        await f.db.pool.query(
          "SELECT count(*)::int n FROM lumora.payment_events WHERE payment_id=$1 AND source='RECONCILIATION'",
          [payment],
        )
      ).rows[0].n,
      1,
    );
  } finally {
    await f.close();
  }
});

for (const state of ['SENDING', 'UNKNOWN'])
  test(`lost ${state} capability with status 404 remains held and enters durable review after bounded retries`, async () => {
    const f = await createReconciliationFixture();
    try {
      const { booking } = await f.expired(state);
      for (let n = 0; n < 8; n++) {
        await f.worker.runBatch();
        if (n < 7) {
          assert.equal((await f.task(booking)).state, 'WAITING');
          await f.due(booking);
        }
      }
      const row = await f.task(booking);
      assert.equal(row.state, 'REVIEW');
      assert.equal(row.attempts, 8);
      assert.equal(row.last_reason, 'UNKNOWN_SESSION');
      assert.equal(f.calls().snap, 0);
      assert.equal(await f.worker.runBatch(), 0);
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

test('provider outage and forbidden Snap cancellation retry safely; never treat authentication error or retry limit as release authority', async () => {
  for (const mode of ['unavailable', 'cancel-unavailable']) {
    const f = await createReconciliationFixture();
    try {
      const { booking } = await f.expired();
      f.mode(mode);
      await f.worker.runBatch();
      const task = await f.task(booking);
      assert.equal(task.state, 'WAITING');
      assert.ok(Date.parse(task.next_run_at) > Date.now());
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
  }
});

test('mismatched merchant/amount and unsupported card cancellation are visible review cases, not stock release', async () => {
  for (const patch of [
    { merchant_id: 'WRONG' },
    { gross_amount: '1.00' },
    { payment_type: 'credit_card' },
  ]) {
    const f = await createReconciliationFixture();
    try {
      const { booking } = await f.expired();
      f.mode('pending');
      f.override(patch);
      await f.worker.runBatch();
      assert.equal((await f.task(booking)).state, 'REVIEW');
      assert.equal(f.calls().cancel, 0);
      assert.equal(f.calls().snap, 0);
    } finally {
      await f.close();
    }
  }
});

test('durable never-sent attempt can expire without a provider call; physical history still prevents release', async () => {
  for (const handed of [false, true]) {
    const f = await createReconciliationFixture();
    try {
      const { booking } = await f.expired('NEW');
      if (handed)
        await f.db.pool.query(
          "UPDATE lumora.reservation_units SET allocation_state='HANDED_OVER',handed_over_at=clock_timestamp() WHERE reservation_id=$1",
          [booking],
        );
      await f.worker.runBatch();
      assert.equal((await f.task(booking)).state, handed ? 'REVIEW' : 'DONE');
      assert.deepEqual(f.calls(), { snap: 0, cancel: 0, get: 0 });
    } finally {
      await f.close();
    }
  }
});

test('two worker instances claim one lease; abandoned lease recovers and old worker is fenced', async () => {
  const f = await createReconciliationFixture();
  try {
    const { booking } = await f.expired();
    await f.repository.discover();
    const claims = await Promise.all([
      f.repository.claim(),
      f.repository.claim(),
    ]);
    assert.equal(claims.filter(Boolean).length, 1);
    const old = claims.find(Boolean)!;
    await f.db.pool.query(
      "UPDATE lumora.payment_reconciliation_tasks SET lease_until=clock_timestamp()-interval '1 second' WHERE reservation_id=$1",
      [booking],
    );
    const replacement = await f.repository.claim();
    assert.ok(replacement);
    assert.notEqual(replacement.lease_token, old.lease_token);
    await f.worker.processJob(old);
    assert.equal(f.calls().snap, 0);
    const recovered = await createReconciliationService(
      f.db.pool,
      fakeMidtrans,
      f.adapter,
      f.allocator,
    );
    await recovered.processJob(replacement);
    assert.equal((await f.task(booking)).last_reason, 'RELEASED');
    assert.equal((await f.task(booking)).attempts, 2);
  } finally {
    await f.close();
  }
});

test('crashed eighth attempt moves to audited review without sending a ninth provider request', async () => {
  const f = await createReconciliationFixture();
  try {
    const { booking } = await f.expired();
    await f.repository.discover();
    await f.repository.claim();
    await f.db.pool.query(
      "UPDATE lumora.payment_reconciliation_tasks SET attempts=8,lease_until=clock_timestamp()-interval '1 second' WHERE reservation_id=$1",
      [booking],
    );
    assert.equal(await f.repository.claim(), null);
    assert.equal((await f.task(booking)).state, 'REVIEW');
    assert.equal((await f.task(booking)).last_reason, 'ATTEMPTS_EXHAUSTED');
    assert.equal(f.calls().get, 0);
  } finally {
    await f.close();
  }
});

test('failed release audit rolls back allocation, task completion and release event; retry after restart is safe', async () => {
  const f = await createReconciliationFixture();
  try {
    const { booking } = await f.expired();
    await f.db.pool.query(
      "CREATE FUNCTION lumora.fail_release_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action='HOLD_EXPIRED_AFTER_RECONCILIATION' THEN RAISE EXCEPTION 'synthetic audit outage'; END IF; RETURN NEW; END $$; CREATE TRIGGER fail_release_audit BEFORE INSERT ON lumora.activity_logs FOR EACH ROW EXECUTE FUNCTION lumora.fail_release_audit()",
    );
    await f.worker.runBatch();
    assert.equal((await f.task(booking)).state, 'WAITING');
    assert.equal((await f.task(booking)).last_reason, 'LOCAL_FAILURE');
    assert.equal(
      (
        await f.db.pool.query(
          'SELECT status FROM lumora.reservations WHERE id=$1',
          [booking],
        )
      ).rows[0].status,
      'AWAITING_PAYMENT',
    );
    await f.db.pool.query(
      'DROP TRIGGER fail_release_audit ON lumora.activity_logs',
    );
    await f.due(booking);
    await f.worker.runBatch();
    assert.equal((await f.task(booking)).last_reason, 'RELEASED');
    assert.equal(f.calls().snap, 2);
  } finally {
    await f.close();
  }
});

test('verified webhook money arriving during provider I/O prevents final release; checkout cannot acquire the stock', async () => {
  const f = await createReconciliationFixture();
  try {
    const { booking, payment, order } = await f.expired();
    let ran = false;
    f.hook(async (url) => {
      if (ran || !url.includes('/snap/v1/transactions/')) return;
      ran = true;
      const { createNotificationService } =
        await import('../src/modules/payments/notification.service.js');
      await createNotificationService(
        f.db.pool,
        fakeMidtrans,
        f.adapter,
        f.allocator,
      ).applyStatus(order, {
        order_id: order,
        merchant_id: fakeMidtrans.merchantId,
        transaction_id: '90000000-0000-4000-8000-000000000001',
        gross_amount: '10000.00',
        status_code: '200',
        transaction_status: 'settlement',
        payment_type: 'bank_transfer',
        settlement_time: '2026-11-08 09:00:00',
      });
    });
    await f.worker.runBatch();
    assert.equal((await f.task(booking)).state, 'REVIEW');
    assert.equal(
      (
        await f.db.pool.query(
          'SELECT status FROM lumora.payments WHERE id=$1',
          [payment],
        )
      ).rows[0].status,
      'PAID_NEEDS_REVIEW',
    );
    await assert.rejects(
      f.service.checkout(f.input(2), randomUUID()),
      /INVENTORY_NOT_AVAILABLE/,
    );
  } finally {
    await f.close();
  }
});

test('later verified money after expiry cannot resurrect allocation', async () => {
  const f = await createReconciliationFixture();
  try {
    const { booking, order } = await f.expired();
    await f.worker.runBatch();
    assert.equal((await f.task(booking)).last_reason, 'RELEASED');
    f.mode('settlement');
    const { createNotificationService } =
      await import('../src/modules/payments/notification.service.js');
    await createNotificationService(
      f.db.pool,
      fakeMidtrans,
      f.adapter,
      f.allocator,
    ).applyStatus(
      order,
      ((await f.adapter.lookup(order)) as { kind: 'FOUND'; value: unknown })
        .value,
    );
    assert.equal(
      (
        await f.db.pool.query(
          'SELECT status FROM lumora.reservations WHERE id=$1',
          [booking],
        )
      ).rows[0].status,
      'EXPIRED',
    );
    assert.equal(
      (
        await f.db.pool.query(
          "SELECT count(*)::int n FROM lumora.reservation_units WHERE reservation_id=$1 AND allocation_state='RELEASED'",
          [booking],
        )
      ).rows[0].n,
      2,
    );
  } finally {
    await f.close();
  }
});

test('payment confirmed while a previously queued job runs preserves the same allocation and never calls cancellation', async () => {
  const f = await createReconciliationFixture();
  try {
    const result = await f.service.checkout(f.input(2), randomUUID());
    await f.db.pool.query(
      'INSERT INTO lumora.payment_reconciliation_tasks(reservation_id) VALUES($1)',
      [result.receipt.reservation_id],
    );
    f.mode('settlement');
    await f.worker.runBatch();
    assert.equal(
      (await f.task(result.receipt.reservation_id)).last_reason,
      'CONFIRMED',
    );
    assert.equal(f.calls().cancel, 0);
    assert.equal(f.calls().snap, 0);
    assert.equal(
      (
        await f.db.pool.query(
          'SELECT status FROM lumora.reservations WHERE id=$1',
          [result.receipt.reservation_id],
        )
      ).rows[0].status,
      'CONFIRMED',
    );
    assert.equal(
      (
        await f.db.pool.query(
          "SELECT count(*)::int n FROM lumora.reservation_units WHERE reservation_id=$1 AND allocation_state='RESERVED'",
          [result.receipt.reservation_id],
        )
      ).rows[0].n,
      2,
    );
  } finally {
    await f.close();
  }
});
