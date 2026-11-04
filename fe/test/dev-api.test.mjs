import assert from 'node:assert/strict';
import test from 'node:test';
import { developmentRewrites } from '../dev-api.mjs';
test('development proxy permits only an explicit loopback origin and is absent in production', () => {
  assert.deepEqual(developmentRewrites({ NODE_ENV: 'development' }), []);
  assert.deepEqual(
    developmentRewrites({
      NODE_ENV: 'development',
      LUMORA_DEV_API_ORIGIN: 'http://127.0.0.1:3001',
    }),
    [
      {
        source: '/api/:path*',
        destination: 'http://127.0.0.1:3001/api/:path*',
      },
    ],
  );
  for (const origin of [
    'https://example.test',
    'http://example.test',
    'http://user:password@localhost:3001',
    'http://localhost:3001/private',
    'http://localhost:3001/?token=private',
  ])
    assert.throws(
      () =>
        developmentRewrites({
          NODE_ENV: 'development',
          LUMORA_DEV_API_ORIGIN: origin,
        }),
      /Invalid LUMORA_DEV_API_ORIGIN/,
    );
  assert.deepEqual(
    developmentRewrites({
      NODE_ENV: 'production',
      LUMORA_DEV_API_ORIGIN: 'http://private-value.test',
    }),
    [],
  );
});
