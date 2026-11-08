import assert from 'node:assert/strict';
import test from 'node:test';
import {
  sandboxDatabaseUrl,
  validateLocalSandbox,
} from '../src/config/local-sandbox.js';
const valid = {
  NODE_ENV: 'development',
  DATABASE_URL: 'postgresql://fixture@127.0.0.1:55432/lumora_sandbox',
  PUBLIC_ORIGIN: 'http://127.0.0.1:3000',
  HOST: '127.0.0.1',
  LUMORA_LOCAL_SANDBOX: 'true',
  MIDTRANS_SERVER_KEY: 'SB-Mid-server-synthetic-fixture-key',
  MIDTRANS_MERCHANT_ID: 'SYNTHETIC',
};
test('local sandbox requires explicit development, loopback origin/listener/database and sandbox-only credentials', () => {
  assert.equal(validateLocalSandbox(valid), true);
  for (const patch of [
    { NODE_ENV: 'production' },
    { NODE_ENV: 'test' },
    { PUBLIC_ORIGIN: 'ftp://127.0.0.1' },
    { DATABASE_URL: 'http://127.0.0.1/lumora_sandbox' },
    { HOST: '0.0.0.0' },
    { DATABASE_URL: 'postgresql://fixture@db.example/lumora_sandbox' },
    { DATABASE_URL: 'postgresql://fixture@127.0.0.1/lumora_local' },
    { PUBLIC_ORIGIN: 'https://example.com' },
    { MIDTRANS_SERVER_KEY: 'live-secret-fixture' },
    { MIDTRANS_SERVER_KEY: '' },
    { LUMORA_LOCAL_SANDBOX: 'false' },
  ])
    assert.throws(() => validateLocalSandbox({ ...valid, ...patch }));
  const { LUMORA_LOCAL_SANDBOX: flag, ...off } = valid;
  assert.equal(flag, 'true');
  assert.throws(() => validateLocalSandbox(off));
  assert.equal(
    validateLocalSandbox({
      ...off,
      DATABASE_URL: 'postgresql://fixture@127.0.0.1/lumora_local',
    }),
    false,
  );
  assert.equal(
    new URL(sandboxDatabaseUrl('postgresql://fixture@127.0.0.1/lumora_local'))
      .pathname,
    '/lumora_sandbox',
  );
});
