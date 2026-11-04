import assert from 'node:assert/strict';
import test from 'node:test';
import { ConfigurationError, loadConfig } from '../src/config/environment.js';
import { loadDatabaseUrl } from '../src/database/config.js';
import { loadAuthConfig } from '../src/modules/auth/auth.config.js';

test('auth configuration requires a strong secret and canonical external origin', () => {
  const secret = 'test-only-session-secret-at-least-32-bytes';
  assert.throws(() => loadAuthConfig({}), ConfigurationError);
  for (const origin of [
    'ftp://example.test',
    'https://user:password@example.test',
    'https://example.test/path',
    'http://example.test',
  ]) {
    assert.throws(
      () =>
        loadAuthConfig({
          SESSION_SECRET: secret,
          PUBLIC_ORIGIN: origin,
          NODE_ENV: 'production',
        }),
      ConfigurationError,
    );
  }
  assert.equal(
    loadAuthConfig({
      SESSION_SECRET: secret,
      PUBLIC_ORIGIN: 'https://example.test',
      NODE_ENV: 'production',
    }).secureCookie,
    true,
  );
  assert.equal(
    loadAuthConfig({
      SESSION_SECRET: secret,
      PUBLIC_ORIGIN: 'http://127.0.0.1:3000',
    }).secureCookie,
    false,
  );
});

test('database URL is required for database entrypoints and errors redact values', () => {
  for (const value of [
    '',
    'https://secret-host/private',
    'postgresql://secret@host',
  ]) {
    assert.throws(
      () => loadDatabaseUrl({ DATABASE_URL: value }),
      (error: unknown) => {
        assert.ok(error instanceof ConfigurationError);
        assert.deepEqual(error.fields, ['DATABASE_URL']);
        assert.doesNotMatch(error.message, /secret|private/);
        return true;
      },
    );
  }
  assert.equal(
    loadDatabaseUrl({ DATABASE_URL: 'postgresql://user:pass@127.0.0.1/test' }),
    'postgresql://user:pass@127.0.0.1/test',
  );
});

test('requires an explicit valid port and does not require unused provider secrets', () => {
  assert.throws(() => loadConfig({}), ConfigurationError);
  const config = loadConfig({ PORT: '3001' });
  assert.equal(config.port, 3001);
  assert.equal(config.businessTimezone, 'Asia/Jakarta');
  assert.equal(config.host, '127.0.0.1');
  assert.equal(config.shutdownTimeoutMs, 10000);
});

test('rejects malformed config without exposing input values', () => {
  for (const env of [
    { PORT: '0' },
    { PORT: '65536' },
    { PORT: '3e3' },
    { PORT: '3001.5' },
    { PORT: '3001', NODE_ENV: 'invalid-secret' },
    { PORT: '3001', HOST: ' https://invalid-secret' },
    { PORT: '3001', SHUTDOWN_TIMEOUT_MS: '-1' },
    { PORT: '3001', SHUTDOWN_TIMEOUT_MS: '60001' },
    { PORT: '3001', BUSINESS_TIMEZONE: 'Asia/Bangkok' },
  ]) {
    assert.throws(
      () => loadConfig(env),
      (error: unknown) => {
        assert.ok(error instanceof ConfigurationError);
        assert.doesNotMatch(error.message, /invalid-secret/);
        return true;
      },
    );
  }
  assert.equal(
    loadConfig({ PORT: '65535', NODE_ENV: 'production' }).nodeEnv,
    'production',
  );
});
