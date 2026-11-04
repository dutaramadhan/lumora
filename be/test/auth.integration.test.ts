import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { createTestDatabase } from './database-harness.js';
import { migrate } from '../scripts/migration-runner.js';
import { createDatabase } from '../src/database/pool.js';
import { loadConfig } from '../src/config/environment.js';
import { startServer } from '../src/lifecycle.js';
import {
  createAuthService,
  digestSession,
} from '../src/modules/auth/auth.service.js';
import {
  createAdminRouter,
  authSuccess,
} from '../src/modules/auth/auth.controller.js';
import { requireRoles } from '../src/modules/auth/auth.middleware.js';
import { hashPassword } from '../src/modules/auth/password.js';
import { createAuthRepository } from '../src/modules/auth/auth.repository.js';

const origin = 'https://lumora.example.test';
const password = 'test-only-password-long-enough';
const config = {
  publicOrigin: origin,
  sessionSecret: 'test-only-secret-with-more-than-32-bytes',
  secureCookie: true,
};

test('concurrent bootstrap creates exactly one first Owner and one audit event', async () => {
  const isolated = await createTestDatabase();
  const database = createDatabase(isolated.url);
  try {
    await assert.rejects(
      createAuthService(database.pool, config),
      /migration is required/,
    );
    await migrate(isolated.url);
    const encoded = await hashPassword(password);
    const repository = createAuthRepository(database.pool);
    const results = await Promise.allSettled([
      repository.bootstrapOwner('first@example.test', encoded),
      repository.bootstrapOwner('second@example.test', encoded),
    ]);
    assert.equal(
      results.filter((result) => result.status === 'fulfilled').length,
      1,
    );
    assert.equal(
      (await database.pool.query('SELECT count(*) FROM lumora.users')).rows[0]
        .count,
      '1',
    );
    assert.equal(
      (await database.pool.query('SELECT count(*) FROM lumora.activity_logs'))
        .rows[0].count,
      '1',
    );
  } finally {
    await database.close();
    await isolated.drop();
  }
});

async function fixture() {
  const isolated = await createTestDatabase();
  const database = createDatabase(isolated.url);
  try {
    await migrate(isolated.url);
    const owner = randomUUID();
    const admin = randomUUID();
    const inactive = randomUUID();
    const encoded = await hashPassword(password);
    await database.pool.query(
      `INSERT INTO lumora.users(id,email,password_hash,role,is_active)
      VALUES ($1,'owner@example.test',$4,'OWNER',true),($2,'admin@example.test',$4,'ADMIN',true),($3,'inactive@example.test',$4,'ADMIN',false)`,
      [owner, admin, inactive, encoded],
    );
    const service = await createAuthService(database.pool, config);
    const router = createAdminRouter(service, config);
    // Test-only resource proves the reusable role gate; no fake production feature.
    router.get('/owner-probe', requireRoles('OWNER'), (_request, response) => {
      authSuccess(response, { allowed: true });
    });
    const runtime = await startServer(
      { ...loadConfig({ PORT: '3001' }), port: 0 },
      database.close,
      database.checkReady,
      router,
    );
    const address = runtime.server.address();
    assert.ok(address && typeof address !== 'string');
    const base = `http://127.0.0.1:${address.port}/api/admin`;
    return {
      database,
      owner,
      admin,
      inactive,
      service,
      base,
      async close() {
        await runtime.shutdown();
        await isolated.drop();
      },
    };
  } catch (error) {
    await database.close();
    await isolated.drop();
    throw error;
  }
}

async function login(
  base: string,
  email = 'owner@example.test',
  cookie?: string,
  suppliedPassword = password,
) {
  const response = await fetch(`${base}/auth/login`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: origin,
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: JSON.stringify({ email, password: suppliedPassword }),
  });
  const body = await response.json();
  return {
    response,
    body,
    cookie: response.headers.get('set-cookie')?.split(';')[0] ?? '',
  };
}

test('secure login, cookie attributes, session rotation, CSRF logout and audit', async () => {
  const f = await fixture();
  try {
    assert.equal((await fetch(`${f.base}/me`)).status, 401);
    const first = await login(f.base, ' OWNER@example.test ');
    assert.equal(first.response.status, 200);
    assert.equal(first.body.data.user.role, 'OWNER');
    const setCookie = first.response.headers.get('set-cookie') ?? '';
    for (const attribute of [
      'HttpOnly',
      'Secure',
      'SameSite=Lax',
      'Path=/',
      'Max-Age=28800',
    ])
      assert.ok(setCookie.includes(attribute), setCookie);
    assert.doesNotMatch(setCookie, /Domain=/i);
    const rawToken = first.cookie.split('=')[1];
    assert.ok(rawToken);
    const stored = (
      await f.database.pool.query(
        'SELECT token_hash,csrf_token FROM lumora.admin_sessions',
      )
    ).rows[0];
    assert.equal(stored.token_hash, digestSession(rawToken));
    assert.notEqual(stored.token_hash, rawToken);
    assert.equal(
      (
        await fetch(`${f.base}/me`, { headers: { Cookie: first.cookie } })
      ).headers.get('cache-control'),
      'private, no-store',
    );
    const second = await login(f.base, 'owner@example.test', first.cookie);
    assert.notEqual(second.cookie, first.cookie);
    assert.equal(
      (await fetch(`${f.base}/me`, { headers: { Cookie: first.cookie } }))
        .status,
      401,
    );
    assert.equal(
      (
        await fetch(`${f.base}/auth/logout`, {
          method: 'POST',
          headers: { Cookie: second.cookie, Origin: origin },
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await fetch(`${f.base}/auth/logout`, {
          method: 'POST',
          headers: {
            Cookie: second.cookie,
            Origin: 'https://attacker.test',
            'X-CSRF-Token': second.body.data.csrf_token,
          },
        })
      ).status,
      403,
    );
    const logout = await fetch(`${f.base}/auth/logout`, {
      method: 'POST',
      headers: {
        Cookie: second.cookie,
        Referer: `${origin}/admin`,
        'X-CSRF-Token': second.body.data.csrf_token,
      },
    });
    assert.equal(logout.status, 200);
    assert.match(
      logout.headers.get('set-cookie') ?? '',
      /Expires=Thu, 01 Jan 1970/,
    );
    assert.equal(
      (await fetch(`${f.base}/me`, { headers: { Cookie: second.cookie } }))
        .status,
      401,
    );
    const audit = await f.database.pool.query(
      'SELECT action,actor_id FROM lumora.activity_logs ORDER BY occurred_at',
    );
    assert.deepEqual(
      audit.rows.map((row) => row.action),
      ['LOGIN_SUCCEEDED', 'LOGIN_SUCCEEDED', 'LOGOUT'],
    );
    assert.ok(audit.rows.every((row) => row.actor_id === f.owner));
    const serialized = JSON.stringify(audit.rows);
    assert.ok(
      !serialized.includes(password) &&
        !serialized.includes('owner@example.test') &&
        !serialized.includes(rawToken),
    );
  } finally {
    await f.close();
  }
});

test('role, active flag and database expiry are enforced on every request', async () => {
  const f = await fixture();
  try {
    const owner = await login(f.base);
    const admin = await login(f.base, 'admin@example.test');
    assert.equal(
      (
        await fetch(`${f.base}/owner-probe`, {
          headers: { Cookie: admin.cookie },
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await fetch(`${f.base}/owner-probe`, {
          headers: { Cookie: owner.cookie },
        })
      ).status,
      200,
    );
    await f.database.pool.query(
      "UPDATE lumora.users SET role='ADMIN' WHERE id=$1",
      [f.owner],
    );
    assert.equal(
      (
        await fetch(`${f.base}/owner-probe`, {
          headers: { Cookie: owner.cookie },
        })
      ).status,
      403,
    );
    await f.database.pool.query(
      'UPDATE lumora.users SET is_active=false WHERE id=$1',
      [f.admin],
    );
    assert.equal(
      (await fetch(`${f.base}/me`, { headers: { Cookie: admin.cookie } }))
        .status,
      401,
    );
    await f.database.pool.query(
      "UPDATE lumora.admin_sessions SET created_at=now()-interval '10 hours', expires_at=now()-interval '1 hour'",
    );
    assert.equal(
      (await fetch(`${f.base}/me`, { headers: { Cookie: owner.cookie } }))
        .status,
      401,
    );
    assert.equal(
      (
        await fetch(`${f.base}/me`, {
          headers: { Cookie: 'lumora_admin=forged' },
        })
      ).status,
      401,
    );
    assert.equal(
      (
        await fetch(`${f.base}/me`, {
          headers: { Cookie: `${owner.cookie}; ${owner.cookie}` },
        })
      ).status,
      401,
    );
  } finally {
    await f.close();
  }
});

test('invalid login is generic, validates Origin/JSON, and throttles across service instances', async () => {
  const f = await fixture();
  try {
    const unknown = await login(f.base, 'missing@example.test');
    const wrong = await login(f.base, 'owner@example.test', undefined, 'wrong');
    const inactive = await login(f.base, 'inactive@example.test');
    for (const attempt of [unknown, wrong, inactive]) {
      assert.equal(attempt.response.status, 401);
      assert.deepEqual(attempt.body.error, unknown.body.error);
    }
    assert.equal(
      (
        await fetch(`${f.base}/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'owner@example.test', password }),
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await fetch(`${f.base}/auth/login`, {
          method: 'POST',
          headers: { Origin: origin, 'Content-Type': 'application/json' },
          body: '{bad',
        })
      ).status,
      400,
    );
    assert.equal(
      (
        await fetch(`${f.base}/auth/login`, {
          method: 'POST',
          headers: { Origin: origin, 'Content-Type': 'text/plain' },
          body: 'not json',
        })
      ).status,
      400,
    );
    const other = await createAuthService(f.database.pool, config);
    const results = await Promise.all(
      Array.from({ length: 8 }, (_, index) =>
        (index % 2 ? f.service : other)
          .login('rate@example.test', 'wrong', 'rate-source', null)
          .catch((error: unknown) => error),
      ),
    );
    const statuses = results.map((error) =>
      typeof error === 'object' && error !== null && 'status' in error
        ? error.status
        : 0,
    );
    assert.equal(statuses.filter((status) => status === 401).length, 5);
    assert.equal(statuses.filter((status) => status === 429).length, 3);
    const limited = await login(
      f.base,
      'rate@example.test',
      undefined,
      'wrong',
    );
    assert.equal(limited.response.status, 429);
    assert.equal(limited.response.headers.get('retry-after'), '900');
    assert.equal(limited.response.headers.get('set-cookie'), null);
    assert.equal(limited.body.error.code, 'RATE_LIMITED');
    const spoofed = await Promise.all(
      Array.from({ length: 22 }, (_, index) =>
        fetch(`${f.base}/auth/login`, {
          method: 'POST',
          headers: {
            Origin: origin,
            'Content-Type': 'application/json',
            'X-Forwarded-For': `192.0.2.${index}`,
          },
          body: JSON.stringify({
            email: `ip-probe-${index}@example.test`,
            password: 'wrong',
          }),
        }).then((response) => response.status),
      ),
    );
    assert.ok(
      spoofed.includes(429),
      'forged proxy headers must not bypass the source-IP quota',
    );
    assert.ok(spoofed.every((status) => status === 401 || status === 429));
    const buckets = await f.database.pool.query(
      'SELECT bucket_hash FROM lumora.login_rate_limits',
    );
    assert.ok(
      buckets.rows.every(
        (row) =>
          !String(row.bucket_hash).includes('@') &&
          !String(row.bucket_hash).includes('rate-source'),
      ),
    );
    await f.database.pool.query(
      "UPDATE lumora.login_rate_limits SET window_started_at=now()-interval '16 minutes'",
    );
    await assert.rejects(
      other.login('rate@example.test', 'wrong', 'rate-source', null),
      { status: 401 },
    );
  } finally {
    await f.close();
  }
});

test('first-owner CLI hashes stdin credentials, audits and cannot overwrite or re-bootstrap', async () => {
  const isolated = await createTestDatabase();
  const database = createDatabase(isolated.url);
  try {
    await migrate(isolated.url);
    const run = (input: string) =>
      spawnSync(
        process.execPath,
        ['--import', 'tsx', 'scripts/bootstrap-owner.ts'],
        {
          env: {
            ...process.env,
            DATABASE_URL: isolated.url,
            BOOTSTRAP_OWNER_EMAIL: 'bootstrap@example.test',
          },
          input,
          encoding: 'utf8',
          timeout: 10000,
        },
      );
    const weak = run('weak');
    assert.equal(weak.status, 1);
    const first = run(`${password}\n`);
    assert.ifError(first.error);
    assert.equal(first.status, 0, first.stderr);
    assert.doesNotMatch(
      first.stdout + first.stderr,
      /bootstrap@example.test|test-only-password/,
    );
    const user = (
      await database.pool.query('SELECT role,password_hash FROM lumora.users')
    ).rows[0];
    assert.equal(user.role, 'OWNER');
    assert.match(user.password_hash, /^\$argon2id\$/);
    assert.notEqual(user.password_hash, password);
    assert.equal(run('a different long password').status, 1);
    await assert.rejects(migrate(isolated.url, 'down'));
    assert.equal(
      (await database.pool.query('SELECT count(*) FROM lumora.users')).rows[0]
        .count,
      '1',
    );
    assert.equal(
      (
        await database.pool.query(
          "SELECT count(*) FROM lumora.activity_logs WHERE action='OWNER_BOOTSTRAPPED'",
        )
      ).rows[0].count,
      '1',
    );
  } finally {
    await database.close();
    await isolated.drop();
  }
});
