import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import {
  cp,
  mkdtemp,
  readFile,
  readdir,
  writeFile,
  symlink,
  rm,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { createServer } from 'node:net';
import { PG_MIGRATE_LOCK_ID } from 'node-pg-migrate';
import { createTestDatabase } from './database-harness.js';
import { createDatabase } from '../src/database/pool.js';
import { migrate } from '../scripts/migration-runner.js';

const backend = fileURLToPath(new URL('../', import.meta.url));
const npm = process.env.npm_execpath;
assert.ok(npm, 'Run integration tests using npm');

async function fixture() {
  const isolated = await createTestDatabase();
  const database = createDatabase(isolated.url);
  const dir = await mkdtemp(join(tmpdir(), 'lumora-workflow-'));
  const probe = createServer();
  probe.listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const address = probe.address();
  assert.ok(address && typeof address !== 'string');
  await new Promise<void>((resolve, reject) =>
    probe.close((error) => (error ? reject(error) : resolve())),
  );
  try {
    for (const item of ['src', 'scripts', 'migrations', 'package.json'])
      await cp(join(backend, item), join(dir, item), { recursive: true });
    await symlink(
      resolve(backend, '../node_modules'),
      join(dir, 'node_modules'),
      process.platform === 'win32' ? 'junction' : 'dir',
    );
  } catch (error) {
    await database.close();
    await isolated.drop();
    throw error;
  }
  const env = {
    ...process.env,
    NODE_ENV: 'development',
    PORT: String(address.port),
    HOST: '127.0.0.1',
    DATABASE_URL: isolated.url,
    PUBLIC_ORIGIN: 'http://127.0.0.1:3000',
    SESSION_SECRET: 'workflow-only-session-secret-at-least-32-bytes',
    npm_config_ignore_scripts: 'false',
  };
  const migrationCount = (await readdir(join(dir, 'migrations'))).filter(
    (file) => file.endsWith('.sql'),
  ).length;
  return {
    migrationCount,
    isolated,
    database,
    dir,
    env,
    base: `http://127.0.0.1:${address.port}`,
    async close() {
      await database.close();
      await isolated.drop();
      assert.equal(dirname(resolve(dir)), resolve(tmpdir()));
      assert.match(dir, /lumora-workflow-/);
      // Only remove this test-owned mkdtemp directory; the dependency junction is unlinked, not followed.
      await rm(dir, { recursive: true, force: true });
    },
  };
}

function dev(
  f: Awaited<ReturnType<typeof fixture>>,
  extra: NodeJS.ProcessEnv = {},
) {
  const child = spawn(process.execPath, [npm!, 'run', 'dev'], {
    cwd: f.dir,
    env: { ...f.env, ...extra },
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: process.platform !== 'win32',
  });
  const exited = once(child, 'exit');
  let logs = '';
  child.stdout.on('data', (chunk) => {
    logs += String(chunk);
  });
  child.stderr.on('data', (chunk) => {
    logs += String(chunk);
  });
  return {
    child,
    logs: () => logs,
    async until(check: () => boolean) {
      const deadline = Date.now() + 12000;
      while (!check()) {
        assert.equal(child.exitCode, null, logs);
        assert.ok(
          Date.now() < deadline,
          `Development startup timed out: ${logs}`,
        );
        await delay(50);
      }
    },
    async failed() {
      const deadline = Date.now() + 12000;
      while (child.exitCode === null) {
        assert.ok(Date.now() < deadline, logs);
        await delay(50);
      }
      assert.notEqual(child.exitCode, 0, logs);
      assert.doesNotMatch(logs, /server_listening/);
      assert.doesNotMatch(
        logs,
        /workflow-only-session-secret|sql-private-value|private-password/,
      );
    },
    async stop() {
      if (child.exitCode === null) {
        assert.ok(child.pid && Number.isInteger(child.pid));
        if (process.platform === 'win32')
          spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
            windowsHide: true,
          });
        else process.kill(-child.pid, 'SIGTERM');
      }
      await exited;
    },
  };
}

test(
  'npm dev migrates before listening, preserves data on restart, and watch reload does not migrate again',
  { timeout: 45000 },
  async () => {
    const f = await fixture();
    let runtime: ReturnType<typeof dev> | undefined;
    try {
      for (let run = 0; run < 3; run++) {
        if (run === 2)
          await writeFile(
            join(f.dir, 'migrations/9999999999999_workflow_probe.sql'),
            '-- Up Migration\nCREATE TABLE lumora.workflow_probe(id integer);\n-- Down Migration\nDROP TABLE lumora.workflow_probe;',
          );
        runtime = dev(f);
        await runtime.until(() => runtime!.logs().includes('server_listening'));
        assert.ok(
          runtime.logs().indexOf('development_migrations_applied') <
            runtime.logs().indexOf('server_listening'),
        );
        assert.equal((await fetch(`${f.base}/api/health`)).status, 200);
        assert.equal(
          (
            await f.database.pool.query(
              'SELECT count(*) FROM public.schema_migrations',
            )
          ).rows[0].count,
          String(f.migrationCount + (run === 2 ? 1 : 0)),
        );
        if (run === 0)
          await f.database.pool.query(
            "INSERT INTO lumora.users(id,email,password_hash,role) VALUES($1,'preserved@example.test','synthetic-not-a-login-credential','OWNER')",
            [randomUUID()],
          );
        assert.equal(
          (await f.database.pool.query('SELECT count(*) FROM lumora.users'))
            .rows[0].count,
          '1',
        );
        if (run === 2) {
          const source = join(f.dir, 'src/modules/health/health.service.ts');
          await writeFile(
            source,
            (await readFile(source, 'utf8')) + '\n// Watch restart fixture\n',
          );
          await runtime.until(
            () =>
              (runtime!.logs().match(/server_listening/g) ?? []).length === 2,
          );
          assert.equal(
            (runtime.logs().match(/development_migrations_applied/g) ?? [])
              .length,
            1,
          );
          assert.equal(
            (
              await f.database.pool.query(
                'SELECT pg_try_advisory_lock($1) AS acquired',
                [String(PG_MIGRATE_LOCK_ID)],
              )
            ).rows[0].acquired,
            true,
          );
          await f.database.pool.query('SELECT pg_advisory_unlock($1)', [
            String(PG_MIGRATE_LOCK_ID),
          ]);
        }
        await runtime.stop();
        runtime = undefined;
      }
    } finally {
      await runtime?.stop();
      await f.close();
    }
  },
);

test(
  'development failure never opens listener or leaks config/SQL; production refuses the dev workflow',
  { timeout: 45000 },
  async () => {
    const f = await fixture();
    let runtime: ReturnType<typeof dev> | undefined;
    try {
      for (const env of [
        { NODE_ENV: 'production' },
        { PORT: '' },
        { SESSION_SECRET: 'weak' },
        {
          DATABASE_URL:
            'postgresql://secret:private-password@127.0.0.1:1/missing',
        },
      ]) {
        runtime = dev(f, env);
        await runtime.failed();
        await runtime.stop();
        runtime = undefined;
        assert.equal(
          (
            await f.database.pool.query(
              "SELECT to_regclass('public.schema_migrations') AS name",
            )
          ).rows[0].name,
          null,
        );
      }
      await writeFile(
        join(f.dir, 'migrations/9999999999999_failure.sql'),
        "-- Up Migration\nCREATE TABLE lumora.failure_probe(id integer);\nSELECT 'sql-private-value'::integer;\n-- Down Migration\nDROP TABLE lumora.failure_probe;",
      );
      runtime = dev(f);
      await runtime.failed();
      await runtime.stop();
      runtime = undefined;
      assert.equal(
        (
          await f.database.pool.query(
            "SELECT to_regclass('lumora.failure_probe') AS name",
          )
        ).rows[0].name,
        null,
      );
      assert.equal(
        (
          await f.database.pool.query(
            'SELECT count(*) FROM public.schema_migrations',
          )
        ).rows[0].count,
        '0',
      );
    } finally {
      await runtime?.stop();
      await f.close();
    }
  },
);

test(
  'migration lock contention fails promptly, concurrent runners cannot duplicate history, and manual retry succeeds',
  { timeout: 20000 },
  async () => {
    const f = await fixture();
    const blocker = await f.database.pool.connect();
    let runtime: ReturnType<typeof dev> | undefined;
    try {
      await blocker.query('SELECT pg_advisory_lock($1)', [
        String(PG_MIGRATE_LOCK_ID),
      ]);
      const started = Date.now();
      runtime = dev(f);
      await runtime.failed();
      assert.ok(Date.now() - started < 10000);
      await runtime.stop();
      runtime = undefined;
      assert.equal(
        (
          await blocker.query(
            "SELECT to_regclass('public.schema_migrations') AS name",
          )
        ).rows[0].name,
        null,
      );
      await blocker.query('SELECT pg_advisory_unlock($1)', [
        String(PG_MIGRATE_LOCK_ID),
      ]);
      await migrate(f.isolated.url);
      const dir = join(f.dir, 'migrations');
      await writeFile(
        join(dir, '9999999999999_concurrent_probe.sql'),
        '-- Up Migration\nSELECT pg_sleep(0.3);\nCREATE TABLE lumora.concurrent_probe(id integer);\n-- Down Migration\nDROP TABLE lumora.concurrent_probe;',
      );
      const results = await Promise.allSettled([
        migrate(f.isolated.url, 'up', dir),
        migrate(f.isolated.url, 'up', dir),
      ]);
      assert.ok(results.some((result) => result.status === 'fulfilled'));
      assert.equal(
        (
          await blocker.query(
            "SELECT count(*) FROM public.schema_migrations WHERE name='9999999999999_concurrent_probe'",
          )
        ).rows[0].count,
        '1',
      );
      assert.deepEqual(await migrate(f.isolated.url, 'up', dir), []);
      const manual = spawnSync(
        process.execPath,
        ['--import', 'tsx', 'scripts/migrate.ts'],
        { cwd: f.dir, env: f.env, encoding: 'utf8', timeout: 10000 },
      );
      assert.equal(manual.status, 0, manual.stderr);
      assert.match(manual.stdout, /migrations_applied/);
      await assert.rejects(
        migrate(f.isolated.url, 'up', join(f.dir, 'missing')),
      );
    } finally {
      await blocker.query('SELECT pg_advisory_unlock_all()');
      blocker.release();
      await runtime?.stop();
      await f.close();
    }
  },
);
