import { createRentalPackageService } from '../src/modules/catalog/rental-package.service.js';
import { createBusinessConfigService } from '../src/modules/catalog/business-config.service.js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import sharp from 'sharp';
import { createMediaService } from '../src/modules/media/media.service.js';
import {
  createAdminMediaRouter,
  createPublicMediaRouter,
} from '../src/modules/media/media.controller.js';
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
      createMediaService(database.pool),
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
    const media = await createMediaService(database.pool);
    const router = createAdminRouter(auth, config);
    router.use('/products', createAdminCatalogRouter(catalog));
    router.use('/media', createAdminMediaRouter(media));
    const runtime = await startServer(
      { ...loadConfig({ PORT: '3001' }), port: 0 },
      database.close,
      database.checkReady,
      router,
      createPublicCatalogRouter(catalog),
      createPublicMediaRouter(media),
    );
    const address = runtime.server.address();
    assert.ok(address && typeof address !== 'string');
    const base = `http://127.0.0.1:${address.port}/api`;
    return {
      database,
      owner,
      admin,
      catalog,
      media,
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
async function upload(
  f: Fixture,
  actor: Actor,
  kind = 'product',
  bytes?: Buffer,
  type = 'image/png',
) {
  const image =
    bytes ??
    (await sharp({
      create: { width: 12, height: 8, channels: 3, background: 'red' },
    })
      .png()
      .toBuffer());
  return fetch(`${f.base}/admin/media/${kind}`, {
    method: 'POST',
    headers: {
      Origin: origin,
      Cookie: actor.cookie,
      'X-CSRF-Token': actor.csrf,
      'Content-Type': type,
    },
    body: new Uint8Array(image),
  });
}
async function change(
  f: Fixture,
  actor: Actor,
  id: string,
  action: string,
  body: unknown,
) {
  return fetch(`${f.base}/admin/media/${id}/${action}`, {
    method: 'POST',
    headers: {
      Origin: origin,
      Cookie: actor.cookie,
      'X-CSRF-Token': actor.csrf,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
}
async function publishProduct(f: Fixture, owner: Actor) {
  const session = await f.auth.authenticate(owner.cookie.split('=')[1]!);
  const draft = await f.catalog.update(session, slug, {
    version: 1,
    name: 'Synthetic product',
  });
  await f.catalog.publish(session, slug, {
    version: 2,
    revision_id: draft.draft.id,
    approved: true,
  });
  return session;
}
test('media approval exposes sanitized product photos with alt only; private evidence cannot become public', async () => {
  const f = await fixture();
  try {
    const owner = await login(f.base),
      admin = await login(f.base, 'admin@example.test');
    const original = await sharp({
      create: { width: 12, height: 8, channels: 3, background: 'blue' },
    })
      .withMetadata({
        exif: { IFD0: { Artist: 'Private synthetic metadata' } },
      })
      .jpeg()
      .toBuffer();
    const response = await upload(f, owner, 'product', original, 'image/jpeg');
    assert.equal(response.status, 201);
    const photo = (await response.json()).data;
    assert.equal(photo.published, false);
    assert.equal(photo.kind, 'PRODUCT');
    assert.deepEqual(
      Object.keys(photo).sort(),
      [
        'id',
        'kind',
        'version',
        'archived',
        'published',
        'alt',
        'width',
        'height',
      ].sort(),
    );
    assert.equal((await fetch(`${f.base}/media/${photo.id}`)).status, 404);
    const webp = await sharp(original).webp().toBuffer();
    const evidenceResponse = await upload(
      f,
      admin,
      'evidence',
      webp,
      'image/webp',
    );
    assert.equal(evidenceResponse.status, 201);
    const evidence = (await evidenceResponse.json()).data;
    assert.equal(
      (
        await change(f, owner, evidence.id, 'publish', {
          version: 1,
          approved: true,
          alt: 'Forbidden',
        })
      ).status,
      403,
    );
    assert.equal((await fetch(`${f.base}/media/${evidence.id}`)).status, 404);
    assert.equal(
      (await fetch(`${f.base}/admin/media/${evidence.id}/content`)).status,
      401,
    );
    assert.equal(
      (
        await change(f, owner, photo.id, 'publish', {
          version: 1,
          approved: true,
          alt: '  Synthetic blue test image  ',
        })
      ).status,
      200,
    );
    assert.equal(
      (await fetch(`${f.base}/media/${photo.id}`)).status,
      404,
      'product must itself be published',
    );
    const session = await publishProduct(f, owner);
    const publicFile = await fetch(`${f.base}/media/${photo.id}?original=true`);
    assert.equal(publicFile.status, 200);
    assert.equal(publicFile.headers.get('content-type'), 'image/webp');
    assert.equal(publicFile.headers.get('cache-control'), 'no-store');
    assert.equal(publicFile.headers.get('x-content-type-options'), 'nosniff');
    const metadata = await sharp(
      Buffer.from(await publicFile.arrayBuffer()),
    ).metadata();
    assert.equal(metadata.format, 'webp');
    assert.equal(metadata.exif, undefined);
    assert.equal(metadata.xmp, undefined);
    const publicProduct = await (
      await fetch(`${f.base}/products/${slug}`)
    ).json();
    assert.deepEqual(publicProduct.data.photos, [
      {
        url: `/api/media/${photo.id}`,
        alt: 'Synthetic blue test image',
        width: 12,
        height: 8,
      },
    ]);
    assert.ok(!JSON.stringify(publicProduct).includes(evidence.id));
    const privateFile = await fetch(
      `${f.base}/admin/media/${photo.id}/content`,
      { headers: { Cookie: admin.cookie } },
    );
    assert.equal(privateFile.status, 200);
    assert.match(
      privateFile.headers.get('content-disposition')!,
      /^attachment/,
    );
    assert.equal(privateFile.headers.get('cache-control'), 'private, no-store');
    assert.deepEqual(Buffer.from(await privateFile.arrayBuffer()), original);
    assert.equal(
      (await change(f, owner, photo.id, 'withdraw', { version: 2 })).status,
      200,
    );
    assert.equal((await fetch(`${f.base}/media/${photo.id}`)).status, 404);
    assert.equal(
      (
        await change(f, owner, photo.id, 'publish', {
          version: 3,
          approved: true,
          alt: 'New approval',
        })
      ).status,
      200,
    );
    assert.equal(
      (await change(f, owner, evidence.id, 'archive', { version: 1 })).status,
      200,
    );
    const archivedEvidence = await fetch(
      `${f.base}/admin/media/${evidence.id}/content`,
      { headers: { Cookie: admin.cookie } },
    );
    assert.equal(archivedEvidence.status, 200);
    assert.deepEqual(Buffer.from(await archivedEvidence.arrayBuffer()), webp);
    await f.catalog.unpublish(session, slug, { version: 3 });
    assert.equal((await fetch(`${f.base}/media/${photo.id}`)).status, 404);
  } finally {
    await f.close();
  }
});
test('replacement and soft archive retain immutable originals, approval history, future references and audits', async () => {
  const f = await fixture();
  try {
    const owner = await login(f.base);
    await publishProduct(f, owner);
    const first = (await (await upload(f, owner)).json()).data;
    const second = (await (await upload(f, owner)).json()).data;
    assert.equal(
      (
        await change(f, owner, first.id, 'publish', {
          version: 1,
          approved: true,
          alt: 'First synthetic photo',
        })
      ).status,
      200,
    );
    // Synthetic future-domain FK proves archive/replacement preserve referenced evidence.
    await f.database.pool.query(
      'CREATE TABLE lumora.test_evidence_references(media_id uuid REFERENCES lumora.media_objects(id))',
    );
    await f.database.pool.query(
      'INSERT INTO lumora.test_evidence_references VALUES($1)',
      [first.id],
    );
    assert.equal(
      (
        await change(f, owner, second.id, 'publish', {
          version: 1,
          approved: true,
          alt: 'Replacement',
          replaces_id: first.id,
        })
      ).status,
      200,
    );
    assert.equal((await fetch(`${f.base}/media/${first.id}`)).status, 404);
    assert.equal((await fetch(`${f.base}/media/${second.id}`)).status, 200);
    const product = await (await fetch(`${f.base}/products/${slug}`)).json();
    assert.equal(product.data.photos.length, 1);
    assert.equal(product.data.photos[0].url, `/api/media/${second.id}`);
    assert.equal(
      (await change(f, owner, first.id, 'archive', { version: 3 })).status,
      200,
    );
    assert.equal(
      (
        await fetch(`${f.base}/admin/media/${first.id}/content`, {
          headers: { Cookie: owner.cookie },
        })
      ).status,
      200,
    );
    for (const sql of [
      'DELETE FROM lumora.media_objects WHERE id=$1',
      "UPDATE lumora.media_objects SET kind='EVIDENCE' WHERE id=$1",
      "UPDATE lumora.media_objects SET original='changed'::bytea WHERE id=$1",
    ])
      await assert.rejects(
        f.database.pool.query(sql, [first.id]),
        /immutable|retained/,
      );
    await assert.rejects(
      f.database.pool.query('DELETE FROM lumora.media_approvals'),
      /immutable/,
    );
    assert.equal(
      (
        await f.database.pool.query(
          'SELECT count(*) FROM lumora.media_approvals',
        )
      ).rows[0].count,
      '2',
    );
    assert.equal(
      (
        await f.database.pool.query(
          'SELECT count(*) FROM lumora.test_evidence_references',
        )
      ).rows[0].count,
      '1',
    );
    const audits = (
      await f.database.pool.query(
        "SELECT actor_id,action,object_id FROM lumora.activity_logs WHERE object_type='MEDIA' ORDER BY occurred_at,id",
      )
    ).rows;
    assert.deepEqual(
      audits.map((row) => row.action).sort(),
      [
        'MEDIA_UPLOADED',
        'MEDIA_UPLOADED',
        'MEDIA_PUBLISH',
        'MEDIA_REPLACED',
        'MEDIA_PUBLISH',
        'MEDIA_ARCHIVE',
      ].sort(),
    );
    assert.ok(
      audits.every(
        (row) =>
          row.actor_id === f.owner &&
          [first.id, second.id].includes(row.object_id),
      ),
    );
  } finally {
    await f.close();
  }
});
test('upload validation denies unsafe formats, MIME spoofing, oversized/animated/corrupt images and unauthorized commands', async () => {
  const f = await fixture();
  try {
    const owner = await login(f.base),
      admin = await login(f.base, 'admin@example.test');
    assert.equal((await upload(f, admin)).status, 403);
    assert.equal((await upload(f, { cookie: '', csrf: '' })).status, 401);
    assert.equal((await upload(f, { ...owner, csrf: 'bad' })).status, 403);
    const png = await sharp({
      create: { width: 10, height: 10, channels: 3, background: 'white' },
    })
      .png()
      .toBuffer();
    const blue = await sharp({
      create: { width: 2, height: 2, channels: 3, background: 'blue' },
    })
      .png()
      .toBuffer();
    const red = await sharp({
      create: { width: 2, height: 2, channels: 3, background: 'red' },
    })
      .png()
      .toBuffer();
    const animated = await sharp([blue, red], { join: { animated: true } })
      .webp({ loop: 0 })
      .toBuffer();
    assert.equal((await sharp(animated).metadata()).pages, 2);
    const huge = await sharp({
      create: { width: 4001, height: 4000, channels: 3, background: 'white' },
    })
      .png()
      .toBuffer();
    for (const [bytes, type] of [
      [
        Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'),
        'image/svg+xml',
      ],
      [Buffer.from('not an image'), 'image/png'],
      [png, 'image/jpeg'],
      [Buffer.alloc(0), 'image/png'],
      [png.subarray(0, 40), 'image/png'],
      [Buffer.alloc(5242881), 'image/png'],
      [animated, 'image/webp'],
      [huge, 'image/png'],
    ] as const)
      assert.equal(
        (await upload(f, owner, 'product', bytes, type)).status,
        400,
        type,
      );
    const compressed = await fetch(`${f.base}/admin/media/product`, {
      method: 'POST',
      headers: {
        Origin: origin,
        Cookie: owner.cookie,
        'X-CSRF-Token': owner.csrf,
        'Content-Type': 'image/png',
        'Content-Encoding': 'gzip',
      },
      body: new Uint8Array(png),
    });
    assert.equal(compressed.status, 400);
    const photo = (await (await upload(f, owner)).json()).data;
    assert.equal(
      (
        await change(f, admin, photo.id, 'publish', {
          version: 1,
          approved: true,
          alt: 'No',
        })
      ).status,
      403,
    );
    for (const body of [
      { version: 1, alt: 'No approval' },
      { version: 1, approved: true, alt: ' ' },
      { version: 1, approved: true, alt: 'x'.repeat(301) },
      { version: 1, approved: true, alt: 'Allowed', kind: 'PRODUCT' },
      { version: '1', approved: true, alt: 'No' },
      { version: 1, approved: true, alt: 'No', replaces_id: '../private' },
    ])
      assert.equal(
        (await change(f, owner, photo.id, 'publish', body)).status,
        400,
      );
    assert.equal((await fetch(`${f.base}/media/${randomUUID()}`)).status, 404);
    assert.equal((await fetch(`${f.base}/media/not-uuid`)).status, 400);
    assert.equal(
      (await f.database.pool.query('SELECT count(*) FROM lumora.media_objects'))
        .rows[0].count,
      '1',
    );
  } finally {
    await f.close();
  }
});
test('competing media commands reject stale versions; audit failures roll back approval, replacement and upload', async () => {
  const f = await fixture();
  try {
    const owner = await login(f.base);
    const session = await publishProduct(f, owner);
    const photo = (await (await upload(f, owner)).json()).data;
    const outcomes = await Promise.all([
      change(f, owner, photo.id, 'publish', {
        version: 1,
        approved: true,
        alt: 'Concurrent A',
      }),
      change(f, owner, photo.id, 'archive', { version: 1 }),
    ]);
    assert.deepEqual(
      outcomes.map((result) => result.status).sort(),
      [200, 409],
    );
    const other = (await (await upload(f, owner)).json()).data;
    await assert.rejects(
      f.database.pool.query(
        "UPDATE lumora.media_objects SET published=true,alt='No approval' WHERE id=$1",
        [other.id],
      ),
      /check constraint/,
    );
    const previous = (await (await upload(f, owner)).json()).data;
    assert.equal(
      (
        await change(f, owner, previous.id, 'publish', {
          version: 1,
          approved: true,
          alt: 'Retained on failed replacement',
        })
      ).status,
      200,
    );
    const approvals = (
      await f.database.pool.query('SELECT count(*) FROM lumora.media_approvals')
    ).rows[0].count;
    await f.database.pool.query(
      `CREATE FUNCTION lumora.fail_media_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.object_type='MEDIA' THEN RAISE EXCEPTION 'test media audit failure'; END IF; RETURN NEW; END $$; CREATE TRIGGER fail_media_audit BEFORE INSERT ON lumora.activity_logs FOR EACH ROW EXECUTE FUNCTION lumora.fail_media_audit()`,
    );
    await assert.rejects(
      f.media.change(session, other.id, 'publish', {
        version: 1,
        approved: true,
        alt: 'Approval must roll back',
      }),
    );
    await assert.rejects(
      f.media.change(session, other.id, 'publish', {
        version: 1,
        approved: true,
        alt: 'Rollback',
        replaces_id: previous.id,
      }),
    );
    assert.equal(
      (
        await f.database.pool.query(
          'SELECT published,version FROM lumora.media_objects WHERE id=$1',
          [other.id],
        )
      ).rows[0].version,
      1,
    );
    assert.deepEqual(
      (
        await f.database.pool.query(
          'SELECT published,version FROM lumora.media_objects WHERE id=$1',
          [previous.id],
        )
      ).rows[0],
      { published: true, version: 2 },
    );
    await assert.rejects(
      f.media.upload(
        session,
        'EVIDENCE',
        await sharp({
          create: { width: 1, height: 1, channels: 3, background: 'red' },
        })
          .png()
          .toBuffer(),
        'image/png',
      ),
    );
    assert.equal(
      (await f.database.pool.query('SELECT count(*) FROM lumora.media_objects'))
        .rows[0].count,
      '3',
    );
    assert.equal(
      (
        await f.database.pool.query(
          'SELECT count(*) FROM lumora.media_approvals',
        )
      ).rows[0].count,
      approvals,
    );
    await f.database.pool.query(
      'DROP TRIGGER fail_media_audit ON lumora.activity_logs',
    );
    await f.database.pool.query(
      "UPDATE lumora.users SET role='ADMIN' WHERE id=$1",
      [f.owner],
    );
    await assert.rejects(
      f.media.change(session, other.id, 'publish', {
        version: 1,
        approved: true,
        alt: 'Stale authority',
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
    await assert.rejects(f.media.privateContent(session, other.id), {
      status: 401,
    });
  } finally {
    await f.close();
  }
});

test('package and website placements share assets while keeping independent order and visibility', async () => {
  const f = await fixture();
  try {
    const owner = await login(f.base);
    const admin = await login(f.base, 'admin@example.test');
    const session = await publishProduct(f, owner);
    const settings = await createBusinessConfigService(f.database.pool);
    const configured = await settings.update(session, {
      version: 1,
      configuration: {
        purpose: 'PRODUCTION',
        min_days: null,
        max_days: null,
        dp_percent: 50,
        pickup_enabled: true,
        deposit_per_unit: '0',
        rates: [],
        regions: [],
        terms: {
          rental: 'Fixture',
          deposit: 'Fixture',
          cancellation: 'Fixture',
          privacy: 'Fixture',
        },
      },
    });
    await settings.approve(session, {
      version: configured.version,
      revision_id: configured.draft.id,
      approved: true,
    });
    const packages = await createRentalPackageService(f.database.pool);
    const pack = await packages.create(session, {
      package: {
        purpose: 'PRODUCTION',
        name: 'Fixture package',
        description: 'Fixture description',
        items: [],
        rates: [{ days: 1, amount: '10000' }],
      },
    });
    const [first, second, evidence] = await Promise.all(
      [upload(f, owner), upload(f, owner), upload(f, admin, 'evidence')].map(
        async (pending) => {
          const response = await pending;
          assert.equal(response.status, 201);
          return (await response.json()).data.id as string;
        },
      ),
    );
    const path = f.base + '/admin/media/placements';
    const patch = (suffix: string, value: unknown, actor = owner) =>
      fetch(path + suffix, {
        method: 'PATCH',
        headers: {
          Origin: origin,
          Cookie: actor.cookie,
          'X-CSRF-Token': actor.csrf,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(value),
      });
    const entry = (id: string, alt: string, visible = true) => ({
      id,
      alt,
      visible,
    });
    const packagePath = '/' + pack.id;
    const packageInput = {
      version: 1,
      images: [entry(second!, 'Detail'), entry(first!, 'Cover')],
      cover: first,
    };
    assert.equal((await patch(packagePath, packageInput, admin)).status, 403);
    assert.equal(
      (await patch(packagePath, packageInput, { ...owner, csrf: 'invalid' }))
        .status,
      403,
    );
    assert.equal(
      (
        await patch(packagePath, {
          ...packageInput,
          images: [entry(evidence!, 'Private')],
          cover: null,
        })
      ).status,
      400,
    );
    assert.equal((await patch(packagePath, packageInput)).status, 200);
    assert.equal((await patch(packagePath, packageInput)).status, 409);
    assert.equal((await fetch(f.base + '/media/' + first)).status, 404);
    await packages.approve(session, pack.id, {
      version: pack.version,
      revision_id: pack.draft.id,
      approved: true,
    });
    const [published] = (await packages.publicList(slug)).packages;
    assert.deepEqual(
      published?.photos?.map(({ alt }) => alt),
      ['Detail', 'Cover'],
    );
    assert.equal(published?.cover?.alt, 'Cover');
    assert.equal((await fetch(f.base + '/media/' + first)).status, 200);
    const website = {
      version: 0,
      hero: [entry(first!, 'Hero')],
      gallery: [entry(second!, 'Visible'), entry(first!, 'Hidden', false)],
      hero_title: 'Hero fixture',
      hero_subtitle: '',
      hero_cta: 'Sewa fixture',
    };
    const reusable = await fetch(path, { headers: { Cookie: owner.cookie } });
    assert.equal(reusable.status, 200);
    assert.deepEqual(
      new Set(
        (await reusable.json()).data.available.map(
          (photo: { id: string }) => photo.id,
        ),
      ),
      new Set([first, second]),
    );
    assert.equal((await patch('', website)).status, 200);
    const page = await f.catalog.publicProduct(slug);
    assert.equal(page.website?.hero?.alt, 'Hero');
    assert.equal(page.website?.title, 'Hero fixture');
    assert.deepEqual(
      page.photos.map(({ alt }) => alt),
      ['Visible'],
    );
    assert.equal(
      (await patch('', { ...website, version: 1, gallery: [] })).status,
      200,
    );
    assert.deepEqual((await f.catalog.publicProduct(slug)).photos, []);
    assert.equal((await fetch(f.base + '/media/' + second)).status, 200);
    assert.equal((await fetch(f.base + '/media/' + evidence)).status, 404);
    assert.equal(
      (await f.database.pool.query('SELECT count(*) FROM lumora.media_objects'))
        .rows[0].count,
      '3',
    );
  } finally {
    await f.close();
  }
});
