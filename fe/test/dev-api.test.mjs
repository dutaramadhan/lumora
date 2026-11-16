import assert from 'node:assert/strict';
import test from 'node:test';
import { developmentRewrites } from '../dev-api.mjs';
import { hostedRewrites } from '../hosted-api.mjs';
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

test('hosted production routes API paths to an explicit HTTPS Express origin', () => {
  assert.deepEqual(hostedRewrites({ NODE_ENV: 'production' }), []);
  assert.deepEqual(
    hostedRewrites({
      NODE_ENV: 'development',
      LUMORA_API_ORIGIN: 'https://api.example.test',
    }),
    [],
  );
  assert.deepEqual(
    hostedRewrites({
      NODE_ENV: 'production',
      LUMORA_API_ORIGIN: 'https://api.example.test/',
      LUMORA_DEV_API_ORIGIN: 'http://localhost:3001',
    }),
    [
      {
        source: '/api/:path*',
        destination: 'https://api.example.test/api/:path*',
      },
    ],
  );
  for (const origin of [
    'http://api.example.test',
    'https://a:secret@api.example.test',
    'https://api.example.test/api',
    'https://api.example.test/?token=secret',
    'https://api.example.test/#secret',
    'invalid',
  ])
    assert.throws(
      () =>
        hostedRewrites({
          NODE_ENV: 'production',
          LUMORA_API_ORIGIN: origin,
        }),
      { message: 'Invalid LUMORA_API_ORIGIN: use an HTTPS origin' },
    );
});
