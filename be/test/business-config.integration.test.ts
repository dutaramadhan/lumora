import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { createBusinessConfigService } from '../src/modules/catalog/business-config.service.js';
import {
  createBusinessConfigRouter,
  createPublicQuoteRouter,
} from '../src/modules/catalog/business-config.controller.js';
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
    await assert.rejects(
      createBusinessConfigService(database.pool),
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
    const settings = await createBusinessConfigService(database.pool);
    const catalog = await createCatalogService(database.pool, settings);
    const router = createAdminRouter(auth, config);
    router.use('/products', createAdminCatalogRouter(catalog));
    router.use('/settings', createBusinessConfigRouter(settings));
    const publicCatalog = createPublicCatalogRouter(catalog);
    publicCatalog.use(createPublicQuoteRouter(settings));
    const runtime = await startServer(
      { ...loadConfig({ PORT: '3001' }), port: 0 },
      database.close,
      database.checkReady,
      router,
      publicCatalog,
    );
    const address = runtime.server.address();
    assert.ok(address && typeof address !== 'string');
    const base = `http://127.0.0.1:${address.port}/api`;
    return {
      database,
      owner,
      admin,
      catalog,
      settings,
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

type Fixture = Awaited<ReturnType<typeof fixture>>;
type Actor = Awaited<ReturnType<typeof login>>;
function configuration(purpose: 'SYNTHETIC' | 'PRODUCTION' = 'SYNTHETIC') {
  return {
    purpose,
    min_days: 1,
    max_days: 2,
    deposit_per_unit: '401',
    pickup_enabled: true,
    rates: [
      { days: 1, amount: '501' },
      { days: 2, amount: '1001' },
    ],
    regions: [{ code: 'test-region', label: 'Synthetic region', fee: '101' }],
    terms: {
      rental: 'Synthetic rental terms',
      deposit: 'Synthetic deposit terms',
      cancellation: 'Synthetic cancellation terms',
      privacy: 'Synthetic privacy terms',
    },
  };
}
const requestQuote = {
  rental_start: '2028-02-28',
  rental_end: '2028-03-01',
  quantity: 2,
  fulfillment: { method: 'DELIVERY', region: 'test-region' },
  payment_choice: 'DP',
};
async function command(
  f: Fixture,
  owner: Actor,
  method: string,
  path = '',
  value?: unknown,
) {
  return fetch(`${f.base}/admin/settings${path}`, {
    method,
    headers: {
      Origin: origin,
      Cookie: owner.cookie,
      'X-CSRF-Token': owner.csrf,
      'Content-Type': 'application/json',
    },
    ...(value === undefined ? {} : { body: JSON.stringify(value) }),
  });
}
async function publicQuote(f: Fixture, value: unknown = requestQuote) {
  return fetch(`${f.base}/products/${slug}/quote`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(value),
  });
}
async function publishProduct(f: Fixture, owner: Actor) {
  const session = await f.auth.authenticate(owner.cookie.split('=')[1]!);
  const draft = await f.catalog.update(session, slug, {
    version: 1,
    name: 'Synthetic test product',
  });
  await f.catalog.publish(session, slug, {
    version: 2,
    revision_id: draft.draft.id,
    approved: true,
  });
  return session;
}
async function approve(
  f: Fixture,
  owner: Actor,
  purpose: 'SYNTHETIC' | 'PRODUCTION' = 'SYNTHETIC',
) {
  const draftResponse = await command(f, owner, 'PATCH', '', {
    version: 1,
    configuration: configuration(purpose),
  });
  assert.equal(draftResponse.status, 200);
  const draft = (await draftResponse.json()).data.draft;
  assert.equal(
    (
      await command(f, owner, 'POST', '/approve', {
        version: 2,
        revision_id: draft.id,
        approved: true,
      })
    ).status,
    200,
  );
  return draft;
}
test('empty/unapproved/synthetic settings fail closed publicly; private approved synthetic quote is explicit and checkout stays disabled', async () => {
  const f = await fixture();
  try {
    const owner = await login(f.base);
    assert.equal((await publicQuote(f)).status, 404);
    await publishProduct(f, owner);
    assert.equal((await publicQuote(f)).status, 503);
    const initial = (await (await command(f, owner, 'GET')).json()).data;
    assert.equal(initial.version, 1);
    assert.equal(initial.draft, null);
    assert.equal(initial.published, null);
    assert.equal(initial.readiness.commercial_ready, false);
    assert.equal(initial.readiness.checkout_ready, false);
    assert.equal(
      (
        await f.database.pool.query(
          'SELECT count(*) FROM lumora.business_config_revisions',
        )
      ).rows[0].count,
      '0',
    );
    const draft = await approve(f, owner);
    assert.equal(draft.dp_percent, 50);
    const preview = await command(f, owner, 'POST', '/preview', {
      revision_id: draft.id,
      quote: requestQuote,
    });
    assert.equal(preview.status, 200);
    const result = (await preview.json()).data;
    assert.equal(result.synthetic, true);
    assert.equal(result.snapshot.rental_total, '2103');
    assert.equal(result.readiness.commercial_ready, false);
    const publicProduct = (
      await (await fetch(`${f.base}/products/${slug}`)).json()
    ).data;
    assert.equal(publicProduct.published_rental_policy, null);
    assert.equal(publicProduct.deposit_policy, null);
    assert.deepEqual(publicProduct.service_regions, []);
    assert.equal(publicProduct.terms, null);
    assert.equal(publicProduct.is_bookable, false);
    assert.equal((await publicQuote(f)).status, 503);
    assert.equal(
      (await fetch(`${f.base}/reservations/checkout`, { method: 'POST' }))
        .status,
      404,
    );
  } finally {
    await f.close();
  }
});
test('approved production quote uses exact integer components and immutable versions; edits never rewrite saved snapshots', async () => {
  const f = await fixture();
  try {
    const owner = await login(f.base);
    await publishProduct(f, owner);
    const first = await approve(f, owner, 'PRODUCTION');
    const response = await publicQuote(f);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const result = (await response.json()).data;
    assert.equal(result.readiness.commercial_ready, true);
    assert.equal(result.readiness.checkout_ready, false);
    assert.deepEqual(result.snapshot, {
      schema_version: 1,
      configuration_version: first.id,
      terms_version: first.id,
      currency: 'IDR',
      ...requestQuote,
      rental_days: 2,
      rental_subtotal: '2002',
      delivery_fee: '101',
      adjustment: '0',
      rental_total: '2103',
      dp_percent: 50,
      dp_due: '1052',
      initial_payment: '1052',
      remaining_after_initial_payment: '1051',
      deposit_expected: '802',
    });
    const projection = (
      await (await fetch(`${f.base}/products/${slug}`)).json()
    ).data;
    assert.equal(projection.published_rental_policy.version, first.id);
    assert.equal(projection.terms.version, first.id);
    assert.equal(projection.deposit_policy.per_unit, '401');
    assert.equal(projection.is_bookable, false);
    assert.ok(!JSON.stringify(projection).includes(f.owner));
    // Future booking table is synthetic: actual reservation persistence belongs to #28/#32.
    await f.database.pool.query(
      'CREATE TABLE lumora.test_saved_booking(revision_id uuid REFERENCES lumora.business_config_approvals(revision_id),snapshot jsonb NOT NULL)',
    );
    await f.database.pool.query(
      'INSERT INTO lumora.test_saved_booking VALUES($1,$2)',
      [first.id, result.snapshot],
    );
    const newer = {
      ...configuration('PRODUCTION'),
      rates: [
        { days: 1, amount: '1001' },
        { days: 2, amount: '2001' },
      ],
      terms: { ...configuration().terms, rental: 'Changed synthetic terms' },
    };
    const changed = await command(f, owner, 'PATCH', '', {
      version: 3,
      configuration: newer,
    });
    assert.equal(changed.status, 200);
    const second = (await changed.json()).data.draft;
    assert.equal(
      (await (await publicQuote(f)).json()).data.snapshot.rental_total,
      '2103',
    );
    assert.equal(
      (
        await command(f, owner, 'POST', '/approve', {
          version: 4,
          revision_id: second.id,
          approved: true,
        })
      ).status,
      200,
    );
    assert.equal(
      (await (await publicQuote(f)).json()).data.snapshot.rental_total,
      '4103',
    );
    assert.deepEqual(
      (
        await f.database.pool.query(
          'SELECT snapshot FROM lumora.test_saved_booking',
        )
      ).rows[0].snapshot,
      result.snapshot,
    );
    assert.equal(
      (
        await f.database.pool.query(
          'SELECT amount FROM lumora.business_config_rates WHERE revision_id=$1 AND days=2',
          [first.id],
        )
      ).rows[0].amount,
      '1001',
    );
    for (const sql of [
      'UPDATE lumora.business_config_revisions SET deposit_per_unit=1 WHERE id=$1',
      'DELETE FROM lumora.business_config_revisions WHERE id=$1',
      'UPDATE lumora.business_config_rates SET amount=1 WHERE revision_id=$1',
      'DELETE FROM lumora.business_config_rates WHERE revision_id=$1',
      'INSERT INTO lumora.business_config_rates VALUES($1,3,1)',
      "INSERT INTO lumora.business_config_regions VALUES($1,'new','New',0)",
      'UPDATE lumora.business_config_regions SET fee=1 WHERE revision_id=$1',
      'DELETE FROM lumora.business_config_approvals WHERE revision_id=$1',
    ])
      await assert.rejects(f.database.pool.query(sql, [first.id]), /immutable/);
    assert.equal(
      (await command(f, owner, 'POST', '/withdraw', { version: 5 })).status,
      200,
    );
    assert.equal((await publicQuote(f)).status, 503);
    assert.equal(
      (
        await command(f, owner, 'POST', '/approve', {
          version: 6,
          revision_id: second.id,
          approved: true,
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await f.database.pool.query(
          'SELECT count(*) FROM lumora.business_config_approvals',
        )
      ).rows[0].count,
      '2',
    );
    const full = await (
      await publicQuote(f, {
        ...requestQuote,
        payment_choice: 'FULL',
        fulfillment: { method: 'PICKUP' },
      })
    ).json();
    assert.equal(full.data.snapshot.delivery_fee, '0');
    assert.equal(full.data.snapshot.initial_payment, '4002');
    assert.equal(full.data.snapshot.remaining_after_initial_payment, '0');
    assert.equal(full.data.snapshot.deposit_expected, '802');
  } finally {
    await f.close();
  }
});
test('Owner guards, CSRF, incomplete policy, invalid inputs and stale versions prevent unauthorized pricing', async () => {
  const f = await fixture();
  try {
    const owner = await login(f.base),
      admin = await login(f.base, 'admin@example.test');
    await publishProduct(f, owner);
    assert.equal(
      (await command(f, { cookie: '', csrf: '' }, 'GET')).status,
      401,
    );
    for (const [method, path, value] of [
      ['GET', '', undefined],
      ['PATCH', '', { version: 1, configuration: configuration() }],
      [
        'POST',
        '/approve',
        { version: 2, revision_id: randomUUID(), approved: true },
      ],
      ['POST', '/withdraw', { version: 1 }],
      ['POST', '/preview', { revision_id: randomUUID(), quote: requestQuote }],
    ] as const)
      assert.equal((await command(f, admin, method, path, value)).status, 403);
    assert.equal(
      (
        await command(f, { ...owner, csrf: 'bad' }, 'PATCH', '', {
          version: 1,
          configuration: configuration(),
        })
      ).status,
      403,
    );
    for (const invalid of [
      { ...configuration(), purpose: { toString: 3 } },
      { ...configuration(), deposit_per_unit: 1 },
      { ...configuration(), deposit_per_unit: '01' },
      { ...configuration(), min_days: 3, max_days: 2 },
      { ...configuration(), rates: [{ days: 1, amount: '0' }] },
      {
        ...configuration(),
        rates: [
          { days: 1, amount: '1' },
          { days: 1, amount: '2' },
        ],
      },
      {
        ...configuration(),
        regions: [{ code: '../region', label: 'Unsafe', fee: '0' }],
      },
      { ...configuration(), dp_percent: 0 },
      { ...configuration(), terms: { ...configuration().terms, rental: '\0' } },
    ])
      assert.equal(
        (
          await command(f, owner, 'PATCH', '', {
            version: 1,
            configuration: invalid,
          })
        ).status,
        400,
      );
    const incomplete = {
      ...configuration(),
      deposit_per_unit: null,
      terms: { rental: null, deposit: null, cancellation: null, privacy: null },
      rates: [],
    };
    const saved = await command(f, owner, 'PATCH', '', {
      version: 1,
      configuration: incomplete,
    });
    assert.equal(saved.status, 200);
    const draft = (await saved.json()).data;
    assert.ok(draft.draft_missing.includes('DEPOSIT_REQUIRED'));
    assert.equal(
      (
        await command(f, owner, 'POST', '/approve', {
          version: 2,
          revision_id: draft.draft.id,
          approved: true,
        })
      ).status,
      409,
    );
    assert.equal(
      (
        await command(f, owner, 'POST', '/approve', {
          version: 2,
          revision_id: draft.draft.id,
          approved: 'yes',
        })
      ).status,
      400,
    );
    assert.equal(
      (
        await command(f, owner, 'PATCH', '', {
          version: 1,
          configuration: configuration(),
        })
      ).status,
      409,
    );
    const saved2 = await command(f, owner, 'PATCH', '', {
      version: 2,
      configuration: configuration('PRODUCTION'),
    });
    const id = (await saved2.json()).data.draft.id;
    assert.equal(
      (
        await command(f, owner, 'POST', '/approve', {
          version: 3,
          revision_id: draft.draft.id,
          approved: true,
        })
      ).status,
      409,
    );
    assert.equal(
      (
        await command(f, owner, 'POST', '/approve', {
          version: 3,
          revision_id: id,
          approved: true,
        })
      ).status,
      200,
    );
    for (const value of [
      { ...requestQuote, adjustment: '-1' },
      { ...requestQuote, price: '1' },
      { ...requestQuote, rental_start: '2027-02-29' },
      { ...requestQuote, rental_end: requestQuote.rental_start },
      { ...requestQuote, quantity: 3 },
      {
        ...requestQuote,
        fulfillment: { method: 'DELIVERY', region: 'unknown' },
      },
      {
        ...requestQuote,
        fulfillment: { method: 'PICKUP', region: 'test-region' },
      },
    ])
      assert.equal((await publicQuote(f, value)).status, 400);
  } finally {
    await f.close();
  }
});
test('Owner adjustment quote persists exact approval/snapshot/audit; public cannot supply adjustments and failures roll back', async () => {
  const f = await fixture();
  try {
    const owner = await login(f.base),
      session = await publishProduct(f, owner),
      revision = await approve(f, owner);
    const response = await command(f, owner, 'POST', '/preview', {
      revision_id: revision.id,
      quote: {
        ...requestQuote,
        adjustment: '-2',
        adjustment_reason: 'Synthetic authorized adjustment',
      },
    });
    assert.equal(response.status, 200);
    const data = (await response.json()).data;
    assert.equal(data.snapshot.rental_total, '2101');
    assert.equal(data.snapshot.dp_due, '1051');
    assert.equal(data.snapshot.remaining_after_initial_payment, '1050');
    const authorized = (
      await f.database.pool.query(
        'SELECT * FROM lumora.quote_adjustment_authorizations WHERE id=$1',
        [data.adjustment_authorization],
      )
    ).rows[0];
    assert.equal(authorized.amount, '-2');
    assert.equal(authorized.authorized_by, f.owner);
    assert.deepEqual(authorized.snapshot, data.snapshot);
    await assert.rejects(
      f.database.pool.query(
        'DELETE FROM lumora.quote_adjustment_authorizations',
      ),
      /immutable/,
    );
    const audit = (
      await f.database.pool.query(
        "SELECT * FROM lumora.activity_logs WHERE object_id=$1 AND action='QUOTE_ADJUSTMENT_AUTHORIZED'",
        [data.adjustment_authorization],
      )
    ).rows[0];
    assert.equal(audit.actor_id, f.owner);
    for (const invalid of [
      { adjustment: '-2' },
      { adjustment: '-2103', adjustment_reason: 'Zero total' },
      { adjustment: '-0', adjustment_reason: 'Noncanonical' },
    ])
      assert.equal(
        (
          await command(f, owner, 'POST', '/preview', {
            revision_id: revision.id,
            quote: { ...requestQuote, ...invalid },
          })
        ).status,
        400,
      );
    await f.database.pool.query(
      `CREATE FUNCTION lumora.reject_config_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action LIKE 'BUSINESS_CONFIG_%' OR NEW.action='QUOTE_ADJUSTMENT_AUTHORIZED' THEN RAISE EXCEPTION 'test audit failure'; END IF; RETURN NEW; END $$; CREATE TRIGGER reject_config_audit BEFORE INSERT ON lumora.activity_logs FOR EACH ROW EXECUTE FUNCTION lumora.reject_config_audit()`,
    );
    await assert.rejects(
      f.settings.preview(session, {
        revision_id: revision.id,
        quote: {
          ...requestQuote,
          adjustment: '1',
          adjustment_reason: 'Must roll back',
        },
      }),
    );
    assert.equal(
      (
        await f.database.pool.query(
          'SELECT count(*) FROM lumora.quote_adjustment_authorizations',
        )
      ).rows[0].count,
      '1',
    );
    await assert.rejects(
      f.settings.update(session, {
        version: 3,
        configuration: configuration(),
      }),
    );
    assert.equal(
      (
        await f.database.pool.query(
          'SELECT count(*) FROM lumora.business_config_revisions',
        )
      ).rows[0].count,
      '1',
    );
    assert.equal((await f.settings.get(session)).version, 3);
    await f.database.pool.query(
      'DROP TRIGGER reject_config_audit ON lumora.activity_logs',
    );
    const pending = await f.settings.update(session, {
      version: 3,
      configuration: configuration(),
    });
    await f.database.pool.query(
      'CREATE TRIGGER reject_config_audit BEFORE INSERT ON lumora.activity_logs FOR EACH ROW EXECUTE FUNCTION lumora.reject_config_audit()',
    );
    await assert.rejects(
      f.settings.approve(session, {
        version: 4,
        revision_id: pending.draft.id,
        approved: true,
      }),
    );
    assert.equal((await f.settings.get(session)).published!.id, revision.id);
    assert.equal((await f.settings.get(session)).version, 4);
    assert.equal(
      (
        await f.database.pool.query(
          'SELECT count(*) FROM lumora.business_config_approvals',
        )
      ).rows[0].count,
      '1',
    );
  } finally {
    await f.close();
  }
});

test('PostgreSQL monetary configuration round-trips above JS safe integer into exact public quotes', async () => {
  const f = await fixture();
  try {
    const owner = await login(f.base);
    await publishProduct(f, owner);
    const value = {
      ...configuration('PRODUCTION'),
      deposit_per_unit: '9007199254740993',
      rates: [
        { days: 1, amount: '9007199254740993' },
        { days: 2, amount: '9007199254740994' },
      ],
    };
    const draft = (
      await (
        await command(f, owner, 'PATCH', '', {
          version: 1,
          configuration: value,
        })
      ).json()
    ).data.draft;
    assert.equal(
      (
        await command(f, owner, 'POST', '/approve', {
          version: 2,
          revision_id: draft.id,
          approved: true,
        })
      ).status,
      200,
    );
    const response = await publicQuote(f, {
      ...requestQuote,
      fulfillment: { method: 'PICKUP' },
    });
    assert.equal(response.status, 200);
    const result = (await response.json()).data.snapshot;
    assert.equal(result.rental_total, '18014398509481988');
    assert.equal(result.dp_due, '9007199254740994');
    assert.equal(result.deposit_expected, '18014398509481986');
    const loaded = (await (await command(f, owner, 'GET')).json()).data
      .published;
    assert.equal(loaded.deposit_per_unit, '9007199254740993');
    assert.equal(loaded.rates[1].amount, '9007199254740994');
  } finally {
    await f.close();
  }
});
test('concurrent config edits/approvals serialize; stale authority and revoked sessions cannot change configuration', async () => {
  const f = await fixture();
  try {
    const owner = await login(f.base),
      session = await publishProduct(f, owner);
    const results = await Promise.all([
      command(f, owner, 'PATCH', '', {
        version: 1,
        configuration: configuration(),
      }),
      command(f, owner, 'PATCH', '', {
        version: 1,
        configuration: configuration('PRODUCTION'),
      }),
    ]);
    assert.deepEqual(results.map((row) => row.status).sort(), [200, 409]);
    const draft = (await f.settings.get(session)).draft!;
    const racing = await Promise.all([
      command(f, owner, 'POST', '/approve', {
        version: 2,
        revision_id: draft.id,
        approved: true,
      }),
      command(f, owner, 'PATCH', '', {
        version: 2,
        configuration: configuration(),
      }),
    ]);
    assert.deepEqual(racing.map((row) => row.status).sort(), [200, 409]);
    await f.database.pool.query(
      "UPDATE lumora.users SET role='ADMIN' WHERE id=$1",
      [f.owner],
    );
    await assert.rejects(
      f.settings.update(session, {
        version: 3,
        configuration: configuration(),
      }),
      { status: 403 },
    );
    await f.database.pool.query(
      "UPDATE lumora.users SET role='OWNER' WHERE id=$1",
      [f.owner],
    );
    await f.database.pool.query(
      'UPDATE lumora.admin_sessions SET revoked_at=clock_timestamp() WHERE user_id=$1',
      [f.owner],
    );
    await assert.rejects(f.settings.get(session), { status: 401 });
    assert.equal(
      (
        await f.database.pool.query(
          'SELECT version FROM lumora.business_config_state',
        )
      ).rows[0].version,
      3,
    );
  } finally {
    await f.close();
  }
});
