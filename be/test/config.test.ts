import assert from 'node:assert/strict';
import test from 'node:test';
import { ConfigurationError, loadConfig } from '../src/config/environment.js';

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
