import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { mkdtemp, copyFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createTestDatabase } from './database-harness.js';
import { migrate, migrationsDirectory } from '../scripts/migration-runner.js';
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

test('user-access migration upgrades existing auth data without resetting credentials or sessions', async () => {
  const isolated = await createTestDatabase();
  const database = createDatabase(isolated.url);
  const directory = await mkdtemp(join(tmpdir(), 'lumora-auth-upgrade-'));
  try {
    for (const file of [
      '202611040001_foundation.sql',
      '202611040002_admin_auth.sql',
    ])
      await copyFile(join(migrationsDirectory, file), join(directory, file));
    await migrate(isolated.url, 'up', directory);
    const id = randomUUID();
    const encoded = await hashPassword(password);
    await database.pool.query(
      "INSERT INTO lumora.users(id,email,password_hash,role) VALUES($1,'existing@example.test',$2,'OWNER')",
      [id, encoded],
    );
    await database.pool.query(
      "INSERT INTO lumora.admin_sessions(token_hash,user_id,csrf_token,expires_at) VALUES($1,$2,$3,now()+interval '8 hours')",
      ['a'.repeat(64), id, 'b'.repeat(64)],
    );
    await assert.rejects(
      createAuthService(database.pool, config),
      /migration is required/,
    );
    await migrate(isolated.url);
    const user = (
      await database.pool.query(
        'SELECT password_hash,version FROM lumora.users WHERE id=$1',
        [id],
      )
    ).rows[0];
    assert.equal(user.password_hash, encoded);
    assert.equal(user.version, 1);
    assert.equal(
      (
        await database.pool.query(
          'SELECT revoked_at FROM lumora.admin_sessions',
        )
      ).rows[0].revoked_at,
      null,
    );
    assert.ok(await createAuthService(database.pool, config));
    await assert.rejects(migrate(isolated.url, 'down'));
    assert.equal(
      (await database.pool.query('SELECT version FROM lumora.users')).rows[0]
        .version,
      1,
    );
  } finally {
    await database.close();
    await isolated.drop();
    await rm(directory, { recursive: true, force: true });
  }
});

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

async function userCommand(
  base: string,
  auth: Awaited<ReturnType<typeof login>>,
  method: string,
  path: string,
  body?: unknown,
) {
  return fetch(`${base}/users${path}`, {
    method,
    headers: {
      Cookie: auth.cookie,
      Origin: origin,
      'X-CSRF-Token': auth.body.data.csrf_token,
      'Content-Type': 'application/json',
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

test('Owner manages users with normalized email, safe DTOs, version checks, session revocation and audit', async () => {
  const f = await fixture();
  const initialPassword = 'Local8ab';
  try {
    const owner = await login(f.base);
    const created = await userCommand(f.base, owner, 'POST', '', {
      email: ' New@example.test ',
      role: 'ADMIN',
      password: initialPassword,
    });
    assert.equal(created.status, 201);
    const user = (await created.json()).data.user;
    assert.deepEqual(Object.keys(user).sort(), [
      'email',
      'id',
      'is_active',
      'role',
      'version',
    ]);
    assert.equal(user.email, 'new@example.test');
    assert.equal(user.version, 1);
    const logged = await login(f.base, user.email, undefined, initialPassword);
    assert.equal(logged.response.status, 200);
    const updated = await userCommand(f.base, owner, 'PATCH', `/${user.id}`, {
      version: 1,
      role: 'OWNER',
    });
    assert.equal(updated.status, 200);
    assert.equal((await updated.json()).data.user.version, 2);
    assert.equal(
      (await fetch(`${f.base}/me`, { headers: { Cookie: logged.cookie } }))
        .status,
      401,
    );
    const stale = await userCommand(f.base, owner, 'PATCH', `/${user.id}`, {
      version: 1,
      is_active: false,
    });
    assert.equal(stale.status, 409);
    assert.equal((await stale.json()).error.code, 'USER_VERSION_CONFLICT');
    const newLogin = await login(
      f.base,
      user.email,
      undefined,
      initialPassword,
    );
    assert.equal((await userCommand(f.base, newLogin, 'GET', '')).status, 200);
    const disabled = await userCommand(f.base, owner, 'PATCH', `/${user.id}`, {
      version: 2,
      is_active: false,
    });
    assert.equal(disabled.status, 200);
    assert.equal((await userCommand(f.base, newLogin, 'GET', '')).status, 401);
    assert.equal(
      (await login(f.base, user.email, undefined, initialPassword)).response
        .status,
      401,
    );
    const reset = await userCommand(f.base, owner, 'PATCH', `/${user.id}`, {
      version: 3,
      is_active: true,
      email: 'renamed@example.test',
      password: 'Reset8ab',
    });
    assert.equal(reset.status, 200);
    assert.equal(
      (await login(f.base, 'renamed@example.test', undefined, 'Reset8ab'))
        .response.status,
      200,
    );
    const audits = (
      await f.database.pool.query(
        "SELECT actor_id,object_id,action FROM lumora.activity_logs WHERE action LIKE 'USER_%' ORDER BY occurred_at",
      )
    ).rows;
    assert.deepEqual(
      audits.map((row) => row.action),
      [
        'USER_CREATED',
        'USER_UPDATED',
        'USER_UPDATED',
        'USER_UPDATED',
        'USER_PASSWORD_RESET',
      ],
    );
    assert.ok(
      audits.every(
        (row) => row.actor_id === f.owner && row.object_id === user.id,
      ),
    );
    const logs = JSON.stringify(
      (await f.database.pool.query('SELECT * FROM lumora.activity_logs')).rows,
    );
    assert.doesNotMatch(
      logs,
      /example.test|Reset8ab|Local8ab|password_hash|csrf_token/,
    );
  } finally {
    await f.close();
  }
});

test('user API denies anonymous/Admin/CSRF attempts and rejects invalid or conflicting input', async () => {
  const f = await fixture();
  try {
    assert.equal((await fetch(`${f.base}/users`)).status, 401);
    const owner = await login(f.base);
    const admin = await login(f.base, 'admin@example.test');
    for (const method of ['GET', 'POST', 'PATCH'])
      assert.equal(
        (
          await userCommand(
            f.base,
            admin,
            method,
            method === 'PATCH' ? `/${f.owner}` : '',
            method === 'GET' ? undefined : {},
          )
        ).status,
        403,
      );
    const noCsrf = await fetch(`${f.base}/users`, {
      method: 'POST',
      headers: {
        Cookie: owner.cookie,
        Origin: origin,
        'Content-Type': 'application/json',
      },
      body: '{}',
    });
    assert.equal(noCsrf.status, 403);
    const hostile = await fetch(`${f.base}/users`, {
      method: 'POST',
      headers: {
        Cookie: owner.cookie,
        Origin: 'https://hostile.test',
        'X-CSRF-Token': owner.body.data.csrf_token,
        'Content-Type': 'application/json',
      },
      body: '{}',
    });
    assert.equal(hostile.status, 403);
    for (const body of [
      null,
      [],
      {},
      { email: 'invalid', role: 'ADMIN', password },
      { email: 'x@example.test', role: 'ROOT', password },
      { email: 'x@example.test', role: 'ADMIN', password: 'Short7a' },
      { email: 'x@example.test', role: 'ADMIN', password, is_active: false },
    ])
      assert.equal(
        (await userCommand(f.base, owner, 'POST', '', body)).status,
        400,
      );
    const duplicate = await userCommand(f.base, owner, 'POST', '', {
      email: ' ADMIN@example.test ',
      role: 'ADMIN',
      password,
    });
    assert.equal(duplicate.status, 409);
    assert.equal((await duplicate.json()).error.code, 'EMAIL_ALREADY_EXISTS');
    for (const query of [
      '?page=0',
      '?page_size=101',
      '?page=1&page=2',
      '?page=1.5',
      '?sort=password_hash',
      '?page=1000001',
    ])
      assert.equal(
        (await userCommand(f.base, owner, 'GET', query)).status,
        400,
      );
    const list = await userCommand(f.base, owner, 'GET', '?page=1&page_size=2');
    assert.equal(list.headers.get('cache-control'), 'private, no-store');
    const json = await list.json();
    assert.equal(json.data.items.length, 2);
    assert.deepEqual(json.meta.pagination, { page: 1, page_size: 2, total: 3 });
    const second = (
      await (
        await userCommand(f.base, owner, 'GET', '?page=2&page_size=2')
      ).json()
    ).data.items;
    assert.equal(second.length, 1);
    assert.ok(
      !json.data.items.some((row: { id: string }) => row.id === second[0].id),
    );
    for (const body of [
      { version: 1 },
      { version: 1, role: 'ROOT' },
      { version: 1, is_active: 'false' },
      { version: 0, email: 'a@example.test' },
      { version: 1, password: 'Short7a' },
      { version: 1, email: 'a@example.test', id: f.owner },
    ])
      assert.equal(
        (await userCommand(f.base, owner, 'PATCH', `/${f.admin}`, body)).status,
        400,
      );
    assert.equal(
      (
        await userCommand(f.base, owner, 'PATCH', '/invalid', {
          version: 1,
          is_active: false,
        })
      ).status,
      400,
    );
    assert.equal(
      (
        await userCommand(f.base, owner, 'PATCH', `/${randomUUID()}`, {
          version: 1,
          is_active: false,
        })
      ).status,
      404,
    );
    const conflict = await userCommand(f.base, owner, 'PATCH', `/${f.admin}`, {
      version: 1,
      email: 'owner@example.test',
    });
    assert.equal(conflict.status, 409);
    assert.equal(
      (
        await f.database.pool.query(
          "SELECT count(*) FROM lumora.activity_logs WHERE action LIKE 'USER_%'",
        )
      ).rows[0].count,
      '0',
    );
  } finally {
    await f.close();
  }
});

test('concurrent Owner changes preserve a live Owner, reject stale authority, and roll back when audit fails', async () => {
  const f = await fixture();
  try {
    const owner = await login(f.base);
    const last = await userCommand(f.base, owner, 'PATCH', `/${f.owner}`, {
      version: 1,
      role: 'ADMIN',
    });
    assert.equal(last.status, 409);
    assert.equal((await last.json()).error.code, 'LAST_ACTIVE_OWNER');
    const created = (
      await (
        await userCommand(f.base, owner, 'POST', '', {
          email: 'other-owner@example.test',
          role: 'OWNER',
          password,
        })
      ).json()
    ).data.user;
    const other = await login(f.base, created.email);
    const a = await f.service.authenticate(owner.cookie.split('=')[1]!);
    const b = await f.service.authenticate(other.cookie.split('=')[1]!);
    const outcomes = await Promise.all([
      userCommand(f.base, owner, 'PATCH', `/${f.owner}`, {
        version: 1,
        is_active: false,
      }),
      userCommand(f.base, other, 'PATCH', `/${created.id}`, {
        version: 1,
        role: 'ADMIN',
      }),
    ]);
    assert.deepEqual(
      outcomes.map((result) => result.status).sort(),
      [200, 409],
    );
    assert.equal(
      (
        await f.database.pool.query(
          "SELECT count(*) FROM lumora.users WHERE role='OWNER' AND is_active",
        )
      ).rows[0].count,
      '1',
    );
    const stale = outcomes[0]!.status === 200 ? a : b;
    await assert.rejects(
      f.service.users.create(stale, {
        email: 'stale@example.test',
        role: 'ADMIN',
        password,
      }),
      { status: 401 },
    );
    const live = outcomes[0]!.status === 200 ? b : a;
    // Hold the writer lock while invalidating authority after middleware's snapshot.
    const blocker = await f.database.pool.connect();
    try {
      await blocker.query('BEGIN');
      await blocker.query('SELECT pg_advisory_xact_lock(190019)');
      const pending = f.service.users.create(live, {
        email: 'racing@example.test',
        role: 'ADMIN',
        password,
      });
      const denied = assert.rejects(pending, { status: 403 });
      await blocker.query("UPDATE lumora.users SET role='ADMIN' WHERE id=$1", [
        live.user_id,
      ]);
      await blocker.query('COMMIT');
      await denied;
      await blocker.query("UPDATE lumora.users SET role='OWNER' WHERE id=$1", [
        live.user_id,
      ]);
    } finally {
      blocker.release();
    }
    await f.database.pool
      .query(`CREATE FUNCTION lumora.reject_user_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF NEW.action='USER_CREATED' THEN RAISE EXCEPTION 'test audit failure'; END IF; RETURN NEW; END $$;
      CREATE TRIGGER reject_user_audit BEFORE INSERT ON lumora.activity_logs FOR EACH ROW EXECUTE FUNCTION lumora.reject_user_audit()`);
    await assert.rejects(
      f.service.users.create(live, {
        email: 'rollback@example.test',
        role: 'ADMIN',
        password,
      }),
    );
    assert.equal(
      (
        await f.database.pool.query(
          "SELECT count(*) FROM lumora.users WHERE email IN ('rollback@example.test','racing@example.test','stale@example.test')",
        )
      ).rows[0].count,
      '0',
    );
  } finally {
    await f.close();
  }
});

test('operator recovery is explicit, existing-Owner-only, revokes sessions and never prints credentials', async () => {
  const f = await fixture();
  try {
    const owner = await login(f.base);
    const run = (
      id: string,
      confirm = 'recover-existing-owner',
      input = 'replacement-recovery-password',
    ) =>
      spawnSync(
        process.execPath,
        ['--import', 'tsx', 'scripts/recover-owner.ts'],
        {
          env: {
            ...process.env,
            DATABASE_URL: f.database.pool.options.connectionString,
            RECOVER_OWNER_ID: id,
            CONFIRM_OWNER_RECOVERY: confirm,
          },
          input,
          encoding: 'utf8',
          timeout: 10000,
        },
      );
    for (const result of [
      run(f.owner, ''),
      run(f.admin),
      run(randomUUID()),
      run(f.owner, 'recover-existing-owner', 'weak'),
    ]) {
      assert.ifError(result.error);
      assert.equal(result.status, 1);
      assert.doesNotMatch(
        result.stdout + result.stderr,
        /replacement-recovery|example.test/,
      );
    }
    await f.database.pool.query(
      'UPDATE lumora.users SET is_active=false WHERE id=$1',
      [f.owner],
    );
    const result = run(f.owner);
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
    assert.doesNotMatch(
      result.stdout + result.stderr,
      /replacement-recovery|example.test/,
    );
    assert.equal(
      (await fetch(`${f.base}/me`, { headers: { Cookie: owner.cookie } }))
        .status,
      401,
    );
    assert.equal(
      (
        await login(
          f.base,
          'owner@example.test',
          undefined,
          'replacement-recovery-password',
        )
      ).response.status,
      200,
    );
    const log = (
      await f.database.pool.query(
        "SELECT actor_id,object_id FROM lumora.activity_logs WHERE action='OWNER_RECOVERED_BY_OPERATOR'",
      )
    ).rows;
    assert.deepEqual(log, [{ actor_id: null, object_id: f.owner }]);
  } finally {
    await f.close();
  }
});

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
