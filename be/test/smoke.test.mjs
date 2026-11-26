import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import {
  cp,
  mkdtemp,
  mkdir,
  rm,
  access,
  writeFile,
  readdir,
} from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import pg from 'pg';
import test from 'node:test';
import { createTestDatabase } from './database-harness.js';
import { migrate } from '../scripts/migration-runner.js';

const cwd = fileURLToPath(new URL('../', import.meta.url));

test(
  'release artifact migrates without dev dependencies and production startup performs no DDL',
  { timeout: 120000 },
  async () => {
    const isolated = await createTestDatabase();
    const root = await mkdtemp(join(tmpdir(), 'lumora-release-'));
    const backend = join(root, 'be');
    const client = new pg.Client({ connectionString: isolated.url });
    let child;
    let exited;
    try {
      await client.connect();
      await mkdir(backend);
      await mkdir(join(root, 'fe'));
      for (const file of ['package.json', 'package-lock.json', '.npmrc'])
        await cp(resolve(cwd, '..', file), join(root, file));
      await cp(
        resolve(cwd, '../fe/package.json'),
        join(root, 'fe/package.json'),
      );
      for (const item of ['package.json', 'dist', 'dist-migrations'])
        await cp(join(cwd, item), join(backend, item), { recursive: true });
      assert.ok(process.env.npm_execpath);
      const npm = (args, env = {}) =>
        spawnSync(process.execPath, [process.env.npm_execpath, ...args], {
          cwd: root,
          env: { ...process.env, ...env },
          encoding: 'utf8',
          timeout: 60000,
        });
      // Initial CI install populates npm's cache; this independently installs the
      // deployable workspace without network or development tooling.
      const install = npm([
        'ci',
        '--omit=dev',
        '--workspace',
        'be',
        '--include-workspace-root=false',
        '--offline',
        '--ignore-scripts',
        '--no-audit',
        '--no-fund',
      ]);
      assert.ifError(install.error);
      assert.equal(install.status, 0, install.stderr);
      await assert.rejects(access(join(root, 'node_modules/tsx')));
      await assert.rejects(access(join(root, 'node_modules/typescript')));
      const probe = createServer();
      probe.listen(0, '127.0.0.1');
      await once(probe, 'listening');
      const address = probe.address();
      assert.ok(address && typeof address !== 'string');
      await new Promise((resolve, reject) =>
        probe.close((error) => (error ? reject(error) : resolve())),
      );
      const env = {
        ...process.env,
        NODE_ENV: 'production',
        HOST: '127.0.0.1',
        PORT: String(address.port),
        DATABASE_URL: isolated.url,
        PUBLIC_ORIGIN: 'https://lumora.example.test',
        SESSION_SECRET: 'release-test-only-secret-at-least-32-bytes',
      };
      const missing = spawnSync(process.execPath, ['dist/server.js'], {
        cwd: backend,
        env,
        encoding: 'utf8',
        timeout: 7000,
      });
      assert.equal(missing.status, 1);
      assert.match(missing.stderr, /startup_failed/);
      assert.equal(
        (
          await client.query(
            "SELECT to_regclass('public.schema_migrations') AS name",
          )
        ).rows[0].name,
        null,
      );
      const migrationCount = (
        await readdir(join(backend, 'dist-migrations/migrations'))
      ).filter((file) => file.endsWith('.sql')).length;
      for (let run = 0; run < 2; run++) {
        const release = npm(
          ['run', 'db:migrate:release', '--workspace', 'be'],
          env,
        );
        assert.ifError(release.error);
        assert.equal(release.status, 0, release.stderr);
        assert.match(release.stdout, /migrations_applied/);
        assert.equal(
          (await client.query('SELECT count(*) FROM public.schema_migrations'))
            .rows[0].count,
          String(migrationCount),
        );
      }
      // Only new connections inherit read-only mode: startup must succeed with
      // SELECT-only DB access, even when an extra migration exists on disk.
      await writeFile(
        join(
          backend,
          'dist-migrations/migrations/9999999999999_runtime_probe.sql',
        ),
        "-- Up Migration\nCREATE TABLE lumora.runtime_probe(id integer);\nSELECT 'sql-private-value'::integer;\n-- Down Migration\nDROP TABLE lumora.runtime_probe;",
      );
      await client.query(
        `ALTER DATABASE "${isolated.name}" SET default_transaction_read_only=on`,
      );
      child = spawn(process.execPath, ['dist/server.js'], {
        cwd: backend,
        env,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      exited = once(child, 'exit');
      let logs = '';
      child.stdout.on('data', (chunk) => {
        logs += String(chunk);
      });
      child.stderr.on('data', (chunk) => {
        logs += String(chunk);
      });
      const deadline = Date.now() + 7000;
      while (!logs.includes('server_listening')) {
        assert.equal(child.exitCode, null, logs);
        assert.ok(Date.now() < deadline, logs);
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      assert.equal(
        (await fetch(`http://127.0.0.1:${address.port}/api/health`)).status,
        200,
      );
      assert.doesNotMatch(logs, /migrations_applied/);
      assert.equal(
        (
          await client.query(
            "SELECT to_regclass('lumora.runtime_probe') AS name",
          )
        ).rows[0].name,
        null,
      );
      child.kill('SIGTERM');
      await exited;
      child = undefined;
      await client.query(
        `ALTER DATABASE "${isolated.name}" RESET default_transaction_read_only`,
      );
      const failure = npm(
        ['run', 'db:migrate:release', '--workspace', 'be'],
        env,
      );
      assert.equal(failure.status, 1);
      assert.match(failure.stderr, /migration_failed/);
      assert.doesNotMatch(
        failure.stdout + failure.stderr,
        /sql-private-value|release-test-only-secret|postgresql:\/\//,
      );
      assert.equal(
        (await client.query('SELECT count(*) FROM public.schema_migrations'))
          .rows[0].count,
        String(migrationCount),
      );
      assert.equal(
        (
          await client.query(
            "SELECT to_regclass('lumora.runtime_probe') AS name",
          )
        ).rows[0].name,
        null,
      );
      const sqlDirectory = join(backend, 'dist-migrations/migrations');
      for (const file of await readdir(sqlDirectory))
        await rm(join(sqlDirectory, file));
      const noFiles = npm(
        ['run', 'db:migrate:release', '--workspace', 'be'],
        env,
      );
      assert.equal(noFiles.status, 1);
      assert.match(noFiles.stderr, /migration_failed/);
    } finally {
      if (child) {
        child.kill('SIGTERM');
        await exited;
      }
      await client.end();
      await isolated.drop();
      assert.equal(dirname(resolve(root)), resolve(tmpdir()));
      assert.match(root, /lumora-release-/);
      await rm(root, { recursive: true, force: true });
    }
  },
);

test('Vercel entry serves health and Owner login without opening its own listener', async (t) => {
  const isolated = await createTestDatabase();
  t.after(() => isolated.drop());
  await migrate(isolated.url);
  const result = spawnSync(
    process.execPath,
    [
      '--import',
      'tsx',
      '--input-type=module',
      '-e',
      `
import assert from 'node:assert/strict';
import { once } from 'node:events';
import app from './index.ts';
import { createDatabase } from './src/database/pool.ts';
import { createAuthRepository } from './src/modules/auth/auth.repository.ts';
import { hashPassword } from './src/modules/auth/password.ts';

const email = 'preview-owner@example.test';
const password = 'test-only-owner-password';
const database = createDatabase(process.env.DATABASE_URL);
try {
  await createAuthRepository(database.pool).bootstrapOwner(email, await hashPassword(password));
} finally {
  await database.close();
}

const server = app.listen(0, '127.0.0.1');
await once(server, 'listening');
const base = 'http://127.0.0.1:' + server.address().port;
const health = await fetch(base + '/api/health');
assert.equal(health.status, 200);
assert.deepEqual(await health.json(), { status: 'ready' });
const session = await fetch(base + '/api/admin/me');
assert.equal(session.status, 401);
await session.text();
const login = await fetch(base + '/api/admin/auth/login', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Origin: process.env.PUBLIC_ORIGIN },
  body: JSON.stringify({ email, password }),
});
assert.equal(login.status, 200);
assert.equal((await login.json()).data.user.role, 'OWNER');
const cookie = login.headers.get('set-cookie') ?? '';
assert.match(cookie, /; Secure(?:;|$)/);
const authenticated = await fetch(base + '/api/admin/me', {
  headers: { Cookie: cookie.split(';')[0] },
});
assert.equal(authenticated.status, 200);
assert.equal((await authenticated.json()).data.user.role, 'OWNER');
await new Promise((resolve, reject) =>
  server.close(error => error ? reject(error) : resolve()),
);
process.exit(0);
`,
    ],
    {
      cwd,
      env: {
        ...process.env,
        PORT: '',
        NODE_ENV: 'production',
        DATABASE_URL: isolated.url,
        PUBLIC_ORIGIN: 'https://lumora-preview.example.test',
        SESSION_SECRET: 'test-only-session-secret-at-least-32-bytes',
        MIDTRANS_SERVER_KEY: '',
        MIDTRANS_MERCHANT_ID: '',
      },
      encoding: 'utf8',
      timeout: 10000,
    },
  );
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
});

test('compiled entry rejects missing config without logging secret values', () => {
  const result = spawnSync(process.execPath, ['dist/server.js'], {
    cwd,
    env: {
      ...process.env,
      PORT: '',
      SESSION_SECRET: 'smoke-secret-do-not-log',
    },
    encoding: 'utf8',
    timeout: 5000,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /configuration_invalid/);
  assert.doesNotMatch(result.stderr + result.stdout, /smoke-secret-do-not-log/);
});

test('compiled entry fails closed when PostgreSQL is unreachable', () => {
  const result = spawnSync(process.execPath, ['dist/server.js'], {
    cwd,
    env: {
      ...process.env,
      PORT: '3001',
      PUBLIC_ORIGIN: 'http://127.0.0.1:3000',
      SESSION_SECRET: 'test-only-session-secret-at-least-32-bytes',
      DATABASE_URL:
        'postgresql://smoke-secret:private-password@127.0.0.1:1/missing',
    },
    encoding: 'utf8',
    timeout: 7000,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /startup_failed/);
  assert.doesNotMatch(
    result.stderr + result.stdout,
    /smoke-secret|private-password/,
  );
});

test(
  'compiled server entry starts and serves health and availability',
  { timeout: 10000 },
  async (context) => {
    const isolated = await createTestDatabase();
    context.after(() => isolated.drop());
    await migrate(isolated.url);
    const probe = createServer();
    probe.listen(0, '127.0.0.1');
    await once(probe, 'listening');
    const address = probe.address();
    assert.ok(address && typeof address !== 'string');
    await new Promise((resolve, reject) =>
      probe.close((error) => (error ? reject(error) : resolve(undefined))),
    );

    const child = spawn(process.execPath, ['dist/server.js'], {
      cwd,
      env: {
        ...process.env,
        PORT: String(address.port),
        HOST: '127.0.0.1',
        NODE_ENV: 'test',
        DATABASE_URL: isolated.url,
        PUBLIC_ORIGIN: 'http://127.0.0.1:3000',
        SESSION_SECRET: 'test-only-session-secret-at-least-32-bytes',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const exited = once(child, 'exit');
    let output = '';
    const errors = [];
    child.stderr.on('data', (chunk) => errors.push(String(chunk)));
    try {
      await new Promise((resolve, reject) => {
        const deadline = setTimeout(
          () => reject(new Error('Startup timed out')),
          5000,
        );
        child.once('error', (error) => {
          clearTimeout(deadline);
          reject(error);
        });
        child.once('exit', () => {
          clearTimeout(deadline);
          reject(new Error(errors.join('')));
        });
        child.stdout.on('data', (chunk) => {
          output += String(chunk);
          if (output.includes('server_listening')) {
            clearTimeout(deadline);
            resolve(undefined);
          }
        });
      });
      const response = await fetch(
        `http://127.0.0.1:${address.port}/api/health`,
        { signal: AbortSignal.timeout(3000) },
      );
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { status: 'ready' });
      const availability = await fetch(
        `http://127.0.0.1:${address.port}/api/availability?start=2090-11-05&end=2090-11-06&quantity=0`,
        { signal: AbortSignal.timeout(3000) },
      );
      assert.equal(availability.status, 400);
      assert.equal((await availability.json()).error.code, 'INVALID_REQUEST');
      assert.equal(availability.headers.get('cache-control'), 'no-store');
      const inventory = await fetch(
        `http://127.0.0.1:${address.port}/api/admin/inventory`,
        { signal: AbortSignal.timeout(3000) },
      );
      assert.equal(inventory.status, 401);
      assert.equal(
        (await inventory.json()).error.code,
        'AUTHENTICATION_REQUIRED',
      );
      const checkout = await fetch(
        `http://127.0.0.1:${address.port}/api/reservations/checkout`,
        {
          method: 'POST',
          headers: {
            Origin: 'http://127.0.0.1:3000',
            'Content-Type': 'application/json',
            'Idempotency-Key': 'checkout-smoke-key-12345678901234567890',
          },
          body: JSON.stringify({
            product_slug: 'standing-rotary-premium',
            rental_start: '2090-11-05',
            rental_end: '2090-11-06',
            quantity: 1,
            customer: {
              full_name: 'Synthetic smoke guest',
              whatsapp: '+628111111111',
            },
            event: { date: '2090-11-05' },
            fulfillment: { type: 'PICKUP' },
            payment_choice: 'DP',
            accepted_terms_version: '11111111-1111-4111-8111-111111111111',
          }),
          signal: AbortSignal.timeout(3000),
        },
      );
      assert.equal(checkout.status, 503);
      assert.equal((await checkout.json()).error.code, 'CHECKOUT_NOT_READY');
      const booking = await fetch(
        `http://127.0.0.1:${address.port}/api/booking/11111111-1111-4111-8111-111111111111`,
        { signal: AbortSignal.timeout(3000) },
      );
      assert.equal(booking.status, 401);
      assert.equal(
        (await booking.json()).error.code,
        'AUTHENTICATION_REQUIRED',
      );
      assert.equal(booking.headers.get('cache-control'), 'private, no-store');
    } finally {
      // Windows child.kill terminates directly; graceful drain/cleanup is exercised
      // portably through the same runtime.shutdown path in lifecycle.test.ts.
      child.kill('SIGTERM');
      const [code] = await exited;
      if (process.platform !== 'win32') assert.equal(code, 0, errors.join(''));
    }
  },
);
