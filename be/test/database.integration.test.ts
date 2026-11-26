import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { migrate, migrationsDirectory } from '../scripts/migration-runner.js';
import { createDatabase } from '../src/database/pool.js';
import { loadConfig } from '../src/config/environment.js';
import { startServer } from '../src/lifecycle.js';
import { createTestDatabase } from './database-harness.js';
import { migrationsThrough } from './support/migration-fixture.js';

test('migration CLI applies safely and redacts invalid database configuration', async () => {
  const isolated = await createTestDatabase();
  try {
    for (let run = 0; run < 2; run++) {
      const result = spawnSync(
        process.execPath,
        ['--import', 'tsx', 'scripts/migrate.ts'],
        {
          env: { ...process.env, DATABASE_URL: isolated.url },
          encoding: 'utf8',
          timeout: 10000,
        },
      );
      assert.ifError(result.error);
      assert.equal(result.status, 0, result.stderr);
      assert.match(result.stdout, /migrations_applied/);
    }
    const invalid = spawnSync(
      process.execPath,
      ['--import', 'tsx', 'scripts/migrate.ts'],
      {
        env: {
          ...process.env,
          DATABASE_URL: 'https://private-secret.invalid/database',
        },
        encoding: 'utf8',
        timeout: 5000,
      },
    );
    assert.ifError(invalid.error);
    assert.equal(invalid.status, 1);
    assert.match(invalid.stderr, /migration_failed/);
    assert.doesNotMatch(invalid.stderr, /private-secret/);
  } finally {
    await isolated.drop();
  }
});

test('migrations replay, serialize values exactly, and use independent real connections', async (t) => {
  const directory = await migrationsThrough(t, '202611040001_foundation.sql');
  const isolated = await createTestDatabase();
  const database = createDatabase(isolated.url);
  try {
    await migrate(isolated.url, 'up', directory);
    assert.deepEqual(await migrate(isolated.url, 'up', directory), []);
    // Empty foundation can be rolled back and replayed reproducibly.
    await migrate(isolated.url, 'down', directory);
    await migrate(isolated.url, 'up', directory);
    const first = await database.pool.connect();
    const second = await database.pool.connect();
    try {
      assert.notEqual(
        (await first.query('SELECT pg_backend_pid() AS pid')).rows[0].pid,
        (await second.query('SELECT pg_backend_pid() AS pid')).rows[0].pid,
      );
      assert.equal(
        (await first.query('SHOW timezone')).rows[0].TimeZone,
        'UTC',
      );
      await first.query(
        'CREATE TABLE lumora.precision_probe (rental_date DATE, occurred_at TIMESTAMPTZ, rupiah BIGINT)',
      );
      await first.query(
        'INSERT INTO lumora.precision_probe VALUES ($1, $2, $3)',
        ['2026-11-04', '2026-11-04T00:00:00.123456+07:00', '9007199254740993'],
      );
      const result = await second.query<{
        rental_date: string;
        occurred_at: string;
        rupiah: string;
      }>('SELECT * FROM lumora.precision_probe');
      const row = result.rows[0];
      assert.ok(row);
      assert.equal(row.rental_date, '2026-11-04');
      assert.equal(row.occurred_at, '2026-11-03 17:00:00.123456+00');
      assert.equal(row.rupiah, '9007199254740993');
      assert.equal(BigInt(row.rupiah) + 1n, 9007199254740994n);
      assert.match(JSON.stringify(row), /"rupiah":"9007199254740993"/);
      // Failed application transaction does not leak partial writes.
      await first.query('BEGIN');
      await first.query(
        'INSERT INTO lumora.precision_probe VALUES ($1, $2, $3)',
        ['2026-11-05', '2026-11-05T00:00:00Z', '1'],
      );
      await first.query('ROLLBACK');
      assert.equal(
        (await second.query('SELECT count(*) FROM lumora.precision_probe'))
          .rows[0].count,
        '1',
      );
      // No CASCADE: rollback cannot silently erase later application data.
      await assert.rejects(migrate(isolated.url, 'down', directory), {
        code: '2BP01',
      });
      assert.equal(
        (await second.query('SELECT count(*) FROM lumora.precision_probe'))
          .rows[0].count,
        '1',
      );
    } finally {
      first.release();
      second.release();
    }
  } finally {
    await database.close();
    await isolated.drop();
  }
});

test('a failing migration is atomic and can be corrected and retried', async () => {
  const isolated = await createTestDatabase();
  const database = createDatabase(isolated.url);
  const directory = await mkdtemp(join(tmpdir(), 'lumora-migrations-'));
  try {
    const foundation = await readFile(
      join(migrationsDirectory, '202611040001_foundation.sql'),
      'utf8',
    );
    await writeFile(join(directory, '202611040001_foundation.sql'), foundation);
    const failed = join(directory, '202611040002_recovery_probe.sql');
    await writeFile(
      failed,
      '-- Up Migration\nCREATE TABLE lumora.recovery_probe (id integer);\nSELECT missing_function();\n-- Down Migration\nDROP TABLE lumora.recovery_probe;',
    );
    await assert.rejects(migrate(isolated.url, 'up', directory));
    assert.equal(
      (await database.pool.query("SELECT to_regnamespace('lumora') AS name"))
        .rows[0].name,
      null,
    );
    await writeFile(
      failed,
      '-- Up Migration\nCREATE TABLE lumora.recovery_probe (id integer);\n-- Down Migration\nDROP TABLE lumora.recovery_probe;',
    );
    await migrate(isolated.url, 'up', directory);
    assert.equal(
      (
        await database.pool.query(
          "SELECT to_regclass('lumora.recovery_probe') AS name",
        )
      ).rows[0].name,
      'lumora.recovery_probe',
    );
    assert.equal(
      (
        await database.pool.query(
          'SELECT count(*) FROM public.schema_migrations',
        )
      ).rows[0].count,
      '2',
    );
  } finally {
    await database.close();
    await isolated.drop();
    // Remove only the exact mkdtemp child created by this test.
    assert.equal(dirname(resolve(directory)), resolve(tmpdir()));
    assert.match(directory, /lumora-migrations-/);
    await rm(directory, { recursive: true, force: true });
  }
});

test('HTTP readiness checks PostgreSQL and shutdown drains the pool', async () => {
  const isolated = await createTestDatabase();
  const database = createDatabase(isolated.url);
  const runtime = await startServer(
    { ...loadConfig({ PORT: '3001' }), port: 0 },
    database.close,
    database.checkReady,
  );
  try {
    const address = runtime.server.address();
    assert.ok(address && typeof address !== 'string');
    const url = `http://127.0.0.1:${address.port}/api/health`;
    assert.equal((await fetch(url)).status, 200);
    // Force-drop only this harness-owned database, exercising a real database
    // outage rather than just flipping a mocked readiness flag.
    await isolated.drop();
    const unavailable = await fetch(url);
    assert.equal(unavailable.status, 503);
    assert.deepEqual(await unavailable.json(), { status: 'not_ready' });
    await runtime.shutdown();
    assert.equal(runtime.server.listening, false);
    assert.equal(await database.checkReady(), false);
  } finally {
    await runtime.shutdown();
    await isolated.drop();
  }
});
