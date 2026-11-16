import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createTestDatabase } from './database-harness.js';
import { migrate } from '../scripts/migration-runner.js';
import { createDatabase } from '../src/database/pool.js';
import { createCatalogService } from '../src/modules/catalog/catalog.service.js';
import {
  createAdminCatalogRouter,
  createPublicCatalogRouter,
} from '../src/modules/catalog/catalog.controller.js';
import { createAuthService } from '../src/modules/auth/auth.service.js';
import { createAdminRouter } from '../src/modules/auth/auth.controller.js';
import { hashPassword } from '../src/modules/auth/password.js';
import { startServer } from '../src/lifecycle.js';
import { loadConfig } from '../src/config/environment.js';

const slug = 'standing-rotary-premium';
const origin = 'https://catalog.example.test';
const password = 'catalog-test-only-long-password';
const config = {
  publicOrigin: origin,
  sessionSecret: 'catalog-test-only-secret-at-least-32-bytes',
  secureCookie: true,
};
async function fixture() {
  const isolated = await createTestDatabase();
  const database = createDatabase(isolated.url);
  try {
    await assert.rejects(
      createCatalogService(database.pool),
      /migration is required/,
    );
    await migrate(isolated.url);
    const encoded = await hashPassword(password);
    const owner = randomUUID(),
      admin = randomUUID();
    await database.pool.query(
      "INSERT INTO lumora.users(id,email,password_hash,role) VALUES($1,'owner@example.test',$3,'OWNER'),($2,'admin@example.test',$3,'ADMIN')",
      [owner, admin, encoded],
    );
    const auth = await createAuthService(database.pool, config);
    const catalog = await createCatalogService(database.pool);
    const router = createAdminRouter(auth, config);
    router.use('/products', createAdminCatalogRouter(catalog));
    const runtime = await startServer(
      { ...loadConfig({ PORT: '3001' }), port: 0 },
      database.close,
      database.checkReady,
      router,
      createPublicCatalogRouter(catalog),
    );
    const address = runtime.server.address();
    assert.ok(address && typeof address !== 'string');
    const base = `http://127.0.0.1:${address.port}/api`;
    return {
      database,
      owner,
      admin,
      catalog,
      auth,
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
async function login(base: string, email = 'owner@example.test') {
  const response = await fetch(`${base}/admin/auth/login`, {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  assert.equal(response.status, 200);
  const json = await response.json();
  return {
    cookie: response.headers.get('set-cookie')!.split(';')[0]!,
    csrf: json.data.csrf_token as string,
  };
}
async function command(
  f: Awaited<ReturnType<typeof fixture>>,
  actor: Awaited<ReturnType<typeof login>>,
  method: string,
  path = '',
  body?: unknown,
) {
  return fetch(`${f.base}/admin/products/${slug}${path}`, {
    method,
    headers: {
      Origin: origin,
      Cookie: actor.cookie,
      'X-CSRF-Token': actor.csrf,
      'Content-Type': 'application/json',
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

test('catalog migration seeds one unpublished product and two inactive unknown-condition units, with immutable identities', async () => {
  const f = await fixture();
  try {
    assert.deepEqual(
      await migrate(f.database.pool.options.connectionString! as string),
      [],
    );
    const product = (
      await f.database.pool.query('SELECT * FROM lumora.products')
    ).rows;
    assert.equal(product.length, 1);
    assert.equal(product[0].slug, slug);
    assert.equal(product[0].draft_revision_id, null);
    assert.equal(product[0].published_revision_id, null);
    const units = (
      await f.database.pool.query(
        'SELECT code,condition,is_active FROM lumora.inventory_units ORDER BY code',
      )
    ).rows;
    assert.deepEqual(units, [
      { code: 'ROTARY-001', condition: null, is_active: false },
      { code: 'ROTARY-002', condition: null, is_active: false },
    ]);
    for (const sql of [
      "INSERT INTO lumora.products(id,slug) VALUES(gen_random_uuid(),'standing-rotary-premium')",
      "UPDATE lumora.products SET slug='other-product'",
      'UPDATE lumora.products SET id=gen_random_uuid()',
      'DELETE FROM lumora.products',
      "INSERT INTO lumora.inventory_units(id,product_id,code) SELECT gen_random_uuid(),id,'INVALID-CODE' FROM lumora.products",
      "INSERT INTO lumora.inventory_units(id,product_id,code) SELECT gen_random_uuid(),id,'ROTARY-001' FROM lumora.products",
      "UPDATE lumora.inventory_units SET code='ROTARY-002' WHERE code='ROTARY-001'",
      'UPDATE lumora.inventory_units SET id=gen_random_uuid()',
      'DELETE FROM lumora.inventory_units',
      'UPDATE lumora.inventory_units SET is_active=true',
    ])
      await assert.rejects(f.database.pool.query(sql));
    await assert.rejects(
      migrate(f.database.pool.options.connectionString! as string, 'down'),
    );
    const response = await fetch(`${f.base}/products/${slug}?preview=true`);
    assert.equal(response.status, 404);
    assert.equal((await response.json()).error.code, 'NOT_FOUND');
    assert.equal((await fetch(`${f.base}/products/unknown`)).status, 404);
  } finally {
    await f.close();
  }
});

test('Owner publishes explicit approved immutable revisions, keeps draft private and historical snapshots unchanged', async () => {
  const f = await fixture();
  try {
    const owner = await login(f.base);
    let response = await command(f, owner, 'PATCH', '', {
      version: 1,
      name: ' Test-only approved product ',
      description: ' Owner supplied description ',
      specifications: [
        { label: 'Test specification', value: 'Synthetic test value' },
      ],
    });
    assert.equal(response.status, 200);
    const first = (await response.json()).data;
    assert.equal(first.draft.content.name, 'Test-only approved product');
    assert.equal((await fetch(`${f.base}/products/${slug}`)).status, 404);
    response = await command(f, owner, 'POST', '/publish', {
      version: 2,
      revision_id: first.draft.id,
      approved: true,
    });
    assert.equal(response.status, 200);
    response = await fetch(`${f.base}/products/${slug}`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const published = (await response.json()).data;
    assert.deepEqual(published, {
      slug,
      name: 'Test-only approved product',
      description: 'Owner supplied description',
      specifications: [
        { label: 'Test specification', value: 'Synthetic test value' },
      ],
      content_revision: first.draft.id,
      photos: [],
      published_rental_policy: null,
      deposit_policy: null,
      service_regions: [],
      is_bookable: false,
    });
    assert.doesNotMatch(
      JSON.stringify(published),
      /created_by|approved_by|token|ROTARY-001|version|private/,
    );
    // Represents an existing consumer's immutable reference/copy; reservations
    // themselves are still owned by #28/#32, not faked as an implemented table.
    const historical = structuredClone(published);
    response = await command(f, owner, 'PATCH', '', {
      version: 3,
      description: 'private draft text',
      specifications: null,
    });
    assert.equal(response.status, 200);
    const second = (await response.json()).data;
    assert.deepEqual(
      (await (await fetch(`${f.base}/products/${slug}?preview=true`)).json())
        .data,
      historical,
    );
    const old = (
      await f.database.pool.query(
        'SELECT content FROM lumora.product_content_revisions WHERE id=$1',
        [first.draft.id],
      )
    ).rows[0].content;
    assert.equal(old.description, historical.description);
    await assert.rejects(
      f.database.pool.query(
        "UPDATE lumora.product_content_revisions SET content='{}' WHERE id=$1",
        [first.draft.id],
      ),
    );
    await assert.rejects(
      f.database.pool.query(
        'DELETE FROM lumora.product_content_revisions WHERE id=$1',
        [first.draft.id],
      ),
    );
    await assert.rejects(
      f.database.pool.query(
        'UPDATE lumora.product_publications SET approved_at=now()',
      ),
    );
    await assert.rejects(
      f.database.pool.query('DELETE FROM lumora.product_publications'),
    );
    response = await command(f, owner, 'POST', '/publish', {
      version: 4,
      revision_id: second.draft.id,
      approved: true,
    });
    assert.equal(response.status, 200);
    assert.equal(
      (await (await fetch(`${f.base}/products/${slug}`)).json()).data
        .description,
      'private draft text',
    );
    assert.equal(historical.description, 'Owner supplied description');
    response = await command(f, owner, 'GET');
    const admin = (await response.json()).data;
    assert.equal(admin.version, 5);
    assert.equal(admin.draft.id, second.draft.id);
    assert.equal(admin.published.id, second.draft.id);
    assert.equal(admin.units.length, 2);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    assert.equal(
      (await command(f, owner, 'POST', '/unpublish', { version: 5 })).status,
      200,
    );
    assert.equal((await fetch(`${f.base}/products/${slug}`)).status, 404);
    assert.equal(
      (
        await f.database.pool.query(
          'SELECT count(*) FROM lumora.product_content_revisions',
        )
      ).rows[0].count,
      '2',
    );
    assert.equal(
      (
        await command(f, owner, 'POST', '/publish', {
          version: 6,
          revision_id: second.draft.id,
          approved: true,
        })
      ).status,
      200,
    );
    const approvals = (
      await f.database.pool.query(
        'SELECT approved_by FROM lumora.product_publications',
      )
    ).rows;
    assert.equal(approvals.length, 2);
    assert.ok(approvals.every((row) => row.approved_by === f.owner));
    const audit = (
      await f.database.pool.query(
        "SELECT actor_id,action,object_type,object_id FROM lumora.activity_logs WHERE action LIKE 'PRODUCT_%' ORDER BY occurred_at",
      )
    ).rows;
    assert.deepEqual(
      audit.map((row) => row.action),
      [
        'PRODUCT_DRAFT_UPDATED',
        'PRODUCT_PUBLISHED',
        'PRODUCT_DRAFT_UPDATED',
        'PRODUCT_PUBLISHED',
        'PRODUCT_UNPUBLISHED',
        'PRODUCT_PUBLISHED',
      ],
    );
    assert.ok(audit.every((row) => row.actor_id === f.owner));
    assert.doesNotMatch(
      JSON.stringify(audit),
      /description|test value|example.test/,
    );
  } finally {
    await f.close();
  }
});

test('catalog denies anonymous/Admin/CSRF mutations and validates content, versions and explicit approval', async () => {
  const f = await fixture();
  try {
    const owner = await login(f.base),
      admin = await login(f.base, 'admin@example.test');
    assert.equal((await fetch(`${f.base}/admin/products/${slug}`)).status, 401);
    for (const [method, path, payload] of [
      ['GET', '', undefined],
      ['PATCH', '', { version: 1, name: 'test' }],
      [
        'POST',
        '/publish',
        { version: 1, revision_id: randomUUID(), approved: true },
      ],
      ['POST', '/unpublish', { version: 1 }],
    ] as const)
      assert.equal(
        (await command(f, admin, method, path, payload)).status,
        403,
      );
    const noToken = await fetch(`${f.base}/admin/products/${slug}`, {
      method: 'PATCH',
      headers: {
        Cookie: owner.cookie,
        Origin: origin,
        'Content-Type': 'application/json',
      },
      body: '{}',
    });
    assert.equal(noToken.status, 403);
    const wrongOrigin = await fetch(`${f.base}/admin/products/${slug}`, {
      method: 'PATCH',
      headers: {
        Cookie: owner.cookie,
        Origin: 'https://hostile.test',
        'Content-Type': 'application/json',
        'X-CSRF-Token': owner.csrf,
      },
      body: '{}',
    });
    assert.equal(wrongOrigin.status, 403);
    for (const payload of [
      null,
      [],
      {},
      { version: 1 },
      { version: 0, name: 'x' },
      { version: 1, slug: 'other' },
      { version: 1, price: '850000' },
      { version: 1, photos: ['private-evidence'] },
      { version: 1, name: 'x'.repeat(121) },
      { version: 1, description: 123 },
      { version: 1, description: '\0' },
      { version: 1, specifications: {} },
      {
        version: 1,
        specifications: [{ label: 'x', value: 'y', private: true }],
      },
      { version: 1, specifications: [{ label: '', value: 'x' }] },
    ])
      assert.equal((await command(f, owner, 'PATCH', '', payload)).status, 400);
    for (const payload of [
      { version: 1, revision_id: randomUUID() },
      { version: 1, revision_id: randomUUID(), approved: 'true' },
      {
        version: 1,
        revision_id: '------------------------------------',
        approved: true,
      },
    ])
      assert.equal(
        (await command(f, owner, 'POST', '/publish', payload)).status,
        400,
      );
    const draft = (
      await (
        await command(f, owner, 'PATCH', '', {
          version: 1,
          description: 'Draft without name',
        })
      ).json()
    ).data;
    let response = await command(f, owner, 'POST', '/publish', {
      version: 2,
      revision_id: draft.draft.id,
      approved: true,
    });
    assert.equal(response.status, 409);
    assert.equal(
      (await response.json()).error.code,
      'PRODUCT_CONTENT_INCOMPLETE',
    );
    response = await command(f, owner, 'PATCH', '', {
      version: 1,
      name: 'stale',
    });
    assert.equal(response.status, 409);
    assert.equal(
      (
        await command(f, owner, 'POST', '/publish', {
          version: 2,
          revision_id: randomUUID(),
          approved: true,
        })
      ).status,
      409,
    );
    assert.equal(
      (await command(f, owner, 'POST', '/unpublish', { version: 2 })).status,
      409,
    );
    assert.equal(
      (
        await fetch(`${f.base}/admin/products/unknown`, {
          headers: { Cookie: owner.cookie },
        })
      ).status,
      404,
    );
  } finally {
    await f.close();
  }
});

test('concurrent product commands have one winner, stale actor checks and audit failure roll back all publication changes', async () => {
  const f = await fixture();
  try {
    const owner = await login(f.base);
    const session = await f.auth.authenticate(owner.cookie.split('=')[1]!);
    const results = await Promise.all([
      command(f, owner, 'PATCH', '', { version: 1, name: 'Synthetic A' }),
      command(f, owner, 'PATCH', '', { version: 1, name: 'Synthetic B' }),
    ]);
    assert.deepEqual(results.map((row) => row.status).sort(), [200, 409]);
    assert.equal(
      (
        await f.database.pool.query(
          'SELECT count(*) FROM lumora.product_content_revisions',
        )
      ).rows[0].count,
      '1',
    );
    const product = (
      await f.database.pool.query('SELECT * FROM lumora.products')
    ).rows[0];
    const results2 = await Promise.all([
      command(f, owner, 'POST', '/publish', {
        version: 2,
        revision_id: product.draft_revision_id,
        approved: true,
      }),
      command(f, owner, 'PATCH', '', {
        version: 2,
        name: 'Synthetic later draft',
      }),
    ]);
    assert.deepEqual(results2.map((row) => row.status).sort(), [200, 409]);
    await f.database.pool.query(
      "UPDATE lumora.users SET role='ADMIN' WHERE id=$1",
      [f.owner],
    );
    await assert.rejects(
      f.catalog.update(session, slug, { version: 3, name: 'stale authority' }),
      { status: 403 },
    );
    await f.database.pool.query(
      "UPDATE lumora.users SET role='OWNER' WHERE id=$1",
      [f.owner],
    );
    await f.database.pool
      .query(`CREATE FUNCTION lumora.reject_catalog_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action LIKE 'PRODUCT_%' THEN RAISE EXCEPTION 'test audit failure'; END IF; RETURN NEW; END $$;
      CREATE TRIGGER reject_catalog_audit BEFORE INSERT ON lumora.activity_logs FOR EACH ROW EXECUTE FUNCTION lumora.reject_catalog_audit()`);
    const current = (
      await f.database.pool.query('SELECT * FROM lumora.products')
    ).rows[0];
    const approvalsBefore = (
      await f.database.pool.query(
        'SELECT count(*) FROM lumora.product_publications',
      )
    ).rows[0].count;
    const before = (
      await f.database.pool.query(
        'SELECT count(*) FROM lumora.product_content_revisions',
      )
    ).rows[0].count;
    await assert.rejects(
      f.catalog.update(session, slug, {
        version: current.version,
        name: 'must roll back',
      }),
    );
    assert.equal(
      (
        await f.database.pool.query(
          'SELECT count(*) FROM lumora.product_content_revisions',
        )
      ).rows[0].count,
      before,
    );
    const publish = () =>
      f.catalog.publish(session, slug, {
        version: current.version,
        revision_id: current.draft_revision_id,
        approved: true,
      });
    // If the racing publish won, withdraw via SQL pointer only for this isolated
    // rollback fixture; otherwise its winning draft has not been approved yet.
    await f.database.pool.query(
      'UPDATE lumora.products SET published_revision_id=NULL',
    );
    await assert.rejects(publish());
    assert.equal(
      (
        await f.database.pool.query(
          'SELECT published_revision_id,version FROM lumora.products',
        )
      ).rows[0].published_revision_id,
      null,
    );
    assert.equal(
      (await f.database.pool.query('SELECT version FROM lumora.products'))
        .rows[0].version,
      current.version,
    );
    assert.equal(
      (
        await f.database.pool.query(
          'SELECT count(*) FROM lumora.product_publications',
        )
      ).rows[0].count,
      approvalsBefore,
    );
  } finally {
    await f.close();
  }
});

test('catalog rechecks session revocation committed while waiting for the actor lock', async () => {
  const f = await fixture();
  const blocker = await f.database.pool.connect();
  try {
    const owner = await login(f.base);
    const session = await f.auth.authenticate(owner.cookie.split('=')[1]!);
    await blocker.query('BEGIN');
    const pid = (await blocker.query('SELECT pg_backend_pid() AS pid')).rows[0]
      .pid as number;
    await blocker.query('SELECT id FROM lumora.users WHERE id=$1 FOR UPDATE', [
      f.owner,
    ]);
    const pending = f.catalog.update(session, slug, {
      version: 1,
      name: 'must not be written',
    });
    const denied = assert.rejects(pending, { status: 401 });
    const deadline = Date.now() + 1500;
    let waiting = false;
    while (!waiting && Date.now() < deadline) {
      waiting = (
        await f.database.pool.query(
          'SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND $1::integer=ANY(pg_blocking_pids(pid))) AS waiting',
          [pid],
        )
      ).rows[0].waiting as boolean;
      if (!waiting) await delay(10);
    }
    assert.equal(waiting, true);
    await blocker.query(
      'UPDATE lumora.admin_sessions SET revoked_at=clock_timestamp() WHERE user_id=$1',
      [f.owner],
    );
    await blocker.query('COMMIT');
    await denied;
    assert.equal(
      (
        await f.database.pool.query(
          'SELECT count(*) FROM lumora.product_content_revisions',
        )
      ).rows[0].count,
      '0',
    );
  } finally {
    await blocker.query('ROLLBACK');
    blocker.release();
    await f.close();
  }
});
