import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { createTestDatabase } from './database-harness.js';
import { createDatabase } from '../src/database/pool.js';
import { migrate } from '../scripts/migration-runner.js';
import { digestSession } from '../src/modules/auth/auth.service.js';
import { createBusinessConfigService } from '../src/modules/catalog/business-config.service.js';
import { createCatalogService } from '../src/modules/catalog/catalog.service.js';
import type { AdminSession } from '../src/modules/auth/auth.types.js';

const product = '23000000-0000-4000-8000-000000000001';
const unit = '23000000-0000-4000-8000-000000000002';
const origin = 'https://contention.example.test';
async function worker(url: string, label: string) {
  const child = fork(
    fileURLToPath(new URL('./support/contention-worker.ts', import.meta.url)),
    [],
    {
      execArgv: ['--import', 'tsx'],
      env: { ...process.env, NODE_ENV: 'test', DATABASE_URL: '' },
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    },
  );
  // Drain output without exposing database URLs, credentials or fixture bodies.
  child.stdout?.resume();
  child.stderr?.resume();
  const exited = new Promise<void>((resolve) =>
    child.once('exit', () => resolve()),
  );
  try {
    const ready = await new Promise<{ port: number; pid: number }>(
      (resolve, reject) => {
        const timeout = setTimeout(
          () => reject(new Error('Contention worker startup timed out')),
          15000,
        );
        child.once('message', (message) => {
          clearTimeout(timeout);
          const m = message as { port: number; pid: number };
          if (!Number.isInteger(m.port) || m.pid !== child.pid)
            reject(new Error('Contention worker startup failed'));
          else resolve(m);
        });
        child.once('error', reject);
        child.send({ url, label });
      },
    );
    return {
      ...ready,
      async close() {
        if (child.connected) child.send('stop');
        await exited;
      },
    };
  } catch (error) {
    child.kill();
    await exited;
    throw error;
  }
}
async function fixture() {
  const isolated = await createTestDatabase(),
    db = createDatabase(isolated.url);
  const workers: Awaited<ReturnType<typeof worker>>[] = [];
  try {
    await migrate(isolated.url);
    const actor = randomUUID(),
      token = randomBytes(32).toString('hex'),
      csrf = randomBytes(32).toString('hex');
    await db.pool.query(
      "INSERT INTO lumora.users(id,email,password_hash,role) VALUES($1,'contention-owner@example.test','not-a-login-credential','OWNER')",
      [actor],
    );
    await db.pool.query(
      "INSERT INTO lumora.admin_sessions(token_hash,user_id,csrf_token,expires_at) VALUES($1,$2,$3,clock_timestamp()+interval '8 hours')",
      [digestSession(token), actor, csrf],
    );
    const session: AdminSession = {
      user_id: actor,
      role: 'OWNER',
      token_hash: digestSession(token),
      csrf_token: csrf,
    };
    const settings = await createBusinessConfigService(db.pool),
      catalog = await createCatalogService(db.pool, settings);
    const changed = await catalog.update(session, 'standing-rotary-premium', {
      version: 1,
      name: 'Synthetic contention fixture',
    });
    await catalog.publish(session, 'standing-rotary-premium', {
      version: changed.version,
      revision_id: changed.draft!.id,
      approved: true,
    });
    const configuration = {
      // Required contract label in a disposable DB, never real Owner approval.
      purpose: 'PRODUCTION',
      min_days: 1,
      max_days: 4,
      dp_percent: 50,
      deposit_per_unit: '401',
      pickup_enabled: true,
      rates: [1, 2, 3, 4].map((days) => ({ days, amount: '1001' })),
      regions: [],
      terms: {
        rental: 'Synthetic only',
        deposit: 'Synthetic only',
        cancellation: 'Synthetic only',
        privacy: 'Synthetic only',
      },
    };
    const setting = await settings.get(session);
    const draft = await settings.update(session, {
      version: setting.version,
      configuration,
    });
    const approved = await settings.approve(session, {
      version: draft.version,
      revision_id: draft.draft.id,
      approved: true,
    });
    // Exactly one serviceable unit makes every conflicting path observable.
    await db.pool.query(
      "UPDATE lumora.inventory_units SET condition='GOOD',is_active=(id=$1)",
      [unit],
    );
    workers.push(await worker(isolated.url, 'contention-a'));
    workers.push(await worker(isolated.url, 'contention-b'));
    assert.notEqual(workers[0]!.pid, workers[1]!.pid);
    assert.notEqual(workers[0]!.pid, process.pid);
    async function post(
      index: number,
      path: string,
      body: unknown,
      key = randomUUID(),
      admin = false,
    ) {
      const response = await fetch(
        `http://127.0.0.1:${workers[index]!.port}/api/${path}`,
        {
          method: 'POST',
          signal: AbortSignal.timeout(10000),
          headers: {
            Origin: origin,
            'Content-Type': 'application/json',
            'Idempotency-Key': key,
            ...(admin
              ? { Cookie: `lumora_admin=${token}`, 'X-CSRF-Token': csrf }
              : {}),
          },
          body: JSON.stringify(body),
        },
      );
      return {
        status: response.status,
        body: (await response.json()) as {
          data?: { reservation_id: string };
          error?: { code: string };
        },
      };
    }
    function input(quantity = 1, phone = '081111111111') {
      return {
        product_slug: 'standing-rotary-premium',
        rental_start: '2090-11-05',
        rental_end: '2090-11-06',
        quantity,
        customer: { full_name: 'Synthetic contention guest', whatsapp: phone },
        event: { date: '2090-11-05' },
        fulfillment: { type: 'PICKUP' },
        payment_choice: 'DP',
        accepted_terms_version: approved.published_revision,
      };
    }
    async function race(
      commands: [() => ReturnType<typeof post>, () => ReturnType<typeof post>],
    ) {
      const gate = await db.pool.connect();
      let pending: ReturnType<typeof post>[] = [];
      try {
        await gate.query('BEGIN');
        await gate.query(
          'SELECT id FROM lumora.products WHERE id=$1 FOR UPDATE',
          [product],
        );
        const gatePid = (await gate.query('SELECT pg_backend_pid() pid'))
          .rows[0].pid as number;
        pending = commands.map((command) => command());
        const deadline = Date.now() + 1500;
        let waiting: { pid: number; blockers: number[] }[] = [];
        const reachesGate = (
          pid: number,
          seen = new Set<number>(),
        ): boolean => {
          if (pid === gatePid) return true;
          if (seen.has(pid)) return false;
          seen.add(pid);
          return (
            waiting
              .find((row) => row.pid === pid)
              ?.blockers.some((blocker) =>
                reachesGate(blocker, new Set(seen)),
              ) ?? false
          );
        };
        do {
          waiting = (
            await db.pool.query<{ pid: number; blockers: number[] }>(
              "SELECT pid,pg_blocking_pids(pid) blockers FROM pg_stat_activity WHERE datname=current_database() AND application_name IN ('contention-a','contention-b') AND wait_event_type='Lock' AND query LIKE '%lumora.products%FOR UPDATE%'",
            )
          ).rows;
          if (
            waiting.length === 2 &&
            waiting.every((row) => reachesGate(row.pid))
          )
            break;
          await delay(10);
        } while (Date.now() < deadline);
        assert.equal(
          waiting.length,
          2,
          'both independent worker connections must contend on Product',
        );
        assert.equal(new Set(waiting.map((row) => row.pid)).size, 2);
        assert.ok(
          waiting.every((row) => reachesGate(row.pid)),
          'wait graph must reach the held Product transaction, including queued tuple blockers',
        );
        await gate.query('COMMIT');
        const results = await Promise.all(pending);
        return [results[0]!, results[1]!] as const;
      } finally {
        await gate.query('ROLLBACK');
        gate.release();
        await Promise.allSettled(pending);
      }
    }
    async function verify() {
      const counts = (
        await db.pool
          .query(`SELECT (SELECT count(*) FROM lumora.reservations) reservations,
        (SELECT count(*) FROM lumora.reservation_units) allocations,(SELECT count(*) FROM lumora.customers) customers,
        (SELECT count(*) FROM lumora.checkout_idempotency_keys) keys`)
      ).rows[0];
      const unsafe = (
        await db.pool
          .query(`SELECT count(*) FROM lumora.reservation_units a JOIN lumora.reservation_units b ON a.unit_id=b.unit_id AND a.id<b.id
        JOIN lumora.reservations x ON x.id=a.reservation_id JOIN lumora.reservations y ON y.id=b.reservation_id
        WHERE a.allocation_state<>'RELEASED' AND b.allocation_state<>'RELEASED' AND x.status NOT IN ('EXPIRED','CANCELLED') AND y.status NOT IN ('EXPIRED','CANCELLED') AND x.rental_start<y.rental_end AND x.rental_end>y.rental_start`)
      ).rows[0].count;
      assert.equal(unsafe, '0');
      return counts;
    }
    return {
      db,
      post,
      input,
      race,
      verify,
      async close() {
        await Promise.all(workers.map((w) => w.close()));
        await db.close();
        await isolated.drop();
      },
    };
  } catch (error) {
    await Promise.all(workers.map((w) => w.close()));
    await db.close();
    await isolated.drop();
    throw error;
  }
}

test('independent backend processes queue on Product: last-unit HTTP checkout has one committed hold and one exact 409', async () => {
  const f = await fixture();
  try {
    const results = await f.race([
      () => f.post(0, 'reservations/checkout', f.input()),
      () => f.post(1, 'reservations/checkout', f.input(1, '082222222222')),
    ]);
    assert.deepEqual(results.map((r) => r.status).sort(), [201, 409]);
    assert.equal(
      results.find((r) => r.status === 409)!.body.error!.code,
      'INVENTORY_NOT_AVAILABLE',
    );
    assert.deepEqual(await f.verify(), {
      reservations: '1',
      allocations: '1',
      customers: '1',
      keys: '1',
    });
    assert.equal(
      (
        await f.db.pool.query(
          "SELECT count(*) FROM lumora.reservations WHERE status='AWAITING_PAYMENT' AND hold_expires_at=created_at+interval '30 minutes'",
        )
      ).rows[0].count,
      '1',
    );
  } finally {
    await f.close();
  }
});
for (const action of ['maintenance', 'condition'] as const) {
  test(`public checkout and real Admin ${action} contend across processes without an unsafe committed claim`, async () => {
    const f = await fixture();
    try {
      const command =
        action === 'maintenance'
          ? {
              version: 1,
              start_date: '2090-11-05',
              end_date: '2090-11-06',
              reason: 'Synthetic concurrency maintenance',
            }
          : {
              version: 1,
              condition: 'GOOD',
              is_active: false,
              reason: 'Synthetic concurrency deactivation',
            };
      const [booking, admin] = await f.race([
        () => f.post(0, 'reservations/checkout', f.input()),
        () =>
          f.post(
            1,
            `admin/inventory/${unit}/${action}`,
            command,
            randomUUID(),
            true,
          ),
      ]);
      assert.equal(
        Number(booking.status === 201) + Number(admin.status === 200),
        1,
      );
      const loser = booking.status === 409 ? booking : admin;
      assert.equal(loser.status, 409);
      assert.equal(loser.body.error!.code, 'INVENTORY_NOT_AVAILABLE');
      const won = booking.status === 201 ? '1' : '0';
      assert.deepEqual(await f.verify(), {
        reservations: won,
        allocations: won,
        customers: won,
        keys: won,
      });
      assert.equal(
        (
          await f.db.pool.query(
            'SELECT count(*) FROM lumora.inventory_command_keys',
          )
        ).rows[0].count,
        admin.status === 200 ? '1' : '0',
      );
      // Failed commands must not leave immutable history or version changes.
      assert.equal(
        (await f.db.pool.query('SELECT count(*) FROM lumora.inventory_events'))
          .rows[0].count,
        admin.status === 200 ? '1' : '0',
      );
      assert.equal(
        (
          await f.db.pool.query(
            'SELECT version FROM lumora.inventory_units WHERE id=$1',
            [unit],
          )
        ).rows[0].version,
        admin.status === 200 ? 2 : 1,
      );
      if (action === 'maintenance')
        assert.equal(
          (
            await f.db.pool.query(
              "SELECT count(*) FROM lumora.maintenance_blocks WHERE status='ACTIVE'",
            )
          ).rows[0].count,
          admin.status === 200 ? '1' : '0',
        );
      else
        assert.equal(
          (
            await f.db.pool.query(
              'SELECT is_active FROM lumora.inventory_units WHERE id=$1',
              [unit],
            )
          ).rows[0].is_active,
          booking.status === 201,
        );
    } finally {
      await f.close();
    }
  });
}
test('quantity-two failure under cross-process maintenance contention leaves no partial booking, customer, key or assignment', async () => {
  const f = await fixture();
  try {
    const [booking, maintenance] = await f.race([
      () => f.post(0, 'reservations/checkout', f.input(2)),
      () =>
        f.post(
          1,
          `admin/inventory/${unit}/maintenance`,
          {
            version: 1,
            start_date: '2090-11-05',
            end_date: '2090-11-06',
            reason: 'Synthetic repair window',
          },
          randomUUID(),
          true,
        ),
    ]);
    assert.equal(booking.status, 409);
    assert.equal(booking.body.error!.code, 'INVENTORY_NOT_AVAILABLE');
    assert.equal(maintenance.status, 200);
    assert.deepEqual(await f.verify(), {
      reservations: '0',
      allocations: '0',
      customers: '0',
      keys: '0',
    });
    const blocked = await f.post(0, 'reservations/checkout', f.input());
    assert.equal(blocked.status, 409);
    assert.equal(blocked.body.error!.code, 'INVENTORY_NOT_AVAILABLE');
  } finally {
    await f.close();
  }
});

test('same checkout key across processes commits once and returns the same immutable creation receipt', async () => {
  const f = await fixture(),
    key = randomUUID();
  try {
    const results = await f.race([
      () => f.post(0, 'reservations/checkout', f.input(), key),
      () => f.post(1, 'reservations/checkout', f.input(), key),
    ]);
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 201]);
    assert.deepEqual(results[0].body.data, results[1].body.data);
    assert.deepEqual(await f.verify(), {
      reservations: '1',
      allocations: '1',
      customers: '1',
      keys: '1',
    });
    assert.equal(
      (
        await f.db.pool.query(
          "SELECT count(*) FROM lumora.activity_logs WHERE action='GUEST_CHECKOUT_HELD'",
        )
      ).rows[0].count,
      '1',
    );
  } finally {
    await f.close();
  }
});

test('two serviceable units contested by quantity-two checkout and maintenance commit all or none across processes', async () => {
  const f = await fixture();
  try {
    await f.db.pool.query('UPDATE lumora.inventory_units SET is_active=true');
    const [booking, maintenance] = await f.race([
      () => f.post(0, 'reservations/checkout', f.input(2)),
      () =>
        f.post(
          1,
          `admin/inventory/${unit}/maintenance`,
          {
            version: 1,
            start_date: '2090-11-05',
            end_date: '2090-11-06',
            reason: 'Synthetic quantity-two contention',
          },
          randomUUID(),
          true,
        ),
    ]);
    assert.equal(
      Number(booking.status === 201) + Number(maintenance.status === 200),
      1,
    );
    const loser = booking.status === 409 ? booking : maintenance;
    assert.equal(loser.status, 409);
    assert.equal(loser.body.error!.code, 'INVENTORY_NOT_AVAILABLE');
    const won = booking.status === 201 ? '1' : '0';
    assert.deepEqual(await f.verify(), {
      reservations: won,
      allocations: booking.status === 201 ? '2' : '0',
      customers: won,
      keys: won,
    });
    assert.equal(
      (
        await f.db.pool.query(
          "SELECT count(*) FROM lumora.maintenance_blocks WHERE status='ACTIVE'",
        )
      ).rows[0].count,
      maintenance.status === 200 ? '1' : '0',
    );
  } finally {
    await f.close();
  }
});
