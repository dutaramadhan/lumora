import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { cp, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { migrate, migrationsDirectory } from '../scripts/migration-runner.js';
import { createDatabase } from '../src/database/pool.js';
import { createTestDatabase } from './database-harness.js';
import { createBookingService } from '../src/modules/reservations/booking.service.js';
import { createBookingRouter } from '../src/modules/reservations/booking.controller.js';
import { quote } from '../src/modules/catalog/business-quote.js';
import { startServer } from '../src/lifecycle.js';
import { loadConfig } from '../src/config/environment.js';

const origin = 'https://booking.example.test';
const config = {
  publicOrigin: origin,
  sessionSecret: 'booking-test-only-secret-longer-than-32-bytes',
  secureCookie: true,
};
const product = '23000000-0000-4000-8000-000000000001',
  unit = '23000000-0000-4000-8000-000000000002';
const phone = '+628111111111';
const digest = (token: string) =>
  createHash('sha256').update(token).digest('hex');
async function fixture() {
  const isolated = await createTestDatabase(),
    db = createDatabase(isolated.url);
  let runtime: Awaited<ReturnType<typeof startServer>> | undefined;
  try {
    await assert.rejects(
      createBookingService(db.pool, config),
      /migration is required/,
    );
    await migrate(isolated.url);
    const actor = randomUUID(),
      customer = randomUUID(),
      revision = randomUUID();
    await db.pool.query(
      "INSERT INTO lumora.users(id,email,password_hash,role) VALUES($1,'booking-owner@example.test','not-a-login-credential','OWNER')",
      [actor],
    );
    await db.pool.query(
      "INSERT INTO lumora.customers(id,full_name,whatsapp_normalized,email) VALUES($1,'Private profile name',$2,'private@example.test')",
      [customer, phone],
    );
    const terms = {
      rental: 'Private fixture rental terms',
      deposit: 'Synthetic',
      cancellation: 'Synthetic',
      privacy: 'Synthetic',
    };
    await db.pool.query(
      "INSERT INTO lumora.business_config_revisions(id,product_id,purpose,min_days,max_days,dp_percent,deposit_per_unit,pickup_enabled,terms,created_by) VALUES($1,$2,'SYNTHETIC',1,1,50,401,true,$3,$4)",
      [revision, product, terms, actor],
    );
    await db.pool.query(
      'UPDATE lumora.business_config_revisions SET sealed=true WHERE id=$1',
      [revision],
    );
    await db.pool.query(
      'INSERT INTO lumora.business_config_approvals(revision_id,product_id,approved_by) VALUES($1,$2,$3)',
      [revision, product, actor],
    );
    const bookings: Array<{ id: string; code: string }> = [];
    // Privileged synthetic history only in this unique DB, not a public creation path.
    for (const day of ['05', '07']) {
      const id = randomUUID(),
        code = 'LMR-' + randomBytes(16).toString('hex').toUpperCase(),
        start = `2090-11-${day}`,
        end = `2090-11-${String(Number(day) + 1).padStart(2, '0')}`;
      const price = quote(
        {
          purpose: 'SYNTHETIC',
          min_days: 1,
          max_days: 1,
          dp_percent: 50,
          deposit_per_unit: '401',
          pickup_enabled: true,
          rates: [{ days: 1, amount: '9007199254740993' }],
          regions: [],
          terms,
        },
        revision,
        {
          rental_start: start,
          rental_end: end,
          quantity: 1,
          fulfillment: { method: 'PICKUP' },
          payment_choice: 'DP',
        },
      );
      const client = await db.pool.connect();
      try {
        await client.query('BEGIN');
        await client.query(
          `WITH instant AS (SELECT clock_timestamp() stamp) INSERT INTO lumora.reservations(id,code,product_id,customer_id,customer_name_snapshot,customer_whatsapp_snapshot,customer_email_snapshot,rental_start,rental_end,quantity,status,created_at,hold_expires_at,event_date,fulfillment,notes,configuration_version,pricing_snapshot,policy_snapshot)
          SELECT $1,$2,$3,$4,'Private booking guest',$5,'private-booking@example.test',$6,$7,1,'AWAITING_PAYMENT',stamp,stamp+interval '30 minutes',$6,'PICKUP','Private internal event notes',$8,$9,$10 FROM instant`,
          [
            id,
            code,
            product,
            customer,
            phone,
            start,
            end,
            revision,
            JSON.stringify(price),
            JSON.stringify({
              schema_version: 1,
              configuration_version: revision,
              terms_version: revision,
              terms,
            }),
          ],
        );
        await client.query(
          "INSERT INTO lumora.reservation_units(id,product_id,reservation_id,unit_id,allocation_state) VALUES($1,$2,$3,$4,'HELD')",
          [randomUUID(), product, id, unit],
        );
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
      bookings.push({ id, code });
    }
    const service = await createBookingService(db.pool, config);
    runtime = await startServer(
      { ...loadConfig({ PORT: '3001' }), port: 0 },
      db.close,
      db.checkReady,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      createBookingRouter(service, config),
    );
    const address = runtime.server.address();
    assert.ok(address && typeof address !== 'string');
    const base = `http://127.0.0.1:${address.port}/api/booking`;
    async function lookup(
      value: unknown = { booking_code: bookings[0]!.code, whatsapp: phone },
      cookie = '',
      extra: Record<string, string> = {},
    ) {
      const response = await fetch(base + '/lookup', {
        method: 'POST',
        headers: {
          Origin: origin,
          'Content-Type': 'application/json',
          ...(cookie ? { Cookie: cookie } : {}),
          ...extra,
        },
        body: JSON.stringify(value),
      });
      return {
        status: response.status,
        json: await response.json(),
        headers: response.headers,
        cookie: response.headers.get('set-cookie')?.split(';')[0] ?? '',
      };
    }
    async function get(id = bookings[0]!.id, cookie = '') {
      const response = await fetch(base + '/' + id, {
        headers: cookie ? { Cookie: cookie } : {},
      });
      return {
        status: response.status,
        json: await response.json(),
        headers: response.headers,
      };
    }
    async function logout(
      cookie: string,
      csrf: string,
      extra: Record<string, string> = {},
    ) {
      const response = await fetch(base + '/logout', {
        method: 'POST',
        headers: {
          Origin: origin,
          'Content-Type': 'application/json',
          Cookie: cookie,
          'X-CSRF-Token': csrf,
          ...extra,
        },
        body: '{}',
      });
      return {
        status: response.status,
        json: await response.json(),
        headers: response.headers,
      };
    }
    return {
      db,
      service,
      bookings,
      customer,
      lookup,
      get,
      logout,
      base,
      url: isolated.url,
      async close() {
        await runtime!.shutdown();
        await isolated.drop();
      },
    };
  } catch (error) {
    if (runtime) await runtime.shutdown();
    else await db.close();
    await isolated.drop();
    throw error;
  }
}

test('booking access migration failure is atomic, empty replay/down works and populated/later state refuses down', async () => {
  const isolated = await createTestDatabase(),
    db = createDatabase(isolated.url),
    directory = await mkdtemp(join(tmpdir(), 'lumora-booking-before-'));
  try {
    for (const file of await readdir(migrationsDirectory))
      if (file.endsWith('.sql') && file < '202611070001_booking_access.sql')
        await cp(join(migrationsDirectory, file), join(directory, file));
    await migrate(isolated.url, 'up', directory);
    await cp(
      join(migrationsDirectory, '202611070001_booking_access.sql'),
      join(directory, '202611070001_booking_access.sql'),
    );
    await db.pool.query(
      'CREATE TABLE lumora.booking_lookup_limits(id integer)',
    );
    await assert.rejects(migrate(isolated.url, 'up', directory));
    assert.equal(
      (
        await db.pool.query(
          'SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid()',
        )
      ).rows[0].count,
      '0',
      'failed migration must finish closing its connection before returning',
    );
    assert.equal(
      (
        await db.pool.query(
          "SELECT to_regclass('lumora.booking_sessions') AS name",
        )
      ).rows[0].name,
      null,
    );
    await db.pool.query('DROP TABLE lumora.booking_lookup_limits');
    await migrate(isolated.url, 'up', directory);
    assert.deepEqual(await migrate(isolated.url, 'up', directory), []);
    await migrate(isolated.url, 'down', directory);
    assert.equal(
      (
        await db.pool.query(
          "SELECT to_regclass('lumora.booking_sessions') AS name",
        )
      ).rows[0].name,
      null,
    );
    await migrate(isolated.url, 'up', directory);
    await db.pool.query('CREATE TABLE lumora.future_booking_probe(id integer)');
    await assert.rejects(migrate(isolated.url, 'down', directory));
    assert.equal(
      (
        await db.pool.query(
          'SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid()',
        )
      ).rows[0].count,
      '0',
      'migration lifecycle must leave no connections to race database teardown',
    );
  } finally {
    await db.close();
    await isolated.drop();
    await rm(directory, { recursive: true, force: true });
  }
});

test('code-only, wrong phone and unknown code share a generic failure and never create scope or reveal data', async () => {
  const f = await fixture();
  try {
    const outcomes = [];
    for (const value of [
      { booking_code: f.bookings[0]!.code },
      { booking_code: f.bookings[0]!.code, whatsapp: '+628999999999' },
      { booking_code: 'UNKNOWN', whatsapp: phone },
    ]) {
      const result = await f.lookup(value);
      assert.equal(result.status, 404);
      assert.equal(result.headers.get('cache-control'), 'private, no-store');
      assert.equal(result.headers.get('set-cookie'), null);
      outcomes.push(result.json.error);
    }
    assert.deepEqual(outcomes[0], outcomes[1]);
    assert.deepEqual(outcomes[1], outcomes[2]);
    assert.equal(
      (await f.db.pool.query('SELECT count(*) FROM lumora.booking_sessions'))
        .rows[0].count,
      '0',
    );
    assert.equal((await f.get()).status, 401);
    assert.equal(
      (await f.lookup(undefined, '', { Origin: 'https://untrusted.test' }))
        .status,
      403,
    );
    assert.equal(
      (await f.lookup(undefined, '', { 'Content-Type': 'text/plain' })).status,
      400,
    );
  } finally {
    await f.close();
  }
});

test('paired lookup mints independent opaque cookie/CSRF, uses immutable phone and returns one private-safe current projection', async () => {
  const f = await fixture();
  try {
    await f.db.pool.query(
      'UPDATE lumora.customers SET whatsapp_normalized=$1 WHERE id=$2',
      ['+628999999999', f.customer],
    );
    const result = await f.lookup({
      booking_code: f.bookings[0]!.code,
      whatsapp: phone.replace('+62', '0'),
    });
    assert.equal(result.status, 200);
    const cookie = result.headers.get('set-cookie')!;
    assert.match(cookie, /HttpOnly/);
    assert.match(cookie, /Secure/);
    assert.match(cookie, /SameSite=Lax/);
    assert.match(cookie, /Max-Age=900/);
    assert.match(cookie, /Path=\//);
    assert.doesNotMatch(cookie, /Domain=/);
    const token = result.cookie.split('=')[1]!;
    assert.match(token, /^[a-f0-9]{64}$/);
    assert.match(result.json.data.csrf_token, /^[a-f0-9]{64}$/);
    assert.notEqual(token, result.json.data.csrf_token);
    assert.equal(result.json.data.reservation_id, f.bookings[0]!.id);
    assert.equal(
      result.json.data.agreement_price.rental_total,
      '9007199254740993',
    );
    assert.equal(result.json.data.financials.available, false);
    assert.equal(result.json.data.financials.net_paid, null);
    assert.equal(result.json.data.financials.outstanding, null);
    assert.doesNotMatch(
      JSON.stringify(result.json.data),
      /Private|private@|notes|whatsapp|customer|token_hash|unit_id|csrf_secret/,
    );
    const row = (
      await f.db.pool.query(
        "SELECT token_hash,expires_at-created_at=interval '15 minutes' exact FROM lumora.booking_sessions",
      )
    ).rows[0];
    assert.equal(row.token_hash, digest(token));
    assert.equal(row.exact, true);
    const refreshed = (await f.get(f.bookings[0]!.id, result.cookie)).json.data;
    assert.match(refreshed.server_time, /Z$/);
    assert.deepEqual(
      { ...refreshed, server_time: result.json.data.server_time },
      result.json.data,
    );
    assert.equal(
      (
        await f.lookup({
          booking_code: f.bookings[0]!.code,
          whatsapp: '+628999999999',
        })
      ).status,
      404,
    );
    await assert.rejects(migrate(f.url, 'down'));
  } finally {
    await f.close();
  }
});

test('context scope, replacement, forged/duplicate/Admin cookie and logout CSRF cannot authorize another booking', async () => {
  const f = await fixture();
  try {
    const first = await f.lookup();
    const csrf = first.json.data.csrf_token;
    assert.equal((await f.get(f.bookings[1]!.id, first.cookie)).status, 404);
    assert.equal((await f.get(randomUUID(), first.cookie)).status, 404);
    assert.equal(
      (await f.get(f.bookings[0]!.id, first.cookie + '; ' + first.cookie))
        .status,
      401,
    );
    assert.equal(
      (
        await f.get(
          f.bookings[0]!.id,
          'lumora_admin=' + first.cookie.split('=')[1],
        )
      ).status,
      401,
    );
    assert.equal((await f.logout(first.cookie, '')).status, 403);
    assert.equal(
      (await f.logout(first.cookie, csrf, { Origin: 'https://untrusted.test' }))
        .status,
      403,
    );
    const second = await f.lookup(
      { booking_code: f.bookings[1]!.code, whatsapp: phone },
      first.cookie,
    );
    assert.equal(second.status, 200);
    assert.notEqual(second.cookie, first.cookie);
    assert.equal((await f.get(f.bookings[0]!.id, first.cookie)).status, 401);
    assert.equal((await f.get(f.bookings[0]!.id, second.cookie)).status, 404);
    assert.equal((await f.get(f.bookings[1]!.id, second.cookie)).status, 200);
    assert.equal((await f.logout(second.cookie, csrf)).status, 403);
    const logged = await f.logout(second.cookie, second.json.data.csrf_token);
    assert.equal(logged.status, 200);
    assert.match(logged.headers.get('set-cookie')!, /Expires=Thu, 01 Jan 1970/);
    assert.equal((await f.get(f.bookings[1]!.id, second.cookie)).status, 401);
    const malformed = 'lumora_booking=forged';
    assert.equal((await f.get(f.bookings[1]!.id, malformed)).status, 401);
    await assert.rejects(
      f.db.pool.query('UPDATE lumora.booking_sessions SET revoked_at=NULL'),
    );
  } finally {
    await f.close();
  }
});

test('DB-backed code throttling spans instances and does not trust spoofed forwarding headers; source gate bounds bucket creation', async () => {
  const f = await fixture();
  try {
    const second = await createBookingService(f.db.pool, config);
    for (let i = 0; i < 5; i++)
      await assert.rejects(
        (i % 2 ? second : f.service).lookup(
          { booking_code: f.bookings[0]!.code, whatsapp: '+628999999999' },
          `source-${i}`,
          null,
        ),
        (error) => (error as { status: number }).status === 404,
      );
    await assert.rejects(
      second.lookup(
        { booking_code: f.bookings[0]!.code, whatsapp: phone },
        'different-source',
        null,
      ),
      (error) => (error as { status: number }).status === 429,
    );
    for (let i = 0; i < 20; i++)
      assert.equal(
        (
          await f.lookup(
            { booking_code: 'UNKNOWN-' + i, whatsapp: phone },
            '',
            { 'X-Forwarded-For': `198.51.100.${i}` },
          )
        ).status,
        404,
      );
    const before = (
      await f.db.pool.query('SELECT count(*) FROM lumora.booking_lookup_limits')
    ).rows[0].count;
    const blocked = await f.lookup({
      booking_code: 'NEW-UNKNOWN',
      whatsapp: phone,
    });
    assert.equal(blocked.status, 429);
    assert.equal(blocked.headers.get('retry-after'), '900');
    assert.equal(
      (
        await f.db.pool.query(
          'SELECT count(*) FROM lumora.booking_lookup_limits',
        )
      ).rows[0].count,
      before,
    );
    assert.equal(
      (
        await f.db.pool.query(
          "SELECT count(*) FROM lumora.booking_lookup_limits WHERE bucket_hash !~ '^[a-f0-9]{64}$'",
        )
      ).rows[0].count,
      '0',
    );
  } finally {
    await f.close();
  }
});

test('concurrent code quota increments are atomic and fixed-window expiry permits a safe later lookup', async () => {
  const f = await fixture();
  try {
    const attempts = await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        f.service
          .lookup(
            { booking_code: f.bookings[0]!.code, whatsapp: '+628999999999' },
            `concurrent-${i}`,
            null,
          )
          .then(
            () => 0,
            (error: { status: number }) => error.status,
          ),
      ),
    );
    assert.deepEqual(attempts.sort(), [404, 404, 404, 404, 404, 429]);
    await f.db.pool.query(
      "UPDATE lumora.booking_lookup_limits SET window_started_at=clock_timestamp()-interval '16 minutes'",
    );
    assert.equal((await f.lookup()).status, 200);
  } finally {
    await f.close();
  }
});

test('expired scopes and sessions expiring while waiting never authorize a read or slide lifetime', async () => {
  const f = await fixture(),
    hold = await f.db.pool.connect();
  try {
    const token = randomBytes(32).toString('hex'),
      csrf = randomBytes(32).toString('hex');
    await f.db.pool.query(
      "WITH instant AS (SELECT clock_timestamp()-interval '16 minutes' stamp) INSERT INTO lumora.booking_sessions(token_hash,reservation_id,csrf_token,created_at,expires_at) SELECT $1,$2,$3,stamp,stamp+interval '15 minutes' FROM instant",
      [digest(token), f.bookings[0]!.id, csrf],
    );
    assert.equal(
      (await f.get(f.bookings[0]!.id, 'lumora_booking=' + token)).status,
      401,
    );
    await assert.rejects(
      f.db.pool.query(
        "UPDATE lumora.booking_sessions SET expires_at=expires_at+interval '1 minute'",
      ),
    );
    const expiring = randomBytes(32).toString('hex');
    await f.db.pool.query(
      "WITH instant AS (SELECT clock_timestamp()-interval '14 minutes 59 seconds' stamp) INSERT INTO lumora.booking_sessions(token_hash,reservation_id,csrf_token,created_at,expires_at) SELECT $1,$2,$3,stamp,stamp+interval '15 minutes' FROM instant",
      [digest(expiring), f.bookings[0]!.id, csrf],
    );
    const context = await f.service.authenticate(expiring);
    await hold.query('BEGIN');
    await hold.query(
      'SELECT token_hash FROM lumora.booking_sessions WHERE token_hash=$1 FOR UPDATE',
      [digest(expiring)],
    );
    const pending = f.service.read(context, f.bookings[0]!.id).then(
      () => 0,
      (error: { status: number }) => error.status,
    );
    await delay(1200);
    await hold.query('COMMIT');
    assert.equal(await pending, 401);
  } finally {
    await hold.query('ROLLBACK');
    hold.release();
    await f.close();
  }
});

test('audit failure rolls back session rotation and logout, preserving the previous valid context without private errors', async () => {
  const f = await fixture();
  try {
    const first = await f.lookup();
    await f.db.pool.query(
      'ALTER TABLE lumora.activity_logs RENAME TO test_private_lookup_audit',
    );
    const failed = await f.lookup(
      { booking_code: f.bookings[1]!.code, whatsapp: phone },
      first.cookie,
    );
    assert.equal(failed.status, 500);
    assert.equal(failed.headers.get('set-cookie'), null);
    assert.doesNotMatch(
      JSON.stringify(failed.json),
      /lumora\.|test_private|INSERT|whatsapp/,
    );
    assert.equal((await f.get(f.bookings[0]!.id, first.cookie)).status, 200);
    assert.equal(
      (await f.logout(first.cookie, first.json.data.csrf_token)).status,
      500,
    );
    assert.equal((await f.get(f.bookings[0]!.id, first.cookie)).status, 200);
    await f.db.pool.query(
      'ALTER TABLE lumora.test_private_lookup_audit RENAME TO activity_logs',
    );
    assert.equal(
      (await f.logout(first.cookie, first.json.data.csrf_token)).status,
      200,
    );
  } finally {
    await f.close();
  }
});
