import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createPublicCatalogClient,
  createPublicPackageClient,
  decodePublicProduct,
  rupiah,
  PRODUCT_SLUG,
} from '../src/lib/api/public-catalog';
const version = '11111111-1111-4111-8111-111111111111';
const basic = {
  slug: PRODUCT_SLUG,
  name: 'Fixture approved product',
  description: null,
  specifications: null,
  content_revision: version,
  photos: [],
  published_rental_policy: null,
  deposit_policy: null,
  service_regions: [],
  is_bookable: false,
};
test('public package reads omit credentials and accept only exact, unique durations', async () => {
  const offer = {
    id: version,
    revision_id: version,
    name: 'Paket uji',
    items: [{ name: 'Box', quantity: 2 }],
    rates: [{ days: 4, amount: '9007199254740993' }],
  };
  let rows: unknown[] = [{ ...offer, private_config: 'redacted' }];
  const packages = createPublicPackageClient(async (path, init) => {
    assert.equal(path, `/api/products/${PRODUCT_SLUG}/packages`);
    assert.equal(init?.credentials, 'omit');
    assert.equal(init?.cache, 'no-store');
    return Response.json({ data: { packages: rows } });
  });
  const signal = new AbortController().signal;
  assert.deepEqual(await packages(signal), [offer]);
  rows = [{ ...offer, rates: [...offer.rates, ...offer.rates] }];
  await assert.rejects(packages(signal), /Invalid package durations/);
  rows = [{ ...offer, rates: [{ days: 4, amount: 9007199254740992 }] }];
  await assert.rejects(packages(signal));
});
test('public transport omits credentials, redirects and caches, limits waiting and exposes no backend failure body', async () => {
  const client = createPublicCatalogClient(async (path, init) => {
    assert.equal(path, `/api/products/${PRODUCT_SLUG}`);
    assert.equal(init?.credentials, 'omit');
    assert.equal(init?.cache, 'no-store');
    assert.equal(init?.redirect, 'error');
    assert.ok(init?.signal);
    return Response.json({ data: basic });
  });
  assert.equal((await client.product()).name, basic.name);
  const bad = createPublicCatalogClient(
    async () => new Response('private error', { status: 503 }),
  );
  await assert.rejects(
    bad.product(),
    (error) =>
      error instanceof Error && !error.message.includes('private error'),
  );
});
test('safe content projection hides commercial fields without explicit readiness and rejects private/external/unsafe image paths', () => {
  const decoded = decodePublicProduct({
    data: {
      ...basic,
      draft: { name: 'private' },
      created_by: 'private',
      published_rental_policy: { price: 'unapproved' },
    },
  });
  assert.equal(decoded.rental, null);
  assert.ok(!JSON.stringify(decoded).includes('private'));
  for (const url of [
    'https://external.test/a.jpg',
    '/api/admin/media/private/content',
    'data:image/svg+xml,unsafe',
    '//external.test/x',
    '/api/media/../admin',
  ])
    assert.throws(() =>
      decodePublicProduct({
        data: {
          ...basic,
          photos: [{ url, alt: 'Approved alt', width: 1, height: 1 }],
        },
      }),
    );
  assert.throws(() => decodePublicProduct({ data: { ...basic, name: null } }));
  assert.throws(() =>
    decodePublicProduct({
      data: {
        ...basic,
        photos: [
          { url: `/api/media/${version}`, alt: '', width: 1, height: 1 },
        ],
      },
    }),
  );
});
test('approved policy versions align and money remains exact through display formatting', () => {
  const terms = {
    version,
    rental: 'Rental approved',
    deposit: 'Deposit approved',
    cancellation: 'Cancellation approved',
    privacy: 'Privacy approved',
  };
  const data = {
    ...basic,
    configuration_readiness: { commercial_ready: true },
    published_rental_policy: {
      version,
      basis: 'PER_UNIT_EXACT_DURATION',
      min_days: 1,
      max_days: 1,
      dp_percent: 50,
      rates: [{ days: 1, amount: '9007199254740993' }],
      terms: terms.rental,
    },
    deposit_policy: { version, per_unit: '401', terms: terms.deposit },
    terms,
  };
  assert.equal(
    decodePublicProduct({ data }).rental?.rates[0]?.amount,
    '9007199254740993',
  );
  assert.match(rupiah('9007199254740993'), /9\.007\.199\.254\.740\.993/);
  assert.throws(() =>
    decodePublicProduct({
      data: {
        ...data,
        deposit_policy: {
          ...data.deposit_policy,
          version: '22222222-2222-4222-8222-222222222222',
        },
      },
    }),
  );
  assert.throws(() =>
    decodePublicProduct({
      data: {
        ...data,
        published_rental_policy: {
          ...data.published_rental_policy,
          rates: [{ days: 1, amount: 123 }],
        },
      },
    }),
  );
});
