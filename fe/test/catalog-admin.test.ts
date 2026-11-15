import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createCatalogAdminClient,
  decodeProduct,
  decodeSettings,
  decodePhotos,
  editorError,
} from '../src/lib/api/catalog-admin';
import { AdminApiError } from '../src/lib/api/admin';
import {
  createRentalPackageClient,
  positiveRupiah,
} from '../src/lib/api/rental-packages';
const id = '11111111-1111-4111-8111-111111111111',
  csrf = 'a'.repeat(64);
test('package acknowledgement must match its revision, package and version', async () => {
  const signal = new AbortController().signal;
  const revision = '22222222-2222-4222-8222-222222222222';
  const content = {
    id: revision,
    purpose: 'SYNTHETIC',
    name: 'Paket uji',
    items: [{ name: 'Box', quantity: 1 }],
    rates: [{ days: 4, amount: '9223372036854775807' }],
  };
  const client = createRentalPackageClient(async (path, init) => {
    assert.equal(init?.credentials, 'same-origin');
    if (path === '/api/admin/packages')
      return Response.json({
        data: {
          packages: [
            {
              id,
              version: 1,
              archived: false,
              draft: content,
              draft_missing: [],
              published: null,
            },
          ],
        },
      });
    assert.equal(path, `/api/admin/packages/${id}/approve`);
    assert.deepEqual(JSON.parse(String(init?.body)), {
      version: 1,
      revision_id: revision,
      approved: true,
    });
    return Response.json({
      data: { id, version: 2, published: { ...content, id } },
    });
  });
  const [item] = await client.list(signal);
  assert.equal(item?.draft?.rates[0]?.amount, '9223372036854775807');
  await assert.rejects(
    client.approve(item!, csrf, signal),
    /Unexpected approved revision/,
  );
  assert.equal(positiveRupiah('9223372036854775808'), false);
  assert.equal(positiveRupiah(9007199254740992), false);
});
test('Owner mutations send exact versions, CSRF and same-origin binary bytes without JSON encoding', async () => {
  let calls = 0;
  const client = createCatalogAdminClient(async (path, init) => {
    calls++;
    assert.equal(init?.credentials, 'same-origin');
    assert.equal(init?.cache, 'no-store');
    assert.equal(init?.redirect, 'error');
    assert.equal(
      (init?.headers as Record<string, string>)['X-CSRF-Token'],
      csrf,
    );
    if (calls === 1) {
      assert.match(String(path), /products\/standing-rotary-premium\/publish$/);
      assert.deepEqual(JSON.parse(init?.body as string), {
        version: 3,
        revision_id: id,
        approved: true,
      });
    }
    if (calls === 2) {
      assert.equal(path, '/api/admin/media/product');
      assert.ok(init?.body instanceof Blob);
      assert.equal(await (init.body as Blob).text(), 'synthetic bytes');
      assert.equal(
        (init?.headers as Record<string, string>)['Content-Type'],
        'image/png',
      );
    }
    return Response.json({
      data:
        calls === 1
          ? { version: 4 }
          : {
              id,
              kind: 'PRODUCT',
              version: 1,
              published: false,
              archived: false,
              alt: null,
              width: 1,
              height: 1,
            },
    });
  });
  await client.productCommand('publish', 3, csrf, id);
  await client.upload(
    new File(['synthetic bytes'], 'test.png', { type: 'image/png' }),
    csrf,
  );
  assert.throws(() =>
    client.upload(
      new File(['unsafe'], 'test.svg', { type: 'image/svg+xml' }),
      csrf,
    ),
  );
  assert.throws(() =>
    client.mediaCommand(
      {
        id: '../escape',
        kind: 'PRODUCT',
        version: 1,
        published: false,
        archived: false,
        alt: null,
        width: 1,
        height: 1,
      },
      'archive',
      csrf,
    ),
  );
});
test('DTO projection excludes private extras/evidence and rejects malformed settings or monetary numbers', () => {
  assert.deepEqual(
    decodeProduct({
      version: 1,
      draft: null,
      published: null,
      secret: 'hidden',
    }),
    { version: 1, draft: null, published: null },
  );
  assert.deepEqual(
    decodePhotos([
      { kind: 'EVIDENCE', id: 'private' },
      {
        kind: 'PRODUCT',
        id,
        version: 1,
        published: false,
        archived: false,
        alt: null,
        width: 1,
        height: 1,
        original: 'hidden',
      },
    ]),
    [
      {
        kind: 'PRODUCT',
        id,
        version: 1,
        published: false,
        archived: false,
        alt: null,
        width: 1,
        height: 1,
      },
    ],
  );
  assert.throws(() =>
    decodeProduct({ version: '1', draft: null, published: null }),
  );
  assert.throws(() =>
    decodeSettings({
      version: 1,
      draft: null,
      published: null,
      draft_missing: [],
      readiness: {
        commercial_ready: 'yes',
        checkout_ready: false,
        blocking_reasons: [],
      },
    }),
  );
  const config = {
    id,
    purpose: 'PRODUCTION',
    min_days: 1,
    max_days: 1,
    dp_percent: 50,
    deposit_per_unit: '9007199254740993',
    pickup_enabled: true,
    rates: [{ days: 1, amount: '9007199254740993' }],
    regions: [],
    terms: { rental: null, deposit: null, cancellation: null, privacy: null },
  };
  const settings = {
    version: 2,
    draft: config,
    published: null,
    draft_missing: [],
    readiness: {
      commercial_ready: false,
      checkout_ready: false,
      blocking_reasons: [],
    },
  };
  assert.equal(
    decodeSettings(settings).draft?.rates[0]?.amount,
    '9007199254740993',
  );
  assert.throws(() =>
    decodeSettings({
      ...settings,
      draft: { ...config, deposit_per_unit: Number('9007199254740993') },
    }),
  );
  assert.ok(
    !editorError(
      new AdminApiError(409, 'CONFIGURATION_VERSION_CONFLICT'),
    ).includes('CONFIGURATION_VERSION_CONFLICT'),
  );
});
test('private photo read is uncached, abortable, same-origin and refuses nonimage content', async () => {
  const photo = {
    id,
    kind: 'PRODUCT' as const,
    version: 1,
    published: false,
    archived: false,
    alt: null,
    width: 1,
    height: 1,
  };
  const client = createCatalogAdminClient(async (path, init) => {
    assert.equal(path, `/api/admin/media/${id}/content`);
    assert.equal(init?.credentials, 'same-origin');
    assert.equal(init?.cache, 'no-store');
    assert.ok(init?.signal);
    return new Response('no', { headers: { 'Content-Type': 'text/html' } });
  });
  await assert.rejects(
    client.preview(photo, new AbortController().signal),
    TypeError,
  );
});
test('photo replacement sends explicit approval, alt and prior image while malformed acknowledgements fail closed', async () => {
  const photo = {
    id,
    kind: 'PRODUCT' as const,
    version: 1,
    published: false,
    archived: false,
    alt: null,
    width: 1,
    height: 1,
  };
  const prior = '22222222-2222-4222-8222-222222222222';
  const client = createCatalogAdminClient(async (_path, init) => {
    assert.deepEqual(JSON.parse(init?.body as string), {
      version: 1,
      approved: true,
      alt: 'Approved alt',
      replaces_id: prior,
    });
    return Response.json({ data: { version: 2 } });
  });
  await client.mediaCommand(photo, 'publish', csrf, 'Approved alt', prior);
  const malformed = createCatalogAdminClient(async () =>
    Response.json({ data: {} }),
  );
  await assert.rejects(
    malformed.productCommand('publish', 1, csrf, id),
    TypeError,
  );
  await assert.rejects(
    malformed.upload(new File(['x'], 'test.png', { type: 'image/png' }), csrf),
    TypeError,
  );
});
